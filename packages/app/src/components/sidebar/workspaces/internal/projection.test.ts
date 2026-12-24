import { describe, expect, it } from "vitest";
import {
  findRowUnderFold,
  resolveSidebarGroupVisibility,
} from "@/components/sidebar/sidebar-group-visibility";
import type { SidebarSort } from "@/components/sidebar/sidebar-sort";
import type {
  SidebarProjectEntry,
  SidebarWorkspaceEntry,
  SidebarWorkspacePlacement,
} from "@/hooks/use-sidebar-workspaces-list";
import { i18n } from "@/i18n/i18next";
import {
  resolveProjectCreateHost,
  resolveSidebarProjectIconTargets,
} from "@/utils/sidebar-project-row-model";
import {
  buildSidebarProjection,
  buildSidebarShortcutsProjection,
  collectVisibleKeys,
  NO_PROJECT_GROUP_KEY,
  PINNED_EXPAND_KEY,
  resolveEffectiveSidebarSelection,
  resolveNoProjectCreateServerId,
} from "./projection";
import type { ProjectionInput, SidebarRowPlacement, SidebarSection } from "./types";

function makeWorkspace(
  id: string,
  statusBucket: SidebarWorkspaceEntry["statusBucket"] = "done",
  labels: string[] = [],
  projectViewKey = "project",
  options?: {
    serverId?: string;
    projectName?: string;
    entryProjectName?: string;
    createdAt?: Date | null;
    lastUserMessageAt?: Date | null;
    statusEnteredAt?: Date | null;
    name?: string;
  },
) {
  const serverId = options?.serverId ?? "srv";
  const placement: SidebarWorkspacePlacement = {
    workspaceKey: `${serverId}:${id}`,
    serverId,
    workspaceId: id,
    projectViewKey,
    projectName: options?.projectName ?? "Project",
    projectKind: "git",
    workspaceKind: "worktree",
    name: options?.name ?? id,
  };
  const entry: SidebarWorkspaceEntry = {
    ...placement,
    projectName: options?.entryProjectName ?? options?.projectName ?? "Project",
    workspaceDirectory: `/repo/${projectViewKey}/${id}`,
    workspaceDirectoryLabel: id,
    title: null,
    currentBranch: null,
    statusBucket,
    statusEnteredAt: options?.statusEnteredAt ?? null,
    waitingOn: 0,
    heartbeatCount: 0,
    createdAt: options?.createdAt ?? null,
    lastUserMessageAt: options?.lastUserMessageAt ?? null,
    archivingAt: null,
    diffStat: null,
    prHint: null,
    archiveHasUncommittedChanges: null,
    archiveUnpushedCommitCount: null,
    scripts: [],
    hasRunningScripts: false,
    labels,
    chats: null,
  };
  return { placement, entry };
}

function makeUnownedWorkspace(
  id: string,
  statusBucket: SidebarWorkspaceEntry["statusBucket"] = "done",
  serverId = "srv",
) {
  const { placement, entry } = makeWorkspace(id, statusBucket, [], "unused", { serverId });
  const fields = {
    projectViewKey: null,
    projectName: null,
    projectKind: null,
    workspaceKind: "directory" as const,
  };
  return {
    placement: { ...placement, ...fields },
    entry: { ...entry, ...fields },
  };
}

function makeProject(
  workspaces: SidebarWorkspacePlacement[],
  viewKey = "project",
  options?: {
    projectName?: string;
    hosts?: SidebarProjectEntry["hosts"];
  },
): SidebarProjectEntry {
  return {
    viewKey,
    projectName: options?.projectName ?? "Project",
    projectKind: "git",
    iconWorkingDir: `/repo/${viewKey}`,
    hosts: options?.hosts ?? [
      {
        serverId: "srv",
        projectId: viewKey,
        iconWorkingDir: `/repo/${viewKey}`,
        worktreeSupport: "supported" as const,
      },
    ],
    workspaces,
  };
}

function baseInput(overrides: Partial<ProjectionInput> = {}): ProjectionInput {
  const pinned = makeWorkspace("pinned", "running");
  const unpinned = makeWorkspace("unpinned", "needs_input");
  return {
    projects: [makeProject([pinned.placement, unpinned.placement])],
    unownedWorkspaces: [],
    pinnedKeys: {
      pinnedWorkspaceKeys: [pinned.placement.workspaceKey],
      pinnedAtByKey: { [pinned.placement.workspaceKey]: "2026-07-12T12:00:00.000Z" },
    },
    pinnedWorkspaceOrder: [],
    workspaceEntriesByKey: new Map([
      [pinned.entry.workspaceKey, pinned.entry],
      [unpinned.entry.workspaceKey, unpinned.entry],
    ]),
    projectNamesByViewKey: new Map([["project", "Project"]]),
    groupMode: "project",
    workspaceSort: "created",
    workspaceSortSupported: true,
    pinnedCollapsed: false,
    workspacesCollapsed: false,
    collapsedProjectKeys: new Set(),
    collapsedWorkspaceGroupKeys: new Set(),
    collapsedWorkspaceKeys: new Set(),
    t: i18n.t,
    expanded: new Set(),
    badges: new Map(),
    icons: new Map(),
    pinning: new Set(["srv"]),
    allServerIds: ["srv"],
    connected: new Set(["srv"]),
    capabilities: new Map([["srv", { workspaceMultiplicity: true, projectlessWorkspaces: true }]]),
    hasActiveFilter: false,
    sidebarFilterEmpty: false,
    isInitialLoad: false,
    ...overrides,
  };
}

function findSection(sections: readonly SidebarSection[], key: string): SidebarSection | undefined {
  for (const section of sections) {
    if (section.key === key) return section;
    for (const block of section.body) {
      if (block.kind === "sections") {
        const match = findSection(block.items, key);
        if (match) return match;
      }
    }
  }
  return undefined;
}

function workspaceIdFromKey(key: string): string {
  return key.slice(key.indexOf(":") + 1);
}

function sectionRowIds(
  section: SidebarSection | undefined,
  activeSelectionKey: string | null = null,
): string[] {
  if (!section) return [];
  const resolved = resolveSidebarGroupVisibility(section.rows, activeSelectionKey);
  const ids: string[] = [];
  if (resolved.leading) ids.push(workspaceIdFromKey(resolved.leading.key));
  for (const row of resolved.items) ids.push(workspaceIdFromKey(row.key));
  return ids;
}

function collectAllRows(
  sections: readonly SidebarSection[],
  activeSelectionKey: string | null = null,
): SidebarRowPlacement[] {
  const rows: SidebarRowPlacement[] = [];
  const visit = (section: SidebarSection) => {
    const resolved = resolveSidebarGroupVisibility(section.rows, activeSelectionKey);
    if (resolved.leading) rows.push(resolved.leading);
    rows.push(...resolved.items);
    for (const block of section.body) {
      if (block.kind === "sections") block.items.forEach(visit);
    }
  };
  sections.forEach(visit);
  return rows;
}

function childSectionsOf(section: SidebarSection | undefined): SidebarSection[] {
  if (!section) return [];
  return section.body.flatMap((block): SidebarSection[] =>
    block.kind === "sections" ? [...block.items] : [],
  );
}

function rowWorkspaceIds(rows: readonly SidebarRowPlacement[]): string[] {
  return rows.map((row) => workspaceIdFromKey(row.key));
}

