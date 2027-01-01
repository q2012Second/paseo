import { randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import photon from "@silvia-odwyer/photon-node";
import pino from "pino";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { readImageDimensions } from "./image-dimensions.js";
import { MAX_IMAGE_DIMENSION } from "./preprocess-image.js";

import {
  buildAgentBranchNameSeed,
  buildAgentPrompt,
  resolveAgentPrompt,
} from "./prompt-attachments.js";

describe("prompt attachments", () => {
  it("places fork history before the new user prompt", () => {
    const chatHistory = {
      type: "text" as const,
      mimeType: "text/plain",
      contextKind: "chat_history" as const,
      title: "Chat history",
      text: "<chat-history-summary>\nPrevious work\n</chat-history-summary>",
    };
    const issue = {
      type: "github_issue" as const,
      mimeType: "application/github-issue",
      number: 55,
      title: "Issue",
      url: "https://github.com/getpaseo/paseo/issues/55",
    };

    expect(
      buildAgentPrompt(
        "  Take a different approach  ",
        [{ data: "image-data", mimeType: "image/png" }],
        [issue, chatHistory],
      ),
    ).toEqual([
      chatHistory,
      { type: "text", text: "Take a different approach" },
      { type: "image", data: "image-data", mimeType: "image/png" },
      issue,
    ]);
  });

  it("returns undefined when firstAgentContext is empty", () => {
    expect(buildAgentBranchNameSeed(undefined)).toBeUndefined();
    expect(buildAgentBranchNameSeed({})).toBeUndefined();
    expect(buildAgentBranchNameSeed({ prompt: "   " })).toBeUndefined();
    expect(buildAgentBranchNameSeed({ attachments: [] })).toBeUndefined();
  });

  it("wraps prompt and rendered attachments as tagged naming input", () => {
    expect(
      buildAgentBranchNameSeed({
        prompt: "Investigate flaky test",
        attachments: [
          {
            type: "github_pr",
            mimeType: "application/github-pr",
            number: 123,
            title: "Fix worktree naming",
            url: "https://github.com/getpaseo/paseo/pull/123",
            baseRefName: "main",
            headRefName: "fix/worktree-naming",
          },
        ],
      }),
    ).toBe(
      "<user-prompt>\nInvestigate flaky test\n</user-prompt>\n\n<attachments>\nGitHub PR #123: Fix worktree naming\nhttps://github.com/getpaseo/paseo/pull/123\nBase: main\nHead: fix/worktree-naming\n</attachments>",
    );
  });
});

describe("resolveAgentPrompt uploaded images", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  async function makeHome() {
    const home = await realpath(await mkdtemp(join(tmpdir(), "paseo-prompt-img-")));
    tempDirs.push(home);
    await mkdir(join(home, "uploads", "upload_1"), { recursive: true });
    return home;
  }

  it("resolves uploaded_file attachments with role='image' inside paseoHome/uploads into native image prompt blocks while keeping plain uploaded_file attachments intact", async () => {
    const home = await makeHome();
    const rawBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const imagePath = join(home, "uploads", "upload_1", "photo.png");
    await writeFile(imagePath, rawBytes);
    const plainFileAttachment = {
      type: "uploaded_file" as const,
      id: "upload_plain",
      fileName: "report.pdf",
      mimeType: "application/pdf",
      size: 512,
      path: join(home, "uploads", "upload_plain", "report.pdf"),
    };

    const resolved = await resolveAgentPrompt({
      paseoHome: home,
      text: "What is in this image?",
      attachments: [
        plainFileAttachment,
        {
          type: "uploaded_file",
          id: "upload_1",
          fileName: "photo.png",
          mimeType: "image/png",
          size: rawBytes.byteLength,
          path: imagePath,
          role: "image",
        },
      ],
    });

    expect(resolved.prompt).toEqual([
      { type: "text", text: "What is in this image?" },
      {
        type: "image",
        data: rawBytes.toString("base64"),
        mimeType: "image/png",
      },
      plainFileAttachment,
    ]);
    expect(Array.isArray(resolved.prompt) ? Object.keys(resolved.prompt[1]!) : []).toEqual([
      "type",
      "data",
      "mimeType",
    ]);
    expect(resolved.uploadedImages).toEqual([
      {
        id: "upload_1",
        fileName: "photo.png",
        mimeType: "image/png",
        size: rawBytes.byteLength,
        path: imagePath,
      },
    ]);
    expect(resolved.clientUploadedImages).toEqual(resolved.uploadedImages);
  });

  it("keeps only the client's uploaded images in clientUploadedImages when inline images are saved too", async () => {
    const home = await makeHome();
    const rawBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const imagePath = join(home, "uploads", "upload_1", "photo.png");
    await writeFile(imagePath, rawBytes);

    const resolved = await resolveAgentPrompt({
      paseoHome: home,
      text: "Two images",
      images: [{ data: rawBytes.toString("base64"), mimeType: "image/png" }],
      attachments: [
        {
          type: "uploaded_file",
          id: "upload_1",
          fileName: "photo.png",
          mimeType: "image/png",
          size: rawBytes.byteLength,
          path: imagePath,
          role: "image",
        },
      ],
    });

    expect(resolved.uploadedImages).toHaveLength(2);
    expect(resolved.clientUploadedImages.map((image) => image.id)).toEqual(["upload_1"]);
  });

  it("rejects an uploaded file that is no longer stored", async () => {
    const home = await makeHome();
    const id = "upload_00000000-0000-4000-8000-000000000000";

    await expect(
      resolveAgentPrompt({
        paseoHome: home,
        text: "Read this",
        attachments: [
          {
            type: "uploaded_file",
            id,
            fileName: "notes.txt",
            mimeType: "text/plain",
            size: 5,
            path: join(home, "uploads", id, "notes.txt"),
          },
        ],
      }),
    ).rejects.toThrow("Uploaded file not found: notes.txt");
  });

  it.runIf(process.platform !== "win32" && process.getuid?.() !== 0)(
    "passes on an uploaded file that cannot be checked",
    async () => {
      const home = await makeHome();
      const id = "upload_00000000-0000-4000-8000-000000000000";
      const unchecked = {
        type: "uploaded_file" as const,
        id,
        fileName: "notes.txt",
        mimeType: "text/plain",
        size: 5,
        path: join(home, "uploads", id, "notes.txt"),
      };
      await chmod(join(home, "uploads"), 0o000);

      const resolved = await resolveAgentPrompt({
        paseoHome: home,
        text: "Read this",
        attachments: [unchecked],
      }).finally(() => chmod(join(home, "uploads"), 0o700));

      expect(resolved.prompt).toEqual([{ type: "text", text: "Read this" }, unchecked]);
    },
  );

  it("passes on an uploaded file with a path that this daemon did not make", async () => {
    const home = await makeHome();
    const elsewhere = {
      type: "uploaded_file" as const,
      id: "upload_00000000-0000-4000-8000-000000000000",
      fileName: "notes.txt",
      mimeType: "text/plain",
      size: 5,
      path: join(home, "elsewhere", "notes.txt"),
    };

    const resolved = await resolveAgentPrompt({
      paseoHome: home,
      text: "Read this",
      attachments: [elsewhere],
    });

    expect(resolved.prompt).toEqual([{ type: "text", text: "Read this" }, elsewhere]);
  });

  it("saves inline images as uploaded files so history can show them", async () => {
    const home = await makeHome();
    const rawBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const resolved = await resolveAgentPrompt({
      paseoHome: home,
      text: "What is in this image?",
      images: [{ data: rawBytes.toString("base64"), mimeType: "image/png" }],
    });

    expect(resolved.prompt).toEqual([
      { type: "text", text: "What is in this image?" },
      { type: "image", data: rawBytes.toString("base64"), mimeType: "image/png" },
    ]);
    expect(resolved.uploadedImages).toHaveLength(1);
    expect(resolved.clientUploadedImages).toEqual([]);
    const [saved] = resolved.uploadedImages;
    expect(saved?.path.startsWith(join(home, "uploads"))).toBe(true);
    expect(await readFile(saved!.path)).toEqual(rawBytes);
    expect(resolved.attachments).toEqual([
      {
        type: "uploaded_file",
        role: "image",
        id: saved!.id,
        fileName: saved!.fileName,
        mimeType: "image/png",
        size: rawBytes.byteLength,
        path: saved!.path,
      },
    ]);
  });

  it("supports image-only prompts with empty text", async () => {
    const home = await makeHome();
    const rawBytes = Buffer.from("jpeg-bytes");
    const imagePath = join(home, "uploads", "upload_1", "only.jpg");
    await writeFile(imagePath, rawBytes);

    const resolved = await resolveAgentPrompt({
      paseoHome: home,
      text: "   ",
      attachments: [
        {
          type: "uploaded_file",
          id: "upload_1",
          fileName: "only.jpg",
          mimeType: "image/jpeg",
          size: rawBytes.byteLength,
          path: imagePath,
          role: "image",
        },
      ],
    });

    expect(resolved.prompt).toEqual([
      {
        type: "image",
        data: rawBytes.toString("base64"),
        mimeType: "image/jpeg",
      },
    ]);
    expect(resolved.uploadedImages).toEqual([
      {
        id: "upload_1",
        fileName: "only.jpg",
        mimeType: "image/jpeg",
        size: rawBytes.byteLength,
        path: imagePath,
      },
    ]);
  });

  it("rejects path traversal, outside paths, prefix-collision paths, symlinks escaping uploads/, and directories", async () => {
    const home = await makeHome();
    const secretPath = join(home, "local-credential");
    await writeFile(secretPath, "super-secret-token");

    const siblingDir = join(home, "uploads-evil");
    await mkdir(siblingDir, { recursive: true });
    const siblingPath = join(siblingDir, "leak.png");
    await writeFile(siblingPath, "evil");

    const symlinkPath = join(home, "uploads", "upload_1", "escape.png");
    await symlink(secretPath, symlinkPath);

    const baseImage = {
      type: "uploaded_file" as const,
      id: "upload_1",
      fileName: "bad.png",
      mimeType: "image/png",
      size: 16,
      role: "image" as const,
    };

    // 1. ../ traversal out of uploads/
    await expect(
      resolveAgentPrompt({
        paseoHome: home,
        text: "leak",
        attachments: [{ ...baseImage, path: join(home, "uploads", "..", "local-credential") }],
      }),
    ).rejects.toThrow(/outside/i);

    // 2. Direct path outside uploads/
    await expect(
      resolveAgentPrompt({
        paseoHome: home,
        text: "leak",
        attachments: [{ ...baseImage, path: secretPath }],
      }),
    ).rejects.toThrow(/outside/i);

    // 3. Sibling prefix-collision directory (uploads-evil)
    await expect(
      resolveAgentPrompt({
        paseoHome: home,
        text: "leak",
        attachments: [{ ...baseImage, path: siblingPath }],
      }),
    ).rejects.toThrow(/outside/i);

    // 4. Symlink inside uploads/ pointing outside uploads/
    await expect(
      resolveAgentPrompt({
        paseoHome: home,
        text: "leak",
        attachments: [{ ...baseImage, path: symlinkPath }],
      }),
    ).rejects.toThrow(/outside/i);

    // 5. Directory instead of file
    await expect(
      resolveAgentPrompt({
        paseoHome: home,
        text: "dir",
        attachments: [{ ...baseImage, path: join(home, "uploads", "upload_1") }],
      }),
    ).rejects.toThrow(/not a file|regular file/i);
  });

  it("clamps oversized uploaded PNG screenshots under 2000px and corrects mismatched MIME types", async () => {
    const home = await makeHome();
    const raster = new photon.PhotonImage(new Uint8Array(2600 * 1300 * 4).fill(0x80), 2600, 1300);
    let pngBytes: Uint8Array;
    try {
      pngBytes = raster.get_bytes();
    } finally {
      raster.free();
    }
    const imagePath = join(home, "uploads", "upload_1", "retina.jpg");
    await writeFile(imagePath, pngBytes);

    const resolved = await resolveAgentPrompt({
      paseoHome: home,
      text: "Check this screenshot",
      attachments: [
        {
          type: "uploaded_file",
          id: "upload_1",
          fileName: "retina.jpg",
          mimeType: "image/jpeg",
          size: pngBytes.byteLength,
          path: imagePath,
          role: "image",
        },
      ],
    });

    if (!Array.isArray(resolved.prompt)) throw new Error("Expected image prompt blocks");
    const imageBlock = resolved.prompt.find((block) => block.type === "image");
    if (!imageBlock || imageBlock.type !== "image") throw new Error("Expected an image block");
    expect(imageBlock.mimeType).toBe("image/png");
    expect(readImageDimensions(Buffer.from(imageBlock.data, "base64"))).toEqual({
      width: MAX_IMAGE_DIMENSION,
      height: 1000,
    });
    expect(resolved.uploadedImages[0]?.mimeType).toBe("image/png");
  });

  it("keeps the stored file MIME type on uploadedImages when provider clamping re-encodes PNG to JPEG", async () => {
    const home = await makeHome();
    const width = 2000;
    const height = 2000;
    const pixels = new Uint8Array(width * height * 4);
    let seed = 0x12345678;
    for (let i = 0; i < pixels.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels[i] = seed & 0xff;
      pixels[i + 1] = (seed >>> 8) & 0xff;
      pixels[i + 2] = (seed >>> 16) & 0xff;
      pixels[i + 3] = 255;
    }
    const raster = new photon.PhotonImage(pixels, width, height);
    let pngBytes: Uint8Array;
    try {
      pngBytes = raster.get_bytes();
    } finally {
      raster.free();
    }
    const imagePath = join(home, "uploads", "upload_1", "noisy.png");
    await writeFile(imagePath, pngBytes);

    const resolved = await resolveAgentPrompt({
      paseoHome: home,
      text: "Check this noisy screenshot",
      attachments: [
        {
          type: "uploaded_file",
          id: "upload_1",
          fileName: "noisy.png",
          mimeType: "image/png",
          size: pngBytes.byteLength,
          path: imagePath,
          role: "image",
        },
      ],
    });

    if (!Array.isArray(resolved.prompt)) throw new Error("Expected image prompt blocks");
    const imageBlock = resolved.prompt.find((block) => block.type === "image");
    if (!imageBlock || imageBlock.type !== "image") throw new Error("Expected an image block");
    expect(imageBlock.mimeType).toBe("image/jpeg");
    expect(resolved.uploadedImages[0]?.mimeType).toBe("image/png");
  });
});

