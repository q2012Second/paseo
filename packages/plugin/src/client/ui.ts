import type {
  ComponentType,
  FunctionComponent,
  ReactNode,
  ForwardRefExoticComponent,
  RefAttributes,
  ReactElement,
  Ref,
} from "react";
import type {
  GestureResponderHandlers,
  StyleProp,
  ViewStyle,
  ScrollView as NativeScrollView,
  ScrollViewProps,
  FlatList as NativeFlatList,
  FlatListProps,
  TextInput as NativeTextInput,
  TextInputProps,
  TextProps,
} from "react-native";
import type { PluginIconProps } from "../icons.js";
import type { AgentRef, ProjectRef, WorkspaceRef } from "../refs.js";
import type { PluginIcon, PluginProviderIconProps } from "./contracts.js";

export interface ModalProps {
  title: string;
  icon?: ReactNode;
  open: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}

export interface ModalContentProps {
  children: ReactNode;
  /** Paint the full body below the header. */
  style?: StyleProp<ViewStyle>;
  /** Overrides the default 24px padding and 16px gap. Safe-area clearance stays host-owned. */
  contentContainerStyle?: StyleProp<ViewStyle>;
  /** Default true. Set false for a bounded body with your own ScrollView or FlatList. */
  scrollable?: boolean;
}

export interface ModalComponent extends FunctionComponent<ModalProps> {
  Content: ComponentType<ModalContentProps>;
}

export type ToastVariant = "default" | "info" | "success" | "warning" | "error";

export interface ToastOptions {
  variant?: ToastVariant;
  durationMs?: number;
}

export interface ToastApi {
  show(message: string, options?: ToastOptions): void;
  error(message: string): void;
}

/** Renders a Lucide icon by `name`, or any plugin icon by `icon`. An unusable icon renders nothing. */
export type IconProps = Partial<PluginIconProps> &
  ({ name: string; icon?: never } | { icon: PluginIcon; name?: never });

export declare const Icon: ComponentType<IconProps>;
/** Renders Paseo's icon for a built-in, catalog, or plugin-provided agent provider. */
export declare const ProviderIcon: ComponentType<PluginProviderIconProps>;

export interface ProjectIconProps {
  project: ProjectRef;
  /** Width and height in px. Defaults to 16. */
  size?: number;
  /** Fallback name for the lettered placeholder. Defaults to the project's name. */
  displayName?: string;
  testID?: string;
}

/** Renders Paseo's icon for a project, falling back to a colored initial square. */
export declare const ProjectIcon: ComponentType<ProjectIconProps>;
export declare const Modal: ModalComponent;
export declare function useToast(): ToastApi;
export interface StreamedTextProps extends Omit<TextProps, "children"> {
  text: string;
  phase: "streaming" | "complete";
}
/** Plain assistant text with host-owned streaming pacing and typography. */
export declare const StreamedText: ComponentType<StreamedTextProps>;

export interface ShortcutProps {
  /** The id of an action this plugin added. */
  action: string;
}
/**
 * The keys that run `action` on this device, with the user's changes, drawn as Paseo draws its own
 * shortcut badges. Renders nothing when the action has no keys or no hardware keyboard is present.
 */
export declare const Shortcut: ComponentType<ShortcutProps>;

export type { PluginIconProps } from "../icons.js";
export type { PluginProviderIconProps } from "./contracts.js";

/** React Native scrolling with the host's sheet gestures when rendered inside a sheet. */
export declare const ScrollView: ForwardRefExoticComponent<
  ScrollViewProps & RefAttributes<NativeScrollView>
>;
export declare function FlatList<Item>(
  props: FlatListProps<Item> & { ref?: Ref<NativeFlatList<Item>> },
): ReactElement;
/** Copies text to this client's clipboard. Rejects when copying is unavailable or denied. */
export declare function copyText(text: string): Promise<void>;

/** Native input focus integrated with modal keyboard positioning. */
export declare const TextInput: ForwardRefExoticComponent<
  TextInputProps & RefAttributes<NativeTextInput>
>;

