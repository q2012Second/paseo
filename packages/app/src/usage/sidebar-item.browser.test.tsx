import React, { act, Profiler, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { View } from "react-native";
import { i18n } from "@/i18n/i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  PointerCapabilitiesProvider,
  type PointerCapabilitiesSource,
} from "@/hooks/pointer-capabilities";
import { MIN_METER_WIDTH, type PinnedUsageSource, type UsageSidebarItemState } from "./pinned";
import { UsageItemButton, UsageSidebarRoot } from "./sidebar-item";
import { useUsageSummaryLines } from "./summary-lines";

beforeEach(() => vi.stubGlobal("React", React));

interface Mounted {
  root: Root;
  container: HTMLDivElement;
}

const mounted: Mounted[] = [];

const WIDTH_320 = { width: 320 };
const WIDTH_244 = { width: 244 };
const WIDTH_90 = { width: 90 };
const NOOP = () => {};
const ICON_BOX = { width: 14, height: 14 };

// Browser tests stub the SVG renderer to nothing, which leaves the icon box empty with no area
// for a pointer to rest on.
vi.mock("./source-icon", () => ({
  UsageSourceIcon: () => <View style={ICON_BOX} />,
}));

function makeSource(percent: string, account = "acct"): PinnedUsageSource {
  const name = `Claude (${account})`;
  return {
    key: `claude:${account}`,
    name,
    icon: null,
    tag: null,
    hasError: false,
    values: [
      {
        key: `claude:${account}/5h`,
        label: `Claude 5h ${percent}`,
        valueText: percent,
        shortLabel: "5h",
        compactLabel: "5h",
        meter: { percent: 31, tone: "default" },
        hint: { text: `Session ${percent} used`, resetsAt: null, retained: false },
      },
    ],
  };
}

const STATE_1: UsageSidebarItemState = {
  kind: "summary",
  sources: [makeSource("31%")],
  complete: true,
};
const STATE_2: UsageSidebarItemState = {
  kind: "summary",
  sources: [makeSource("88%")],
  complete: true,
};
const LOADING_STATE: UsageSidebarItemState = { kind: "loading" };
const ENTRY_STATE: UsageSidebarItemState = { kind: "entry" };

let itemCommits = 0;
function handleProfilerRender() {
  itemCommits += 1;
}

/** Mounts a row in a padded box of the given width; `render` replaces what this row shows. */
function mountRow(node: ReactNode, width: number) {
  const container = document.createElement("div");
  container.style.cssText = `width:${width}px;padding:8px;`;
  document.body.appendChild(container);
  const root = createRoot(container);
  const render = (next: ReactNode) => {
    act(() => {
      root.render(<I18nextProvider i18n={i18n}>{next}</I18nextProvider>);
    });
  };
  render(node);
  mounted.push({ root, container });
  return { container, render };
}

function mount(node: ReactNode, rowStyle = WIDTH_244): HTMLDivElement {
  return mountRow(<View style={rowStyle}>{node}</View>, 260).container;
}

afterEach(() => {
  itemCommits = 0;
  useUsageSummaryLines.setState({ lines: 1 });
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.container.remove();
  }
});