describe("resolveAgentPrompt sent files", () => {
  const home = join(tmpdir(), `paseo-sent-files-${randomUUID()}`);
  const uploads = join(home, "uploads");
  const reportId = "upload_11111111-1111-4111-8111-111111111111";
  const otherId = "upload_22222222-2222-4222-8222-222222222222";
  const report = {
    type: "uploaded_file" as const,
    id: reportId,
    fileName: "report.pdf",
    mimeType: "application/pdf",
    size: 512,
    path: join(uploads, reportId, "report.pdf"),
  };
  const workspaceFile = (path: string, lines = "") => ({
    type: "text" as const,
    mimeType: "text/plain" as const,
    title: path.split("/").pop(),
    text: `Workspace file: ${path}${lines}`,
  });

  beforeAll(async () => {
    const folder = join(uploads, reportId);
    await mkdir(folder, { recursive: true });
    for (const name of ["report.pdf", "other.pdf", "..\\secret"]) {
      await writeFile(join(folder, name), "");
    }
  });

  afterAll(() => rm(home, { recursive: true, force: true }));

  it("names uploads and workspace files, and no other text attachment", async () => {
    const attachments = [
      workspaceFile("src/app.ts"),
      report,
      workspaceFile("src/app.ts", "\nLines: 12-24"),
      { ...workspaceFile("src/app.ts"), title: "Browser element" },
      { type: "text" as const, mimeType: "text/plain" as const, text: "notes" },
    ];
    const resolved = await resolveAgentPrompt({ paseoHome: home, text: "Read these", attachments });

    expect(resolved.sentFiles).toEqual({
      files: [report],
      workspaceFiles: [{ path: "src/app.ts" }, { path: "src/app.ts", startLine: 12, endLine: 24 }],
    });
    expect(resolved.prompt).toEqual([{ type: "text", text: "Read these" }, ...attachments]);
  });

  it("names nothing for a message without files", async () => {
    const resolved = await resolveAgentPrompt({ paseoHome: home, text: "Hello" });
    expect(resolved.sentFiles).toBeUndefined();
    expect(resolved.prompt).toBe("Hello");
  });

  it.each([
    ["a path outside the uploads", { path: join(home, "local-credential") }],
    ["a path that climbs out", { path: `${uploads}/${reportId}/../../report.pdf` }],
    ["a path that climbs back in", { path: `${uploads}/${otherId}/../${reportId}/report.pdf` }],
    ["another upload's path", { path: join(uploads, otherId, "report.pdf") }],
    ["another file's path", { path: join(uploads, reportId, "other.pdf") }],
    ["a deeper path", { path: join(uploads, reportId, "deep", "report.pdf") }],
    ["an alias of the home", { path: join(tmpdir(), "alias", "uploads", reportId, "report.pdf") }],
    ["an id that climbs out", { id: "..", path: join(home, "report.pdf") }],
    ["an id of no upload", { id: "other", path: join(uploads, "other", "report.pdf") }],
    ["an id of another form", { id: "upload_1", path: join(uploads, "upload_1", "report.pdf") }],
    [
      "a name that climbs out",
      { fileName: "../../secret", path: join(uploads, reportId, "../../secret") },
    ],
    ["a parent name", { fileName: "..", path: join(uploads, reportId, "..") }],
    [
      "a Windows name that climbs out",
      { fileName: "..\\secret", path: join(uploads, reportId, "..\\secret") },
    ],
  ])("leaves out %s and still gives it to the provider", async (_case, change) => {
    const attachment = { ...report, ...change };
    const resolved = await resolveAgentPrompt({
      paseoHome: home,
      text: "Read this",
      attachments: [attachment, report],
    });

    expect(resolved.sentFiles).toEqual({ files: [report] });
    expect(resolved.prompt).toEqual([{ type: "text", text: "Read this" }, attachment, report]);
  });

  it("leaves out line numbers a row cannot carry", async () => {
    const resolved = await resolveAgentPrompt({
      text: "Read these",
      attachments: [
        workspaceFile("src/a.ts", "\nLines: 0-4"),
        workspaceFile("src/b.ts", "\nLines: 9-4"),
        workspaceFile("src/c.ts", "\nLines: 1-99999999999999999999"),
        workspaceFile("src/d.ts", "\nLines: 4-4"),
      ],
    });
    expect(resolved.sentFiles).toEqual({
      workspaceFiles: [{ path: "src/d.ts", startLine: 4, endLine: 4 }],
    });
  });

  it("keeps at most 100 files of up to 4096 path characters and warns once", async () => {
    const lines: string[] = [];
    const logger = pino({ level: "warn" }, { write: (line: string) => lines.push(line) });
    const longest = "a".repeat(4096);
    const many = Array.from({ length: 100 }, (_, index) => workspaceFile(`src/${index}.ts`));

    const resolved = await resolveAgentPrompt({
      text: "Read these",
      attachments: [workspaceFile(`${longest}a`), workspaceFile(longest), ...many],
      logger,
    });

    expect(resolved.sentFiles?.workspaceFiles?.map((file) => file.path)).toEqual([
      longest,
      ...many.slice(0, 99).map((_, index) => `src/${index}.ts`),
    ]);
    expect(resolved.prompt).toHaveLength(103);
    expect(lines.map((line) => JSON.parse(line))).toMatchObject([{ level: 40, leftOut: 2 }]);
  });

  it("keeps at most 128 KiB of paths and file names and warns once", async () => {
    const lines: string[] = [];
    const logger = pino({ level: "warn" }, { write: (line: string) => lines.push(line) });
    const reportLength = report.path.length + report.fileName.length;
    const longPaths = Array.from({ length: 31 }, (_, index) =>
      String(index).padStart(2, "0").padEnd(4096, "a"),
    );
    const lastThatFits = "b".repeat(4096 - reportLength);

    const resolved = await resolveAgentPrompt({
      paseoHome: home,
      text: "Read these",
      attachments: [
        report,
        ...longPaths.map((path) => workspaceFile(path)),
        workspaceFile(`${lastThatFits}b`),
        workspaceFile(lastThatFits),
        workspaceFile("c"),
      ],
      logger,
    });

    expect(resolved.sentFiles).toEqual({
      files: [report],
      workspaceFiles: [...longPaths, lastThatFits].map((path) => ({ path })),
    });
    expect(resolved.prompt).toHaveLength(36);
    expect(lines.map((line) => JSON.parse(line))).toMatchObject([{ level: 40, leftOut: 2 }]);
  });

  it("leaves out an upload whose MIME type is over 255 characters and warns once", async () => {
    const lines: string[] = [];
    const logger = pino({ level: "warn" }, { write: (line: string) => lines.push(line) });
    const longestType = { ...report, mimeType: `text/${"x".repeat(250)}` };
    const overLongType = { ...report, mimeType: `text/${"x".repeat(251)}` };

    const resolved = await resolveAgentPrompt({
      paseoHome: home,
      text: "Read these",
      attachments: [overLongType, longestType],
      logger,
    });

    expect(resolved.sentFiles).toEqual({ files: [longestType] });
    expect(resolved.prompt).toEqual([
      { type: "text", text: "Read these" },
      overLongType,
      longestType,
    ]);
    expect(lines.map((line) => JSON.parse(line))).toMatchObject([{ level: 40, leftOut: 1 }]);
  });
});
