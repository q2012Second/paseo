import { describe, expect, it } from "vitest";
import { takeLastWords } from "./live-text";

describe("live dictation text", () => {
  it("shows a short text unchanged", () => {
    expect(takeLastWords("add a test", 10)).toBe("add a test");
  });

  it("keeps the last words of a long text and cuts between words", () => {
    // The limit falls in the middle of "small", then exactly in front of it.
    expect(takeLastWords("please add a small test", 8)).toBe("test");
    expect(takeLastWords("please add a small test", 10)).toBe("small test");
  });

  it("cuts anywhere in a text without spaces", () => {
    expect(takeLastWords("これは音声入力です", 4)).toBe("入力です");
  });
});
