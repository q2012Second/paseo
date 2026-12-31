import { describe, expect, it } from "vitest";
import { readFileName } from "./named-files";

describe("readFileName", () => {
  it.each([
    "budget.xlsx",
    "Q3 budget.xlsx",
    "Звіт за грудень.docx",
    "archive.tar.gz",
    "track.mp3",
    "export.madeup",
    ".env",
    ".dockerignore",
    ".eslintrc.json",
    "src/main.ts",
    "./scripts/run",
    "docs/Q3 budget.xlsx",
    "src/app/[id].tsx",
    "C# notes.md",
    "a..b.md",
  ])("reads %s as a name", (text) => {
    expect(readFileName(text)).toEqual({ name: text });
  });

  it.each([
    ["main.py:12", { name: "main.py", lineStart: 12 }],
    ["main.py:12:3", { name: "main.py", lineStart: 12 }],
    ["src/main.py:12-14", { name: "src/main.py", lineStart: 12, lineEnd: 14 }],
    ["src/main.py(10,2)", { name: "src/main.py", lineStart: 10 }],
    ["src/main.py#L10-L20", { name: "src/main.py", lineStart: 10, lineEnd: 20 }],
    ["docs/guide.md#install", { name: "docs/guide.md" }],
    ["src\\main.py:12", { name: "src/main.py", lineStart: 12 }],
    [" src/main.py ", { name: "src/main.py" }],
  ])("reads the line marker of %s", (text, expected) => {
    expect(readFileName(text)).toEqual(expected);
  });

  it.each([
    "",
    " ",
    "1.2",
    "v1.2.3",
    "10.0.0.1",
    "v1.2.3-beta",
    "README",
    "npm run build",
    "items.map()",
    ".map()",
    "...",
    "https://example.com/a.md",
    "http://localhost:3000/a.md",
    "mailto:me@example.com",
    "/tmp/a.md",
    "C:\\repo\\a.md",
    "~/a.md",
    "file:///tmp/a.md",
    "../a.md",
    "src/../a.md",
    "docs/",
    "src/**/*.ts",
    "*.md",
    "src/index.ts?raw",
    "Array<string>/a.ts",
    "cat a.md | wc",
    "src/index.ts#L0",
    "a.md\0",
    `${"a".repeat(1_024)}.md`,
  ])("does not read %j as a name", (text) => {
    expect(readFileName(text)).toBeNull();
  });
});
