import type {
  SidebarAgentRowProps,
  SidebarProjectHeaderProps,
  SidebarProjectListProps,
  SidebarRowOrderProps,
  SidebarWorkspaceRowProps,
} from "@getpaseo/plugin/client/ui";
import {
  createContext,
  useContext,
  type ComponentType,
  type MutableRefObject,
  type RefAttributes,
} from "react";
import type { ScrollView, ScrollViewProps } from "react-native";
import type { GestureType } from "react-native-gesture-handler";

export interface SidebarViewRowComponents {
  WorkspaceRow: ComponentType<SidebarWorkspaceRowProps>;
  AgentRow: ComponentType<SidebarAgentRowProps>;
  ProjectHeader: ComponentType<SidebarProjectHeaderProps>;
  ProjectList: ComponentType<SidebarProjectListProps>;
  RowOrder: ComponentType<SidebarRowOrderProps>;
  ScrollView: ComponentType<ScrollViewProps & RefAttributes<ScrollView>>;
}

export interface SidebarViewKit {
  /**
   * Comes from the sidebar at render time: the plugin runtime loads this module, and an import of
   * the sidebar's list from here would load the runtime again.
   */
  rows: SidebarViewRowComponents;
  /** Closes a compact sidebar. */
  dismiss: () => void;
  parentGestureRef?: MutableRefObject<GestureType | undefined>;
}

const SidebarViewKitContext = createContext<SidebarViewKit | null>(null);

export const SidebarViewKitProvider = SidebarViewKitContext.Provider;

export function useSidebarViewKit(component: string): SidebarViewKit {
  const kit = useContext(SidebarViewKitContext);
  if (!kit) throw new Error(`${component} works only inside a plugin sidebar view`);
  return kit;
}

/** The ScrollView of the enclosing sidebar view, or null in any other surface. */
export function useSidebarViewScroll(): SidebarViewRowComponents["ScrollView"] | null {
  return useContext(SidebarViewKitContext)?.rows.ScrollView ?? null;
}

export function SidebarWorkspaceRow(props: SidebarWorkspaceRowProps) {
  const { WorkspaceRow } = useSidebarViewKit("SidebarWorkspaceRow").rows;
  return <WorkspaceRow {...props} />;
}

export function SidebarAgentRow(props: SidebarAgentRowProps) {
  const { AgentRow } = useSidebarViewKit("SidebarAgentRow").rows;
  return <AgentRow {...props} />;
}

export function SidebarProjectHeader(props: SidebarProjectHeaderProps) {
  const { ProjectHeader } = useSidebarViewKit("SidebarProjectHeader").rows;
  return <ProjectHeader {...props} />;
}

export function SidebarProjectList(props: SidebarProjectListProps) {
  const { ProjectList } = useSidebarViewKit("SidebarProjectList").rows;
  return <ProjectList {...props} />;
}

export function SidebarRowOrder(props: SidebarRowOrderProps) {
  const { RowOrder } = useSidebarViewKit("SidebarRowOrder").rows;
  return <RowOrder {...props} />;
}
