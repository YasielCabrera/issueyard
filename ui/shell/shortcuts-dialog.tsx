// The keyboard shortcuts list (`?`, 06 "Keyboard shortcuts").
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.js";
import type { MessageKey } from "../strings/index.js";
import { t } from "../strings/index.js";
import { isMac } from "./shortcuts.js";

const ROWS: [string[], MessageKey][] = [
  [["mod", "K"], "shortcuts.palette"],
  [["mod", "alt", "K"], "shortcuts.newTicket"],
  [["N"], "shortcuts.newTicket"],
  [["mod", "B"], "shortcuts.sidebar"],
  [["F"], "shortcuts.filter"],
  [["/"], "shortcuts.search"],
  [["1"], "shortcuts.board"],
  [["2"], "shortcuts.table"],
  [["↑", "↓"], "shortcuts.focusRows"],
  [["←", "→"], "shortcuts.focusColumns"],
  [["Enter"], "shortcuts.open"],
  [["mod", "A"], "shortcuts.selectAll"],
  [["mod", "Z"], "shortcuts.undo"],
  [["S"], "shortcuts.projectSettings"],
  [["B"], "shortcuts.newProject"],
  [["?"], "shortcuts.list"],
  [["Esc"], "shortcuts.escape"],
];

export function ShortcutsDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const mac = isMac();
  const label = (key: string) =>
    key === "mod"
      ? mac
        ? "⌘"
        : t("shortcuts.ctrl")
      : key === "alt"
        ? mac
          ? "⌥"
          : t("shortcuts.alt")
        : key;
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("shortcuts.title")}</DialogTitle>
          <DialogDescription>{t("shortcuts.description")}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
          {ROWS.map(([keys, action]) => (
            <div key={`${keys.join("+")}-${action}`} className="contents">
              <dt className="text-muted-foreground">{t(action)}</dt>
              <dd className="flex gap-1">
                {keys.map((key) => (
                  <kbd
                    key={key}
                    className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px]"
                  >
                    {label(key)}
                  </kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
