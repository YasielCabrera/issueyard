// The confirmation before a status change closes or reopens GitHub issues
// (05 "Editing", 06 "Selection and bulk edit"): one dialog for a ticket's
// status control, a drop and a bulk change, with "Don't ask again" kept as
// the account preference `confirmGitHubStateChange`.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "../../components/ui/button.js";
import { Checkbox } from "../../components/ui/checkbox.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { useAccountPreferences } from "../../lib/account.js";
import { t } from "../../strings/index.js";

const CLOSED = new Set(["COMPLETED", "CANCELED"]);

/** Whether a move between these categories crosses the closed line. */
export function crossesClosedLine(
  from: string | null | undefined,
  to: string | null | undefined,
): boolean {
  if (!from || !to) return false;
  return CLOSED.has(from) !== CLOSED.has(to);
}

/** One issue a status change would close or reopen: `acme/api#12`. */
export type StateChange = { ref: string; closes: boolean };

type Ask = { ask: boolean; dontAskAgain: () => void };

const AskContext = createContext<Ask>({
  ask: true,
  dontAskAgain: () => undefined,
});

/** Reads `confirmGitHubStateChange` from the account for the confirmations below it. */
export function GitHubStatePreference(props: { children: ReactNode }) {
  const { preferences, set } = useAccountPreferences();
  const value = useMemo<Ask>(
    () => ({
      ask: preferences.confirmGitHubStateChange !== false,
      dontAskAgain: () => void set("confirmGitHubStateChange", false),
    }),
    [preferences.confirmGitHubStateChange, set],
  );
  return (
    <AskContext.Provider value={value}>{props.children}</AskContext.Provider>
  );
}

/** Gives a test or a host its own preference. */
export const GitHubStateAskProvider = AskContext.Provider;

/**
 * `confirm(changes)` resolves true at once when nothing crosses the line or
 * the person chose "Don't ask again"; otherwise after the dialog's answer.
 * Render `dialog` once where the hook is used.
 */
export function useGitHubStateConfirm(): {
  confirm: (changes: StateChange[]) => Promise<boolean>;
  dialog: ReactNode;
} {
  const { ask, dontAskAgain } = useContext(AskContext);
  const [pending, setPending] = useState<StateChange[] | null>(null);
  const [remember, setRemember] = useState(false);
  const resolver = useRef<(ok: boolean) => void>(undefined);
  const confirm = useCallback(
    (changes: StateChange[]) => {
      if (!changes.length || !ask) return Promise.resolve(true);
      setRemember(false);
      setPending(changes);
      return new Promise<boolean>((resolve) => {
        resolver.current = resolve;
      });
    },
    [ask],
  );
  const answer = (ok: boolean) => {
    if (ok && remember) dontAskAgain();
    setPending(null);
    resolver.current?.(ok);
    resolver.current = undefined;
  };
  const dialog = (
    <Dialog open={!!pending} onOpenChange={(open) => !open && answer(false)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("ticket.github.stateTitle")}</DialogTitle>
          <DialogDescription asChild>
            <ul className="flex flex-col gap-1">
              {(pending ?? []).map((change) => (
                <li key={change.ref}>
                  {t(
                    change.closes
                      ? "ticket.github.closes"
                      : "ticket.github.reopens",
                    { ref: change.ref },
                  )}
                </li>
              ))}
            </ul>
          </DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={remember}
            onCheckedChange={(checked) => setRemember(checked === true)}
          />
          {t("ticket.github.dontAsk")}
        </label>
        <DialogFooter>
          <Button variant="ghost" onClick={() => answer(false)}>
            {t("ticket.github.stateCancel")}
          </Button>
          <Button onClick={() => answer(true)}>
            {t("ticket.github.stateContinue")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { confirm, dialog };
}
