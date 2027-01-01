import { createContext, useContext, type ReactElement, type ReactNode } from "react";

export interface SidebarRowExtraMenuItem {
  id: string;
  label: string;
  leading: ReactElement | null;
  onSelect: () => void;
}

/** What a plugin sidebar view adds to one of Paseo's workspace rows. */
export interface SidebarRowExtras {
  /** Drawn at the end of the row's meta line. */
  meta: ReactNode;
  /** Stand above Paseo's own items in the row's menu. */
  menuItems: readonly SidebarRowExtraMenuItem[];
}

const NO_EXTRAS: SidebarRowExtras = { meta: null, menuItems: [] };
const SidebarRowExtrasContext = createContext(NO_EXTRAS);

export const SidebarRowExtrasProvider = SidebarRowExtrasContext.Provider;

export function useSidebarRowExtras(): SidebarRowExtras {
  return useContext(SidebarRowExtrasContext);
}
