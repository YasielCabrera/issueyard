import { useRouterState } from "@tanstack/react-router";
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { AppLink, useGo, useOpenTicket } from "../../lib/links.js";
import {
  useOptionalWorkspace,
  useWorkspace,
} from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { useAttachmentService } from "./attachments.js";
import { NewTicketDialog, type NewTicketPrefill } from "./new-ticket-dialog.js";
import { defined, viewPrefill } from "./prefill-source.js";
import { keyOf } from "./scope.js";
import { TicketKey } from "./ticket-detail.js";
import { useTicketWriter } from "./writer.js";

type Open = (prefill?: NewTicketPrefill) => void;
const NewTicketContext = createContext<Open>(() => undefined);

/** Opens the new-ticket dialog of the current workspace. */
export const useNewTicket = () => useContext(NewTicketContext);

/**
 * "TL-·k3f9 created · Open" (05 "What creation dispatches"). It reads the
 * ticket from the workspace, so the key changes in place when the number
 * arrives (05 "Provisional key").
 */
export function CreatedToast(props: {
  id: string;
  onOpen: (key: string) => void;
}) {
  // The shell's Toaster keeps the toast after a move off the workspace.
  const data = useOptionalWorkspace();
  const ticket = data?.tickets.find((x) => x.header.id === props.id);
  const key = ticket && data ? keyOf(data, ticket) : undefined;
  return (
    <div
      data-created-toast
      className="flex w-[356px] items-center gap-2 rounded-lg border bg-popover px-4 py-3 text-sm text-popover-foreground elevation-overlay"
    >
      {key ? (
        <TicketKey
          ticketKey={key}
          provisional={ticket?.state.global.number == null}
        />
      ) : null}
      <span className="flex-1">{t("ticket.new.created")}</span>
      {key && (
        <button
          type="button"
          className="text-xs font-medium underline-offset-2 hover:underline"
          onClick={() => props.onOpen(key)}
        >
          {t("ticket.new.open")}
        </button>
      )}
    </div>
  );
}

/**
 * The workspace's new-ticket dialog and toasts. `?newTicket=1` opens the
 * dialog on any workspace route with optional `project`, `title` and
 * `description` (05 "Prefill"); `useNewTicket()` opens it from a control.
 */
export function NewTicketHost(props: { children: ReactNode }) {
  const data = useWorkspace();
  const location = useRouterState({ select: (s) => s.location });
  const go = useGo();
  const writer = useTicketWriter();
  const service = useAttachmentService();
  const openInMode = useOpenTicket();
  const [opened, setOpened] = useState<{
    prefill: NewTicketPrefill;
    nonce: number;
  } | null>(null);
  // The parsed search, not the raw string: the router writes a value that
  // reads as JSON in quotes, so `newTicket: "1"` arrives as `%221%22`.
  const search = location.search as Record<string, unknown>;
  const params = {
    has: (name: string) => search[name] !== undefined,
    get: (name: string) => {
      const value = search[name];
      return typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
        ? String(value)
        : null;
    },
  };
  const fromLink = params.get("newTicket") === "1";
  const slug = data.slug;
  const routeProject = (() => {
    const segment = location.pathname.split("/")[2];
    if (!segment) return undefined;
    return data.projects.find(
      (p) =>
        (p.state.global.key ?? "").toUpperCase() ===
        decodeURIComponent(segment).toUpperCase(),
    );
  })();

  // Later sources override earlier ones (05 "Prefill"): the route's project,
  // the open view's filters and clicked group, then the caller's context.
  const open = useCallback<Open>(
    (prefill = {}) =>
      setOpened({
        prefill: {
          projectId: routeProject?.header.id,
          ...defined(viewPrefill(null)),
          ...defined(prefill),
        },
        nonce: Date.now(),
      }),
    [routeProject],
  );

  const prefilled = ["project", "title", "description"].some((name) =>
    params.has(name),
  );
  // `group` names the board column or table group a `+` was clicked in.
  const linkPrefill: NewTicketPrefill | undefined = fromLink
    ? {
        projectId: routeProject?.header.id,
        ...defined(viewPrefill(params.get("group"))),
        ...defined({
          fromLink: prefilled,
          projectId: data.projects.find(
            (p) =>
              (p.state.global.key ?? "").toUpperCase() ===
              (params.get("project") ?? "").toUpperCase(),
          )?.header.id,
          title: params.get("title")?.slice(0, 500) ?? undefined,
          description: params.get("description")?.slice(0, 20_000) ?? undefined,
        }),
      }
    : undefined;
  const active =
    opened ?? (linkPrefill ? { prefill: linkPrefill, nonce: 0 } : null);
  // The route without the dialog's own search params.
  const withoutDialog = () => {
    const url = new URL(
      `${location.pathname}${location.searchStr}`,
      "http://x",
    );
    for (const name of [
      "newTicket",
      "project",
      "title",
      "description",
      "group",
    ])
      url.searchParams.delete(name);
    return `${url.pathname}${url.search}`;
  };
  const close = () => {
    setOpened(null);
    if (fromLink) go(withoutDialog(), { replace: true });
  };
  // A toast outlives the dialog, and its location is the one the dialog
  // opened on, so the dialog's params are dropped or Open reopens it.
  const openTicket = (key: string) =>
    openInMode(slug, key, undefined, withoutDialog());

  return (
    <NewTicketContext.Provider value={open}>
      {props.children}
      {active && (
        <NewTicketDialog
          key={active.nonce}
          open
          onOpenChange={(next) => !next && close()}
          prefill={active.prefill}
          workspace={data.workspace}
          projects={data.projects}
          tickets={data.tickets}
          driveId={data.driveId}
          folders={data.folders}
          me={data.me}
          role={data.role}
          writer={writer}
          service={service}
          onCreated={(created) =>
            toast.custom(
              () => <CreatedToast id={created.id} onOpen={openTicket} />,
              { duration: 8000 },
            )
          }
        />
      )}
    </NewTicketContext.Provider>
  );
}

/** A link that opens the new-ticket dialog, for empty states. */
export function NewTicketLink(props: {
  children: ReactNode;
  className?: string;
}) {
  const location = useRouterState({ select: (s) => s.location });
  const url = new URL(`${location.pathname}${location.searchStr}`, "http://x");
  url.searchParams.set("newTicket", "1");
  return (
    <AppLink href={`${url.pathname}${url.search}`} className={props.className}>
      {props.children}
    </AppLink>
  );
}