describe("UsageItemButton measurement and hover stability", () => {
  it("unmounts off-screen measurement copies once settled and avoids re-rendering PinnedUsageLine on hover/press", async () => {
    itemCommits = 0;

    const container = mount(
      <Profiler id="usage-item" onRender={handleProfilerRender}>
        <UsageItemButton
          label="Usage"
          state={STATE_1}
          errorLabel="Error"
          onPress={NOOP}
          typographyKey="14:system"
        />
      </Profiler>,
    );

    // Wait for layout measurement to settle and visible summary to appear.
    await expect
      .poll(() =>
        container.querySelector('[data-testid="sidebar-usage"]')?.getAttribute("aria-busy"),
      )
      .toBe("false");
    expect(
      container.querySelector('[data-testid="sidebar-usage-pinned-value"]')?.textContent,
    ).toContain("31%");

    // Once settled, the hidden off-screen measurement container is removed from the DOM.
    const trigger = container.querySelector('[data-testid="sidebar-usage"]');
    if (!(trigger instanceof HTMLElement)) throw new Error("sidebar-usage missing");
    await expect.poll(() => container.querySelectorAll('[aria-hidden="true"]').length).toBe(0);
    expect(trigger.parentElement?.children.length).toBe(1);
    expect(container.querySelectorAll('[data-testid="sidebar-usage-source"]').length).toBe(1);

    // Hover and press interactions must not re-render UsageItemButton or remount measurement copies.
    itemCommits = 0;

    act(() => {
      trigger.dispatchEvent(
        new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", isPrimary: true }),
      );
      trigger.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", isPrimary: true }),
      );
      trigger.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, pointerType: "mouse", isPrimary: true }),
      );
      trigger.dispatchEvent(
        new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", isPrimary: true }),
      );
    });

    expect(itemCommits).toBe(0);
    expect(trigger.parentElement?.children.length).toBe(1);
    expect(container.querySelectorAll('[aria-hidden="true"]').length).toBe(0);

    // Changing measureKey remounts measurement copies, settles to the new value, and unmounts them again.
    const root = mounted[0]!.root;
    act(() => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <View style={WIDTH_244}>
            <Profiler id="usage-item" onRender={handleProfilerRender}>
              <UsageItemButton
                label="Usage"
                state={STATE_2}
                errorLabel="Error"
                onPress={NOOP}
                typographyKey="14:system"
              />
            </Profiler>
          </View>
        </I18nextProvider>,
      );
    });
    await expect
      .poll(
        () =>
          container.querySelector('[data-testid="sidebar-usage-pinned-value"]')?.textContent ?? "",
      )
      .toContain("88%");
    await expect.poll(() => container.querySelectorAll('[aria-hidden="true"]').length).toBe(0);
    expect(trigger.parentElement?.children.length).toBe(1);

    // Changing UI typography settings remounts measurement copies cleanly and settles again.
    act(() => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <View style={WIDTH_244}>
            <Profiler id="usage-item" onRender={handleProfilerRender}>
              <UsageItemButton
                label="Usage"
                state={STATE_2}
                errorLabel="Error"
                onPress={NOOP}
                typographyKey="18:mono"
              />
            </Profiler>
          </View>
        </I18nextProvider>,
      );
    });
    await expect.poll(() => container.querySelectorAll('[aria-hidden="true"]').length).toBe(0);
    expect(trigger.parentElement?.children.length).toBe(1);

    // Narrowing available width recomputes layout from cached widths without leaving measurement copies mounted.
    act(() => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <View style={WIDTH_90}>
            <Profiler id="usage-item" onRender={handleProfilerRender}>
              <UsageItemButton
                label="Usage"
                state={STATE_2}
                errorLabel="Error"
                onPress={NOOP}
                typographyKey="18:mono"
              />
            </Profiler>
          </View>
        </I18nextProvider>,
      );
    });
    await expect.poll(() => container.querySelectorAll('[aria-hidden="true"]').length).toBe(0);
    expect(trigger.parentElement?.children.length).toBe(1);

    // Entry state renders plain Usage row with zero measurement copies.
    act(() => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <View style={WIDTH_244}>
            <Profiler id="usage-item" onRender={handleProfilerRender}>
              <UsageItemButton
                label="Usage"
                state={ENTRY_STATE}
                errorLabel="Error"
                onPress={NOOP}
              />
            </Profiler>
          </View>
        </I18nextProvider>,
      );
    });
    expect(container.textContent).toContain("Usage");
    expect(container.querySelector('[data-testid="sidebar-usage-pinned-value"]')).toBeNull();
    expect(container.querySelectorAll('[aria-hidden="true"]').length).toBe(0);
    expect(trigger.parentElement?.children.length).toBe(1);
  });

  it("renders a pulsing shape skeleton while loading and replaces it without height shift", async () => {
    const container = mount(
      <UsageItemButton label="Usage" state={LOADING_STATE} errorLabel="Error" onPress={NOOP} />,
    );
    const trigger = container.querySelector<HTMLElement>('[data-testid="sidebar-usage"]')!;
    const skeleton = container.querySelector<HTMLElement>(
      '[data-testid="sidebar-usage-skeleton"]',
    )!;
    expect(trigger.getAttribute("aria-busy")).toBe("true");
    expect(skeleton).not.toBeNull();
    expect(skeleton.children.length).toBe(1);
    expect(container.textContent).toBe("");
    const loadingHeight = trigger.getBoundingClientRect().height;

    const root = mounted[0]!.root;
    act(() => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <View style={WIDTH_244}>
            <UsageItemButton label="Usage" state={STATE_1} errorLabel="Error" onPress={NOOP} />
          </View>
        </I18nextProvider>,
      );
    });
    await expect.poll(() => trigger.getAttribute("aria-busy")).toBe("false");
    expect(container.querySelector('[data-testid="sidebar-usage-skeleton"]')).toBeNull();
    expect(trigger.getBoundingClientRect().height).toBeCloseTo(loadingHeight, 0.5);

    // Remembered 2-line state renders two skeleton rows inside the 44px two-line container.
    act(() => {
      useUsageSummaryLines.setState({ lines: 2 });
      root.render(
        <I18nextProvider i18n={i18n}>
          <View style={WIDTH_244}>
            <UsageItemButton
              label="Usage"
              state={LOADING_STATE}
              errorLabel="Error"
              onPress={NOOP}
            />
          </View>
        </I18nextProvider>,
      );
    });
    const twoLineSkeleton = container.querySelector<HTMLElement>(
      '[data-testid="sidebar-usage-skeleton"]',
    )!;
    expect(twoLineSkeleton.children.length).toBe(2);
    expect(trigger.getBoundingClientRect().height).toBeCloseTo(44, 0.5);
  });
});

