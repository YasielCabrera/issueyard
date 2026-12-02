import { Construction } from "lucide-react";
import type { MessageKey } from "../strings/index.js";
import { t } from "../strings/index.js";
import { EmptyState } from "./empty-state.js";

/** Where a screen arrives in a later milestone. */
export function ScreenPlaceholder(props: { readonly screen: MessageKey }) {
  return (
    <EmptyState
      icon={Construction}
      title={t(props.screen)}
      description={t("screen.placeholder")}
    />
  );
}
