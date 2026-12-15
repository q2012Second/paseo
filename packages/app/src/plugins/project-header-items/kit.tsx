import type { SidebarStatusIndicatorProps } from "@getpaseo/plugin/client/ui";
import { createContext, useContext } from "react";
import { View } from "react-native";
import {
  AttentionDot,
  FailedDot,
  IdleDot,
  NeedsInputGlyph,
  statusGlyphStyles,
} from "@/components/sidebar/status-glyph";
import { StatusRing } from "@/components/status-ring";
import { StatusWaitingRing } from "@/components/status-ring/waiting";

/** The item's title, the default accessible name of the status glyph it draws. */
export const ProjectHeaderItemTitleContext = createContext<string | undefined>(undefined);

function StatusGlyph({ status }: Pick<SidebarStatusIndicatorProps, "status">) {
  switch (status) {
    case "running":
      return <StatusRing />;
    case "waiting":
      return <StatusWaitingRing />;
    case "needs_input":
      return <NeedsInputGlyph />;
    case "attention":
      return <AttentionDot />;
    case "failed":
      return <FailedDot />;
    case "done":
      return <IdleDot />;
  }
}

/** The glyph a session row shows for a status, drawn in the slot of a project header item. */
export function SidebarStatusIndicator({
  status,
  accessibilityLabel,
}: SidebarStatusIndicatorProps) {
  const itemTitle = useContext(ProjectHeaderItemTitleContext);
  const label = accessibilityLabel ?? itemTitle;
  return (
    <View
      style={statusGlyphStyles.slot}
      testID={`sidebar-status-indicator-${status}`}
      role={label ? "img" : undefined}
      accessibilityLabel={label}
    >
      <StatusGlyph status={status} />
    </View>
  );
}