/** Resizes the row's box in the DOM, the way a sidebar drag does, with no React render involved. */
function mountResizable(node: ReactNode, startWidth: number) {
  const row = mountRow(node, startWidth);
  return {
    ...row,
    resizeTo: async (width: number) => {
      row.container.style.width = `${width}px`;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    },
  };
}

function summaryText(container: HTMLElement): string {
  return Array.from(
    container.querySelectorAll('[data-testid="sidebar-usage-pinned-value"]'),
    (value) => value.textContent,
  ).join("|");
}

function summaryMeterCount(container: HTMLElement): number {
  return container.querySelectorAll('[data-testid="sidebar-usage-meter"]').length;
}

describe("UsageItemButton while its row resizes", () => {
  function renderItem(state: UsageSidebarItemState) {
    return (
      <Profiler id="usage-item" onRender={handleProfilerRender}>
        <UsageItemButton
          label="Usage"
          state={state}
          errorLabel="Error"
          onPress={NOOP}
          typographyKey="14:system"
        />
      </Profiler>
    );
  }

  async function settle(container: HTMLElement) {
    await expect
      .poll(() =>
        container.querySelector('[data-testid="sidebar-usage"]')?.getAttribute("aria-busy"),
      )
      .toBe("false");
    await expect
      .poll(() => container.querySelectorAll('[data-testid="sidebar-usage-measure"]').length)
      .toBe(0);
  }

  it("renders only when a width changes the layout, and ends on the layout the final width fits", async () => {
    const { container, resizeTo } = mountResizable(renderItem(STATE_1), 260);
    await settle(container);
    const wideSummary = summaryText(container);
    expect(wideSummary).toContain("31%");
    expect(summaryMeterCount(container)).toBe(1);

    // A drag from 260 down to 200 passes through many widths that fit the same layout.
    itemCommits = 0;
    for (let width = 256; width >= 200; width -= 4) {
      await resizeTo(width);
    }
    const commitsWithinOneLayout = itemCommits;
    expect(summaryText(container)).toBe(wideSummary);

    // Down to a width that only fits the values: the layout changes once, at the width that does it.
    itemCommits = 0;
    for (let width = 196; width >= 40; width -= 4) {
      await resizeTo(width);
    }
    const commitsAcrossLayouts = itemCommits;
    await expect.poll(() => summaryText(container)).toBe("31%");

    // The same width, reached by a fresh mount, shows the same summary.
    const fresh = mountResizable(renderItem(STATE_1), 40);
    await settle(fresh.container);
    expect(summaryText(fresh.container)).toBe(summaryText(container));
    expect(summaryMeterCount(container)).toBe(0);
    expect(summaryMeterCount(fresh.container)).toBe(0);

    // Back to a wide row: the item returns to the layout it started in.
    await resizeTo(260);
    await expect.poll(() => summaryText(container)).toBe(wideSummary);
    expect(summaryMeterCount(container)).toBe(1);

    // 15 four-pixel steps inside a layout, then 40 that cross a few: a commit per layout change,
    // not one per step.
    expect(commitsWithinOneLayout).toBeLessThanOrEqual(3);
    expect(commitsAcrossLayouts).toBeLessThanOrEqual(12);
  });

  it("shortens period labels before it drops them", async () => {
    const scoped = makeSource("22%");
    scoped.values[0]!.shortLabel = "weekly Opus";
    scoped.values[0]!.compactLabel = "wk";
    const state: UsageSidebarItemState = { kind: "summary", sources: [scoped], complete: true };
    const { container, resizeTo } = mountResizable(renderItem(state), 260);
    await settle(container);

    // Where each form stops fitting depends on the font, so narrow the row and record each one.
    const shown = [summaryText(container)];
    for (let width = 256; width >= 40; width -= 4) {
      await resizeTo(width);
      const text = summaryText(container);
      if (text !== shown.at(-1)) shown.push(text);
    }

    expect(shown).toEqual(["22% weekly Opus", "22% wk", "22%"]);
  });

  it("lays out new content for the row's width now, not the width it last changed a layout at", async () => {
    const threeValues: PinnedUsageSource = {
      ...makeSource("30%"),
      values: ["30%", "31%", "32%"].map((percent, index) =>
        Object.assign({}, makeSource(percent).values[0]!, { key: `claude:acct/${index}` }),
      ),
    };
    const THREE_VALUES_STATE: UsageSidebarItemState = {
      kind: "summary",
      sources: [threeValues],
      complete: true,
    };
    // Where three values stop fitting their labels depends on the font, so find it here: the widest
    // row, in steps of 20, that shows only their values.
    let narrowWidth = 260;
    for (; narrowWidth > 60; narrowWidth -= 20) {
      const probe = mountRow(renderItem(THREE_VALUES_STATE), narrowWidth);
      await settle(probe.container);
      if (!summaryText(probe.container).includes("5h")) break;
    }
    // The three labels fit the starting width, so staleness there and the width now differ.
    expect(narrowWidth).toBeLessThan(260);
    const fresh = mountRow(renderItem(THREE_VALUES_STATE), narrowWidth);
    await settle(fresh.container);
    expect(summaryText(fresh.container)).toBe("30%|31%|32%");

    // One value fits its labels at that width as at 260, so the row's shrink changes nothing.
    const { container, resizeTo, render } = mountResizable(renderItem(STATE_1), 260);
    await settle(container);
    expect(summaryMeterCount(container)).toBe(1);
    await resizeTo(narrowWidth);
    expect(summaryText(container)).toContain("31% 5h");
    // Its meter is still there, so the row never changed layout and holds the width it had at 260.
    expect(summaryMeterCount(container)).toBe(1);

    // Three values do not fit their labels at that width: only their values do.
    render(renderItem(THREE_VALUES_STATE));
    await expect.poll(() => summaryText(container)).toContain("32%");
    await settle(container);
    expect(summaryText(container)).toBe(summaryText(fresh.container));
  });
});

