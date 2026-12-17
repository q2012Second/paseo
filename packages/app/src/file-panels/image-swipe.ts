import type { PaneHost } from "@/panels/panel-manifest";

/** Only the compact sheet closes an image on a swipe; a tab or the Explorer has no such gesture. */
export function imageSwipeCloses(host: PaneHost, compact: boolean): boolean {
  return host === "sheet" && compact;
}
