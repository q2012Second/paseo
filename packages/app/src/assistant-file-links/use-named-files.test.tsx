/**
 * @vitest-environment jsdom
 */
import { QueriesObserver, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AssistantFileLinkResolverProvider,
  type AssistantFileLinkResolverProviderProps,
} from "./provider";
import { useNamedFiles } from "./use-named-files";

const host = vi.hoisted(() => ({ connected: true, supported: true }));

vi.mock("@/runtime/host-features", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/runtime/host-features")>()),
  useHostFeature: (serverId: string | undefined, feature: string) =>
    serverId === "server-1" && feature === "fileNameLookup" && host.supported,
}));
vi.mock("@/runtime/host-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/runtime/host-runtime")>()),
  useHostRuntimeIsConnected: () => host.connected,
}));

const ROOT = "/repo";

function listNames(prefix: string, count: number): string {
  return Array.from({ length: count }, (_, index) => `${prefix}${index}.xlsx`).join(" ");
}

/** A host with made-up files. It records each lookup and answers it as the daemon does. */
function createHost(files: string[]) {
  const requests: { cwd: string; names: string[] }[] = [];
  const failures: Error[] = [];
  return {
    files,
    requests,
    failures,
    client: {
      getDirectorySuggestions: async () => ({ entries: [], error: null }),
      findFilesByNames: async (input: { cwd: string; names: string[] }) => {
        requests.push(input);
        const failure = failures.shift();
        if (failure) throw failure;
        return {
          files: input.names.flatMap((name) => {
            const matches = files.filter((path) => path === name || path.endsWith(`/${name}`));
            return matches.length === 1 ? [{ name, path: matches[0] }] : [];
          }),
          error: null,
        };
      },
    },
  };
}

interface Message {
  id: string;
  text: string;
  streaming?: boolean;
}

function NamedMessage({ id, text, streaming = false }: Message) {
  const files = useNamedFiles({ text, streaming, enabled: true });
  const shown = files
    ? [...files].map(([name, target]) => `${name}=${target.path}:${target.lineStart ?? ""}`)
    : ["no lookup"];
  return <p data-testid={id}>{shown.join("|")}</p>;
}

function mountChat(
  client: ReturnType<typeof createHost>["client"],
  config: Partial<AssistantFileLinkResolverProviderProps> = {},
) {
  const queryClient = new QueryClient();
  function chat(messages: Message[]): ReactNode {
    return (
      <QueryClientProvider client={queryClient}>
        <AssistantFileLinkResolverProvider
          client={client}
          serverId="server-1"
          workspaceRoot={ROOT}
          linkNamedFiles
          {...config}
        >
          {messages.map((message) => (
            <NamedMessage key={message.id} {...message} />
          ))}
        </AssistantFileLinkResolverProvider>
      </QueryClientProvider>
    );
  }
  const view = render(chat([]));
  return {
    show: (messages: Message[]) => view.rerender(chat(messages)),
    text: (id: string) => view.getByTestId(id).textContent,
  };
}

