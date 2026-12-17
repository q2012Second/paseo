import { describe, expect, it } from "vitest";
import type { WebLinkOpenLocation } from "@/hooks/use-settings/storage";
import { resolveWebLinkTarget, type WebLinkTarget } from "./web-link";

describe("resolveWebLinkTarget", () => {
  const LOCAL = "http://localhost:3000/report";
  const PUBLIC = "https://example.com/report";

  it.each<[WebLinkOpenLocation, string, boolean, WebLinkTarget]>([
    ["browser", LOCAL, false, "browser"],
    ["browser", PUBLIC, false, "browser"],
    ["browser", LOCAL, true, "paseo"],
    ["browser", PUBLIC, true, "paseo"],
    ["paseo-local", LOCAL, false, "paseo"],
    ["paseo-local", PUBLIC, false, "browser"],
    ["paseo-local", LOCAL, true, "browser"],
    ["paseo-local", PUBLIC, true, "paseo"],
    ["paseo", LOCAL, false, "paseo"],
    ["paseo", PUBLIC, false, "paseo"],
    ["paseo", LOCAL, true, "browser"],
    ["paseo", PUBLIC, true, "browser"],
  ])("%s, %s, invert %s opens in %s", (setting, url, invert, expected) => {
    expect(resolveWebLinkTarget({ setting, url, invert })).toBe(expected);
  });
});
