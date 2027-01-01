---
title: Sidebar views
description: Replace Paseo's sidebar content with your own React Native view.
nav: Sidebar views
order: 52
category: Extend
---

# Sidebar views

A sidebar view replaces the content between Paseo's header and footer. You receive theme tokens,
active entity refs and navigation methods, then render your own React Native UI. Install the
[sidebar-views example](https://github.com/getpaseo/paseo/tree/main/plugin-examples/sidebar-views)
to try projects, task-based agents, nested agents and label folders.

## Register a view

```tsx
import type {
  PluginClientContext,
  PluginSidebarViewProps,
  WorkspaceRef,
} from "@getpaseo/plugin/client";
import { useWorkspaces, useWorkspace } from "@getpaseo/plugin/client";
import { Pressable, ScrollView, Text } from "react-native";

function WorkspaceRow({
  reference,
  navigation,
  theme,
}: {
  reference: WorkspaceRef;
  navigation: PluginSidebarViewProps["navigation"];
  theme: PluginSidebarViewProps["theme"];
}) {
  const workspace = useWorkspace(reference);
  if (!workspace) return null;
  return (
    <Pressable onPress={() => navigation.openWorkspace(reference)}>
      <Text style={{ color: theme.colors.foreground }}>{workspace.title ?? workspace.name}</Text>
    </Pressable>
  );
}
function Workspaces({ navigation, theme }: PluginSidebarViewProps) {
  const workspaces = useWorkspaces({ orderBy: "name" });
  return (
    <ScrollView>
      {workspaces.map((reference) => (
        <WorkspaceRow
          key={reference.key}
          reference={reference}
          navigation={navigation}
          theme={theme}
        />
      ))}
    </ScrollView>
  );
}
export default function contribute(client: PluginClientContext) {
  return client.addSidebarView({ id: "workspaces", title: "My workspaces", Component: Workspaces });
}
```

Registration adds an option under **Settings → Sidebar → Sidebar view**. The user selects it;
installing the plugin leaves the current view selected. Header navigation, plugin header items,
the callout and footer stay visible. A missing or disabled view falls back to Default view.
A view that throws shows a placeholder with **Use default view**.

The view renders once across connected hosts. `active.workspace` and `active.agent` are refs or
`null`. Use `navigation.openWorkspace`, `openAgent`, `openTerminal` or `openProject` with a ref;
`openProject` starts the new workspace flow. Navigation closes the compact sidebar. Call
`dismiss()` after navigation you implement yourself.

## Query refs, read each row

`useWorkspaces`, `useAgents`, `useProjects` and `useTerminals` return immutable arrays of refs.
A ref has `kind`, `hostId`, `id` and a cross-host `key`. The same entity keeps the same frozen
ref for the app session. Pass it to `useWorkspace`, `useAgent`, `useProject` or `useTerminal`
inside the row. A deleted entity returns `null`.

```tsx
const projects = useProjects({ orderBy: "displayName" }); // Includes empty projects.
const agents = useAgents({
  hosts: [hostId],
  where: (agent) => agent.workspace.key === workspaceRef.key,
  orderBy: ["lastActivityAt", "desc"],
});
const folders = useWorkspaces({
  groupBy: (workspace) => workspace.labels, // A workspace can appear in several folders.
});
```

Every query accepts `hosts` (server IDs), `where`, `orderBy` and `groupBy`. Omit `hosts` to query
every connected host. `orderBy` accepts a snapshot field, `[field, "asc" | "desc"]`, or a
comparator. Null fields sort last. Keep comparators cheap; they run when data changes.
`groupBy` returns a string, `{ key, title?, color? }`, or an array of these. Grouped results have
`key`, `title`, `color` and `items`. Groups follow first appearance after sorting; duplicate keys
use the first title. An empty array puts an item in no group.

An unchanged ref sequence keeps its array identity. Groups keep their identity when their
metadata and item sequence stay the same. A workspace status change updates that row without
rendering the list again. A grouping change updates the affected groups. Inline query objects
and functions work without managing subscriptions yourself.

Entity hooks accept a selector and optional equality function:

```tsx
const workspace = useWorkspace(ref); // Interned snapshot, compared by identity.
const name = useWorkspace(ref, (item) => ({ title: item.title })); // Shallow equality.
const selected = useWorkspace(ref, selector, equals);
```

Without a selector, custom equality receives snapshots. With a selector, it receives selections.
Existing workspace panels can continue passing a host-local string ID to `useWorkspace` and
`useAgent`. Prefer refs for a view spanning hosts. `useHosts()` retains its existing
`serverId`, `label` and connection `status` fields.

Workspace snapshots include `project` (null for a workspace that belongs to no project), `pinnedAt`,
`labels`, `metadata`, `background`, `branch`, `lastPromptAt`, `parentAgent` and `createdAt` (null on
older hosts). `parentWorkspace` is the ref
of the workspace this one is grouped under, on the same host. The app requires Paseo 0.18.
A workspace that an agent creates starts under that agent's workspace, and `paseo workspace parent` can set, change or
clear the parent later. It is null when the host records no parent, as for root workspaces. The parent may be archived,
so `useWorkspace` can return null for it. Nest child workspaces with
`useWorkspaces({ where: (item) => item.parentWorkspace?.key === reference.key })`. Use
`indicator` and the localized `indicatorLabel` to display the status Paseo shows. `status` remains the raw daemon
status. Agent snapshots include their workspace and parent refs, `background`, and
`backgroundWork.count`. Project snapshots provide
`displayName`, `rootPath`, `kind` and `iconRevision`.

## Draw Paseo's own rows

`@getpaseo/plugin/client/ui` exports the rows of the Workspaces list. A row in your view has the same
menu, rename field, archive with undo, select mode and shortcut number as in the list, and stays the
same when Paseo changes it.

```tsx
import { useMemo, useState } from "react";
import { usePaseo, useWorkspaces } from "@getpaseo/plugin/client";
import {
  ScrollView,
  SidebarProjectHeader,
  SidebarRowOrder,
  SidebarWorkspaceRow,
} from "@getpaseo/plugin/client/ui";

function LooseWorkspaces() {
  const paseo = usePaseo();
  const [collapsed, setCollapsed] = useState(false);
  const workspaces = useWorkspaces({
    where: (item) => item.project === null,
    orderBy: ["lastPromptAt", "desc"],
  });
  const rows = useMemo(() => (collapsed ? [] : workspaces), [collapsed, workspaces]);
  return (
    <ScrollView>
      <SidebarRowOrder workspaces={rows} />
      <SidebarProjectHeader
        project={null}
        collapsed={collapsed}
        onToggle={() => setCollapsed((value) => !value)}
      />
      {rows.map((workspace) => (
        <SidebarWorkspaceRow
          key={workspace.key}
          workspace={workspace}
          standsForChats
          menuItems={[
            {
              id: "later",
              label: "Label as Later",
              icon: "Tag",
              onSelect: async () => {
                await paseo.workspaces.ref(workspace).setLabel("Later", { assigned: true });
              },
            },
          ]}
        />
      ))}
    </ScrollView>
  );
}
```

| Component              | Props                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `SidebarWorkspaceRow`  | Required `workspace`; optional `depth`, `fold`, `showProject`, `standsForChats`, `meta`, `menuItems`, `dragHandlers`. |
| `SidebarAgentRow`      | Required `workspace` and `agent`; optional `depth` and `fold`. A chat the workspace row does not stand for.           |
| `SidebarProjectHeader` | Required `project`, `collapsed` and `onToggle`; optional `status`, `accessory` and `namePress`.                       |
| `SidebarProjectList`   | Required `projects` and `renderProject`; optional `onReorder`. The user drags a project by its header.                |
| `SidebarRowOrder`      | Required `workspaces`: the rows on the screen, top to bottom. Draws nothing.                                          |

- Render them from a sidebar view. Anywhere else they throw.
- They ignore the project, label and background filters of the Workspaces list, so you decide which
  rows show. The **Hosts** filter still applies: a workspace of a filtered-out host draws nothing.
- A ref that Paseo does not know draws nothing.
- `depth` indents a row. `fold` puts an arrow on it with the count of the rows below; you keep the
  folded state and leave the hidden rows out.
- `standsForChats` marks the row while any chat of its workspace is open. Set it when your view draws no
  `SidebarAgentRow` for the workspace, or hides one under a fold. Without it no row is marked while
  such a chat is open.
- `menuItems` stand above Paseo's own items. An `onSelect` that throws or rejects shows an error toast.
- `dragHandlers` takes the `panHandlers` of a `PanResponder` for a drag of your own. They are off while
  the title is edited or select mode is on. With them the row opens on release, so a drag opens no chat.
  Claim the gesture on a move, not on the press: a handler that claims the press stops the row from
  opening.
- `project={null}` is the header of the workspaces that belong to no project.
- `namePress` replaces the fold on a press of the name. The arrow still folds. A
  [project header item](/docs/reference/plugins#project-header-items) that claims the press wins.
- `SidebarProjectList` saves the order for the Workspaces list too. Projects you do not list keep
  their place. Keep the order you get in `onReorder` and pass it back in `projects`; otherwise the drag
  changes the Workspaces list but not your view.
- Put `SidebarProjectList` in the `ScrollView` of `@getpaseo/plugin/client/ui`. Inside the one from
  `react-native`, a project held at the edge does not scroll the list, and a scroll ends the drag on iOS
  and Android.
- During a drag the app shows only the header of the project under the pointer.
- Render one `SidebarRowOrder` per view. Shortcut numbers, next and previous, and Shift+click follow it.
  Without it the numbers, next and previous follow the Workspaces list, and Shift+click selects only the
  clicked row.
- A row that your own filter hides stays selected until the user ends select mode.

An app older than these components exports none of them. Check `SidebarWorkspaceRow` before you use it
and draw your own row otherwise.

## List terminals

The terminals example selects a host, lists its terminals, focuses a terminal tab and closes a
terminal through its handle. `useTerminals({ hosts: [hostId] })` requires a host advertising
`terminalCollection`. A terminal reader throws an update-host error for an unsupported queried
host; other entity hooks continue working. Keep host selection outside an error boundary so the
user can select another host. Omit `hosts` to require the capability on every connected host.

Terminal snapshots contain `workspace`, `title`, `isScript`, `background` and `createdAt`.
`background` marks a helper terminal that the app opens no tab for. A terminal kept alive
by a worker from before timestamp tracking has `createdAt: null`. Script ownership follows
workspace script runtime entries. The host observation follows terminal creation, closure, title
changes and reconnects, and releases when its last plugin subscriber leaves.

## Act on a ref

`usePaseo()` routes ref-based actions to the ref's host:

```tsx
const paseo = usePaseo();
await paseo.workspaces.ref(workspaceRef).setPinned(true);
await paseo.workspaces.ref(workspaceRef).clearAttention();
await paseo.workspaces.ref(workspaceRef).setLabel("Later", { assigned: true });
await paseo.workspaces.ref(workspaceRef).setLabel("Inbox", { assigned: false });
await paseo.workspaces
  .ref(workspaceRef)
  .setMetadata({ issues: ["https://github.com/org/repo/issues/1"] });
paseo.projects.ref(projectRef).open();
await paseo.projects.ref(projectRef).createWorkspace();
paseo.terminals.ref(terminalRef).focus();
await paseo.terminals.ref(terminalRef).kill();
```

Workspace and agent handles retain their existing methods. Assigning a new label creates it;
assigning an existing label keeps its color. The label-folder example adds the destination
before removing the source, so a failed assignment preserves the original folder. It owns the
move gesture and error display.

## Keep layout choices on the device

Define a [settings document](/docs/reference/plugins#settings-screens) with `scope: "device"` for collapsed
folders or manual order. `useSettings` reads and writes it through the same revision-based API
as host settings. Device documents belong to the installation and settings ID, persist across
app launches, and are shared across that installation's client surfaces. They are not synced
to other devices. Use `scope: "host"` for data clients should share through the daemon.

## Match the app's density

[Paseo's own rows](#draw-paseos-own-rows) follow the app's density and theme. Render everything else
with React Native primitives. The header/footer item kit is a separate surface.

For a dense row of your own use a minimum height of 28, horizontal padding of 12, a 12-point primary label
with 16-point line height and an 11-point secondary label. Use these supplied tokens:

| Row element                      | Theme token              |
| -------------------------------- | ------------------------ |
| Primary label                    | `colors.foreground`      |
| Secondary label, section heading | `colors.foregroundMuted` |
| Selected row fill                | `colors.surface2`        |
| Separator                        | `colors.border`          |
| Action or focus accent           | `colors.accent`          |
| Success indicator                | `colors.statusSuccess`   |
| Needs input indicator            | `colors.statusWarning`   |
| Failure indicator                | `colors.statusDanger`    |

Give pressable rows an accessible label and show controls on touch layouts. The examples use
only plugin-owned components and the tokens passed to the view.