describe("UsageSidebarRoot measurement cache across remounts", () => {
  it("reuses cached measurements across child remounts and nested UsageSidebarRoot with zero skeleton flash", async () => {
    function RemountableUsage({
      slot,
      typographyKey = "14:system",
    }: {
      slot: "phone" | "footer" | "hidden";
      typographyKey?: string;
    }) {
      return (
        <UsageSidebarRoot>
          <View style={WIDTH_244}>
            {slot === "phone" ? (
              <UsageItemButton
                key="phone-usage"
                label="Usage"
                state={STATE_1}
                errorLabel="Error"
                onPress={NOOP}
                typographyKey={typographyKey}
              />
            ) : null}
            {slot === "footer" ? (
              <UsageSidebarRoot>
                <UsageItemButton
                  key="footer-usage"
                  label="Usage"
                  state={STATE_1}
                  errorLabel="Error"
                  onPress={NOOP}
                  typographyKey={typographyKey}
                />
              </UsageSidebarRoot>
            ) : null}
          </View>
        </UsageSidebarRoot>
      );
    }

    const { container, render } = mountRow(<RemountableUsage slot="phone" />, 260);
    await expect
      .poll(() =>
        container.querySelector('[data-testid="sidebar-usage"]')?.getAttribute("aria-busy"),
      )
      .toBe("false");
    await expect
      .poll(() => container.querySelectorAll('[data-testid="sidebar-usage-measure"]').length)
      .toBe(0);

    // Unmount phone UsageItemButton completely (simulating fold/unfold transition).
    render(<RemountableUsage slot="hidden" />);
    expect(container.querySelector('[data-testid="sidebar-usage"]')).toBeNull();

    // Remount inside a nested UsageSidebarRoot (matching PhoneSidebarChrome -> SidebarFooter):
    // frame 1 must immediately show populated usage text with zero skeleton and zero measure copies.
    render(<RemountableUsage slot="footer" />);
    const trigger = container.querySelector<HTMLElement>('[data-testid="sidebar-usage"]')!;
    expect(trigger).not.toBeNull();
    expect(trigger.getAttribute("aria-busy")).toBe("false");
    expect(container.querySelector('[data-testid="sidebar-usage-skeleton"]')).toBeNull();
    expect(container.querySelector('[data-testid="sidebar-usage-measure"]')).toBeNull();
    expect(
      container.querySelector('[data-testid="sidebar-usage-pinned-value"]')?.textContent,
    ).toContain("31%");

    // Changing typographyKey (same invalidation axis as fontScale) misses the cache on remount,
    // mounts hidden measurement copies, and settles cleanly once measured.
    render(<RemountableUsage slot="hidden" />);
    render(<RemountableUsage slot="footer" typographyKey="18:mono" />);
    expect(
      container.querySelector('[data-testid="sidebar-usage"]')?.getAttribute("aria-busy"),
    ).toBe("true");
    expect(container.querySelector('[data-testid="sidebar-usage-measure"]')).not.toBeNull();
    await expect
      .poll(() =>
        container.querySelector('[data-testid="sidebar-usage"]')?.getAttribute("aria-busy"),
      )
      .toBe("false");
    await expect
      .poll(() => container.querySelectorAll('[data-testid="sidebar-usage-measure"]').length)
      .toBe(0);
  });

  it("isolates measurement caches across independent UsageSidebarRoot instances", async () => {
    const first = mountRow(
      <UsageSidebarRoot>
        <View style={WIDTH_244}>
          <UsageItemButton
            label="Usage"
            state={STATE_1}
            errorLabel="Error"
            onPress={NOOP}
            typographyKey="14:system"
          />
        </View>
      </UsageSidebarRoot>,
      260,
    );
    await expect
      .poll(() =>
        first.container.querySelector('[data-testid="sidebar-usage"]')?.getAttribute("aria-busy"),
      )
      .toBe("false");

    // A separate UsageSidebarRoot starts unmeasured (no global leakage across instances).
    const second = mountRow(
      <UsageSidebarRoot>
        <View style={WIDTH_244}>
          <UsageItemButton
            label="Usage"
            state={STATE_1}
            errorLabel="Error"
            onPress={NOOP}
            typographyKey="14:system"
          />
        </View>
      </UsageSidebarRoot>,
      260,
    );
    expect(
      second.container.querySelector('[data-testid="sidebar-usage"]')?.getAttribute("aria-busy"),
    ).toBe("true");
  });
});

