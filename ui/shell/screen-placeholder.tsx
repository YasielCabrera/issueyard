import { Construction } from "lucide-react";
import type { ComponentType } from "react";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import type { MessageKey } from "../strings/index.js";
import { t } from "../strings/index.js";
import { EmptyState } from "./empty-state.js";

/** Shown in place of a screen when the drive holds no workspace document. */
export function ScreenPlaceholder(props: { screen: MessageKey }) {
  return (
    <EmptyState
      icon={Construction}
      title={t(props.screen)}
      description={t("screen.placeholder")}
    />
  );
}

/** `Screen`, or its placeholder while there is no workspace. */
export const workspaceScreen = (screen: MessageKey, Screen: ComponentType) =>
  function WorkspaceScreen() {
    if (!useOptionalWorkspace()) return <ScreenPlaceholder screen={screen} />;
    return <Screen />;
  };