export interface SettingsSectionProps {
  title: string;
  info?: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
  testID?: string;
}
export interface SettingsRowProps {
  label: string;
  hint?: string;
  error?: string | null;
  children?: ReactNode;
  testID?: string;
}
export interface SettingsSwitchProps extends SettingsRowProps {
  value: boolean;
  onValueChange(value: boolean): void;
  disabled?: boolean;
}
export interface SettingsSelectProps<Value extends string = string> extends SettingsRowProps {
  value: Value;
  options: readonly { label: string; value: Value }[];
  onValueChange(value: Value): void;
  disabled?: boolean;
}
export interface SettingsInputHandle {
  focus(): void;
  blur(): void;
  getText(): string;
  replaceText(text: string): void;
}
export interface SettingsInputProps extends SettingsRowProps {
  initialValue?: string;
  onChangeText(text: string): void;
  placeholder?: string;
  disabled?: boolean;
  secureTextEntry?: boolean;
  ref?: Ref<SettingsInputHandle>;
}
export interface SettingsActionProps extends SettingsRowProps {
  actionLabel: string;
  onPress(): void;
  disabled?: boolean;
}
// COMPAT(pluginSettingsGroup): added in v0.13.0, remove after 2027-04-20
/** @deprecated Use SettingsSection for plugin settings headings. */
export declare const SettingsGroup: ComponentType<SettingsSectionProps>;
export declare const SettingsSection: ComponentType<SettingsSectionProps>;
export declare const SettingsCard: ComponentType<{ children: ReactNode; testID?: string }>;
export declare const SettingsRow: ComponentType<SettingsRowProps>;
export declare const SettingsSwitch: ComponentType<SettingsSwitchProps>;
export declare function SettingsSelect<Value extends string>(
  props: SettingsSelectProps<Value>,
): ReactNode;
export declare const SettingsInput: ComponentType<SettingsInputProps>;
export declare const SettingsAction: ComponentType<SettingsActionProps>;

export interface ExternalLinkProps {
  href: string;
  children: ReactNode;
  accessibilityLabel?: string;
  testID?: string;
  onError?: (error: unknown) => void;
}
export declare const ExternalLink: ComponentType<ExternalLinkProps>;

export type SidebarIcon = PluginIcon;
export interface SidebarRowProps {
  /**
   * Tells rows of one item apart when the item renders several: "bot-2". Unique within the item.
   * Omit it when the item renders one row.
   */
  id?: string;
  /** A Lucide icon name, inline SVG, or a component. */
  icon?: SidebarIcon;
  /** Defaults to the item's registered title. */
  label?: string;
  onPress(): void;
  active?: boolean;
  /** Right slot. Renders beside the row's pressable, so a button here presses on its own. */
  trailing?: ReactNode;
}
/** A sidebar navigation row. Render it from a sidebar item's `Component`. */
export declare const SidebarRow: ComponentType<SidebarRowProps>;
export type SidebarFooterIconBadgeTone = "default" | "accent" | "warning" | "danger";

export interface SidebarFooterIconBadge {
  text: string;
  tone?: SidebarFooterIconBadgeTone;
  /** Spoken label appended to the button accessibility label. Defaults to `text`. */
  accessibilityLabel?: string;
}

export interface SidebarFooterIconProps {
  /** A Lucide icon name, inline SVG, or a component. */
  icon: PluginIcon;
  /** Tooltip, accessibility label, and overflow menu label. Defaults to the registered title. */
  label?: string;
  active?: boolean;
  badge?: SidebarFooterIconBadge;
  onPress(): void;
}
/**
 * Action control for an `addSidebarFooterIcon` contribution.
 * Renders as an icon button inline in the bottom strip and as a menu row
 * when moved into the overflow menu or compact phone More sheet.
 */
export declare const SidebarFooterIcon: ComponentType<SidebarFooterIconProps>;
/** A line between groups of rows. Render it from a sidebar item's `Component`. */
export declare const SidebarSeparator: ComponentType;