function sectionKeys(sections: readonly SidebarSection[]): string[] {
  return sections.map((section) => section.key);
}

function buildPinnedFixture(count: number) {
  const items = Array.from({ length: count }, (_, i) => makeWorkspace(`p-${i + 1}`, "running"));
  const pinnedAtByKey: Record<string, string> = {};
  for (let idx = 0; idx < items.length; idx += 1) {
    pinnedAtByKey[items[idx]!.placement.workspaceKey] = new Date(
      Date.UTC(2026, 6, 30 - idx),
    ).toISOString();
  }
  return {
    placements: items.map((x) => x.placement),
    pinnedWorkspaceKeys: items.map((x) => x.placement.workspaceKey),
    pinnedAtByKey,
    entries: new Map(items.map((x) => [x.entry.workspaceKey, x.entry])),
  };
}

function makeWorkspaceCollection(items: ReturnType<typeof makeWorkspace>[]) {
  return {
    placements: items.map((w) => w.placement),
    entries: new Map(items.map((w) => [w.entry.workspaceKey, w.entry])),
  };
}

describe("buildSidebarProjection (unified Phase 2 data model)", () => {
  for (const groupMode of ["project", "status", "none"] as const) {
    it(`covers every rendered row with a projectIconTarget in ${groupMode} mode`, () => {
      const first = makeWorkspace("first", "running", ["Urgent"], "project");
      const second = makeWorkspace("second", "needs_input", ["Backend"], "other-project", {
        projectName: "Other project",
      });
      const projects = [
        makeProject([first.placement], "project"),
        makeProject([second.placement], "other-project", { projectName: "Other project" }),
      ];
      const entriesByKey = new Map([
        [first.entry.workspaceKey, first.entry],
        [second.entry.workspaceKey, second.entry],
      ]);
      const projection = buildSidebarProjection(
        baseInput({
          groupMode,
          projects,
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: entriesByKey,
          projectNamesByViewKey: new Map([
            ["project", "Project"],
            ["other-project", "Other project"],
          ]),
        }),
      );

      const covered = new Set(
        resolveSidebarProjectIconTargets(projects).map((target) => target.projectViewKey),
      );
      const renderedProjectKeys = new Set(
        collectAllRows(projection.sections).map((row) => entriesByKey.get(row.key)?.projectViewKey),
      );
      expect([...renderedProjectKeys].sort()).toEqual(["other-project", "project"]);
      for (const key of renderedProjectKeys) {
        expect(key).not.toBeNull();
        expect(covered.has(key!)).toBe(true);
      }
    });
  }

  it("emits Pinned as the first section with pins reorder, and Workspaces below it in all modes", () => {
    for (const groupMode of ["project", "status", "none"] as const) {
      const projection = buildSidebarProjection(baseInput({ groupMode }));
      expect(projection.sections.map((s) => s.key)).toEqual([
        "section:pinned",
        "section:workspaces",
      ]);
      const pinned = projection.sections[0]!;
      expect(pinned.header?.testID).toBe("sidebar-pinned-section-header");
      expect(pinned.header?.ruled).toBe(false);
      expect(pinned.rows).toMatchObject({
        kind: "all",
        order: { kind: "pins" },
        listTestID: "sidebar-pinned-list",
      });
      expect(sectionRowIds(pinned)).toEqual(["pinned"]);

      const workspaces = projection.sections[1]!;
      expect(workspaces.header?.testID).toBe("sidebar-workspaces-section-header");
      expect(workspaces.header?.ruled).toBe(true);
      expect(workspaces.header?.showRule).toBe(false);
      expect(workspaces.header?.displayMenu).toBe(true);
      expect(projection.scrollTestID).toBe(
        groupMode === "project"
          ? "sidebar-project-workspace-list-scroll"
          : "sidebar-status-list-scroll",
      );
      expect(projection.shortcuts.shortcutTargets).toEqual([
        { serverId: "srv", workspaceId: "pinned" },
        { serverId: "srv", workspaceId: "unpinned" },
      ]);
    }
  });

  it("retains project header and shows empty ghost create row when all its workspaces are pinned", () => {
    const only = makeWorkspace("only", "running");
    const projection = buildSidebarProjection(
      baseInput({
        projects: [makeProject([only.placement])],
        pinnedKeys: {
          pinnedWorkspaceKeys: [only.placement.workspaceKey],
          pinnedAtByKey: { [only.placement.workspaceKey]: "2026-07-12T12:00:00.000Z" },
        },
        workspaceEntriesByKey: new Map([[only.entry.workspaceKey, only.entry]]),
      }),
    );

    expect(sectionRowIds(findSection(projection.sections, "section:pinned"))).toEqual(["only"]);
    const projectSection = findSection(projection.sections, "project:project");
    expect(projectSection?.header?.title).toBe("Project");
    expect(projectSection?.body).toEqual([
      {
        kind: "create",
        target: expect.objectContaining({
          kind: "inProject",
          ghostTestID: "sidebar-project-new-workspace-row-project",
        }),
      },
    ]);
  });

  it("handles collapsed peeks at both section and group levels without numbering them in shortcuts", () => {
    for (const groupMode of ["project", "status", "none"] as const) {
      const projection = buildSidebarProjection(
        baseInput({
          groupMode,
          pinnedCollapsed: true,
          workspacesCollapsed: true,
        }),
      );
      const activeKey = "srv:unpinned";
      const pinned = findSection(projection.sections, "section:pinned")!;
      const resolvedPinned = resolveSidebarGroupVisibility(pinned.rows, activeKey);
      expect(resolvedPinned.leading).toBeNull();
      expect(resolvedPinned.items).toEqual([]);

      const workspaces = findSection(projection.sections, "section:workspaces")!;
      const resolvedWorkspaces = resolveSidebarGroupVisibility(workspaces.rows, activeKey);
      expect(resolvedWorkspaces.leading?.key).toBe("srv:unpinned");
      expect(resolvedWorkspaces.leading?.project?.name).toBe("Project");
      expect(resolvedWorkspaces.items).toEqual([]);

      // Visible keys include the peek for Shift range; shortcuts exclude folded sections.
      expect(collectVisibleKeys(projection.sections, activeKey)).toEqual(["srv:unpinned"]);
      expect(collectVisibleKeys(projection.sections, null)).toEqual([]);
      expect(projection.shortcuts.shortcutTargets).toEqual([]);
    }
  });

  describe("visibility caps (7/8/9, 20/21/22, late non-Done, promoted leader)", () => {
    function makeManyWorkspaces(
      count: number,
      statusAt?: Record<number, SidebarWorkspaceEntry["statusBucket"]>,
    ) {
      const items = Array.from({ length: count }, (_, i) =>
        makeWorkspace(`w-${i + 1}`, statusAt?.[i] ?? "done", [], "project", {
          createdAt: new Date(Date.UTC(2026, 0, count - i)),
        }),
      );
      return {
        placements: items.map((x) => x.placement),
        entries: new Map(items.map((x) => [x.entry.workspaceKey, x.entry])),
      };
    }

    it.each([
      { count: 7, expectedVisible: 7, expectedMore: null },
      { count: 8, expectedVisible: 7, expectedMore: { expanded: false, hiddenCount: 1 } },
      { count: 9, expectedVisible: 7, expectedMore: { expanded: false, hiddenCount: 2 } },
    ])(
      "enforces 7-row baseline on $count Done rows in project mode",
      ({ count, expectedVisible, expectedMore }) => {
        const { placements, entries } = makeManyWorkspaces(count);
        const projection = buildSidebarProjection(
          baseInput({
            projects: [makeProject(placements)],
            pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
            workspaceEntriesByKey: entries,
          }),
        );
        const section = findSection(projection.sections, "project:project")!;
        const resolved = resolveSidebarGroupVisibility(section.rows, null);
        expect(sectionRowIds(section)).toHaveLength(expectedVisible);
        expect(resolved.more).toEqual(
          expectedMore ? { ...expectedMore, testID: "sidebar-project-show-more-project" } : null,
        );
        expect(collectVisibleKeys(projection.sections, null)).toHaveLength(expectedVisible);
        // Shortcuts include capped rows in original position (numbered 1-9).
        expect(projection.shortcuts.shortcutTargets).toHaveLength(count);
      },
    );

    it.each([
      { count: 20, expectedVisible: 20, expectedMore: null },
      { count: 21, expectedVisible: 20, expectedMore: { expanded: false, hiddenCount: 1 } },
      { count: 22, expectedVisible: 20, expectedMore: { expanded: false, hiddenCount: 2 } },
    ])(
      "enforces 20-row pinned cap regardless of running status ($count pins)",
      ({ count, expectedVisible, expectedMore }) => {
        const fixture = buildPinnedFixture(count);
        const projection = buildSidebarProjection(
          baseInput({
            projects: [makeProject(fixture.placements)],
            pinnedKeys: {
              pinnedWorkspaceKeys: fixture.pinnedWorkspaceKeys,
              pinnedAtByKey: fixture.pinnedAtByKey,
            },
            workspaceEntriesByKey: fixture.entries,
          }),
        );
        const pinned = findSection(projection.sections, "section:pinned")!;
        const resolvedPinned = resolveSidebarGroupVisibility(pinned.rows, null);
        expect(sectionRowIds(pinned)).toHaveLength(expectedVisible);
        expect(resolvedPinned.more).toEqual(
          expectedMore ? { ...expectedMore, testID: "sidebar-pinned-show-more" } : null,
        );
      },
    );

    it("promotes a selected overflow row to leading without duplicating count, and keeps its original shortcut 8", () => {
      const { placements, entries } = makeManyWorkspaces(9);
      const projection = buildSidebarProjection(
        baseInput({
          projects: [makeProject(placements)],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: entries,
        }),
      );
      const section = findSection(projection.sections, "project:project")!;
      const resolved = resolveSidebarGroupVisibility(section.rows, "srv:w-8");
      expect(resolved.leading?.key).toBe("srv:w-8");
      expect(projection.shortcuts.shortcutIndexByWorkspaceKey.get("srv:w-8")).toBe(8);
      expect(rowWorkspaceIds(resolved.items)).toEqual([
        "w-1",
        "w-2",
        "w-3",
        "w-4",
        "w-5",
        "w-6",
        "w-7",
      ]);
      // Only w-9 remains hidden (w-8 is promoted, not counted in hiddenCount).
      expect(resolved.more).toEqual({
        expanded: false,
        hiddenCount: 1,
        testID: "sidebar-project-show-more-project",
      });
      // visibleKeys walks leading first, then baseline visible rows.
      expect(collectVisibleKeys(projection.sections, "srv:w-8")).toEqual([
        "srv:w-8",
        "srv:w-1",
        "srv:w-2",
        "srv:w-3",
        "srv:w-4",
        "srv:w-5",
        "srv:w-6",
        "srv:w-7",
      ]);
    });

    it("shows all rows in normal order with no toggle when the selected row is the only overflow", () => {
      const { placements, entries } = makeManyWorkspaces(8);
      const projection = buildSidebarProjection(
        baseInput({
          projects: [makeProject(placements)],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: entries,
        }),
      );
      const section = findSection(projection.sections, "project:project")!;
      const resolved = resolveSidebarGroupVisibility(section.rows, "srv:w-8");
      expect(resolved.leading).toBeNull();
      expect(resolved.more).toBeNull();
      expect(sectionRowIds(section, "srv:w-8")).toEqual([
        "w-1",
        "w-2",
        "w-3",
        "w-4",
        "w-5",
        "w-6",
        "w-7",
        "w-8",
      ]);
    });

    it("keeps late non-Done rows visible in original order and honors expanded Show less state", () => {
      const { placements, entries } = makeManyWorkspaces(10, { 8: "running" });
      const collapsedMore = buildSidebarProjection(
        baseInput({
          projects: [makeProject(placements)],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: entries,
        }),
      );
      const section = findSection(collapsedMore.sections, "project:project")!;
      expect(sectionRowIds(section)).toEqual([
        "w-1",
        "w-2",
        "w-3",
        "w-4",
        "w-5",
        "w-6",
        "w-7",
        "w-9",
      ]);
      expect(resolveSidebarGroupVisibility(section.rows, null).more?.hiddenCount).toBe(2);

      const expandedMore = buildSidebarProjection(
        baseInput({
          projects: [makeProject(placements)],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: entries,
          expanded: new Set(["project"]),
        }),
      );
      const expandedSection = findSection(expandedMore.sections, "project:project")!;
      expect(sectionRowIds(expandedSection)).toHaveLength(10);
      expect(resolveSidebarGroupVisibility(expandedSection.rows, null).more).toEqual({
        expanded: true,
        hiddenCount: 2,
        testID: "sidebar-project-show-more-project",
      });
    });

    it("treats missing entries as Done for visibility and omits them from rendered rows and visibleKeys", () => {
      const { placements, entries } = makeManyWorkspaces(9);
      entries.delete("srv:w-3");
      const projection = buildSidebarProjection(
        baseInput({
          projects: [makeProject(placements)],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: entries,
        }),
      );
      const section = findSection(projection.sections, "project:project")!;
      expect(sectionRowIds(section)).toEqual(["w-1", "w-2", "w-4", "w-5", "w-6", "w-7"]);
      expect(collectVisibleKeys(projection.sections, null)).not.toContain("srv:w-3");
    });
  });

  describe("collapsed project aggregate status priority", () => {
    it("ranks needs_input > failed > running > waiting > attention > done when collapsed, and null when expanded", () => {
      const attention = makeWorkspace("a", "attention");
      const running = makeWorkspace("r", "running");
      const expanded = buildSidebarProjection(
        baseInput({
          projects: [makeProject([attention.placement, running.placement])],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: new Map([
            [attention.entry.workspaceKey, attention.entry],
            [running.entry.workspaceKey, running.entry],
          ]),
        }),
      );
      expect(findSection(expanded.sections, "project:project")?.header?.mark).toEqual({
        kind: "icon",
        viewKey: "project",
        uri: null,
        status: null,
      });

      const collapsed = buildSidebarProjection(
        baseInput({
          projects: [makeProject([attention.placement, running.placement])],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: new Map([
            [attention.entry.workspaceKey, attention.entry],
            [running.entry.workspaceKey, running.entry],
          ]),
          collapsedProjectKeys: new Set(["project"]),
        }),
      );
      // Deliberately differs from status bucket order: running outranks attention on a collapsed project.
      expect(findSection(collapsed.sections, "project:project")?.header?.mark).toEqual({
        kind: "icon",
        viewKey: "project",
        uri: null,
        status: "running",
      });
    });
  });

  describe("No project, Status, None, empty states, and drag capabilities", () => {
    it("places fixed No project above draggable projects and resolves No project plus target", () => {
      const scratch = makeUnownedWorkspace("scratch", "done", "srv-2");
      const main = makeWorkspace("main", "done", [], "project", { serverId: "srv-1" });
      const projection = buildSidebarProjection(
        baseInput({
          projects: [makeProject([main.placement])],
          unownedWorkspaces: [scratch.placement],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: new Map([
            [main.entry.workspaceKey, main.entry],
            [scratch.entry.workspaceKey, scratch.entry],
          ]),
          workspaceSort: "manual",
          allServerIds: ["srv-1", "srv-2"],
          connected: new Set(["srv-1", "srv-2"]),
          capabilities: new Map([
            ["srv-1", { workspaceMultiplicity: true, projectlessWorkspaces: false }],
            ["srv-2", { workspaceMultiplicity: true, projectlessWorkspaces: true }],
          ]),
        }),
      );

      const workspaces = findSection(projection.sections, "section:workspaces")!;
      expect(workspaces.body).toHaveLength(2);
      expect(workspaces.body[0]).toMatchObject({ kind: "sections", order: null });
      expect(workspaces.body[1]).toMatchObject({
        kind: "sections",
        order: { kind: "projects" },
        testID: "sidebar-project-list",
      });

      const noProject = findSection(projection.sections, "group:no-project")!;
      expect(noProject.header?.mark).toEqual({ kind: "folder" });
      expect(noProject.header?.create).toEqual({
        kind: "noProject",
        fallbackServerId: "srv-2",
        connectedCapableServerIds: ["srv-2"],
        testID: "sidebar-no-project-new-workspace",
      });
      if (noProject.header?.create?.kind === "noProject") {
        expect(resolveNoProjectCreateServerId(noProject.header.create, "srv-1")).toBe("srv-2");
        expect(resolveNoProjectCreateServerId(noProject.header.create, "srv-2")).toBe("srv-2");
      }
      expect(noProject.header?.menu).toBeNull();
      expect(noProject.rows).toMatchObject({ kind: "all", order: null });

      const project = findSection(projection.sections, "project:project")!;
      expect(project.orderKey).toBe("project");
      expect(project.rows).toMatchObject({
        kind: "all",
        order: { kind: "workspaces", viewKey: "project" },
      });

      // No project rows come before project rows in shortcut order.
      expect(projection.shortcuts.shortcutTargets).toEqual([
        { serverId: "srv-2", workspaceId: "scratch" },
        { serverId: "srv-1", workspaceId: "main" },
      ]);
    });

    it("ignores stale fold keys for headerless flat 'all' group in none mode", () => {
      const projection = buildSidebarProjection(
        baseInput({
          groupMode: "none",
          collapsedWorkspaceGroupKeys: new Set(["all"]),
        }),
      );
      const flat = findSection(projection.sections, "flat:all")!;
      expect(flat.header).toBeNull();
      expect(sectionRowIds(flat)).toEqual(["unpinned"]);
      expect(projection.shortcuts.shortcutTargets).toEqual([
        { serverId: "srv", workspaceId: "pinned" },
        { serverId: "srv", workspaceId: "unpinned" },
      ]);
    });

    it("emits clearFilters body when sidebarFilterEmpty and addOrImport when project mode has zero groups", () => {
      const filteredEmpty = buildSidebarProjection(
        baseInput({
          projects: [],
          unownedWorkspaces: [],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: new Map(),
          hasActiveFilter: true,
          sidebarFilterEmpty: true,
        }),
      );
      const wsFiltered = findSection(filteredEmpty.sections, "section:workspaces")!;
      expect(wsFiltered.header?.displayMenu).toBe(true);
      expect(wsFiltered.body).toEqual([{ kind: "empty", view: "clearFilters" }]);

      const projectEmpty = buildSidebarProjection(
        baseInput({
          projects: [],
          unownedWorkspaces: [],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: new Map(),
        }),
      );
      const wsProjectEmpty = findSection(projectEmpty.sections, "section:workspaces")!;
      expect(wsProjectEmpty.header?.displayMenu).toBe(true);
      expect(wsProjectEmpty.body).toEqual([{ kind: "empty", view: "addOrImport" }]);

      const statusEmpty = buildSidebarProjection(
        baseInput({
          groupMode: "status",
          projects: [],
          unownedWorkspaces: [],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: new Map(),
        }),
      );
      const wsStatusEmpty = findSection(statusEmpty.sections, "section:workspaces")!;
      expect(wsStatusEmpty.header?.displayMenu).toBe(true);
      expect(wsStatusEmpty.body).toEqual([]);
    });

    it("preserves project-name source distinction between placement (project mode) and entry (status/none)", () => {
      const merged = makeWorkspace("m1", "running", [], "project", {
        projectName: "Merged Name",
        entryProjectName: "Host Local Name",
      });
      const projectProjection = buildSidebarProjection(
        baseInput({
          groupMode: "project",
          projects: [makeProject([merged.placement], "project", { projectName: "Merged Name" })],
          pinnedKeys: {
            pinnedWorkspaceKeys: [merged.placement.workspaceKey],
            pinnedAtByKey: { [merged.placement.workspaceKey]: "2026-07-12T12:00:00.000Z" },
          },
          workspaceEntriesByKey: new Map([[merged.entry.workspaceKey, merged.entry]]),
        }),
      );
      const projectPinnedRow = collectAllRows(projectProjection.sections)[0]!;
      expect(projectPinnedRow.project?.name).toBe("Merged Name");

      const statusProjection = buildSidebarProjection(
        baseInput({
          groupMode: "status",
          projects: [makeProject([merged.placement], "project", { projectName: "Merged Name" })],
          pinnedKeys: {
            pinnedWorkspaceKeys: [merged.placement.workspaceKey],
            pinnedAtByKey: { [merged.placement.workspaceKey]: "2026-07-12T12:00:00.000Z" },
          },
          workspaceEntriesByKey: new Map([[merged.entry.workspaceKey, merged.entry]]),
        }),
      );
      const statusPinnedRow = collectAllRows(statusProjection.sections)[0]!;
      expect(statusPinnedRow.project?.name).toBe("Host Local Name");
    });

    it("matches buildSidebarShortcutsProjection with buildSidebarProjection across all modes", () => {
      for (const groupMode of ["project", "status", "none"] as const) {
        const input = baseInput({ groupMode });
        const full = buildSidebarProjection(input);
        const light = buildSidebarShortcutsProjection(input);
        expect(light.shortcuts.shortcutTargets).toEqual(full.shortcuts.shortcutTargets);
      }
    });

    it("applies cold root selectionEnabled gate in project mode while keeping status/none direct", () => {
      const selected = { serverId: "srv", workspaceId: "unpinned" };
      expect(
        resolveEffectiveSidebarSelection({
          groupMode: "project",
          selected,
          selectionEnabled: false,
        }),
      ).toBeNull();
      expect(
        resolveEffectiveSidebarSelection({
          groupMode: "project",
          selected,
          selectionEnabled: true,
        }),
      ).toBe(selected);
      expect(
        resolveEffectiveSidebarSelection({
          groupMode: "status",
          selected,
          selectionEnabled: false,
        }),
      ).toBe(selected);
      expect(
        resolveEffectiveSidebarSelection({
          groupMode: "none",
          selected,
          selectionEnabled: false,
        }),
      ).toBe(selected);
    });

    it("resolves preferred online capable host imperatively for multi-host project and No project create targets", () => {
      const host1 = { serverId: "srv-1", projectId: "prj-1", iconWorkingDir: "/repo/a" };
      const host2 = { serverId: "srv-2", projectId: "prj-2", iconWorkingDir: "/repo/b" };
      const target = {
        kind: "inProject" as const,
        fallbackHost: host1,
        connectedHosts: [host2],
        displayName: "Project",
        testID: "test",
        ghostTestID: "ghost",
      };
      expect(resolveProjectCreateHost(target, "srv-2").serverId).toBe("srv-2");
      // Offline active host falls back to fallbackHost.
      expect(resolveProjectCreateHost(target, "srv-1").serverId).toBe("srv-1");
      expect(resolveProjectCreateHost(target, null).serverId).toBe("srv-1");

      const noProjectTarget = {
        kind: "noProject" as const,
        fallbackServerId: "srv-1",
        connectedCapableServerIds: ["srv-1", "srv-2"],
        testID: "test-no-project",
      };
      expect(resolveNoProjectCreateServerId(noProjectTarget, "srv-2")).toBe("srv-2");
      expect(resolveNoProjectCreateServerId(noProjectTarget, "srv-offline")).toBe("srv-1");
      expect(resolveNoProjectCreateServerId(noProjectTarget, null)).toBe("srv-1");
    });
  });

  type Statuses = Record<string, SidebarWorkspaceEntry["statusBucket"]>;

  /** "child<parent" names a chat under another chat; "child" is one under its workspace. */
  function makeChats(specs: readonly string[], statuses: Statuses): SidebarWorkspaceEntry["chats"] {
    return {
      mainAgentId: "main",
      nested: specs.map((spec) => {
        const [agentId = "", parentAgentId] = spec.split("<");
        return {
          agentId,
          title: agentId,
          parentAgentId: parentAgentId ?? null,
          statusBucket: statuses[agentId] ?? "done",
        };
      }),
    };
  }

  /** "child<parent" names a workspace with a parent; "child" is one without. */
  function nestedInput(options: {
    specs: string[];
    /** The nested chats of a workspace, by its id. */
    chats?: Record<string, string[]>;
    /** Workspace ids, or "#agent" for a chat. */
    folded?: string[];
    /** By workspace or agent id. */
    statuses?: Statuses;
    overrides?: Partial<ProjectionInput>;
  }): ProjectionInput {
    const statuses = options.statuses ?? {};
    const items = options.specs.map((spec) => {
      const [id = "", parentId] = spec.split("<");
      const workspace = makeWorkspace(id, statuses[id]);
      if (parentId) workspace.placement.parentWorkspaceKey = `srv:${parentId}`;
      const chats = options.chats?.[id];
      if (chats) workspace.entry.chats = makeChats(chats, statuses);
      return workspace;
    });
    const { placements, entries } = makeWorkspaceCollection(items);
    return baseInput({
      projects: [makeProject(placements)],
      pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
      workspaceEntriesByKey: entries,
      collapsedWorkspaceKeys: new Set(options.folded?.map(rowKeyFromName)),
      ...options.overrides,
    });
  }

  /** A chat's row is named "#agent", so it never looks like a workspace's. */
  function rowKeyFromName(name: string): string {
    return name.startsWith("#") ? `srv:chat:${name.slice(1)}` : `srv:${name}`;
  }

  function rowName(row: SidebarRowPlacement): string {
    return row.chat ? `#${row.chat.agentId}` : workspaceIdFromKey(row.key);
  }

  /** The rows of a section as drawn: an indent per level, and the open row under its fold. */
  function sectionView(
    input: ProjectionInput,
    options: { section: string; open?: string; openChat?: string },
  ) {
    const workspaceKey = options.open ? `srv:${options.open}` : null;
    const rowKey = options.openChat ? rowKeyFromName(`#${options.openChat}`) : workspaceKey;
    const { sections } = buildSidebarProjection(input);
    const resolved = resolveSidebarGroupVisibility(
      findSection(sections, options.section)?.rows ?? null,
      rowKey,
      workspaceKey,
    );
    const lines = resolved.items.flatMap((row) => {
      const line = `${"  ".repeat(row.nesting?.depth ?? 0)}${rowName(row)}`;
      const peek = findRowUnderFold([row], rowKey);
      return peek ? [line, `${line} peeks at ${rowName(peek)}`] : [line];
    });
    return {
      lines,
      items: resolved.items,
      /** The rows with an arrow: "name count", and "!" when a row below waits on the user. */
      foldLines: resolved.items.flatMap((row) =>
        row.nesting && row.nesting.descendantCount > 0
          ? [
              `${rowName(row)} ${row.nesting.descendantCount}${row.nesting.descendantNeedsInput ? "!" : ""}`,
            ]
          : [],
      ),
      leading: resolved.leading ? rowName(resolved.leading) : null,
      hiddenCount: resolved.more?.hiddenCount ?? 0,
      visibleIds: collectVisibleKeys(sections, rowKey, workspaceKey).map(workspaceIdFromKey),
    };
  }

  function shortcutIds(input: ProjectionInput): string[] {
    return buildSidebarProjection(input).shortcuts.shortcutTargets.map(
      (target) => target.workspaceId,
    );
  }

  function chatLines(ids: readonly string[]): string[] {
    return ids.map((id) => `  #${id}`);
  }

  function projectView(input: ProjectionInput, open?: string, openChat?: string) {
    return sectionView(input, { section: "project:project", open, openChat });
  }

  describe("nested workspaces", () => {
    const sixDone = ["d1", "d2", "d3", "d4", "d5", "d6"];

    it("numbers project rows in tree order and skips those under a folded parent", () => {
      const specs = ["child<parent", "other", "parent"];

      expect(shortcutIds(nestedInput({ specs }))).toEqual(["other", "parent", "child"]);
      expect(shortcutIds(nestedInput({ specs, folded: ["parent"] }))).toEqual(["other", "parent"]);
    });

    it("keeps status grouping flat, whatever is folded", () => {
      const projection = buildSidebarProjection(
        nestedInput({
          specs: ["child<parent", "other", "parent"],
          folded: ["parent"],
          overrides: { groupMode: "status" },
        }),
      );

      expect(sectionRowIds(findSection(projection.sections, "status:done"))).toHaveLength(3);
      expect(projection.shortcuts.shortcutTargets).toHaveLength(3);
    });

    it("counts tree rows against the limit in the order they are shown", () => {
      const view = projectView(nestedInput({ specs: [...sixDone, "p", "x", "c<p"] }));

      expect(view.lines).toEqual([...sixDone, "p"]);
      expect(view.hiddenCount).toBe(2);
      // The arrow stays: the parent has a child, though the limit hides it.
      expect(view.items[6]?.nesting).toMatchObject({ descendantCount: 1, folded: false });
    });

    it("shows a done parent past the limit when a row under it is active", () => {
      const open = projectView(
        nestedInput({
          specs: [...sixDone, "d7", "p", "c<p", "c2<p"],
          statuses: { c: "running" },
        }),
      );
      const folded = projectView(
        nestedInput({
          specs: [...sixDone, "d7", "p", "c<p", "g<c", "d8"],
          statuses: { g: "needs_input" },
          folded: ["p"],
        }),
      );

      expect(open.lines).toEqual([...sixDone, "d7", "p", "  c"]);
      expect(open.hiddenCount).toBe(1);
      expect(folded.lines).toEqual([...sixDone, "d7", "p"]);
      expect(folded.hiddenCount).toBe(1);
    });

    it("leads with the open row that the limit hides", () => {
      const view = projectView(nestedInput({ specs: [...sixDone, "p", "c<p", "x"] }), "c");

      expect(view.leading).toBe("c");
      expect(view.lines).toEqual([...sixDone, "p"]);
      expect(view.hiddenCount).toBe(1);
    });

    it("keeps the open row under the folded parent that hides it", () => {
      const view = projectView(
        nestedInput({ specs: ["p", "c<p", "g<c", "x"], folded: ["p", "c"] }),
        "g",
      );

      expect(view.lines).toEqual(["p", "p peeks at g", "x"]);
      expect(view.leading).toBeNull();
      expect(view.visibleIds).toEqual(["p", "g", "x"]);
    });

    it("shows no second row for an open folded parent", () => {
      expect(projectView(nestedInput({ specs: ["p", "c<p"], folded: ["p"] }), "p").lines).toEqual([
        "p",
      ]);
    });

    it("leads with the open row when the limit hides the folded parent over it", () => {
      const specs = [...sixDone, "d7", "p", "c<p"];
      const limited = projectView(nestedInput({ specs, folded: ["p"] }), "c");
      const expanded = projectView(
        nestedInput({ specs, folded: ["p"], overrides: { expanded: new Set(["project"]) } }),
        "c",
      );

      expect(limited.leading).toBe("c");
      expect(limited.lines).toEqual([...sixDone, "d7"]);
      expect(limited.hiddenCount).toBe(1);
      expect(limited.visibleIds).toEqual(["c", ...sixDone, "d7"]);
      expect(expanded.leading).toBeNull();
      expect(expanded.lines).toEqual([...sixDone, "d7", "p", "p peeks at c"]);
    });

    it("leads with the open row when its folded parent is under a parent that the limit hides", () => {
      const view = projectView(
        nestedInput({ specs: [...sixDone, "d7", "p", "c<p", "g<c"], folded: ["c"] }),
        "g",
      );

      expect(view.leading).toBe("g");
      expect(view.lines).toEqual([...sixDone, "d7"]);
      expect(view.hiddenCount).toBe(2);
    });

    it("gives a folded parent the most urgent status under it and an open one none", () => {
      const specs = ["p", "c<p", "g<c"];
      const statuses = { p: "running", c: "done", g: "failed" } as const;
      const statusOf = (folded: string[]) =>
        projectView(nestedInput({ specs, statuses, folded })).items[0]?.nesting?.foldedStatusBucket;

      expect(statusOf(["p"])).toBe("failed");
      expect(statusOf([])).toBeUndefined();
    });

    it("counts only the rows that Show more reveals", () => {
      const specs = [...sixDone, "d7", "p", "c1<p", "c2<p"];

      expect(projectView(nestedInput({ specs })).hiddenCount).toBe(3);
      expect(projectView(nestedInput({ specs, folded: ["p"] })).hiddenCount).toBe(1);
      const shown = projectView(
        nestedInput({ specs, folded: ["p"], overrides: { expanded: new Set(["project"]) } }),
      );
      expect(shown.lines).toEqual([...sixDone, "d7", "p"]);
    });

    it("folds a collapsed project to the open row, at any depth", () => {
      const view = projectView(
        nestedInput({
          specs: ["p", "c<p"],
          folded: ["p"],
          overrides: { collapsedProjectKeys: new Set(["project"]) },
        }),
        "c",
      );

      expect(view.leading).toBe("c");
      expect(view.lines).toEqual([]);
    });

    it("reuses the rows of an unchanged tree, the hidden ones included", () => {
      const options = { specs: ["p", "c<p", "x"], folded: ["p"] };
      const first = buildSidebarProjection(nestedInput(options));

      expect(buildSidebarProjection(nestedInput(options), first)).toBe(first);
    });
  });

  describe("nested chats", () => {
    const sevenWorkspaces = ["w1", "w2", "w3", "w4", "w5", "w6", "w7"];
    const tenChats = ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10"];

    it.each([
      { groupMode: "project", section: "project:project" },
      { groupMode: "status", section: "status:done" },
      { groupMode: "none", section: "flat:all" },
    ] as const)("stand under their workspace in $groupMode grouping", ({ groupMode, section }) => {
      const input = nestedInput({
        specs: ["a"],
        chats: { a: ["second", "grandchild<first", "first"] },
        overrides: { groupMode },
      });

      expect(sectionView(input, { section }).lines).toEqual([
        "a",
        "  #second",
        "  #first",
        "    #grandchild",
      ]);
    });

    it("stand under a pinned workspace and under one without a project", () => {
      const pinned = makeWorkspace("pinned");
      const loose = makeUnownedWorkspace("loose");
      pinned.entry.chats = makeChats(["a"], {});
      loose.entry.chats = makeChats(["b"], {});
      const input = baseInput({
        projects: [makeProject([pinned.placement])],
        unownedWorkspaces: [loose.placement],
        workspaceEntriesByKey: new Map([
          [pinned.entry.workspaceKey, pinned.entry],
          [loose.entry.workspaceKey, loose.entry],
        ]),
      });

      expect(sectionView(input, { section: "section:pinned" }).lines).toEqual(["pinned", "  #a"]);
      expect(sectionView(input, { section: `group:${NO_PROJECT_GROUP_KEY}` }).lines).toEqual([
        "loose",
        "  #b",
      ]);
    });

    it("stand above the workspaces nested under the same one", () => {
      const view = projectView(
        nestedInput({ specs: ["top", "nested<top"], chats: { top: ["a"], nested: ["b"] } }),
      );

      expect(view.lines).toEqual(["top", "  #a", "  nested", "    #b"]);
    });

    for (const groupMode of ["project", "status"] as const) {
      it(`get no number in ${groupMode} grouping`, () => {
        const specs = ["child<parent", "other", "parent"];
        const withoutChats = buildSidebarProjection(
          nestedInput({ specs, overrides: { groupMode } }),
        );
        const withChats = buildSidebarProjection(
          nestedInput({
            specs,
            chats: { child: ["a"], other: ["b"], parent: ["c"] },
            overrides: { groupMode },
          }),
        );

        expect(withChats.shortcuts.shortcutTargets).toHaveLength(3);
        expect(withChats.shortcuts.shortcutTargets).toEqual(withoutChats.shortcuts.shortcutTargets);
      });
    }

    it("count at the arrow with the workspaces below, and mark every row above one that waits", () => {
      const options = {
        specs: ["top", "nested<top", "leaf<nested", "alone"],
        chats: { top: ["child", "grandchild<child"], leaf: ["inner"] },
      };
      const foldLines = (statuses: Statuses, folded?: string[]) =>
        projectView(nestedInput({ ...options, statuses, folded })).foldLines;

      expect(foldLines({})).toEqual(["top 5", "#child 1", "nested 2", "leaf 1"]);
      expect(foldLines({ grandchild: "needs_input" })).toEqual([
        "top 5!",
        "#child 1!",
        "nested 2",
        "leaf 1",
      ]);
      expect(foldLines({ leaf: "needs_input" })).toEqual([
        "top 5!",
        "#child 1",
        "nested 2!",
        "leaf 1",
      ]);
      expect(foldLines({ grandchild: "needs_input" }, ["top"])).toEqual(["top 5!"]);
    });

    it("give a folded project and a folded row their status", () => {
      const options = {
        specs: ["a"],
        chats: { a: ["chat"] },
        statuses: { chat: "failed" } as const,
      };
      const collapsed = buildSidebarProjection(
        nestedInput({
          ...options,
          overrides: { collapsedProjectKeys: new Set(["project"]) },
        }),
      );
      const folded = projectView(nestedInput({ ...options, folded: ["a"] }));

      expect(findSection(collapsed.sections, "project:project")?.header?.mark).toMatchObject({
        status: "failed",
      });
      expect(folded.items[0]?.nesting?.foldedStatusBucket).toBe("failed");
    });

    it("show seven per workspace, the active and the open one, and take no workspace's place", () => {
      const options = {
        specs: sevenWorkspaces,
        chats: { w1: tenChats },
        statuses: { c9: "running" } as const,
      };
      const limited = projectView(nestedInput(options), "w1", "c10");
      const expanded = projectView(
        nestedInput({ ...options, overrides: { expanded: new Set(["project"]) } }),
        "w1",
        "c10",
      );

      expect(limited.lines).toEqual([
        "w1",
        ...chatLines(["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c9", "c10"]),
        ...sevenWorkspaces.slice(1),
      ]);
      expect(limited.hiddenCount).toBe(1);
      expect(limited.leading).toBeNull();
      expect(expanded.lines).toEqual(["w1", ...chatLines(tenChats), ...sevenWorkspaces.slice(1)]);
      expect(expanded.hiddenCount).toBe(1);
    });

    it("show the parents of the open one, also when a fold hides it", () => {
      const options = { specs: ["w"], chats: { w: [...tenChats, "leaf<c10"] } };
      const open = projectView(nestedInput(options), "w", "leaf");
      const folded = projectView(nestedInput({ ...options, folded: ["#c10"] }), "w", "leaf");

      expect(open.lines.slice(-2)).toEqual(["  #c10", "    #leaf"]);
      expect(folded.lines.slice(-2)).toEqual(["  #c10", "  #c10 peeks at #leaf"]);
    });

    it("count as hidden with the workspace that the limit hides", () => {
      const view = projectView(
        nestedInput({ specs: [...sevenWorkspaces, "w8"], chats: { w8: ["a", "b"] } }),
      );

      expect(view.lines).toEqual(sevenWorkspaces);
      expect(view.hiddenCount).toBe(3);
    });

    it("show with their open workspace when it is the only one past the limit", () => {
      const view = projectView(
        nestedInput({ specs: [...sevenWorkspaces, "w8"], chats: { w8: ["a", "b"] } }),
        "w8",
        "a",
      );

      expect(view.lines).toEqual([...sevenWorkspaces, "w8", "  #a", "  #b"]);
      expect(view.leading).toBeNull();
      expect(view.hiddenCount).toBe(0);
    });

    it("show a done workspace past the limit while one of them is active", () => {
      const view = projectView(
        nestedInput({
          specs: [...sevenWorkspaces, "w8"],
          chats: { w8: ["a"] },
          statuses: { a: "needs_input" },
        }),
      );

      expect(view.lines).toEqual([...sevenWorkspaces, "w8", "  #a"]);
    });

    it("keep twenty workspaces in Pinned, whatever their status", () => {
      const pinned = buildPinnedFixture(22);
      const first = pinned.entries.get("srv:p-1");
      if (first) first.chats = makeChats(["a"], {});
      const view = sectionView(
        baseInput({
          projects: [makeProject(pinned.placements)],
          pinnedKeys: {
            pinnedWorkspaceKeys: pinned.pinnedWorkspaceKeys,
            pinnedAtByKey: pinned.pinnedAtByKey,
          },
          workspaceEntriesByKey: pinned.entries,
        }),
        { section: "section:pinned" },
      );

      expect(view.lines).toHaveLength(21);
      expect(view.lines.slice(0, 3)).toEqual(["p-1", "  #a", "p-2"]);
      expect(view.hiddenCount).toBe(2);
    });

    it("peek under the fold that hides the open one", () => {
      const options = {
        specs: ["top", "other"],
        chats: { top: ["child", "grandchild<child"] },
      };
      const underWorkspace = projectView(
        nestedInput({ ...options, folded: ["top"] }),
        "top",
        "grandchild",
      );
      const underChat = projectView(
        nestedInput({ ...options, folded: ["#child"] }),
        "top",
        "grandchild",
      );

      expect(underWorkspace.lines).toEqual(["top", "top peeks at #grandchild", "other"]);
      expect(underWorkspace.visibleIds).toEqual(["top", "other"]);
      expect(underChat.lines).toEqual([
        "top",
        "  #child",
        "  #child peeks at #grandchild",
        "other",
      ]);
      expect(underChat.leading).toBeNull();
    });

    it("are led by their workspace when the limit or a collapsed project hides it", () => {
      const chats = { top: ["child"] };
      const limited = projectView(
        nestedInput({ specs: [...sevenWorkspaces, "top", "other"], chats }),
        "top",
        "child",
      );
      const collapsed = projectView(
        nestedInput({
          specs: ["top", "other"],
          chats,
          overrides: { collapsedProjectKeys: new Set(["project"]) },
        }),
        "top",
        "child",
      );

      expect(limited.leading).toBe("top");
      expect(limited.lines).toEqual(sevenWorkspaces);
      expect(limited.hiddenCount).toBe(2);
      expect(limited.visibleIds).toEqual(["top", ...sevenWorkspaces]);
      expect(collapsed.leading).toBe("top");
      expect(collapsed.lines).toEqual([]);
    });

    it("keep the rows when a title changes, and renew them when a chat comes or goes", () => {
      const options = { specs: ["a", "b"], chats: { a: ["first"] } };
      const first = buildSidebarProjection(nestedInput(options));
      const renamedInput = nestedInput(options);
      const renamed = renamedInput.workspaceEntriesByKey.get("srv:a");
      const chat = renamed?.chats?.nested[0];
      if (renamed?.chats && chat) {
        renamed.chats = { ...renamed.chats, nested: [{ ...chat, title: "Renamed" }] };
      }
      expect(renamed?.chats?.nested[0]?.title).toBe("Renamed");
      const grown = buildSidebarProjection(
        nestedInput({ ...options, chats: { a: ["second", "first"] } }),
        first,
      );

      expect(buildSidebarProjection(renamedInput, first)).toBe(first);
      expect(sectionRowIds(findSection(grown.sections, "project:project"))).toEqual([
        "a",
        "chat:second",
        "chat:first",
        "b",
      ]);
    });
  });

  describe("structural sharing", () => {
    it("reuses the entire projection on an in-place single-row diffStat/title update", () => {
      const a = makeWorkspace("a", "done", [], "p1", { projectName: "P1" });
      const b = makeWorkspace("b", "done", [], "p2", { projectName: "P2" });
      const p1 = makeProject([a.placement], "p1", { projectName: "P1" });
      const p2 = makeProject([b.placement], "p2", { projectName: "P2" });
      const initialInput = baseInput({
        projects: [p1, p2],
        pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
        workspaceEntriesByKey: new Map([
          [a.entry.workspaceKey, a.entry],
          [b.entry.workspaceKey, b.entry],
        ]),
        projectNamesByViewKey: new Map([
          ["p1", "P1"],
          ["p2", "P2"],
        ]),
      });

      const first = buildSidebarProjection(initialInput);
      const updatedB = { ...b.entry, name: "renamed-b", diffStat: { additions: 10, deletions: 2 } };
      const second = buildSidebarProjection(
        {
          ...initialInput,
          workspaceEntriesByKey: new Map([
            [a.entry.workspaceKey, a.entry],
            [updatedB.workspaceKey, updatedB],
          ]),
        },
        first,
      );

      // Because live entry fields do not live in SidebarRowPlacement, the entire structural
      // projection keeps its exact reference identity.
      expect(second).toBe(first);
      expect(second.sections).toBe(first.sections);
      expect(second.shortcuts).toBe(first.shortcuts);
    });

    it("moves a row between sections cleanly when its status bucket changes in status mode", () => {
      const a = makeWorkspace("a", "done", [], "p1", { projectName: "P1" });
      const b = makeWorkspace("b", "done", [], "p2", { projectName: "P2" });
      const initialInput = baseInput({
        groupMode: "status",
        projects: [
          makeProject([a.placement], "p1", { projectName: "P1" }),
          makeProject([b.placement], "p2", { projectName: "P2" }),
        ],
        pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
        workspaceEntriesByKey: new Map([
          [a.entry.workspaceKey, a.entry],
          [b.entry.workspaceKey, b.entry],
        ]),
      });

      const first = buildSidebarProjection(initialInput);
      expect(sectionRowIds(findSection(first.sections, "status:done"))).toEqual(["a", "b"]);
      expect(findSection(first.sections, "status:running")).toBeUndefined();

      const second = buildSidebarProjection(
        {
          ...initialInput,
          workspaceEntriesByKey: new Map([
            [a.entry.workspaceKey, a.entry],
            [b.entry.workspaceKey, { ...b.entry, statusBucket: "running" }],
          ]),
        },
        first,
      );

      expect(second).not.toBe(first);
      expect(sectionRowIds(findSection(second.sections, "status:running"))).toEqual(["b"]);
      expect(sectionRowIds(findSection(second.sections, "status:done"))).toEqual(["a"]);
    });
  });

  describe("ungrouped sort modes", () => {
    function ungroupedInput(workspaceSort: SidebarSort): ProjectionInput {
      const pinned = makeWorkspace("pinned", "running");
      const old = makeWorkspace("old", "done", [], "project", {
        name: "alpha",
        createdAt: new Date("2026-01-01T00:00:00Z"),
        statusEnteredAt: new Date("2026-03-02T00:00:00Z"),
      });
      const recent = makeWorkspace("recent", "done", [], "project", {
        name: "zulu",
        createdAt: new Date("2026-02-01T00:00:00Z"),
        statusEnteredAt: new Date("2026-03-01T00:00:00Z"),
      });
      return baseInput({
        groupMode: "none",
        workspaceSort,
        projects: [makeProject([pinned.placement, old.placement, recent.placement])],
        pinnedKeys: {
          pinnedWorkspaceKeys: [pinned.placement.workspaceKey],
          pinnedAtByKey: { [pinned.placement.workspaceKey]: "2026-07-12T12:00:00.000Z" },
        },
        workspaceEntriesByKey: new Map([
          [pinned.entry.workspaceKey, pinned.entry],
          [old.entry.workspaceKey, old.entry],
          [recent.entry.workspaceKey, recent.entry],
        ]),
      });
    }

    it("supports created, statusChange, unsupported manual -> created, and name fallback when sort times unsupported", () => {
      const created = buildSidebarProjection(ungroupedInput("created"));
      expect(sectionRowIds(findSection(created.sections, "flat:all"))).toEqual(["recent", "old"]);

      const byStatusChange = buildSidebarProjection(ungroupedInput("statusChange"));
      expect(sectionRowIds(findSection(byStatusChange.sections, "flat:all"))).toEqual([
        "old",
        "recent",
      ]);

      const manualFallback = buildSidebarProjection(ungroupedInput("manual"));
      expect(sectionRowIds(findSection(manualFallback.sections, "flat:all"))).toEqual([
        "recent",
        "old",
      ]);

      const unsupportedTimes = buildSidebarProjection({
        ...ungroupedInput("created"),
        workspaceSortSupported: false,
      });
      expect(sectionRowIds(findSection(unsupportedTimes.sections, "flat:all"))).toEqual([
        "old",
        "recent",
      ]);
    });

    it("sorts status mode buckets in Needs input -> Failed -> Ready to review -> Working -> Waiting -> Done order", () => {
      const wDone = makeWorkspace("done", "done");
      const wWaiting = makeWorkspace("waiting", "waiting");
      const wRunning = makeWorkspace("running", "running");
      const wAttention = makeWorkspace("attention", "attention");
      const wFailed = makeWorkspace("failed", "failed");
      const wNeedsInput = makeWorkspace("needs", "needs_input");
      const all = [wDone, wWaiting, wRunning, wAttention, wFailed, wNeedsInput];

      const { placements, entries } = makeWorkspaceCollection(all);

      const projection = buildSidebarProjection(
        baseInput({
          groupMode: "status",
          projects: [makeProject(placements)],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: entries,
        }),
      );
      const statusSections = childSectionsOf(
        findSection(projection.sections, "section:workspaces"),
      );
      expect(sectionKeys(statusSections)).toEqual([
        "status:needs_input",
        "status:failed",
        "status:attention",
        "status:running",
        "status:waiting",
        "status:done",
      ]);
      expect(PINNED_EXPAND_KEY).toBe("pinned");
      expect(NO_PROJECT_GROUP_KEY).toBe("no-project");
    });

    it("reuses projection and section references when freshly constructed inputs are value-identical", () => {
      const buildFreshInput = (): ProjectionInput => {
        const first = makeWorkspace("first", "running", [], "project");
        const badge = {
          serverId: "srv",
          label: "Srv",
          color: "blue" as const,
          icon: "laptop" as const,
          showLabel: true,
        };
        return baseInput({
          projects: [
            {
              ...makeProject([first.placement], "project"),
              hosts: [
                {
                  serverId: "srv",
                  projectId: "prj-project",
                  iconWorkingDir: "/repo/project",
                  worktreeSupport: "supported",
                },
              ],
            },
          ],
          pinnedKeys: { pinnedWorkspaceKeys: [], pinnedAtByKey: {} },
          workspaceEntriesByKey: new Map([[first.entry.workspaceKey, first.entry]]),
          badges: new Map([["srv", badge]]),
          icons: new Map([["project", "data:image/png;base64,AAAA"]]),
        });
      };

      const firstProjection = buildSidebarProjection(buildFreshInput());
      const secondProjection = buildSidebarProjection(buildFreshInput(), firstProjection);

      expect(secondProjection).toBe(firstProjection);
      expect(secondProjection.sections).toBe(firstProjection.sections);
    });
  });
});
