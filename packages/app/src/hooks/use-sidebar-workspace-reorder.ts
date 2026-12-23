import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/contexts/toast-context";
import {
  isSameOrder,
  planWorkspaceReorder,
  revertHostDeviceOrder,
  type HostOrderWrite,
  type WorkspaceOrderProject,
  type WorkspaceReorderPlan,
} from "@/projects/workspace-order";
import { selectHostFeature } from "@/runtime/host-features";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import {
  selectProject,
  selectWorkspaceDirectoryServerIds,
  selectWorkspaceStructure,
} from "@/stores/session-store-hooks/selectors";
import { useSidebarOrderStore } from "@/stores/sidebar-order-store";

export interface HostProjectOrder {
  serverId: string;
  projectId: string;
  workspaceOrder: string[] | undefined;
}

export interface WorkspaceReorderPorts {
  getProject(projectViewKey: string): WorkspaceOrderProject | undefined;
  hostSavesOrder(serverId: string): boolean;
  getDeviceOrder(projectViewKey: string): string[];
  setDeviceOrder(projectViewKey: string, order: string[]): void;
  getHostOrder(serverId: string, projectId: string): string[] | undefined;
  /** Changes the local copy of the project only. */
  setHostOrder(order: HostProjectOrder): void;
  saveHostOrder(write: HostOrderWrite): Promise<void>;
  refreshHost(serverId: string): Promise<void>;
  reportFailure(error: unknown): void;
}

export type ReorderSidebarWorkspaces = (projectViewKey: string, droppedKeys: string[]) => void;

interface PendingSave {
  projectViewKey: string;
  project: WorkspaceOrderProject;
  plan: WorkspaceReorderPlan;
  write: HostOrderWrite;
}

/** The saves no host has answered yet, oldest first. */
const pendingSaves: PendingSave[] = [];

/** Shows the drop at once, saves it on each host it touches, and takes back what a host refuses. */
export async function reorderWorkspaces(
  ports: WorkspaceReorderPorts,
  drop: { projectViewKey: string; droppedKeys: string[] },
): Promise<void> {
  const { projectViewKey, droppedKeys } = drop;
  const project = ports.getProject(projectViewKey);
  if (!project) return;
  const plan = planWorkspaceReorder({
    project,
    deviceOrder: ports.getDeviceOrder(projectViewKey),
    droppedKeys,
    hostSavesOrder: ports.hostSavesOrder,
  });
  if (!plan) return;

  ports.setDeviceOrder(projectViewKey, plan.deviceOrder);
  for (const write of plan.hostWrites) ports.setHostOrder(write);

  await Promise.all(
    plan.hostWrites.map(async (write) => {
      const save = { projectViewKey, project, plan, write };
      pendingSaves.push(save);
      try {
        await ports.saveHostOrder(write);
        return;
      } catch (error) {
        revertHostOrder(ports, save);
        ports.reportFailure(error);
      } finally {
        pendingSaves.splice(pendingSaves.indexOf(save), 1);
      }
      await ports.refreshHost(write.serverId);
    }),
  );
}

function revertHostOrder(ports: WorkspaceReorderPorts, save: PendingSave): void {
  const { projectViewKey, project, plan, write } = save;
  const { serverId, projectId } = write;
  const revertDeviceOrder = (currentOrder: string[]) =>
    revertHostDeviceOrder({ plan, project, serverId, currentOrder });

  if (isSameOrder(ports.getHostOrder(serverId, projectId), write.workspaceOrder)) {
    ports.setHostOrder({ serverId, projectId, workspaceOrder: write.previousWorkspaceOrder });
  }
  ports.setDeviceOrder(projectViewKey, revertDeviceOrder(ports.getDeviceOrder(projectViewKey)));

  // A newer drag started from the refused order, so its own failure must go back past it.
  for (const newer of pendingSaves.slice(pendingSaves.indexOf(save) + 1)) {
    if (newer.write.serverId !== serverId || newer.write.projectId !== projectId) continue;
    if (isSameOrder(newer.write.previousWorkspaceOrder, write.workspaceOrder)) {
      newer.write.previousWorkspaceOrder = write.previousWorkspaceOrder;
    }
    newer.plan.previousDeviceOrder = revertDeviceOrder(newer.plan.previousDeviceOrder);
  }
}

type StorePorts = Omit<WorkspaceReorderPorts, "saveHostOrder" | "reportFailure">;

const storePorts: StorePorts = {
  getProject(projectViewKey) {
    const state = useSessionStore.getState();
    const serverIds = getHostRuntimeStore()
      .getHosts()
      .map((host) => host.serverId);
    return selectWorkspaceStructure(
      state,
      selectWorkspaceDirectoryServerIds(state, serverIds),
      "manual",
    ).projects.find((project) => project.viewKey === projectViewKey);
  },
  // COMPAT(projectWorkspaceOrder): added in v0.24.0, remove gate after 2027-06-23.
  hostSavesOrder: (serverId) =>
    selectHostFeature(useSessionStore.getState(), serverId, "projectWorkspaceOrder"),
  getDeviceOrder: (projectViewKey) =>
    useSidebarOrderStore.getState().getWorkspaceOrder(projectViewKey),
  setDeviceOrder: (projectViewKey, order) =>
    useSidebarOrderStore.getState().setWorkspaceOrder(projectViewKey, order),
  getHostOrder: (serverId, projectId) =>
    selectProject(useSessionStore.getState(), serverId, projectId)?.workspaceOrder,
  setHostOrder({ serverId, projectId, workspaceOrder }) {
    const state = useSessionStore.getState();
    const project = selectProject(state, serverId, projectId);
    if (project) state.upsertProject(serverId, { ...project, workspaceOrder });
  },
  async refreshHost(serverId) {
    try {
      await getHostRuntimeStore().refreshDirectories(serverId);
    } catch (error) {
      console.error("[Sidebar] refresh after a failed reorder failed", { serverId, error });
    }
  },
};

export function useSidebarWorkspaceReorder(): ReorderSidebarWorkspaces {
  const { t } = useTranslation();
  const toast = useToast();

  return useCallback(
    (projectViewKey, droppedKeys) => {
      const hostDisconnected = t("sidebar.workspace.toasts.hostDisconnected");
      void reorderWorkspaces(
        {
          ...storePorts,
          async saveHostOrder({ serverId, projectId, workspaceOrder }) {
            const client = getHostRuntimeStore().getClient(serverId);
            if (!client) throw new Error(hostDisconnected);
            await client.setProjectWorkspaceOrder(projectId, workspaceOrder);
          },
          reportFailure: (error) =>
            toast.error(error instanceof Error ? error.message : hostDisconnected),
        },
        { projectViewKey, droppedKeys },
      );
    },
    [t, toast],
  );
}
