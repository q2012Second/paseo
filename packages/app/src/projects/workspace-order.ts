import { orderWorkspaceIds } from "@getpaseo/protocol/workspace-order";
import type { WorkspaceStructureProject } from "@/projects/workspace-structure";

export type WorkspaceOrderProject = Pick<WorkspaceStructureProject, "hosts" | "workspaceKeys">;

export interface HostOrderWrite {
  serverId: string;
  projectId: string;
  workspaceOrder: string[];
  previousWorkspaceOrder: string[] | undefined;
}

export interface WorkspaceReorderPlan {
  deviceOrder: string[];
  previousDeviceOrder: string[];
  hostWrites: HostOrderWrite[];
}

export function applyStoredOrdering<T>(input: {
  items: T[];
  storedOrder: readonly string[];
  getKey: (item: T) => string;
}): T[] {
  if (input.items.length <= 1 || input.storedOrder.length === 0) {
    return input.items;
  }

  const itemByKey = new Map<string, T>();
  for (const item of input.items) {
    itemByKey.set(input.getKey(item), item);
  }

  const prunedOrder: string[] = [];
  const seen = new Set<string>();
  for (const key of input.storedOrder) {
    if (!itemByKey.has(key) || seen.has(key)) {
      continue;
    }
    seen.add(key);
    prunedOrder.push(key);
  }

  if (prunedOrder.length === 0) {
    return input.items;
  }

  const orderedSet = new Set(prunedOrder);
  const ordered: T[] = [];
  let orderedIndex = 0;

  for (const item of input.items) {
    const key = input.getKey(item);
    if (!orderedSet.has(key)) {
      ordered.push(item);
      continue;
    }

    const targetKey = prunedOrder[orderedIndex] ?? key;
    orderedIndex += 1;
    ordered.push(itemByKey.get(targetKey) ?? item);
  }

  return ordered;
}

/** Puts the moved ids in their new sequence. Every other id keeps its slot. */
export function moveWithinOrder(order: readonly string[], moved: readonly string[]): string[] {
  const orderIds = new Set(order);
  const sequence = moved.filter((id) => orderIds.has(id));
  const movedIds = new Set(sequence);
  const remaining = sequence.values();
  return order.map((id) => (movedIds.has(id) ? (remaining.next().value ?? id) : id));
}

/**
 * The Manual order of a project's workspaces. A host that stores an order decides the sequence of
 * its own workspaces. The device order decides the rest, and which slots belong to which host.
 */
export function composeWorkspaceKeys(
  project: WorkspaceOrderProject,
  deviceOrder: readonly string[],
): string[] {
  const inDeviceOrder = applyStoredOrdering({
    items: project.workspaceKeys,
    storedOrder: deviceOrder,
    getKey: (key) => key,
  });
  let keys = inDeviceOrder;
  for (const host of project.hosts) {
    if (!host.workspaceOrder) continue;
    const hostIds = orderWorkspaceIds({
      newestFirst: hostWorkspaceIds(project, host.serverId, project.workspaceKeys),
      storedOrder: host.workspaceOrder,
    });
    keys = moveWithinOrder(keys, toWorkspaceKeys(host.serverId, hostIds));
  }
  return keys;
}

/** What a drop has to save, or null when it changed nothing on screen. */
export function planWorkspaceReorder(input: {
  project: WorkspaceOrderProject;
  deviceOrder: readonly string[];
  droppedKeys: readonly string[];
  hostSavesOrder: (serverId: string) => boolean;
}): WorkspaceReorderPlan | null {
  const { project } = input;
  const shown = composeWorkspaceKeys(project, input.deviceOrder);
  const next = moveWithinOrder(shown, input.droppedKeys);
  if (isSameOrder(shown, next)) return null;

  const deviceKeys = new Set(input.deviceOrder);
  const previousDeviceOrder = [
    ...shown.filter((key) => !deviceKeys.has(key)),
    ...input.deviceOrder,
  ];

  const hostWrites: HostOrderWrite[] = [];
  for (const { serverId, projectId, workspaceOrder: stored } of project.hosts) {
    const shownIds = hostWorkspaceIds(project, serverId, shown);
    const nextIds = hostWorkspaceIds(project, serverId, next);
    if (isSameOrder(shownIds, nextIds)) continue;
    if (!stored && !input.hostSavesOrder(serverId)) continue;
    const storedIds = new Set(stored);
    hostWrites.push({
      serverId,
      projectId,
      // The stored list can hold archived and background ids. They keep their slots.
      workspaceOrder: stored
        ? moveWithinOrder([...shownIds.filter((id) => !storedIds.has(id)), ...stored], nextIds)
        : nextIds,
      previousWorkspaceOrder: stored,
    });
  }

  return {
    deviceOrder: moveWithinOrder(previousDeviceOrder, next),
    previousDeviceOrder,
    hostWrites,
  };
}

/** Puts back one host's workspaces, unless a newer drag changed their sequence since the plan. */
export function revertHostDeviceOrder(input: {
  plan: WorkspaceReorderPlan;
  project: WorkspaceOrderProject;
  serverId: string;
  currentOrder: string[];
}): string[] {
  const { plan, project, serverId, currentOrder } = input;
  const written = hostWorkspaceIds(project, serverId, plan.deviceOrder);
  const writtenIds = new Set(written);
  // A workspace created since the plan is not a newer drag.
  const current = hostWorkspaceIds(project, serverId, currentOrder).filter((id) =>
    writtenIds.has(id),
  );
  if (!isSameOrder(current, written)) return currentOrder;
  const previous = hostWorkspaceIds(project, serverId, plan.previousDeviceOrder);
  return moveWithinOrder(currentOrder, toWorkspaceKeys(serverId, previous));
}

export function isSameOrder(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (!left || !right) return left === right;
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function hostWorkspaceIds(
  project: WorkspaceOrderProject,
  serverId: string,
  workspaceKeys: readonly string[],
): string[] {
  const prefix = `${serverId}:`;
  // One server id can be the start of another, so the longest match owns the key.
  const longerPrefixes = project.hosts
    .map((host) => `${host.serverId}:`)
    .filter((other) => other.length > prefix.length && other.startsWith(prefix));
  return workspaceKeys
    .filter(
      (key) => key.startsWith(prefix) && !longerPrefixes.some((longer) => key.startsWith(longer)),
    )
    .map((key) => key.slice(prefix.length));
}

function toWorkspaceKeys(serverId: string, workspaceIds: readonly string[]): string[] {
  return workspaceIds.map((id) => `${serverId}:${id}`);
}
