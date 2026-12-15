import { describe, expect, it } from "vitest";
import {
  pickProjectHeaderNameClaim,
  projectHeaderItemKey,
  withProjectHeaderClaim,
  type ProjectHeaderClaims,
} from "./model";

const first = { label: "First", onPress: () => undefined };
const second = { label: "Second", onPress: () => undefined };
const EMPTY: ProjectHeaderClaims = new Map();

describe("project header name claims", () => {
  it("keys an item by host placement, plugin and item", () => {
    const placement = { serverId: "host-a", projectId: "project-1" };
    expect(projectHeaderItemKey(placement, "plugin", "item")).not.toBe(
      projectHeaderItemKey({ ...placement, serverId: "host-b" }, "plugin", "item"),
    );
    expect(projectHeaderItemKey(placement, "plugin", "one")).not.toBe(
      projectHeaderItemKey(placement, "plugin", "two"),
    );
  });

  it("picks the first claim in item order, not the first to claim", () => {
    const claims = withProjectHeaderClaim(withProjectHeaderClaim(EMPTY, "b", second), "a", first);
    expect(pickProjectHeaderNameClaim(["a", "b"], claims)).toBe(first);
    expect(pickProjectHeaderNameClaim(["b", "a"], claims)).toBe(second);
  });

  it("gives the name back when the winner releases, and a later claim takes over", () => {
    let claims = withProjectHeaderClaim(EMPTY, "a", first);
    expect(pickProjectHeaderNameClaim(["a", "b"], claims)).toBe(first);

    claims = withProjectHeaderClaim(claims, "a", null);
    expect(pickProjectHeaderNameClaim(["a", "b"], claims)).toBeNull();

    claims = withProjectHeaderClaim(claims, "b", second);
    expect(pickProjectHeaderNameClaim(["a", "b"], claims)).toBe(second);
  });

  it("falls through to the next item when the first releases", () => {
    let claims = withProjectHeaderClaim(withProjectHeaderClaim(EMPTY, "a", first), "b", second);
    claims = withProjectHeaderClaim(claims, "a", null);
    expect(pickProjectHeaderNameClaim(["a", "b"], claims)).toBe(second);
  });

  it("ignores a claim whose item left the header", () => {
    const claims = withProjectHeaderClaim(EMPTY, "gone", first);
    expect(pickProjectHeaderNameClaim(["a"], claims)).toBeNull();
  });

  it("returns the same map when a release or claim changes nothing", () => {
    const claims = withProjectHeaderClaim(EMPTY, "a", first);
    expect(withProjectHeaderClaim(claims, "b", null)).toBe(claims);
    expect(withProjectHeaderClaim(claims, "a", first)).toBe(claims);
    expect(withProjectHeaderClaim(claims, "a", second)).not.toBe(claims);
  });
});
