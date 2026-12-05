import { Target } from "lucide-react";
import { type ReactNode } from "react";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import { Picker, type PickerItem } from "../ticket/picker.js";
import {
  useInitiativeRead,
  useInitiativesApi,
  type InitiativePage,
  type InitiativeRow,
  type InitiativesApi,
} from "./api.js";
import { isOffered } from "./model.js";

const NONE = "";

/**
 * Picks an initiative for a ticket: the ones that link its project first,
 * then "Other initiatives" (09 "Tickets and projects"). Choosing another
 * initiative reports `alsoLinkProject` so the caller adds the ticket's
 * project to it. Completed and canceled initiatives aren't offered, but the
 * current value stays shown.
 */
export function InitiativePicker(props: {
  workspaceId: string;
  projectId: string;
  value: string | null;
  onChange: (
    initiativeId: string | null,
    alsoLinkProject: boolean,
    initiativeName?: string,
  ) => void;
  disabled?: boolean;
  /**
   * Replaces the default trigger button. `name` is the current initiative's
   * title; it is null while `loading`, and for an initiative that was deleted
   * or can't be read.
   */
  trigger?: (current: { name: string | null; loading: boolean }) => ReactNode;
}) {
  const api = useInitiativesApi();
  const offered = useInitiativeRead(api, props.workspaceId, "offered", (a) =>
    allOffered(a, props.workspaceId),
  );
  const looked = useInitiativeRead(
    api,
    props.workspaceId,
    `current:${props.value}`,
    async (a) => ({
      id: props.value,
      row: props.value
        ? (
            await a.list({ workspaceId: props.workspaceId, ids: [props.value] })
          ).rows.find((row) => row.id === props.value)
        : undefined,
    }),
  );
  const current =
    looked.status === "ready" && looked.data.id === props.value
      ? looked.data
      : null;
  const rows: InitiativeRow[] =
    offered.status === "ready" ? offered.data.filter(isOffered) : [];
  const currentRow =
    props.value === null
      ? undefined
      : (rows.find((row) => row.id === props.value) ?? current?.row);
  const shown =
    currentRow && !rows.some((row) => row.id === currentRow.id)
      ? [...rows, currentRow]
      : rows;
  const items: PickerItem[] = [
    ...(props.value
      ? [
          {
            value: NONE,
            label: t("initiatives.picker.remove"),
            group: "",
          },
        ]
      : []),
    ...shown.map((row) => ({
      value: row.id,
      label: row.title,
      icon: <Target aria-hidden className="size-3.5" />,
      group: row.projectIds.includes(props.projectId)
        ? t("initiatives.picker.linking")
        : t("initiatives.picker.other"),
      disabled: !isOffered(row) && row.id !== props.value,
    })),
  ].sort(
    (a, b) =>
      rank(a.group, t("initiatives.picker.linking")) -
      rank(b.group, t("initiatives.picker.linking")),
  );
  const name = currentRow?.title ?? null;
  const loading =
    props.value !== null &&
    !currentRow &&
    !current &&
    looked.status !== "error";
  return (
    <Picker
      label={t("initiatives.picker.label")}
      items={items}
      selected={props.value ? [props.value] : []}
      disabled={props.disabled}
      onPick={(value) => {
        if (value === NONE) return props.onChange(null, false);
        if (value === props.value) return;
        const row = shown.find((r) => r.id === value);
        props.onChange(
          value,
          !row?.projectIds.includes(props.projectId),
          row?.title,
        );
      }}
      trigger={
        props.trigger?.({ name, loading }) ?? (
          <button
            type="button"
            aria-label={t("initiatives.picker.label")}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-sm px-2 text-xs hover:bg-accent",
              !name && "text-muted-foreground",
            )}
          >
            <Target aria-hidden className="size-3.5" />
            {name ??
              (loading
                ? t("initiatives.picker.loading")
                : t("initiatives.picker.none"))}
          </button>
        )
      }
    />
  );
}

/** Every initiative a ticket can be set to, page after page. */
async function allOffered(api: InitiativesApi, workspaceId: string) {
  const rows: InitiativeRow[] = [];
  let after: string | null = null;
  do {
    const page: InitiativePage = await api.list({
      workspaceId,
      status: ["PROPOSED", "PLANNED", "ACTIVE"],
      first: 100,
      after,
    });
    rows.push(...page.rows);
    after = page.hasMore ? page.endCursor : null;
  } while (after);
  return rows;
}

const rank = (group: string | undefined, linking: string) =>
  group === "" ? 0 : group === linking ? 1 : 2;
