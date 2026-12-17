import { useId, useState } from "react";
import { CopyButton, CopyIconButton } from "../../../components/copy-button.js";
import { ShortValue } from "../../../components/short-value.js";
import { Button } from "../../../components/ui/button.js";
import { linkDomain } from "../../../lib/short-names.js";
import { around, t } from "../../../strings/index.js";

/** One command for PowerShell, cmd and a POSIX shell alike. */
export const setupCommand = (serving: string, client: string) =>
  `node -e "fetch('${serving}/api/issueyard/bridge/setup.mjs?client=${client}').then(r=>r.text()).then(s=>import('data:text/javascript,'+encodeURIComponent(s)))"`;

/** A setup command to copy. It shows only on request: people paste it, they don't read it. */
export function PairCommand(props: { command: string }) {
  const [shown, setShown] = useState(false);
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton
          variant="default"
          size="sm"
          value={props.command}
          label={t("settings.agents.copy")}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          aria-expanded={shown}
          aria-controls={shown ? id : undefined}
          onClick={() => setShown(!shown)}
        >
          {shown
            ? t("settings.agents.hideCommand")
            : t("settings.agents.showCommand")}
        </Button>
      </div>
      {shown && (
        <code
          id={id}
          data-testid="pair-command"
          className="block min-w-0 rounded-md bg-muted px-3 py-2 font-mono text-xs wrap-anywhere"
        >
          {props.command}
        </code>
      )}
    </div>
  );
}

/** The server agents pair with, by its domain, with Copy for the address (12 §4.7). */
export function PairingServer({ url }: { url: string }) {
  const [before, after] = around("settings.myAgents.server", "server");
  return (
    <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
      <span className="min-w-0">
        {before}
        <ShortValue
          short={linkDomain(url)}
          full={url}
          className="inline-block max-w-full align-bottom text-foreground"
        />
        {after}
      </span>
      <CopyIconButton value={url} label={t("settings.myAgents.copyServer")} />
    </div>
  );
}