describe("useNamedFiles", () => {
  beforeEach(() => {
    host.connected = true;
    host.supported = true;
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it("gives each name its file and line, and leaves out a name without a file", async () => {
    const { client } = createHost(["reports/Q3 budget.xlsx", "tools/run.py"]);
    const chat = mountChat(client);
    chat.show([{ id: "a", text: "`Q3 budget.xlsx`, run.py:12 and missing.docx" }]);
    expect(chat.text("a")).toBe("");
    await waitFor(() =>
      expect(chat.text("a")?.split("|").sort()).toEqual([
        "Q3 budget.xlsx=/repo/reports/Q3 budget.xlsx:",
        "run.py:12=/repo/tools/run.py:12",
      ]),
    );
  });

  it("asks for the names of many messages in one request", async () => {
    const files = Array.from({ length: 30 }, (_, index) => `out/file-${index}.xlsx`);
    const { client, requests } = createHost(files);
    const chat = mountChat(client);
    chat.show(files.map((_, index) => ({ id: `m${index}`, text: `Wrote file-${index}.xlsx.` })));
    await waitFor(() => expect(chat.text("m29")).toBe("file-29.xlsx=/repo/out/file-29.xlsx:"));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.names).toHaveLength(30);
    expect(requests[0]?.cwd).toBe(ROOT);
  });

  it("splits more names than one request takes, and sends one request at a time", async () => {
    const { client } = createHost([]);
    const sizes: number[] = [];
    let running = 0;
    let mostRunning = 0;
    const chat = mountChat({
      ...client,
      findFilesByNames: async ({ names }) => {
        sizes.push(names.length);
        running += 1;
        mostRunning = Math.max(mostRunning, running);
        await Promise.resolve();
        running -= 1;
        return { files: [], error: null };
      },
    });
    chat.show(["a", "b", "c"].map((id) => ({ id, text: listNames(id, 150) })));
    await waitFor(() => expect(sizes).toEqual([200, 200, 50]));
    expect(mostRunning).toBe(1);
  });

  it("asks for a name again when a later message shows it, and links it in both", async () => {
    vi.useFakeTimers();
    const { client, files, requests } = createHost([]);
    const chat = mountChat(client);
    const first = { id: "a", text: "I will write report.xlsx." };
    chat.show([first]);
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(requests).toHaveLength(1);

    files.push("out/report.xlsx");
    chat.show([first, { id: "b", text: "Wrote `report.xlsx`." }]);
    await act(() => vi.advanceTimersByTimeAsync(1_900));
    expect(requests).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(chat.text("b")).toBe("report.xlsx=/repo/out/report.xlsx:");
    expect(chat.text("a")).toBe("report.xlsx=/repo/out/report.xlsx:");
    expect(requests).toHaveLength(2);

    chat.show([first, { id: "b", text: "Wrote `report.xlsx`." }, { id: "c", text: "report.xlsx" }]);
    expect(chat.text("c")).toBe("report.xlsx=/repo/out/report.xlsx:");
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(requests).toHaveLength(2);
  });

  it("asks once more for a name that many messages show, and then finds its new file", async () => {
    vi.useFakeTimers();
    const { client, files, requests } = createHost([]);
    const chat = mountChat(client);
    const messages: Message[] = [{ id: "m0", text: "Use Node.js." }];
    chat.show(messages);
    await act(() => vi.advanceTimersByTimeAsync(100));
    for (let index = 1; index <= 20; index += 1) {
      messages.push({ id: `m${index}`, text: "Use Node.js." });
      chat.show([...messages]);
      await act(() => vi.advanceTimersByTimeAsync(45));
    }
    expect(requests).toHaveLength(1);

    files.push("docs/Node.js");
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(requests).toHaveLength(2);
    expect(chat.text("m0")).toBe("Node.js=/repo/docs/Node.js:");
    expect(chat.text("m20")).toBe("Node.js=/repo/docs/Node.js:");
  });

  it("asks for a missing name again within seconds when the clock goes back", async () => {
    vi.useFakeTimers();
    const { client, files } = createHost([]);
    const chat = mountChat(client);
    const first = { id: "a", text: "I will write report.xlsx." };
    chat.show([first]);
    await act(() => vi.advanceTimersByTimeAsync(100));

    vi.setSystemTime(Date.now() - 600_000);
    files.push("report.xlsx");
    chat.show([first, { id: "b", text: "Wrote report.xlsx." }]);
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(chat.text("b")).toBe("report.xlsx=/repo/report.xlsx:");
  });

  it("asks for a new name at once while another name waits", async () => {
    vi.useFakeTimers();
    const { client, requests } = createHost(["a.md"]);
    const chat = mountChat(client);
    const first = { id: "a", text: "Use Node.js." };
    chat.show([first]);
    await act(() => vi.advanceTimersByTimeAsync(100));
    chat.show([first, { id: "b", text: "Node.js and a.md" }]);
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(chat.text("b")).toBe("a.md=/repo/a.md:");
    expect(requests.map((request) => request.names)).toEqual([["Node.js"], ["a.md"]]);
  });

  it.each([
    ["docs/other.md"],
    ["docs/myreport.md"],
    ["/etc/report.md"],
    ["../report.md"],
    ["docs/../../report.md"],
    ["docs\\..\\..\\report.md"],
    ["~/report.md"],
    [" /report.md"],
    ["C:/report.md"],
    ["./~/report.md"],
    ["./ /etc/report.md"],
    ["./C:/report.md"],
  ])("makes no link when a host answers with %j", async (path) => {
    vi.useFakeTimers();
    const chat = mountChat({
      ...createHost([]).client,
      findFilesByNames: async ({ names }) => ({
        files: names.map((name) => ({ name, path: name === "report.md" ? path : `docs/${name}` })),
        error: null,
      }),
    });
    chat.show([{ id: "a", text: "Wrote report.md and notes.md." }]);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(chat.text("a")).toBe("notes.md=/repo/docs/notes.md:");
  });

  it("links a file in a folder whose name starts with a tilde", async () => {
    vi.useFakeTimers();
    const chat = mountChat(createHost(["~old/plan.md"]).client);
    chat.show([{ id: "a", text: "Wrote plan.md." }]);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(chat.text("a")).toBe("plan.md=/repo/~old/plan.md:");
  });

  it("takes the spelling of the host for a name and for a path in the folder", async () => {
    vi.useFakeTimers();
    const onDisk: Record<string, string> = {
      "readme.md": "docs/README.md",
      "Мій.docx": "files/Мій.docx".normalize("NFD"),
      "./packages/app": "packages/app",
    };
    const chat = mountChat({
      ...createHost([]).client,
      findFilesByNames: async ({ names }) => ({
        files: names.map((name) => ({ name, path: onDisk[name] })),
        error: null,
      }),
    });
    chat.show([{ id: "a", text: "`readme.md`, `Мій.docx`, `./packages/app`" }]);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(chat.text("a")?.normalize("NFC").split("|")).toEqual([
      "readme.md=/repo/docs/README.md:",
      "Мій.docx=/repo/files/Мій.docx:",
      "./packages/app=/repo/packages/app:",
    ]);
  });

  it("sets up no query observer for a message without names", () => {
    const setQueries = vi.spyOn(QueriesObserver.prototype, "setQueries");
    try {
      const chat = mountChat(createHost([]).client);
      chat.show([{ id: "a", text: "All tests pass." }]);
      expect(chat.text("a")).toBe("");
      expect(setQueries).not.toHaveBeenCalled();

      chat.show([{ id: "a", text: "Wrote report.xlsx." }]);
      expect(setQueries).toHaveBeenCalled();
    } finally {
      setQueries.mockRestore();
    }
  });

  it("asks nothing for streaming text, and for its names once it is complete", async () => {
    vi.useFakeTimers();
    const { client, requests } = createHost(["report.xlsx"]);
    const chat = mountChat(client);
    chat.show([{ id: "a", text: "Wrote report.xlsx", streaming: true }]);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toEqual([]);
    expect(chat.text("a")).toBe("");

    chat.show([{ id: "a", text: "Wrote report.xlsx." }]);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toHaveLength(1);
    expect(chat.text("a")).toBe("report.xlsx=/repo/report.xlsx:");
  });

  it("asks again after a reconnect when the host gave no answer", async () => {
    vi.useFakeTimers();
    const { client, failures, requests } = createHost(["report.xlsx"]);
    failures.push(new Error("Connection lost"));
    const chat = mountChat(client);
    const messages = [{ id: "a", text: "Wrote report.xlsx." }];
    chat.show(messages);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(requests).toHaveLength(1);
    expect(chat.text("a")).toBe("");

    host.connected = false;
    chat.show([...messages]);
    host.connected = true;
    chat.show([...messages]);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(requests).toHaveLength(2);
    expect(chat.text("a")).toBe("report.xlsx=/repo/report.xlsx:");
  });

  it.each([
    ["the host has no name lookup", () => (host.supported = false), {}],
    ["the text is not a chat message", () => {}, { linkNamedFiles: false }],
    ["the chat has no folder", () => {}, { workspaceRoot: undefined }],
  ])("does not look names up when %s", async (_case, arrange, config) => {
    vi.useFakeTimers();
    arrange();
    const { client, requests } = createHost(["report.xlsx"]);
    const chat = mountChat(client, config);
    chat.show([{ id: "a", text: "Wrote report.xlsx." }]);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(chat.text("a")).toBe("no lookup");
    expect(requests).toEqual([]);
  });
});
