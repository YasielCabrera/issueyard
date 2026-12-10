import { Bot } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../../../strings/index.js";

/** An agent's line: its label, "· Revoked" once revoked, the facts below it, and its actions. */
export function AgentRow(props: {
  label: string;
  revoked: boolean;
  facts: string[];
  children?: ReactNode;
}) {
  return (
    <div
      data-testid="agent-row"
      className="flex items-center gap-3 border-b border-border py-3 last:border-0"
    >
      <Bot aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">
          {props.label}
          {props.revoked && (
            <span className="text-muted-foreground">
              {" "}
              · {t("settings.agents.revoked")}
            </span>
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {props.facts.join(" · ")}
        </span>
      </span>
      {props.children}
    </div>
  );
}
