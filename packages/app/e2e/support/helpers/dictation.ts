import {
  DictationStreamStartMessageSchema,
  DictationStreamChunkMessageSchema,
  DictationStreamFinishMessageSchema,
  DictationStreamFinalMessageSchema,
} from "@getpaseo/protocol/messages";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";
import { expect, test, type Page } from "../fixtures";
import { parseWsJsonFrame } from "./ws-frames";

declare global {
  interface Window {
    __microphoneTone?: AudioParam;
    /** The newest audio context of the app: the one that records, while the user records. */
    __appAudioContext?: AudioContext;
  }
}

/** The words of the synthetic microphone, each a tone in Hz. A recording starts with "one". */
const SPOKEN_WORDS = { one: 440, two: 880, three: 1760 } as const;
type SpokenWord = keyof typeof SPOKEN_WORDS;

const WAV_HEADER_BYTES = 44;

/** Writes down the tones in 16-bit mono audio, so that a transcript tells which parts arrived. */
function hearWords(pcm: Buffer, sampleRate: number): string {
  const windowSamples = sampleRate / 10;
  const words: string[] = [];
  for (let start = 0; start + windowSamples <= pcm.length / 2; start += windowSamples) {
    let crossings = 0;
    for (let index = start + 1; index < start + windowSamples; index += 1) {
      if (pcm.readInt16LE((index - 1) * 2) < 0 !== pcm.readInt16LE(index * 2) < 0) crossings += 1;
    }
    const tone = (crossings * sampleRate) / windowSamples / 2;
    const heard = Object.entries(SPOKEN_WORDS).find(([, hz]) => Math.abs(hz - tone) < hz * 0.1);
    if (heard && heard[0] !== words.at(-1)) words.push(heard[0]);
  }
  return words.join(" ");
}

