import { useDispatch } from "@powerhousedao/reactor-browser";
import { useRouterState } from "@tanstack/react-router";
import { SearchX, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import { useAccountPreferences } from "../../lib/account.js";
import type { Dispatch } from "../../lib/dispatch.js";
import type { RefResult } from "../../lib/index-api.js";
import { paths, useGo, withTicket } from "../../lib/links.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import {
  findTicket,
  type TicketAction,
  type TicketDocument,
} from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { EmptyState } from "../../shell/empty-state.js";
import { t } from "../../strings/index.js";
import { useFailureMatching, useTicketOperations } from "./activity-view.js";
import { useNewTicket } from "./new-ticket-host.js";
import { keyOf, type TicketScope } from "./scope.js";
import { TicketDetail } from "./ticket-detail.js";
import { useTicketWriter } from "./writer.js";

/** The scope of one ticket of the current workspace. */
export function useTicketScope(ticket: TicketDocument): TicketScope {
  const data = useWorkspace();
  const [live, dispatch] = useDispatch(ticket);
  const document = live ?? ticket;
  return {
    ticket: document,
    dispatch: dispatch,
    project: data.projects.find(
      (p) => p.header.id === document.state.global.projectId,
    ),
    projects: data.projects,
    tickets: data.tickets,
    workspace: data.workspace,
    driveId: data.driveId,
    folders: data.folders,
    me: data.me,
    role: data.role,
    roleFor: data.roleFor,
    writer: useTicketWriter(),
    api: useIndexApi(),
  };
}

/** A key that matches no local ticket: what the index says of it (06: "TL-42 was deleted"). */
function useRemoteRef(ref: string | undefined, found: boolean) {
  const api = useIndexApi();
  const { workspace } = useWorkspace();
  const [result, setResult] = useState<RefResult>();
  useEffect(() => {
    if (!ref || found || !api) return;
    let current = true;
    api.resolveRef({ workspaceId: workspace.header.id, ref }).then(
      (r) => current && setResult(r),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api, ref, found, workspace.header.id]);
  return found ? undefined : result;
}

/** "Ticket not found", or "TL-42 was deleted" (06 "Ticket open mode"). */
export function TicketMissing(props: {
  refText: string;
  deleted: boolean;
  action?: ReactNode;
}) {
  return (
    <EmptyState
      icon={SearchX}
      title={
        props.deleted
          ? t("ticket.deleted", { key: props.refText })
          : t("ticket.notFound")
      }
      description={
        props.deleted ? t("ticket.deleted.body") : t("ticket.notFound.body")
      }
      action={props.action}
    />
  );
}

/** The detail of a resolved ticket with its operations, order preference and new-ticket links. */
export function ResolvedTicket(props: {
  ticket: TicketDocument;
  container: "panel" | "page";
  wide?: boolean;
  onClose?: () => void;
  onExpand?: (key: string) => void;
  onDeleted?: () => void;
}) {
  const scope = useTicketScope(props.ticket);
  const operations = useTicketOperations(props.ticket.header.id);
  useFailureMatching(operations);
  const { preferences, set } = useAccountPreferences();
  const open = useNewTicket();
  return (
    <TicketDetail
      scope={scope}
      container={props.container}
      wide={props.wide}
      operations={operations}
      activityOrder={preferences["ticket.activityOrder"] ?? "oldest"}
      onActivityOrderChange={(order) => void set("ticket.activityOrder", order)}
      onClose={props.onClose}
      onExpand={
        props.onExpand
          ? () => props.onExpand!(keyOf(scope, scope.ticket))
          : undefined
      }
      onCreateRelated={(prefill) =>
        open({ ...prefill, projectId: scope.ticket.state.global.projectId })
      }
      onDeleted={props.onDeleted}
    />
  );
}

/**
 * The side panel (05 "Ticket detail layout", 12 §4.3): `?ticket=` on any
 * workspace screen opens it, 720 px at the end edge over the view. Escape
 * closes it when focus isn't in a field or picker; a click outside closes it.
 */
export function TicketPanelHost() {
  const location = useRouterState({ select: (s) => s.location });
  const ref =
    new URLSearchParams(location.searchStr).get("ticket") ?? undefined;
  const { tickets, projects, workspace } = useWorkspace();
  const go = useGo();
  const panel = useRef<HTMLDivElement>(null);
  const ticket = ref ? findTicket(ref, tickets, projects) : undefined;
  const remote = useRemoteRef(ref, ticket !== undefined);
  const current = `${location.pathname}${location.searchStr}`;
  const close = () => go(withTicket(current, undefined));
  const slug = workspace.state.global.slug;
  const canonical = ticket ? keyOf({ projects }, ticket) : undefined;

  useEffect(() => {
    if (ref && canonical && canonical !== ref)
      go(withTicket(current, canonical), { replace: true });
  }, [ref, canonical, current, go]);

  useEffect(() => {
    if (!ref) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, [contenteditable], [role=dialog][aria-modal=true], [data-radix-popper-content-wrapper]",
        )
      )
        return;
      close();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!panel.current || !target || panel.current.contains(target)) return;
      if (
        (target as HTMLElement).closest?.(
          "[data-radix-popper-content-wrapper], [role=dialog], [data-sonner-toaster]",
        )
      )
        return;
      close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  });

  if (!ref) return null;
  return (
    <div
      ref={panel}
      role="dialog"
      aria-modal="false"
      aria-label={canonical ?? ref}
      data-slot="ticket-panel"
      className="fixed inset-y-0 end-0 z-40 w-[720px] max-w-[92vw] overflow-y-auto bg-card px-8 pb-5 text-card-foreground elevation-side-panel motion-safe:animate-in motion-safe:slide-in-from-right motion-safe:fade-in-0 motion-safe:duration-250"
    >
      {ticket ? (
        <ResolvedTicket
          key={ticket.header.id}
          ticket={ticket}
          container="panel"
          onClose={close}
          onExpand={(key) => go(paths.ticket(slug, key))}
          onDeleted={close}
        />
      ) : (
        <div className="flex h-full flex-col">
          <div className="flex h-12 items-center justify-end">
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("ticket.close")}
              onClick={close}
            >
              <X aria-hidden />
            </Button>
          </div>
          <TicketMissing
            refText={remote?.key ?? ref}
            deleted={remote?.kind === "DELETED"}
          />
        </div>
      )}
    </div>
  );
}

