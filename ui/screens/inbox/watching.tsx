import { Ticket } from "document-models/ticket";
import { Eye, EyeOff, Users } from "lucide-react";
import { Button } from "../../components/ui/button.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { at } from "../../lib/dispatch.js";
import { atLeast } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  effectiveWatchers,
  watchInputOf,
} from "../../../packages/notify/src/index.js";
import { Row, Trigger, type PropertyProps } from "../ticket/properties.js";
import { permissions, type TicketScope } from "../ticket/scope.js";
import { memberName } from "./format.js";

/** The ticket's effective watchers (11 "Watchers and auto-watch"), as the notifier computes them. */
export function watchersOf(scope: TicketScope) {
  const ws = scope.workspace.state.global;
  const members = ws.members.map((m) => ({
    address: m.address,
    handle: m.handle,
    githubLogin: m.githubLogin,
  }));
  const input = watchInputOf(scope.ticket.state.global, {
    members,
    agents: ws.agents.map((a) => ({
      appKey: a.appKey,
      onBehalfOf: a.onBehalfOf,
    })),
  });
  return effectiveWatchers(input, {
    memberAutoWatch: Object.fromEntries(
      ws.members.map((m) => [m.address, m.autoWatch]),
    ),
    workspaceAutoWatch: ws.settings.autoWatch,
    isEligible: (address) => scope.roleFor(address) !== null,
  });
}

/**
 * `WATCH` or `UNWATCH` for `address`. A grant can't compare the input with
 * the signer, so this helper refuses another address for a non-admin (R4).
 */
export function watchAction(
  scope: Pick<TicketScope, "me" | "role">,
  address: string,
  subscribe: boolean,
) {
  const own = address.toLowerCase() === scope.me;
  if (!own && !atLeast(scope.role, "admin"))
    throw new Error(t("watch.elsewhereRefused"));
  return subscribe
    ? Ticket.actions.watch({ address, at: at() })
    : Ticket.actions.unwatch({ address, at: at() });
}

/** Watching (05 "Editing", 11): the toggle shows the effective state and writes the opposite entry. */
export function WatchingControl(props: PropertyProps) {
  const { scope, edit, layout } = props;
  const me = scope.me;
  const list = watchersOf(scope);
  const watching = !!me && list.some((w) => w.address === me);
  const readOnly = !me || !permissions(scope).comment;
  const members = scope.workspace.state.global.members;
  const source = { members, projects: [] };
  const admin = atLeast(scope.role, "admin");
  const write = (address: string, subscribe: boolean) =>
    void edit.edit(watchAction(scope, address, subscribe), { undoable: false });
  const candidates = members.filter(
    (m) =>
      scope.roleFor(m.address) !== null &&
      !list.some((w) => w.address === m.address.toLowerCase()),
  );
  return (
    <Row layout={layout} label={t("ticket.property.watching")}>
      <div className="flex items-center gap-1">
        <Trigger
          layout={layout}
          label={watching ? t("ticket.watch.stop") : t("ticket.watch.start")}
          readOnly={readOnly}
          aria-pressed={watching}
          onClick={() => me && write(me, !watching)}
        >
          {watching ? (
            <Eye aria-hidden className="size-3.5" />
          ) : (
            <EyeOff aria-hidden className="size-3.5" />
          )}
          <span>
            {watching
              ? t("ticket.watch.watching")
              : t("ticket.watch.notWatching")}
          </span>
        </Trigger>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("watch.manage")}
            >
              <Users />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72" align="end">
            <p className="mb-2 text-sm font-medium">
              {t("watch.manage.title")}
            </p>
            {list.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("watch.none")}</p>
            )}
            <ul>
              {list.map((w) => (
                <li
                  key={w.address}
                  className="flex items-center gap-2 py-1 text-sm"
                >
                  <span className="flex-1 truncate">
                    {memberName(w.address, source)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t(`watch.reason.${w.reason}`)}
                  </span>
                  {admin && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("watch.remove", {
                        name: memberName(w.address, source),
                      })}
                      onClick={() => write(w.address, false)}
                    >
                      ×
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {admin && candidates.length > 0 && (
              <div className="mt-2 border-t pt-2">
                <p className="mb-1 text-xs text-muted-foreground">
                  {t("watch.add")}
                </p>
                {candidates.map((m) => (
                  <Button
                    key={m.address}
                    variant="ghost"
                    size="sm"
                    className="w-full justify-start"
                    onClick={() => write(m.address, true)}
                  >
                    {memberName(m.address, source)}
                  </Button>
                ))}
              </div>
            )}
          </PopoverContent>
        </Popover>
      </div>
    </Row>
  );
}