/** A local transcription service for the real daemon. */
async function startSpeechService() {
  let isRefusing = false;
  let heardMs = 0;
  let gate: Promise<void> | null = null;
  let openGate: (() => void) | null = null;

  const server = createServer(async (request, response) => {
    const body = await buffer(request);
    const wav = body.subarray(body.indexOf("RIFF"));
    const sampleRate = wav.readUInt32LE(24);
    const pcm = wav.subarray(WAV_HEADER_BYTES, WAV_HEADER_BYTES + wav.readUInt32LE(40));
    heardMs += (pcm.length / 2 / sampleRate) * 1000;
    if (gate) await gate;
    const refused = isRefusing;
    const answer = refused
      ? { error: { message: "Audio refused in this test" } }
      : { text: hearWords(pcm, sampleRate) };
    response.writeHead(refused ? 400 : 200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(answer));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  function release(): void {
    openGate?.();
    gate = null;
    openGate = null;
  }

  return {
    url: `http://127.0.0.1:${port}/v1`,
    heardMs: () => heardMs,
    forgetHeard: () => {
      heardMs = 0;
    },
    refuse: () => {
      isRefusing = true;
    },
    hold: () => {
      gate = new Promise<void>((resolve) => {
        openGate = resolve;
      });
    },
    release,
    reset: () => {
      release();
      isRefusing = false;
      heardMs = 0;
    },
    close: async () => {
      release();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export type SpeechService = Awaited<ReturnType<typeof startSpeechService>>;

/** `test` with a daemon that transcribes through `speech`, also while the user still records. */
export const dictationTest = test.extend<object, { speech: SpeechService }>({
  speech: [
    async ({ browserName: _browserName }, provide) => {
      const speech = await startSpeechService();
      try {
        await provide(speech);
      } finally {
        await speech.close();
      }
    },
    { scope: "worker" },
  ],
  e2eDaemonEnvironment: [
    async ({ speech }, provide) => {
      await provide({
        PASEO_DICTATION_ENABLED: "1",
        PASEO_DICTATION_SILENCE_PEAK_THRESHOLD: "300",
        PASEO_DICTATION_AUTO_COMMIT_SECONDS: "2",
        OPENAI_STT_API_KEY: "local-test",
        OPENAI_STT_BASE_URL: speech.url,
        OPENAI_API_KEY: "local-test",
        OPENAI_BASE_URL: speech.url,
      });
    },
    { scope: "worker" },
  ],
});

/** Changes what the synthetic microphone says from now on. */
export async function sayWord(page: Page, word: SpokenWord): Promise<void> {
  await page.evaluate((hz) => {
    if (!window.__microphoneTone) throw new Error("The synthetic microphone is not recording");
    window.__microphoneTone.value = hz;
  }, SPOKEN_WORDS[word]);
}

function visibleButton(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true }).filter({ visible: true });
}

export async function startRecording(page: Page): Promise<void> {
  await visibleButton(page, "Start dictation").click();
  await expect(visibleButton(page, "Insert transcription")).toBeVisible();
}

export async function insertTranscription(page: Page): Promise<void> {
  await visibleButton(page, "Insert transcription").click();
}

export async function insertTranscriptionAndSend(page: Page): Promise<void> {
  await visibleButton(page, "Insert transcription and send").click();
}

export async function cancelRecording(page: Page): Promise<void> {
  await visibleButton(page, "Cancel dictation").click();
}

/** The time that the visible recording shows. */
export async function readRecordedSeconds(page: Page): Promise<number> {
  const timer = page
    .getByTestId("message-input-root")
    .getByText(/^\d{2}:\d{2}$/)
    .filter({ visible: true });
  const [minutes, seconds] = (await timer.innerText()).split(":").map(Number);
  return minutes * 60 + seconds;
}

/** The sound that the app received. On a busy computer it starts later than the timer. */
function readCapturedSeconds(page: Page): Promise<number> {
  return page.evaluate(() => window.__appAudioContext?.currentTime ?? 0);
}

export async function recordUntil(page: Page, seconds: number): Promise<void> {
  await expect
    .poll(async () => Math.min(await readRecordedSeconds(page), await readCapturedSeconds(page)), {
      timeout: (seconds + 10) * 1000,
    })
    .toBeGreaterThanOrEqual(seconds);
}

export function dictationLiveText(page: Page) {
  return page.getByTestId("dictation-live-text").filter({ visible: true });
}

export function unsentRecordings(page: Page) {
  return page.getByTestId("unsent-recording").filter({ visible: true });
}

export async function clickUnsentAction(
  page: Page,
  action: "Play" | "Stop" | "Transcribe" | "Delete",
): Promise<void> {
  await unsentRecordings(page).first().getByRole("button", { name: action, exact: true }).click();
}

/**
 * Replaces the browser microphone with an oscillator. `silent` keeps the stream
 * running at zero gain, which is what a muted or wrongly routed input delivers.
 */
export async function installSyntheticMicrophone(
  page: Page,
  options: { silent?: boolean } = {},
): Promise<void> {
  await page.addInitScript((silent: boolean) => {
    const BrowserAudioContext = window.AudioContext;
    window.AudioContext = class extends BrowserAudioContext {
      constructor(contextOptions?: AudioContextOptions) {
        super(contextOptions);
        window.__appAudioContext = this;
      }
    };
    const mediaDevices = navigator.mediaDevices;
    Object.defineProperty(mediaDevices, "getUserMedia", {
      configurable: true,
      value: async () => {
        const context = new BrowserAudioContext();
        const oscillator = context.createOscillator();
        window.__microphoneTone = oscillator.frequency;
        const gain = context.createGain();
        gain.gain.value = silent ? 0 : 1;
        const destination = context.createMediaStreamDestination();
        oscillator.connect(gain);
        gain.connect(destination);
        oscillator.start();
        window.addEventListener("synthetic-microphone-lost", () => {
          for (const track of destination.stream.getTracks())
            track.dispatchEvent(new Event("ended"));
        });
        return destination.stream;
      },
    });
  }, options.silent ?? false);
}

/** Ends the live microphone track, as unplugging the device does. */
export async function loseMicrophone(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("synthetic-microphone-lost")));
}

/** The next recording opens the microphone but never receives a frame from it. */
export async function withholdMicrophoneAudio(page: Page) {
  await page.evaluate(() => {
    const createScriptProcessor = AudioContext.prototype.createScriptProcessor;
    AudioContext.prototype.createScriptProcessor = function () {
      AudioContext.prototype.createScriptProcessor = createScriptProcessor;
      return this.createGain() as unknown as ScriptProcessorNode;
    };
  });
}

/** Observe real browser/daemon traffic without intercepting or answering it. */
export function observeDictation(page: Page) {
  const streams = new Map<string, { audio: Map<number, string>; finalSeq: number }>();
  const recordings: Array<{ audio: string[]; finalSeq: number; text: string }> = [];
  function requireStream(id: string) {
    const stream = streams.get(id);
    if (!stream) throw new Error("Missing dictation stream start for " + id);
    return stream;
  }
  let resolveAudio!: () => void;
  const firstChunk = new Promise<void>((resolve) => {
    resolveAudio = resolve;
  });

  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const request = sessionMessage(payload);
      if (!request) return;
      if (request.type === "dictation_stream_start") {
        const { dictationId } = DictationStreamStartMessageSchema.parse(request);
        streams.set(dictationId, { audio: new Map(), finalSeq: -1 });
      }
      if (request.type === "dictation_stream_chunk") {
        const { dictationId, seq, audio } = DictationStreamChunkMessageSchema.parse(request);
        expect(audio.length).toBeGreaterThan(0);
        requireStream(dictationId).audio.set(seq, audio);
        resolveAudio();
      }
      if (request.type === "dictation_stream_finish") {
        const { dictationId, finalSeq } = DictationStreamFinishMessageSchema.parse(request);
        requireStream(dictationId).finalSeq = finalSeq;
      }
    });
    socket.on("framereceived", ({ payload }) => {
      const response = sessionMessage(payload);
      if (response?.type !== "dictation_stream_final") return;
      const final = DictationStreamFinalMessageSchema.parse(response).payload;
      const stream = requireStream(final.dictationId);
      recordings.push({
        audio: [...stream.audio.entries()].sort(([a], [b]) => a - b).map(([, chunk]) => chunk),
        finalSeq: stream.finalSeq,
        text: final.text,
      });
    });
  });
  return { waitForAudio: () => firstChunk, recordings };
}

