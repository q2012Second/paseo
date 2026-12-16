import AsyncStorage from "@react-native-async-storage/async-storage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, it } from "vitest";
import { APP_SETTINGS_KEY } from "@/hooks/use-settings";
import { i18n } from "@/i18n/i18next";
import { WorkspaceHeaderSection } from "./workspace-header-section";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  await AsyncStorage.clear();
});

async function mount(stored?: object): Promise<void> {
  if (stored) {
    await AsyncStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(stored));
  }
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <I18nextProvider i18n={i18n}>
          <WorkspaceHeaderSection />
        </I18nextProvider>
      </QueryClientProvider>,
    );
  });
}

function toggle(key: string): HTMLElement {
  const element = document.querySelector(`[data-testid="workspace-header-toggle-${key}"]`);
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Expected toggle for ${key}`);
  }
  return element;
}

async function storedItems(): Promise<unknown> {
  const raw = await AsyncStorage.getItem(APP_SETTINGS_KEY);
  return raw ? JSON.parse(raw).workspaceHeaderItems : null;
}

describe("WorkspaceHeaderSection", () => {
  it("shows a stored hidden item switched off and a missing item switched on", async () => {
    await mount({ workspaceHeaderItems: [{ key: "openInEditor", visible: false }] });

    await expect.poll(() => toggle("openInEditor").getAttribute("aria-checked")).toBe("false");
    expect(toggle("gitActions").getAttribute("aria-checked")).toBe("true");
  });

  it("stores only the switched item and keeps stored unknown keys", async () => {
    await mount({ workspaceHeaderItems: [{ key: "futureItem", visible: false }] });

    await act(async () => {
      toggle("gitActions").click();
    });

    await expect.poll(() => toggle("gitActions").getAttribute("aria-checked")).toBe("false");
    expect(toggle("openInEditor").getAttribute("aria-checked")).toBe("true");
    await expect.poll(storedItems).toEqual([
      { key: "futureItem", visible: false },
      { key: "gitActions", visible: false },
    ]);
  });
});
