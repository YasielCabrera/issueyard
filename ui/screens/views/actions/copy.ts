// The Copy actions of 05 "Copy actions" that lists offer, shared by the
// context menu and the palette.
import { toast } from "sonner";
import type { TicketRow } from "../../../lib/index-client.js";
import { t } from "../../../strings/index.js";
import { ticketKey, type WorkspaceData } from "../model/workspace.js";

export type CopyKind = "id" | "link" | "title" | "branch" | "prompt";

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);

/** The text a Copy action puts on the clipboard; ids for several tickets. */
export function copyText(
  kind: CopyKind,
  rows: readonly TicketRow[],
  data: WorkspaceData,
): string {
  const row = rows[0];
  const key = ticketKey(row, data);
  switch (kind) {
    case "id":
      return rows.map((r) => ticketKey(r, data)).join(", ");
    case "link":
      return `${window.location.origin}/${data.slug}/ticket/${key}`;
    case "title":
      return row.title;
    case "branch":
      return `${key.toLowerCase()}-${slug(row.title)}`;
    case "prompt":
      return t("views.menu.agentPrompt", { key, title: row.title });
  }
}

export async function copyToClipboard(text: string) {
  await navigator.clipboard?.writeText(text).catch(() => undefined);
  toast(t("views.menu.copied"));
}
