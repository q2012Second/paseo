import { describe, expect, it } from "vitest";
import type { AgentAttachment } from "@getpaseo/protocol/messages";
import { resolveInlinePathDestination } from "@/assistant-file-links/path-open";
import { resolveFilePreviewReadTarget } from "@/file-explorer/preview-target";
import { resolveWorktreeDiffFilePaths, resolveWorktreeScope } from "@/workspace/file-open";
import { getSentFile } from "./sent-file";
import type { WorkspaceFileSelection } from "./types";
import {
  createWorkspaceFileAttachment,
  workspaceFileAttachmentToAgentAttachment,
} from "./workspace-file";

type UploadedFile = Extract<AgentAttachment, { type: "uploaded_file" }>;
type TextAttachment = Extract<AgentAttachment, { type: "text" }>;

const ROOT = "/repo/app";
const UPLOAD_ID = "upload_3f2b8c1e-5a4d-4c6f-9e7a-0b1c2d3e4f50";
const UPLOAD_PATH = `/home/dev/.paseo/uploads/${UPLOAD_ID}/Q3 budget.xlsx`;
const FILE_NAMES = [
  "Звіт за квартал.docx",
  "100% done.md",
  "notes #2.md",
  "budget (final) v2.xlsx",
];

function upload(overrides: Partial<UploadedFile> = {}): UploadedFile {
  return {
    type: "uploaded_file",
    id: UPLOAD_ID,
    fileName: "Q3 budget.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: 10,
    path: UPLOAD_PATH,
    ...overrides,
  };
}

/** A workspace file as the app sends it. */
function sentFile(path: string, selection?: WorkspaceFileSelection): TextAttachment {
  return workspaceFileAttachmentToAgentAttachment(
    createWorkspaceFileAttachment({ path, selection }),
  );
}

/** A workspace file as any other sender can write it. */
function forgedFile(path: string, title = path.split("/").pop()): TextAttachment {
  return { type: "text", mimeType: "text/plain", title, text: `Workspace file: ${path}` };
}

/** A file attached from Changes, in a chat whose folder is `packages/app` of the repository. */
function changedFile(repoRoot: string, diffPath: string): TextAttachment {
  const scope = resolveWorktreeScope({
    cwd: `${repoRoot}/packages/app`,
    checkoutStatus: { isGit: true, repoRoot, worktreeRelativeCwd: "packages/app" },
  });
  return sentFile(resolveWorktreeDiffFilePaths({ diffPath, ...scope }).workspaceTarget);
}

