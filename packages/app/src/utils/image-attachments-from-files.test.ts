import { describe, expect, it } from "vitest";
import { isRasterImageFile } from "@/attachments/file-types";
import { collectImageFiles } from "./image-attachments-from-files";

describe("collectImageFiles", () => {
  it("returns only raster image files", () => {
    const imagePng = new File([new Uint8Array([0, 1, 2, 3])], "paste.png", {
      type: "image/png",
    });
    const textFile = new File(["not image"], "notes.txt", {
      type: "text/plain",
    });

    expect(collectImageFiles([textFile, imagePng])).toEqual([
      { file: imagePng, mimeType: "image/png" },
    ]);
  });

  it("splits pasted files so each is an image or another file, never neither", () => {
    const untypedPng = new File([new Uint8Array([0, 1, 2, 3])], "screenshot.png", { type: "" });
    const untypedNotes = new File(["notes"], "notes", { type: "" });
    const files = [untypedPng, untypedNotes];

    const images = collectImageFiles(files).map(({ file }) => file);
    const others = files.filter((file) => !isRasterImageFile(file));

    expect(images).toEqual([untypedPng]);
    expect(others).toEqual([untypedNotes]);
  });

  it("ignores SVG files", () => {
    const svgFile = new File(["<svg />"], "logo.svg", {
      type: "image/svg+xml",
    });

    expect(collectImageFiles([svgFile])).toEqual([]);
  });
});
