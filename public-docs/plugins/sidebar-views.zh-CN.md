---
title: 侧边栏视图
description: 用你自己的 React Native 视图替换 Paseo 侧边栏的内容。
nav: 侧边栏视图
---

# 侧边栏视图 {#sidebar-views}

侧边栏视图替换 Paseo 页眉与页脚之间的内容。插件接收主题令牌、当前实体引用和导航方法，使用 React Native 绘制自己的界面。安装[侧边栏视图示例](https://github.com/getpaseo/paseo/tree/main/plugin-examples/sidebar-views)，体验项目列表、按任务分组的 Agent、嵌套 Agent 和标签文件夹。

## 注册视图 {#register-a-view}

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

注册后，用户可以在**设置 → 侧边栏 → 侧边栏视图**中选择该视图。安装插件不会切换当前视图。页眉导航、插件页眉项、提示区域和页脚保持可见。所选视图缺失或被禁用时，显示默认视图。视图抛出异常时，显示带有**使用默认视图**按钮的占位界面。

视图同时展示所有已连接主机的数据。`active.workspace` 和 `active.agent` 是引用或 `null`。将引用传给 `navigation.openWorkspace`、`openAgent`、`openTerminal` 或 `openProject`；`openProject` 打开新建工作区流程。导航会关闭紧凑布局的侧边栏。如果插件自行执行导航，完成后调用 `dismiss()`。

## 查询引用，逐行读取 {#query-refs-read-each-row}

`useWorkspaces`、`useAgents`、`useProjects` 和 `useTerminals` 返回不可变的引用数组。引用包含 `kind`、`hostId`、`id` 和跨主机唯一的 `key`。在一次应用会话中，同一实体使用同一个冻结引用。在行组件内将它传给 `useWorkspace`、`useAgent`、`useProject` 或 `useTerminal`。实体删除后返回 `null`。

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

每个查询都支持 `hosts`（服务器 ID）、`where`、`orderBy` 和 `groupBy`。省略 `hosts` 时查询所有已连接主机。`orderBy` 接受快照字段、`[field, "asc" | "desc"]` 或比较函数。空值排在最后。比较函数会在数据变化时执行，应保持开销较小。

`groupBy` 返回字符串、`{ key, title?, color? }` 或这些值组成的数组。分组结果包含 `key`、`title`、`color` 和 `items`。分组按排序后首次出现的顺序排列；重复的键使用第一个标题。返回空数组表示该项不属于任何分组。

引用序列不变时，数组对象保持不变。分组的元数据和项序列不变时，分组对象保持不变。工作区状态变化只更新对应行，不会重新渲染整个列表。分组变化会更新受影响的分组。查询对象和函数可以内联编写，无需自行管理订阅。

实体钩子支持选择器和可选的相等比较函数：

```tsx
const workspace = useWorkspace(ref); // Interned snapshot, compared by identity.
const name = useWorkspace(ref, (item) => ({ title: item.title })); // Shallow equality.
const selected = useWorkspace(ref, selector, equals);
```

没有选择器时，自定义相等比较函数接收快照；有选择器时接收选择结果。现有工作区面板仍可向 `useWorkspace` 和 `useAgent` 传入主机本地的字符串 ID。跨主机视图应使用引用。`useHosts()` 保留现有的 `serverId`、`label` 和连接 `status` 字段。

工作区快照包含 `project`（工作区不属于任何项目时为 null）、`pinnedAt`、`labels`、`metadata`、`background`、`branch`、`lastPromptAt`、`parentAgent` 和 `createdAt`（旧主机上为 null）。`parentWorkspace` 是同一主机上该工作区所属父工作区的引用。应用需要 Paseo 0.18。由 Agent 创建的工作区最初位于该 Agent 所在的工作区之下，之后可以用 `paseo workspace parent` 设置、更改或清除父工作区。主机未记录父工作区时（例如根工作区）为 null。父工作区可能已归档，因此 `useWorkspace` 对它可能返回 null。用 `useWorkspaces({ where: (item) => item.parentWorkspace?.key === reference.key })` 嵌套子工作区。使用 `indicator` 和本地化的 `indicatorLabel` 显示 Paseo 的状态。`status` 保持 daemon 原始状态。Agent 快照包含工作区和父 Agent 引用、`background` 和 `backgroundWork.count`。项目快照提供 `displayName`、`rootPath`、`kind` 和 `iconRevision`。

## 使用 Paseo 自己的行 {#draw-paseos-own-rows}

`@getpaseo/plugin/client/ui` 导出工作区列表使用的行。视图中的行与列表中的行具有相同的菜单、重命名输入框、可撤销的归档、选择模式和快捷键编号，并随 Paseo 的更新保持一致。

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

| 组件                   | 属性                                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------- |
| `SidebarWorkspaceRow`  | 必填 `workspace`；可选 `depth`、`fold`、`showProject`、`standsForChats`、`meta`、`menuItems`、`dragHandlers`。 |
| `SidebarAgentRow`      | 必填 `workspace` 和 `agent`；可选 `depth` 和 `fold`。显示工作区行未代表的聊天。                                |
| `SidebarProjectHeader` | 必填 `project`、`collapsed` 和 `onToggle`；可选 `status`、`accessory` 和 `namePress`。                         |
| `SidebarProjectList`   | 必填 `projects` 和 `renderProject`；可选 `onReorder`。用户拖动项目标题来调整顺序。                             |
| `SidebarRowOrder`      | 必填 `workspaces`：屏幕上从上到下的行。不绘制任何内容。                                                        |

- 只能在侧边栏视图中渲染它们，在其他位置会抛出异常。
- 它们忽略工作区列表的项目、标签和后台筛选，由插件决定显示哪些行。主机筛选仍然有效：被筛除主机上的工作区不绘制任何内容。
- Paseo 不认识的引用不绘制任何内容。
- `depth` 设置行的缩进。`fold` 在行上显示箭头和下方行数；折叠状态由插件保存，隐藏的行由插件省略。
- `standsForChats` 让行在其工作区的任一聊天打开时显示为选中。视图不为该工作区绘制 `SidebarAgentRow`，或将其折叠隐藏时，请设置它。否则打开这类聊天时，没有任何行显示为选中。
- `menuItems` 位于 Paseo 自己的菜单项之上。`onSelect` 抛出异常或 Promise 被拒绝时，显示错误提示。
- `dragHandlers` 接收 `PanResponder` 的 `panHandlers`，用于插件自己的拖拽。编辑标题或处于选择模式时停用。设置后，行在松开时打开，因此拖拽不会打开聊天。请在移动时接管手势，不要在按下时接管：在按下时接管手势的处理函数会使行无法打开。
- `project={null}` 显示不属于任何项目的工作区的标题。
- `namePress` 取代按下名称时的折叠操作，箭头仍可折叠。如果[项目标题项](/docs/reference/plugins#project-header-items)接管了名称按下操作，则以该项为准。
- `SidebarProjectList` 保存的顺序也用于工作区列表。未列出的项目保持原位置。请保存 `onReorder` 返回的顺序，并通过 `projects` 传回；否则拖动只改变工作区列表，不改变插件的视图。
- 将 `SidebarProjectList` 放在 `@getpaseo/plugin/client/ui` 的 `ScrollView` 中。放在 `react-native` 的 `ScrollView` 中时，把项目拖到边缘不会滚动列表，并且 iOS 和 Android 上的滚动会中断拖动。
- 拖动时，指针下只显示项目标题。
- 每个视图只渲染一个 `SidebarRowOrder`。快捷键编号、上一个和下一个、Shift+点击都遵循它。没有它时，编号、上一个和下一个遵循工作区列表，Shift+点击只选中被点击的行。
- 被插件自己的筛选隐藏的行保持选中，直到用户退出选择模式。

早于这些组件的应用不导出它们。使用前请检查 `SidebarWorkspaceRow` 是否存在，否则绘制自己的行。

## 列出终端 {#list-terminals}

终端示例支持选择主机、列出终端、聚焦终端标签页，以及通过句柄关闭终端。`useTerminals({ hosts: [hostId] })` 要求主机声明 `terminalCollection` 能力。查询不支持该能力的主机时，终端读取会抛出要求更新主机的错误；其他实体钩子继续工作。将主机选择器放在错误边界之外，方便用户切换主机。省略 `hosts` 时，所有已连接主机都必须支持该能力。

终端快照包含 `workspace`、`title`、`isScript`、`background` 和 `createdAt`。`background` 标记应用不为其打开标签页的辅助终端。在时间戳跟踪引入前启动的 worker 所保留的终端，其 `createdAt` 为 null。脚本归属来自工作区脚本运行时条目。主机观察跟踪终端创建、关闭、标题变化和重新连接，并在最后一个终端读取订阅者离开时释放。

## 通过引用执行操作 {#act-on-a-ref}

`usePaseo()` 将基于引用的操作发送到引用所属的主机：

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

工作区和 Agent 句柄保留现有方法。分配新标签会创建该标签；分配已有标签会保留其颜色。标签文件夹示例先添加目标标签，再移除源标签，因此分配失败时仍保留原文件夹。插件负责移动手势和错误显示。

## 在设备上保存布局选择 {#keep-layout-choices-on-the-device}

定义 `scope: "device"` 的[设置文档](/docs/reference/plugins#settings-screens)，保存折叠文件夹或手动排序。`useSettings` 通过与主机设置相同的修订版本 API 读取和写入。设备文档属于插件安装和设置 ID，在应用重启后保留，并由该安装的客户端界面共享。它们不会同步到其他设备。需要由客户端通过 daemon 共享的数据使用 `scope: "host"`。

## 匹配应用的信息密度 {#match-the-apps-density}

[Paseo 自己的行](#draw-paseos-own-rows)遵循应用的信息密度和主题。其他内容使用 React Native 原语绘制。页眉和页脚组件包属于独立界面。

自行绘制的紧凑行的最小高度为 28，水平内边距为 12；主标签字号为 12、行高为 16，次标签字号为 11。使用以下主题令牌：

| 行元素           | 主题令牌                 |
| ---------------- | ------------------------ |
| 主标签           | `colors.foreground`      |
| 次标签、分区标题 | `colors.foregroundMuted` |
| 选中行背景       | `colors.surface2`        |
| 分隔线           | `colors.border`          |
| 操作或焦点强调色 | `colors.accent`          |
| 成功指示         | `colors.statusSuccess`   |
| 需要输入指示     | `colors.statusWarning`   |
| 失败指示         | `colors.statusDanger`    |

为可点击行提供无障碍标签，并在触摸布局中显示操作控件。示例仅使用插件自己的组件和传给视图的主题令牌。