describe("a sent upload", () => {
  it("opens the file the host stored for it, wherever the host keeps its uploads", () => {
    expect(getSentFile(upload(), ROOT)).toEqual({ path: UPLOAD_PATH });
    const elsewhere = `/srv/data/uploads/${UPLOAD_ID}/Q3 budget.xlsx`;
    expect(getSentFile(upload({ path: elsewhere }), ROOT)).toEqual({ path: elsewhere });
  });

  it("opens in a chat that has no workspace folder", () => {
    expect(getSentFile(upload(), "")).toEqual({ path: UPLOAD_PATH });
  });

  it("opens from a Windows host", () => {
    const path = `C:\\Users\\dev\\.paseo\\uploads\\${UPLOAD_ID}\\Q3 budget.xlsx`;
    expect(getSentFile(upload({ path }), "C:\\repo")).toEqual({ path });
  });

  it.each([`${UPLOAD_ID}_2`, "upload_req-1", "upload_req.1"])(
    "opens under the id %s of an older host",
    (id) => {
      const path = `/home/dev/.paseo/uploads/${id}/Q3 budget.xlsx`;
      expect(getSentFile(upload({ id, path }), ROOT)).toEqual({ path });
    },
  );

  it.each(FILE_NAMES)("opens %s under exactly that name", (fileName) => {
    const path = `/home/dev/.paseo/uploads/${UPLOAD_ID}/${fileName}`;
    expect(getSentFile(upload({ fileName, path }), ROOT)).toEqual({ path });
  });

  it.each([
    ["another file", { path: "/etc/passwd" }],
    ["another file with the same name", { path: "/etc/Q3 budget.xlsx" }],
    ["a file called something else", { fileName: "holiday.jpg" }],
    ["another upload's file", { path: UPLOAD_PATH.replace("3f2b8c1e", "00000000") }],
    ["a folder that is not the uploads", { path: UPLOAD_PATH.replace("/uploads/", "/agents/") }],
    ["a folder inside the upload", { path: UPLOAD_PATH.replace("Q3", "nested/Q3") }],
    ["a path that climbs", { path: `/home/dev/x/../uploads/${UPLOAD_ID}/Q3 budget.xlsx` }],
    ["a name that climbs", { fileName: "..", path: `/home/uploads/${UPLOAD_ID}/..` }],
    ["a relative path", { path: `uploads/${UPLOAD_ID}/Q3 budget.xlsx` }],
    ["a home path", { path: `~/.paseo/uploads/${UPLOAD_ID}/Q3 budget.xlsx` }],
    ["a network share", { path: `\\\\server\\uploads\\${UPLOAD_ID}\\Q3 budget.xlsx` }],
    ["a network share with /", { path: `//server/uploads/${UPLOAD_ID}/Q3 budget.xlsx` }],
    [
      "a name with a space at the end",
      { fileName: "a.txt ", path: `/uploads/${UPLOAD_ID}/a.txt ` },
    ],
    ["a path with a space at the start", { path: ` ${UPLOAD_PATH}` }],
    ["no path, as before the upload ends", { path: "" }],
    ["an id no host gives", { id: "secrets", path: "/srv/uploads/secrets/Q3 budget.xlsx" }],
  ] satisfies [string, Partial<UploadedFile>][])("does not open %s", (_, overrides) => {
    expect(getSentFile(upload(overrides), ROOT)).toBeNull();
  });
});