const MEASURE_COPIES = '[data-testid="sidebar-usage-measure"]';

const TWO_SOURCES_STATE: UsageSidebarItemState = {
  kind: "summary",
  sources: [makeSource("31%", "work"), makeSource("88%", "home")],
  complete: true,
};

function withWeeklyValue(source: PinnedUsageSource): PinnedUsageSource {
  const session = source.values[0]!;
  const weekly = { ...session, key: `${source.key}/wk`, shortLabel: "wk", compactLabel: "wk" };
  return { ...source, values: [session, weekly] };
}

function pinnedValues(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>('[data-testid="sidebar-usage-pinned-value"]'),
  );
}

function sourceIcons(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>('[data-testid="sidebar-usage-source"]'),
  );
}

function tooltipText(): string {
  return document.querySelector('[role="tooltip"]')?.textContent ?? "";
}

const COARSE_POINTER_SNAPSHOT = { finePointer: false, touchScreen: true };
const COARSE_POINTER: PointerCapabilitiesSource = {
  getSnapshot: () => COARSE_POINTER_SNAPSHOT,
  subscribe: () => () => {},
  hasTouchPrimaryPointer: () => true,
};

/** Holds the primary mouse button on an element past the long-press delay, then releases it. */
async function pressFor(element: HTMLElement, holdMs: number) {
  const box = element.getBoundingClientRect();
  const init = {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: box.left + box.width / 2,
    clientY: box.top + box.height / 2,
  };
  element.dispatchEvent(new MouseEvent("mousedown", { ...init, buttons: 1 }));
  await new Promise((resolve) => setTimeout(resolve, holdMs));
  element.dispatchEvent(new MouseEvent("mouseup", init));
  element.dispatchEvent(new MouseEvent("click", init));
}

const LONG_PRESS_MS = 700;

function firstValue(container: HTMLElement): HTMLElement {
  const value = container.querySelector<HTMLElement>('[data-testid="sidebar-usage-pinned-value"]');
  if (!value) throw new Error("no pinned value");
  return value;
}