export type WorkspaceRowBadgeTone = "muted" | "success" | "warning" | "danger" | "info";
export interface WorkspaceRowBadgeProps {
  /** A Lucide icon name, inline SVG, or a component. */
  icon?: SidebarIcon;
  label?: string;
  /** Default "muted". */
  tone?: WorkspaceRowBadgeTone;
  /** Defaults to `label`, then the item's `title`. */
  accessibilityLabel?: string;
}
/** One item on a sidebar workspace row's meta line. Render it from a workspace row badge item's `Component`. */
export declare const WorkspaceRowBadge: ComponentType<WorkspaceRowBadgeProps>;

export type SidebarStatusIndicatorStatus =
  | "needs_input"
  | "failed"
  | "running"
  | "waiting"
  | "attention"
  | "done";
export interface SidebarStatusIndicatorProps {
  status: SidebarStatusIndicatorStatus;
  /**
   * Accessible name of the glyph. Defaults to the item's `title`. Put the state in it, e.g.
   * "Coordinator, needs input": the glyph is all the status a screen reader gets.
   */
  accessibilityLabel?: string;
}
/** The status glyph that a session row shows in the sidebar. Render it from a project header item's `Component`. */
export declare const SidebarStatusIndicator: ComponentType<SidebarStatusIndicatorProps>;

/** The fold of a row with rows nested under it. */
export interface SidebarRowFold {
  folded: boolean;
  /** How many rows are below, at every level. */
  count: number;
  /** A row below waits on the user. */
  needsInput?: boolean;
  /** What a folded row shows for the rows it hides, in place of its own status. */
  status?: SidebarStatusIndicatorStatus;
  onToggle(): void;
}

export interface SidebarRowMenuItem {
  id: string;
  label: string;
  /** A Lucide icon name, inline SVG, or a component. */
  icon?: PluginIcon;
  onSelect(): void | Promise<void>;
}

export interface SidebarWorkspaceRowProps {
  workspace: WorkspaceRef;
  /** How many indents the row is drawn at. Default 0. */
  depth?: number;
  fold?: SidebarRowFold;
  /** Show the icon and name of the project. For a row that stands outside its project, such as a pinned one. */
  showProject?: boolean;
  /**
   * The row stands for further chats of its workspace that the view does not draw, so it is marked
   * while one of them is open. Default false.
   */
  standsForChats?: boolean;
  /** Drawn on the line under the title, after Paseo's own items. */
  meta?: ReactNode;
  /** Stand above Paseo's own items in the menu of the row. */
  menuItems?: readonly SidebarRowMenuItem[];
  /**
   * Pan handlers for a drag of your own. Off while the title is edited or select mode is on. With
   * them the row opens on release, so a drag opens no chat. Claim the gesture on a move, not on the
   * press: a handler that claims the press stops the row from opening.
   */
  dragHandlers?: GestureResponderHandlers;
}
/** The row of a workspace, as the Workspaces list draws it. Render it from a sidebar view. */
export declare const SidebarWorkspaceRow: ComponentType<SidebarWorkspaceRowProps>;

export interface SidebarAgentRowProps {
  workspace: WorkspaceRef;
  agent: AgentRef;
  /** How many indents the row is drawn at. Default 0. */
  depth?: number;
  fold?: SidebarRowFold;
}
/**
 * The row of a chat that the row of its workspace does not stand for. It draws nothing for the
 * workspace's main chat. Render it from a sidebar view.
 */
export declare const SidebarAgentRow: ComponentType<SidebarAgentRowProps>;

export interface SidebarProjectHeaderProps {
  /** null: the group of the workspaces that belong to no project. */
  project: ProjectRef | null;
  collapsed: boolean;
  onToggle(): void;
  /** Shown on the project icon. */
  status?: SidebarStatusIndicatorStatus;
  /** Drawn before the header's own actions. */
  accessory?: ReactNode;
  /** What a press on the name does when no project header item claims it. Without it the name folds. */
  namePress?: { label: string; onPress(): void };
}
/** The header of a project, as the Workspaces list draws it. Render it from a sidebar view. */
export declare const SidebarProjectHeader: ComponentType<SidebarProjectHeaderProps>;