describe("a sent workspace file", () => {
  it("opens the file in the chat's folder, at the lines that were sent", () => {
    expect(getSentFile(sentFile("src/app.ts"), ROOT)).toEqual({ path: "src/app.ts" });
    const lines = sentFile("src/app.ts", { kind: "line_range", startLine: 12, endLine: 24 });
    expect(getSentFile(lines, ROOT)).toEqual({ path: "src/app.ts", lineStart: 12, lineEnd: 24 });
  });

  it("opens a file outside the chat's folder that was attached from Changes", () => {
    const root = "/repo/packages/app";
    expect(getSentFile(changedFile("/repo", "packages/other/outside.ts"), root)).toEqual({
      path: "/repo/packages/other/outside.ts",
    });
    expect(getSentFile(changedFile("/repo", "packages/app/src/app.ts"), root)).toEqual({
      path: "src/app.ts",
    });
  });

  it.each(["C:/repo", "C:\\repo"])("opens a file from Changes in %s", (repoRoot) => {
    const root = "C:\\repo\\packages\\app";
    expect(getSentFile(changedFile(repoRoot, "README.md"), root)).toEqual({
      path: "C:/repo/README.md",
    });
    expect(getSentFile(changedFile(repoRoot, "packages/app/src/app.ts"), root)).toEqual({
      path: "src/app.ts",
    });
  });

  it.each([
    ["src/app.ts", ROOT],
    ["/repo/app/src/app.ts", ROOT],
    ["/repo/other/app.ts", ROOT],
    ["c:/repo/app/src/app.ts", "C:\\repo\\app"],
    ["D:/other/app.ts", "C:\\repo\\app"],
  ])("opens %s in the tab that a chat link to it opens", async (path, workspaceRoot) => {
    const link = await resolveInlinePathDestination({
      target: { raw: path, path },
      workspaceRoot,
      client: null,
    });
    expect({ kind: "file", location: getSentFile(sentFile(path), workspaceRoot) }).toEqual(link);
  });

  it.each(FILE_NAMES)("opens %s under exactly that name", (name) => {
    expect(getSentFile(sentFile(`docs/${name}`), ROOT)).toEqual({ path: `docs/${name}` });
    expect(getSentFile(sentFile(`/srv/${name}`), ROOT)).toEqual({ path: `/srv/${name}` });
  });

  it.each([
    ["a relative path that leaves the folder", "../secrets/key.pem"],
    ["a relative path that leaves and comes back", "src/../../app/src/app.ts"],
    ["a Windows path that leaves the folder", "..\\secrets\\key.pem"],
    ["an absolute path that climbs", "/repo/app/../secrets/key.pem"],
    ["a path that climbs inside the folder", "src/../app.ts"],
    ["a network share", "//server/share/x.txt"],
    ["the folder itself", "/repo/app"],
    ["the root of the host", "/"],
    ["a folder", "src/"],
    ["a folder outside the chat's folder", "/srv/data/"],
    ["a folder under the name of a dot", "src/."],
    ["a name that would open as another path", "docs\\plan.docx"],
    ["a Windows path on another kind of host", "C:/repo/README.md"],
    ["a drive letter in the chat's folder", "./C:/Users/a/x.txt"],
    ["a drive letter below the chat's folder", "/repo/app/C:/Users/a/x.txt"],
    ["a drive letter with no folder", "C:x.txt"],
    ["a space before an absolute path", " /etc/passwd"],
    ["a space in the chat's folder", "./ /etc/passwd"],
    ["a space below the chat's folder", "/repo/app/ /etc/passwd"],
    ["a space at the end", "/srv/x.txt "],
  ])("does not open %s", (_, path) => {
    expect(getSentFile(forgedFile(path), ROOT)).toBeNull();
  });

  it.each(["./C:/Users/a/x.txt", "C:x.txt", "C:/repo/../x.txt", "C:\\repo\\..\\x.txt", "C:\\x\\"])(
    "does not open %s on a Windows host",
    (path) => {
      expect(getSentFile(forgedFile(path), "C:\\repo\\app")).toBeNull();
    },
  );

  it.each(["~", "~/x.txt", " ~/x.txt", "./~", "./~/x.txt", ".//~/x.txt", "/repo/app/~/x.txt"])(
    "does not open %s, which the file tab would read from the home folder",
    (path) => {
      expect(getSentFile(forgedFile(path), ROOT)).toBeNull();
    },
  );

  it.each([
    ["~$budget.xlsx", { cwd: ROOT, path: "~$budget.xlsx" }],
    ["src/~/x.txt", { cwd: ROOT, path: "src/~/x.txt" }],
    ["/srv/~/x.txt", { cwd: "/", path: "/srv/~/x.txt" }],
  ])("reads %s from its own place, not from the home folder", (path, target) => {
    const file = getSentFile(sentFile(path), ROOT);
    expect(resolveFilePreviewReadTarget({ path: file?.path ?? "", workspaceRoot: ROOT })).toEqual(
      target,
    );
  });

  it("opens in a chat whose folder is the root of the host, but not from a network share", () => {
    expect(getSentFile(sentFile("/srv/x.txt"), "/")).toEqual({ path: "srv/x.txt" });
    expect(getSentFile(forgedFile("//server/share/x.txt"), "/")).toBeNull();
  });

  it("does not open a file under another file's name", () => {
    expect(getSentFile(forgedFile("src/app.ts", "README.md"), ROOT)).toBeNull();
    expect(getSentFile(forgedFile("/etc/passwd", "README.md"), ROOT)).toBeNull();
  });

  it("does not open in a chat that has no workspace folder", () => {
    expect(getSentFile(sentFile("src/app.ts"), "")).toBeNull();
    expect(getSentFile(sentFile("/repo/app/src/app.ts"), "")).toBeNull();
  });
});

describe("a sent attachment that is no file", () => {
  const text = "Workspace file: src/app.ts";
  const base = { type: "text", mimeType: "text/plain", title: "app.ts", text } as const;

  it.each([
    ["chat history", { ...base, contextKind: "chat_history" }],
    ["a browser element", { ...base, title: "Browser element · div" }],
    ["other text", { ...base, text: "hello" }],
    [
      "a pull request",
      {
        type: "github_pr",
        mimeType: "application/github-pr",
        number: 1,
        title: "app.ts",
        url: "https://example.test/1",
      },
    ],
  ] satisfies [string, AgentAttachment][])("does not open %s", (_, attachment) => {
    expect(getSentFile(attachment, ROOT)).toBeNull();
  });
});
