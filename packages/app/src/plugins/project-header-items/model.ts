import type { PluginProjectHeaderNamePress } from "@getpaseo/plugin/client";

export type ProjectHeaderClaims = ReadonlyMap<string, PluginProjectHeaderNamePress>;

export interface ProjectHeaderPlacement {
  serverId: string;
  projectId: string;
}

/** One item on one placement: the same plugin item draws once per host placement of a project. */
export function projectHeaderItemKey(
  placement: ProjectHeaderPlacement,
  pluginId: string,
  itemId: string,
): string {
  return `${placement.serverId}:${placement.projectId}:${pluginId}:${itemId}`;
}

/** A null claim releases the item's claim. Returns the same map when nothing changes. */
export function withProjectHeaderClaim(
  claims: ProjectHeaderClaims,
  key: string,
  claim: PluginProjectHeaderNamePress | null,
): ProjectHeaderClaims {
  if (claim === null) {
    if (!claims.has(key)) return claims;
    const next = new Map(claims);
    next.delete(key);
    return next;
  }
  if (claims.get(key) === claim) return claims;
  return new Map(claims).set(key, claim);
}

/** The first item in header order that holds a claim wins. Claims of unmounted items never count. */
export function pickProjectHeaderNameClaim(
  itemKeys: readonly string[],
  claims: ProjectHeaderClaims,
): PluginProjectHeaderNamePress | null {
  for (const key of itemKeys) {
    const claim = claims.get(key);
    if (claim) return claim;
  }
  return null;
}