export interface SidebarProjectListProps {
  /** Refs of one project on several hosts count as one entry; the first one is drawn. */
  projects: readonly ProjectRef[];
  renderProject(project: ProjectRef): ReactNode;
  /** After a drag that changed the order, with the new order. Pass it back in `projects`. */
  onReorder?(projects: readonly ProjectRef[]): void;
}
/**
 * Projects that the user reorders by a drag of their `SidebarProjectHeader`. The order is saved for
 * the Workspaces list too. Render it from a sidebar view, in this module's `ScrollView`: a scroll of
 * the one from `react-native` ends the drag on iOS and Android.
 */
export declare const SidebarProjectList: ComponentType<SidebarProjectListProps>;

export interface SidebarRowOrderProps {
  /** The workspace rows on the screen, top to bottom. Shortcut numbers, next and previous, and shift-click follow it. */
  workspaces: readonly WorkspaceRef[];
}
/** Tells Paseo the order of the rows in a sidebar view. It draws nothing. */
export declare const SidebarRowOrder: ComponentType<SidebarRowOrderProps>;

export interface ComposerPillProps {
  /** A Lucide icon name, inline SVG, or a component. */
  icon: PluginIcon;
  label: string;
  /** Accessible label and tooltip. Defaults to `label`. */
  title?: string;
  disabled?: boolean;
  onPress(): void | Promise<void>;
}
/** A pill above an agent's composer. Render it from a composer pill item's `Component`. */
export declare const ComposerPill: ComponentType<ComposerPillProps>;

/** Paseo's loading state. Fills the panel; the panel decides when to show it. */
export declare const Loading: ComponentType;

/** Render a local document URL in an isolated frame. */
export declare const DocumentFrame: ComponentType<{ url: string; testID?: string }>;

export interface HtmlFrameCsp {
  /**
   * Origins (optionally with a path prefix ending in "/") the page may load scripts, styles,
   * images, fonts and media from: "https://host[:port][/path/]", with an optional leading "*." on
   * the host. Anything else is dropped and reported through `onError`.
   */
  resourceDomains?: readonly string[];
  /**
   * Origins the page may reach with fetch, XHR, WebSocket and EventSource: "https://..." or
   * "wss://...", same rules. Default: none.
   */
  connectDomains?: readonly string[];
}

export interface HtmlFrameHandle {
  /** Deliver a JSON-serializable value (4 MB at most) to the page as a `message` event. */
  postMessage(message: unknown): void;
}

export interface HtmlFrameContentHeightEvent {
  /** The page's measured content height in px, before clamping. */
  height: number;
}

export type HtmlFrameErrorEvent =
  | {
      type: "csp";
      message: string;
      list: "resourceDomains" | "connectDomains";
      entry?: string;
    }
  | {
      type: "script";
      message: string;
    }
  | {
      type: "message";
      message: string;
      direction: "inbound" | "outbound";
    }
  | {
      type: "navigation";
      message: string;
    }
  | {
      type: "load";
      message: string;
    };

export interface HtmlFrameProps {
  /** A full document or a fragment. Paseo adds the doctype, CSP, viewport and a bootstrap script first. */
  html: string;
  csp?: HtmlFrameCsp;
  /**
   * Size to the content, clamped to `min`/`max` px (default `{ min: 80, max: 1400 }`).
   * `false` uses `height`. Passing `height` without `autoHeight` also uses a fixed height.
   */
  autoHeight?: { min?: number; max?: number } | false;
  /** Fixed height in px when `autoHeight` is omitted or `false`, or the starting height when `autoHeight` is set. */
  height?: number;
  /** Fill the parent (`flex: 1`), for a full-screen host. Overrides `height` and `autoHeight`. */
  fill?: boolean;
  /** Scroll inside the frame. Default false when auto-sizing (unless content outgrows `max`), true otherwise. */
  scrollEnabled?: boolean;
  /** When false the frame is unmounted on web and native and a same-size placeholder is kept. Default true. */
  active?: boolean;
  /** The page's measured content height in px, before clamping. */
  onContentHeight?(event: HtmlFrameContentHeightEvent): void;
  /** Every JSON value the page posts with `window.parent.postMessage`. */
  onMessage?(message: unknown): void;
  /** Script errors in the page, refused messages, blocked navigations, load failures, and dropped CSP entries. */
  onError?(event: HtmlFrameErrorEvent): void;
  onLoad?(): void;
  testID?: string;
}