export function sessionMessage(payload: string | Buffer): Record<string, unknown> | null {
  const envelope = parseWsJsonFrame<{ type?: string; message?: Record<string, unknown> }>(payload);
  return envelope?.type === "session" ? (envelope.message ?? null) : null;
}

export async function recordDictation(page: Page, observed: { waitForAudio(): Promise<void> }) {
  await page.getByRole("button", { name: "Start dictation", exact: true }).click();
  await observed.waitForAudio();
  await page.getByRole("button", { name: "Insert transcription", exact: true }).click();
}

function dictationToast(page: Page) {
  return page.getByTestId("dictation-toast");
}

export async function expectDictationToast(
  page: Page,
  message: string | RegExp,
  options?: { timeout?: number },
) {
  await expect(dictationToast(page)).toHaveText(message, options);
}

export async function expectNoDictationToast(page: Page) {
  await expect(dictationToast(page)).toHaveCount(0);
}

/**
 * Records every dictation toast from now on, so one that comes and goes between two checks still
 * counts.
 */
export async function recordDictationToasts(page: Page) {
  const recorded = await page.evaluateHandle(() => {
    const messages: string[] = [];
    let shown: Element | null = null;
    const record = () => {
      const toast = document.querySelector('[data-testid="dictation-toast"]');
      const message = toast?.textContent;
      if (message && (toast !== shown || message !== messages.at(-1))) messages.push(message);
      shown = toast;
    };
    record();
    new MutationObserver(record).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return messages;
  });
  return { messages: () => recorded.jsonValue() };
}

/** The bar waits for Retry or Discard and keeps the recording's length on screen. */
export async function expectDictationDecision(page: Page) {
  await expect(page.getByRole("button", { name: "Discard recording", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry dictation", exact: true })).toBeVisible();
  await expect(page.getByText(/^\d{2}:\d{2}$/)).toBeVisible();
}

export async function expectEmptyDictation(page: Page) {
  await expectDictationToast(page, "No speech detected");
  await expectDictationDecision(page);
}

export async function retryDictation(page: Page) {
  await page.getByRole("button", { name: "Retry dictation", exact: true }).click();
}

export async function discardDictation(page: Page) {
  await page.getByRole("button", { name: "Discard recording", exact: true }).click();
}
