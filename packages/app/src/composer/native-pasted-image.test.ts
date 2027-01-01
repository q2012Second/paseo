import { describe, expect, it } from "vitest";
import { pickedImageFromNativePaste, UnsupportedPastedImageError } from "./native-pasted-image";

describe("pickedImageFromNativePaste", () => {
  it.each([
    { fileName: "clipboard.jpg", type: "image/jpg", mimeType: "image/jpeg" },
    { fileName: "animation.gif", type: "image/gif", mimeType: "image/gif" },
  ])("keeps the pasted file of $fileName", async ({ fileName, type, mimeType }) => {
    const uri = `file:///cache/${fileName}`;
    const image = pickedImageFromNativePaste({ fileName, fileSize: 128, type, uri });

    expect(image.fileName).toBe(fileName);
    await expect(image.read()).resolves.toEqual({
      source: { kind: "file_uri", uri },
      mimeType,
      fileName,
    });
  });

  it("rejects non-image content instead of swallowing it as an attachment", async () => {
    const image = pickedImageFromNativePaste({
      fileName: "notes.txt",
      fileSize: 12,
      type: "text/plain",
      uri: "file:///cache/notes.txt",
    });

    await expect(image.read()).rejects.toThrow(UnsupportedPastedImageError);
  });
});