/**
 * Run HTML in an isolated, sandboxed frame: no storage, cookies or navigation, and network only to
 * the origins in `csp`. The page sees `document.documentElement.dataset.paseoPlatform` ("ios",
 * "android" or "web") and talks to the host with `window.parent.postMessage` on every platform;
 * the host talks back with `ref.postMessage`. A message the host posts before the page loads is
 * held until it has, but the page may still register its listener later, so start with a handshake
 * from the page.
 */
export declare const HtmlFrame: ForwardRefExoticComponent<
  HtmlFrameProps & RefAttributes<HtmlFrameHandle>
>;

export interface MarkdownProps {
  children: string;
  /**
   * The workspace the Markdown belongs to: its ref, or its ID on this plugin's host. Relative file
   * links, images and forge references such as `#12` resolve against it. Omit it to use the
   * workspace around the component, if there is one.
   */
  workspace?: WorkspaceRef | string;
}

/** Renders Markdown using Paseo’s theme, selection, and link behavior. */
export declare const Markdown: ComponentType<MarkdownProps>;

export interface AgentChatComposer {
  /**
   * `"all"` (default): the agent tab's composer. `"none"`: a text box and Send; everything typed,
   * slash commands included, goes to the agent as written.
   */
  controls?: "all" | "none";
  /** Replaces the default placeholder. */
  placeholder?: string;
}

export interface AgentChatProps {
  agentId: string;
  /** The agent's host ID. Defaults to the current plugin installation's host. */
  hostId?: string;
  /** The agent tab's composer when omitted. `false` shows the conversation without a composer. */
  composer?: false | AgentChatComposer;
  testID?: string;
}

/**
 * An agent's conversation as its tab shows it, with a composer, and without the tab's chrome.
 * Fills its parent. Undefined in apps older than this API.
 */
export declare const AgentChat: ComponentType<AgentChatProps>;

export interface ComposerControlProps {
  /** The control's label and tooltip. */
  title: string;
  /** A Lucide icon name, inline SVG, or a component. */
  icon: PluginIcon;
  disabled?: boolean;
}
/**
 * What a control's callback receives. A returned promise marks the control pending until it
 * settles, and Paseo reports a rejection to the user.
 */
export interface ToggleProps extends ComposerControlProps {
  value: boolean;
  onValueChange(event: { value: boolean }): void | Promise<void>;
}
export interface SelectProps<Value extends string = string> extends ComposerControlProps {
  value: Value;
  options: readonly { value: Value; label: string; description?: string }[];
  onValueChange(event: { value: Value }): void | Promise<void>;
}
export interface ActionPressEvent {}
export interface ActionProps extends ComposerControlProps {
  onPress(event: ActionPressEvent): void | Promise<void>;
}
/** One result of a `Combobox` search. Extra fields ride along to `onSelect`. */
export interface ComboboxItem {
  id: string;
  label: string;
  description?: string;
}
export interface ComboboxSearchEvent {
  /** Empty when the list opens. */
  query: string;
}
export interface ComboboxProps<
  Item extends ComboboxItem = ComboboxItem,
> extends ComposerControlProps {
  /** What the control shows. It need not be among the search results. */
  value: ComboboxItem | null;
  /**
   * Called when the list opens and again, debounced, as the user types. Paseo shows the loading
   * and error states, keeps the previous results while a search runs, and ignores a search that a
   * newer one replaced.
   */
  search(event: ComboboxSearchEvent): Promise<readonly Item[]>;
  onSelect(event: { item: Item }): void | Promise<void>;
}
/**
 * Paseo's controls. Render them from a composer item's or a New workspace item's `Component`.
 * Paseo draws them where the item sits: inline when the composer has room and as rows in its
 * overflow sheet when it does not, and as a field in the New workspace setup.
 */
export declare const Toggle: ComponentType<ToggleProps>;
export declare function Select<Value extends string>(props: SelectProps<Value>): ReactNode;
export declare const Action: ComponentType<ActionProps>;
export declare function Combobox<Item extends ComboboxItem>(props: ComboboxProps<Item>): ReactNode;