/** Whether the viewport is at least `px` wide. */
function useMinWidth(px: number) {
  const query = `(min-width: ${px}px)`;
  const [matches, setMatches] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const list = window.matchMedia(query);
    const change = () => setMatches(list.matches);
    list.addEventListener("change", change);
    change();
    return () => list.removeEventListener("change", change);
  }, [query]);
  return matches;
}

/**
 * The full-page ticket (12 §4.3): the same content in a main column; from
 * 1280 px the properties move to a 340 px sidebar. The route accepts a
 * document id and a moved key and replaces the URL with the current key.
 */
export function TicketPage(props: { ticketKey: string }) {
  const { tickets, projects, workspace } = useWorkspace();
  const go = useGo();
  const wide = useMinWidth(1280);
  const ticket = findTicket(props.ticketKey, tickets, projects);
  const remote = useRemoteRef(props.ticketKey, ticket !== undefined);
  const slug = workspace.state.global.slug;
  const canonical = ticket ? keyOf({ projects }, ticket) : undefined;
  useEffect(() => {
    if (canonical && canonical !== props.ticketKey)
      go(paths.ticket(slug, canonical), { replace: true });
  }, [canonical, props.ticketKey, slug, go]);
  if (!ticket)
    return (
      <TicketMissing
        refText={remote?.key ?? props.ticketKey}
        deleted={remote?.kind === "DELETED"}
      />
    );
  return (
    <div
      data-slot="ticket-page"
      className={
        wide
          ? "mx-auto w-full max-w-[calc(48rem+340px+2.5rem)] px-12 py-6"
          : "mx-auto w-full max-w-3xl px-8 py-6"
      }
    >
      <ResolvedTicket
        key={ticket.header.id}
        ticket={ticket}
        container="page"
        wide={wide}
        onDeleted={() => go(paths.workspace(slug))}
      />
    </div>
  );
}
