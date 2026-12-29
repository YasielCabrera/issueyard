import { useState } from "react";
import { Button } from "../components/ui/button.js";
import type { DriveScope } from "../lib/drive-session.js";
import { driveText } from "../strings/drive.js";
import { draftKey, draftPrefix } from "./draft.js";

const FIELDS = [
  "description",
  "plan-title",
  "plan-body",
  "plan",
  "issue",
  "project",
] as const;
type Field = (typeof FIELDS)[number];

// Titles and comments still use their original storage slots. These other
// drafts predate the desktop forms. Do not replay old revisions into a newer
// document, and never clear an entry that was changed in another tab.
export function previousDrafts(scope: DriveScope, storage: Storage) {
  const prefix = draftPrefix(scope);
  const entries = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    try {
      const [, , , , , subject, field] = JSON.parse(
        key.slice(key.indexOf("[")),
      ) as string[];
      if (
        !FIELDS.includes(field as Field) ||
        key !== draftKey(scope, subject, field)
      )
        continue;
      const raw = storage.getItem(key);
      if (!raw) continue;
      const saved = JSON.parse(raw) as string | Record<string, string>;
      const text =
        typeof saved === "string"
          ? saved
          : [saved.name, saved.key, saved.description, saved.text, saved.body]
              .filter((v) => typeof v === "string" && v)
              .join("\n");
      if (text)
        entries.push({ key, subject, field: field as Field, text, raw });
    } catch {
      /* An unreadable record stays in this profile. */
    }
  }
  return entries;
}

export function RecoverDrafts({ scope }: { scope: DriveScope }) {
  const [entries, setEntries] = useState(() => {
    try {
      return previousDrafts(scope, localStorage);
    } catch {
      return [];
    }
  });
  const [discard, setDiscard] = useState<string>();
  if (!entries.length) return null;
  return (
    <details className="max-h-60 overflow-y-auto border-b bg-muted px-4 py-2 text-sm">
      <summary className="cursor-pointer font-medium">
        {driveText("drive.draft.recovered")}
      </summary>
      <p className="my-2 text-muted-foreground">
        {driveText("drive.draft.review")}
      </p>
      {entries.map((draft) => {
        const subject =
          scope.issues.find((i) => i.header.id === draft.subject)?.state.global
            .title ??
          scope.plans.find((p) => p.header.id === draft.subject)?.state.global
            .title;
        return (
          <div key={draft.key} className="mb-2 flex items-start gap-2">
            <label className="min-w-0 flex-1">
              {[subject, driveText(`drive.draft.${draft.field}`)]
                .filter(Boolean)
                .join(" · ")}
              <textarea
                readOnly
                value={draft.text}
                className="block w-full rounded-md border bg-background p-2"
              />
            </label>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (discard !== draft.key) {
                  setDiscard(draft.key);
                  return;
                }
                if (localStorage.getItem(draft.key) === draft.raw)
                  localStorage.removeItem(draft.key);
                setEntries(previousDrafts(scope, localStorage));
                setDiscard(undefined);
              }}
            >
              {driveText(
                discard === draft.key
                  ? "drive.draft.confirm"
                  : "drive.draft.discard",
              )}
            </Button>
          </div>
        );
      })}
    </details>
  );
}
