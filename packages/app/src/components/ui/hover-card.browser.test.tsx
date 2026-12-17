import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { PortalProvider } from "@gorhom/portal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { createRegistriesRoot } from "@/core-actions/testing";
import { RetainedPanelActivity } from "@/components/retained-panel";
import { FloatingPanelPortalHost } from "@/components/ui/floating-panel-portal";
import { HoverCard, HoverCardContent, HoverCardTrigger, useHoverCardTrigger } from "./hover-card";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRegistriesRoot(container);
});

afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

// Only the card's own timers are faked, so the browser driver and its polling keep real time.
function fakeTimers() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

type CardProps = Omit<Parameters<typeof HoverCard>[0], "children">;

function renderCard(props: CardProps, options: { active?: boolean; trigger?: ReactNode } = {}) {
  act(() =>
    root.render(
      <PortalProvider shouldAddRootHost={false}>
        <button type="button">Outside</button>
        <RetainedPanelActivity active={options.active ?? true}>
          <HoverCard {...props}>
            {options.trigger ?? (
              <HoverCardTrigger focusable accessibilityLabel="Trigger">
                <span>trigger</span>
              </HoverCardTrigger>
            )}
            <HoverCardContent placement="bottom" role="dialog" accessibilityLabel="Card">
              <span>card body</span>
            </HoverCardContent>
          </HoverCard>
        </RetainedPanelActivity>
        <FloatingPanelPortalHost />
      </PortalProvider>,
    ),
  );
}

function preventNavigation(event: { preventDefault(): void }) {
  event.preventDefault();
}

// An inline link trigger, as prose renders it.
function LinkTrigger(): ReactNode {
  const trigger = useHoverCardTrigger();
  return (
    <span
      ref={trigger?.ref}
      onPointerEnter={trigger?.onPointerEnter}
      onPointerLeave={trigger?.onPointerLeave}
      onPointerDown={trigger?.onPointerDown}
    >
      <a href="#target" onClick={preventNavigation}>
        Link
      </a>
    </span>
  );
}

const card = () => page.getByRole("dialog", { name: "Card" });
const trigger = () => page.getByRole("button", { name: "Trigger" });
const outside = () => page.getByRole("button", { name: "Outside" });

describe("HoverCard open delay and press", () => {
  it("opens once the pointer has rested for the delay", async () => {
    renderCard({ openDelay: 600 });

    const start = performance.now();
    await trigger().hover();
    await expect.element(card(), { timeout: 3000 }).toBeVisible();

    expect(performance.now() - start).toBeGreaterThanOrEqual(600);
  });

  it("does not open before the delay, and never when the pointer leaves first", async () => {
    renderCard({ openDelay: 600 });
    fakeTimers();

    await trigger().hover();
    advance(599);
    expect(card().query()).toBeNull();
    await outside().hover();
    advance(5000);

    expect(card().query()).toBeNull();
  });

  it("closes on a press and stays closed until the pointer leaves", async () => {
    renderCard({ closeOnPress: true });

    await trigger().hover();
    await expect.element(card()).toBeVisible();
    fakeTimers();
    await trigger().click();
    expect(card().query()).toBeNull();
    advance(5000);
    expect(card().query()).toBeNull();
    vi.useRealTimers();

    await outside().hover();
    await trigger().hover();
    await expect.element(card()).toBeVisible();
  });

  it("keeps the card closed when a press lands during the delay", async () => {
    renderCard({ openDelay: 500, closeOnPress: true });
    fakeTimers();

    await trigger().hover();
    advance(100);
    await trigger().click();
    advance(5000);

    expect(card().query()).toBeNull();
  });

  it("closes when Enter clicks the focused link under the pointer", async () => {
    renderCard({ closeOnPress: true, openOnFocus: false }, { trigger: <LinkTrigger /> });
    const link = page.getByRole("link", { name: "Link" });

    await link.hover();
    await expect.element(card()).toBeVisible();
    act(() => (link.element() as HTMLElement).focus());
    await userEvent.keyboard("{Enter}");

    await expect.element(card()).not.toBeInTheDocument();
  });

  it("opens again on the first hover after its panel was hidden mid-press", async () => {
    renderCard({ closeOnPress: true });
    await trigger().hover();
    await expect.element(card()).toBeVisible();
    await trigger().click();
    expect(card().query()).toBeNull();

    // A hidden panel takes the trigger away without a pointerleave.
    renderCard({ closeOnPress: true }, { active: false });
    renderCard({ closeOnPress: true }, { active: true });
    act(() => {
      trigger()
        .element()
        .dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    });

    await expect.element(card()).toBeVisible();
  });

  it("holds the card open for its close delay after the pointer leaves", async () => {
    renderCard({ closeDelay: 600 });

    await trigger().hover();
    await expect.element(card()).toBeVisible();
    fakeTimers();
    await outside().hover();
    advance(599);
    expect(card().query()).not.toBeNull();
    advance(1);
    vi.useRealTimers();

    await expect.element(card()).not.toBeInTheDocument();
  });
});

describe("HoverCard focus", () => {
  it("opens on keyboard focus by default", async () => {
    renderCard({});

    await outside().click();
    await userEvent.keyboard("{Tab}");
    await expect.element(trigger()).toHaveFocus();
    await expect.element(card()).toBeVisible();
  });

  it("does not open on focus when focus opening is off", async () => {
    renderCard({ openOnFocus: false });
    await outside().click();
    fakeTimers();

    await userEvent.keyboard("{Tab}");
    await expect.element(trigger()).toHaveFocus();
    advance(5000);
    expect(card().query()).toBeNull();
    await userEvent.keyboard("{Enter}");
    advance(5000);

    expect(card().query()).toBeNull();
  });

  it("adds no document listener while a card that focus does not open is closed", () => {
    const added: string[] = [];
    const addListener = document.addEventListener.bind(document);
    vi.spyOn(document, "addEventListener").mockImplementation((type, listener, options) => {
      added.push(type);
      addListener(type, listener, options);
    });

    renderCard({ openOnFocus: false, openDelay: 1000 });

    expect(added.filter((type) => ["focusin", "focusout", "scroll"].includes(type))).toEqual([]);
  });
});