describe("UsageItemButton source hints", () => {
  async function mountSettled(
    state: UsageSidebarItemState,
    {
      onPress = NOOP,
      pointer,
      rowStyle,
    }: {
      onPress?: () => void;
      pointer?: PointerCapabilitiesSource;
      rowStyle?: typeof WIDTH_244;
    } = {},
  ) {
    const item = (
      <UsageItemButton
        label="Usage"
        state={state}
        errorLabel="Error"
        onPress={onPress}
        typographyKey="14:system"
      />
    );
    const container = mount(
      pointer ? (
        <PointerCapabilitiesProvider value={pointer}>{item}</PointerCapabilitiesProvider>
      ) : (
        item
      ),
      rowStyle,
    );
    await expect
      .poll(() =>
        container.querySelector('[data-testid="sidebar-usage"]')?.getAttribute("aria-busy"),
      )
      .toBe("false");
    await expect.poll(() => container.querySelectorAll(MEASURE_COPIES).length).toBe(0);
    return container;
  }

  it("names the hovered source's account in a tooltip", async () => {
    const container = await mountSettled(TWO_SOURCES_STATE);
    const icons = sourceIcons(container);
    expect(icons.length).toBe(2);

    await page.elementLocator(icons[1]!).hover();

    await expect.poll(() => tooltipText()).toContain("Claude (home)");
    expect(tooltipText()).not.toContain("Claude (work)");
  });

  it("names the account in a tooltip when the pointer rests on a value", async () => {
    const container = await mountSettled(TWO_SOURCES_STATE);
    // The browser keeps the pointer where an earlier test left it.
    await userEvent.unhover(page.elementLocator(container));

    await page.elementLocator(pinnedValues(container)[1]!).hover();

    await expect.poll(() => tooltipText()).toContain("Claude (home)");
    expect(tooltipText()).not.toContain("Claude (work)");
  });

  it("names the account from a value when the line wraps onto two lines", async () => {
    const container = await mountSettled(TWO_SOURCES_STATE, { rowStyle: WIDTH_90 });
    const [first, second] = pinnedValues(container);
    expect(second!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      first!.getBoundingClientRect().bottom,
    );
    await userEvent.unhover(page.elementLocator(container));

    await page.elementLocator(second!).hover();

    await expect.poll(() => tooltipText()).toContain("Claude (home)");
    expect(tooltipText()).not.toContain("Claude (work)");
  });

  it("gives every meter one width when accounts differ in meter count, and fills the row", async () => {
    const state: UsageSidebarItemState = {
      kind: "summary",
      sources: [makeSource("31%", "work"), withWeeklyValue(makeSource("88%", "home"))],
      complete: true,
    };
    const container = await mountSettled(state, { rowStyle: WIDTH_320 });
    const values = pinnedValues(container);

    // In the meters layout each value follows its meter's box.
    const widths = values.map(
      (value) => value.previousElementSibling!.getBoundingClientRect().width,
    );
    expect(widths.length).toBe(3);
    // Wider than the narrowest meter, so the row had width left to share.
    expect(Math.min(...widths)).toBeGreaterThan(MIN_METER_WIDTH + 1);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(0.5);

    const row = container.querySelector<HTMLElement>('[data-testid="sidebar-usage"]')!;
    const contentEdge =
      row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight);
    expect(Math.abs(values[2]!.getBoundingClientRect().right - contentEdge)).toBeLessThan(0.5);
  });

  it("keeps the hint open while the pointer moves from an icon to its value", async () => {
    const container = await mountSettled(TWO_SOURCES_STATE);
    await userEvent.unhover(page.elementLocator(container));
    const row = container.querySelector<HTMLElement>('[data-testid="sidebar-usage"]')!;
    const rowBox = row.getBoundingClientRect();
    const iconBox = sourceIcons(container)[0]!.getBoundingClientRect();
    const valueBox = pinnedValues(container)[0]!.getBoundingClientRect();
    const start = iconBox.left + iconBox.width / 2 - rowBox.left;
    const end = valueBox.left + valueBox.width / 2 - rowBox.left;
    const y = iconBox.top + iconBox.height / 2 - rowBox.top;
    const moveTo = (x: number) => userEvent.hover(page.elementLocator(row), { position: { x, y } });

    await moveTo(start);
    await expect.poll(() => tooltipText()).toContain("Claude (work)");

    // Steps shorter than the gaps between the parts, so the pointer lands in each gap. The wait
    // outlasts a closing tooltip and ends before a new one could open.
    for (let x = start + 3; x < end + 3; x += 3) {
      await moveTo(Math.min(x, end));
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(tooltipText()).toContain("Claude (work)");
    }
  });

  it("closes an open hint when a value is clicked, and opens Usage once", async () => {
    const onPress = vi.fn();
    const container = await mountSettled(TWO_SOURCES_STATE, { onPress });
    await userEvent.unhover(page.elementLocator(container));
    const value = page.elementLocator(pinnedValues(container)[1]!);

    await value.hover();
    await expect.poll(() => tooltipText()).toContain("Claude (home)");
    await value.click();

    await expect.poll(() => tooltipText()).toBe("");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(tooltipText()).toBe("");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("opens Usage once from a click on an icon and on a value, and a click on a value opens no hint", async () => {
    const onPress = vi.fn();
    const container = await mountSettled(TWO_SOURCES_STATE, { onPress });

    await page.elementLocator(sourceIcons(container)[0]!).click();
    expect(onPress).toHaveBeenCalledTimes(1);

    await page.elementLocator(firstValue(container)).click();
    expect(onPress).toHaveBeenCalledTimes(2);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(tooltipText()).toBe("");
  });

  it("closes an open icon hint when the icon is clicked, and opens Usage once", async () => {
    const onPress = vi.fn();
    const container = await mountSettled(TWO_SOURCES_STATE, { onPress });
    const icon = page.elementLocator(sourceIcons(container)[1]!);

    await icon.hover();
    await expect.poll(() => tooltipText()).toContain("Claude (home)");
    await icon.click();

    await expect.poll(() => tooltipText()).toBe("");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(tooltipText()).toBe("");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("opens no icon hint when the icon is clicked before the hint delay ends", async () => {
    const onPress = vi.fn();
    const container = await mountSettled(TWO_SOURCES_STATE, { onPress });
    // The browser keeps the pointer where an earlier test left it.
    await userEvent.unhover(page.elementLocator(container));
    const icon = page.elementLocator(sourceIcons(container)[0]!);

    await icon.hover();
    await icon.click();

    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(tooltipText()).toBe("");
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("keeps the row's hover fill while the pointer rests on an icon", async () => {
    const container = await mountSettled(TWO_SOURCES_STATE);
    const row = container.querySelector<HTMLElement>('[data-testid="sidebar-usage"]')!;
    // The browser keeps the pointer where an earlier test left it.
    await userEvent.unhover(page.elementLocator(row));
    await expect.poll(() => row.matches(":hover")).toBe(false);
    const resting = getComputedStyle(row).backgroundColor;

    await page.elementLocator(firstValue(container)).hover();
    await expect.poll(() => getComputedStyle(row).backgroundColor).not.toBe(resting);

    await page.elementLocator(sourceIcons(container)[0]!).hover();
    await expect.poll(() => tooltipText()).toContain("Claude (work)");
    expect(getComputedStyle(row).backgroundColor).not.toBe(resting);
  });

  it("takes no pointer events in the measuring copies", () => {
    const container = mount(
      <UsageItemButton
        label="Usage"
        state={TWO_SOURCES_STATE}
        errorLabel="Error"
        onPress={NOOP}
        typographyKey="14:system"
      />,
    );
    const measure = container.querySelector(MEASURE_COPIES)!;
    const descendants = Array.from(measure.querySelectorAll<HTMLElement>("*"));
    expect(descendants.length).toBeGreaterThan(0);
    expect(descendants.filter((el) => getComputedStyle(el).pointerEvents === "auto")).toEqual([]);
  });

  it("lists every source on a touch long press and does not open Usage", async () => {
    const onPress = vi.fn();
    const container = await mountSettled(TWO_SOURCES_STATE, { onPress, pointer: COARSE_POINTER });

    await pressFor(firstValue(container), LONG_PRESS_MS);

    await expect
      .poll(() => document.querySelector('[data-testid="sidebar-usage-hints"]')?.textContent ?? "")
      .toContain("Claude (home)");
    const hints = document.querySelector('[data-testid="sidebar-usage-hints"]')!.textContent;
    expect(hints).toContain("Claude (work)");
    expect(hints).toContain("Session 31% used");
    expect(onPress).not.toHaveBeenCalled();
  });

  it("lists every source on a touch long press that starts on an icon", async () => {
    const container = await mountSettled(TWO_SOURCES_STATE, { pointer: COARSE_POINTER });

    await pressFor(sourceIcons(container)[1]!, LONG_PRESS_MS);

    await expect
      .poll(() => document.querySelector('[data-testid="sidebar-usage-hints"]')?.textContent ?? "")
      .toContain("Claude (work)");
  });

  it("opens Usage and no hint on a touch tap", async () => {
    const onPress = vi.fn();
    const container = await mountSettled(TWO_SOURCES_STATE, { onPress, pointer: COARSE_POINTER });

    await page.elementLocator(firstValue(container)).click();
    await page.elementLocator(sourceIcons(container)[0]!).click();

    expect(onPress).toHaveBeenCalledTimes(2);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });

  it("closes the touch hints when the item is tapped to open Usage", async () => {
    const onPress = vi.fn();
    const container = await mountSettled(TWO_SOURCES_STATE, { onPress, pointer: COARSE_POINTER });
    await pressFor(firstValue(container), LONG_PRESS_MS);
    await expect.poll(() => tooltipText()).toContain("Claude (home)");

    await page.elementLocator(firstValue(container)).click();

    expect(onPress).toHaveBeenCalledTimes(1);
    await expect.poll(() => tooltipText()).toBe("");
  });

  it("still opens Usage from a slow press with a mouse", async () => {
    const onPress = vi.fn();
    const container = await mountSettled(TWO_SOURCES_STATE, { onPress });

    await pressFor(firstValue(container), LONG_PRESS_MS);

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="sidebar-usage-hints"]')).toBeNull();
  });
});

// The strip's width in a phone sidebar.
const PHONE_ROW = { width: 358 };
const SHOWN = { display: "flex" } as const;
const HIDDEN = { display: "none" } as const;
const PERCENTS = ["31%", "54%", "69%", "100%", "15%", "6%"];

function makeAccount(
  account: string,
  values: ReadonlyArray<[percent: string, period: string]>,
): PinnedUsageSource {
  const source = makeSource("", account);
  return {
    ...source,
    values: values.map(([percent, period]) => ({
      ...source.values[0]!,
      key: `${source.key}/${period}`,
      valueText: percent,
      shortLabel: period,
      compactLabel: period,
    })),
  };
}

function fourAccountsState(percents: readonly string[]): UsageSidebarItemState {
  const [a, b, c, d, e, f] = percents;
  return {
    kind: "summary",
    sources: [
      makeAccount("home", [
        [a!, "5h"],
        [b!, "wk"],
      ]),
      makeAccount("work", [[c!, "wk"]]),
      makeAccount("team", [
        [d!, "5h"],
        [e!, "wk"],
      ]),
      makeAccount("codex", [[f!, "wk"]]),
    ],
    complete: true,
  };
}

/** Mounts the item in a panel that hides it the way a closed phone sidebar does. */
function mountInPanel(panelStyle: typeof SHOWN | typeof HIDDEN, state: UsageSidebarItemState) {
  const panel = (style: typeof SHOWN | typeof HIDDEN, shown: UsageSidebarItemState) => (
    <View style={style}>
      <UsageItemButton
        label="Usage"
        state={shown}
        errorLabel="Error"
        onPress={NOOP}
        typographyKey="14:system"
      />
    </View>
  );
  const container = mount(panel(panelStyle, state), PHONE_ROW);
  const { root } = mounted[0]!;
  let current = state;
  const setPanel = async (style: typeof SHOWN | typeof HIDDEN, next = current) => {
    current = next;
    act(() => {
      root.render(
        <I18nextProvider i18n={i18n}>
          <View style={PHONE_ROW}>{panel(style, next)}</View>
        </I18nextProvider>,
      );
    });
    await waitForSizeReports();
  };
  return { container, setPanel };
}

// The size observer reports after a frame, then through a timeout.
async function waitForSizeReports() {
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await new Promise((resolve) => setTimeout(resolve, 100));
}

function shownPercents(container: HTMLElement): string[] {
  return pinnedValues(container).map((value) => value.textContent!.split(" ")[0]!);
}

function valuesPastTheRow(container: HTMLElement): string[] {
  const row = container.querySelector<HTMLElement>('[data-testid="sidebar-usage"]')!;
  const { right } = row.getBoundingClientRect();
  return pinnedValues(container)
    .filter((value) => value.getBoundingClientRect().right > right)
    .map((value) => value.textContent!);
}

async function expectEveryValueInTheRow(
  container: HTMLElement,
  percents: ReadonlyArray<string>,
): Promise<void> {
  await expect.poll(() => shownPercents(container)).toEqual(percents);
  await expect.poll(() => valuesPastTheRow(container)).toEqual([]);
}

describe("UsageItemButton in a hidden sidebar", () => {
  it("fits every value once a strip that mounted hidden is shown", async () => {
    const { container, setPanel } = mountInPanel(HIDDEN, fourAccountsState(PERCENTS));
    await waitForSizeReports();

    await setPanel(SHOWN);

    await expectEveryValueInTheRow(container, PERCENTS);
  });

  it("keeps its layout and line count while hidden", async () => {
    const { container, setPanel } = mountInPanel(SHOWN, fourAccountsState(PERCENTS));
    await expectEveryValueInTheRow(container, PERCENTS);
    await expect.poll(() => container.querySelectorAll(MEASURE_COPIES).length).toBe(0);
    const texts = pinnedValues(container).map((value) => value.textContent);
    expect(useUsageSummaryLines.getState().lines).toBe(1);

    await setPanel(HIDDEN);

    expect(useUsageSummaryLines.getState().lines).toBe(1);
    expect(pinnedValues(container).map((value) => value.textContent)).toEqual(texts);

    await setPanel(SHOWN);

    await expectEveryValueInTheRow(container, PERCENTS);
  });

  it("shows values that changed while hidden, all inside the row", async () => {
    const { container, setPanel } = mountInPanel(SHOWN, fourAccountsState(PERCENTS));
    await expectEveryValueInTheRow(container, PERCENTS);
    const changed = ["32%", "55%", "70%", "100%", "16%", "7%"];

    await setPanel(HIDDEN);
    await setPanel(HIDDEN, fourAccountsState(changed));
    await setPanel(SHOWN);

    await expectEveryValueInTheRow(container, changed);
  });
});
