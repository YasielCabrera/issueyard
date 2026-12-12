import {
  Copy,
  Info,
  MoreHorizontal,
  TriangleAlert,
  UserMinus,
} from "lucide-react";
import { useState } from "react";
import {
  isAddressHandle,
  memberLabel,
} from "../../../document-models/shared/handles.js";
import { Identicon } from "../../components/identicon.js";
import { Button } from "../../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type { IndexApi, IndexRole } from "../../lib/index-api.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import {
  atLeast,
  isLastOwner,
  type MemberProfile,
  type Role,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { t, type MessageKey } from "../../strings/index.js";
import { SettingsGroup, SettingsPage, useSaveState } from "./layout.js";
import { useTrustedTeam } from "./use-trusted-team.js";

const ROLE_LABEL: Record<Role, MessageKey> = {
  owner: "role.owner",
  admin: "role.admin",
  member: "role.member",
  guest: "role.guest",
};

const ASSIGNABLE: Role[] = ["owner", "admin", "member", "guest"];
const toIndexRole = (role: Role) => role.toUpperCase() as IndexRole;

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/;

/** Whether a desktop owns the workspace: its owner's URL is on loopback, or unset. */
export const desktopOwned = (workspace: WorkspaceDocument) => {
  const url = workspace.state.global.switchboard.url;
  return !url || LOOPBACK.test(url);
};

export function WorkspaceMembersRoute() {
  const { workspace, roleFor, role, me } = useWorkspace();
  const api = useIndexApi();
  return (
    <WorkspaceMembers
      workspace={workspace}
      roleFor={roleFor}
      role={role}
      me={me}
      api={api}
      trustedTeam={useTrustedTeam(api)}
    />
  );
}

/**
 * Workspace → Members (12 §5.9): each member's role, a role control and
 * Remove for admins, and the advisory banner in trusted-team mode. Guest is
 * not offered there, and only an owner changes an owner.
 */
export function WorkspaceMembers(props: {
  workspace: WorkspaceDocument;
  roleFor: (address: string) => Role | null;
  /** The caller's role; omitted, the list is read-only. */
  role?: Role | null;
  me?: string;
  api?: IndexApi;
  trustedTeam?: boolean;
}) {
  const members = props.workspace.state.global.members;
  const { save, state } = useSaveState();
  const [removing, setRemoving] = useState<MemberProfile>();
  const canManage = atLeast(props.role ?? null, "admin") && !!props.api;
  const offered = ASSIGNABLE.filter(
    (role) =>
      (role !== "guest" || !props.trustedTeam) &&
      (role !== "owner" || props.role === "owner"),
  );
  const workspaceId = props.workspace.header.id;
  return (
    <SettingsPage
      title={t("settings.members")}
      description={t("settings.workspace.members.description")}
      save={state}
    >
      {props.trustedTeam && (
        <p
          role="note"
          className="flex items-center gap-2 rounded-md bg-muted px-4 py-2 text-xs"
        >
          <TriangleAlert
            aria-hidden
            className="size-3.5 text-muted-foreground"
          />
          {t("members.trustedBanner")}
        </p>
      )}
      {desktopOwned(props.workspace) && (
        <p className="flex h-9 items-center gap-2 rounded-md bg-muted px-4 text-xs">
          <Info aria-hidden className="size-3.5 text-muted-foreground" />
          {t("settings.workspace.members.moveToInvite")}
        </p>
      )}
      <SettingsGroup
        title={t("settings.workspace.members.count", { count: members.length })}
      >
        <ul className="flex flex-col">
          {members.map((member) => {
            const role = props.roleFor(member.address);
            const lastOwner = isLastOwner(
              members,
              props.roleFor,
              member.address,
            );
            const locked =
              lastOwner || (role === "owner" && props.role !== "owner");
            return (
              <MemberRow
                key={member.address}
                member={member}
                role={role}
                canManage={canManage}
                roles={canManage && role ? offered : undefined}
                locked={locked}
                lockedReason={
                  lastOwner ? t("members.lastOwner") : t("members.ownerOnly")
                }
                onRole={(next) =>
                  void save(() =>
                    props.api!.setRole({
                      workspaceId,
                      address: member.address,
                      role: toIndexRole(next),
                    }),
                  )
                }
                onRemove={
                  canManage && role && !locked
                    ? () => setRemoving(member)
                    : undefined
                }
              />
            );
          })}
        </ul>
      </SettingsGroup>
      {removing && props.api && (
        <RemoveMemberDialog
          api={props.api}
          workspaceId={workspaceId}
          member={removing}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </SettingsPage>
  );
}

const unnamed = (member: MemberProfile) =>
  !member.displayName && isAddressHandle(member.handle, member.address);

function MemberRow(props: {
  member: MemberProfile;
  role: Role | null;
  canManage: boolean;
  /** The roles the caller may give; omitted, the role is only shown. */
  roles?: Role[];
  locked: boolean;
  /** Why the role can't change, shown on the locked control. */
  lockedReason: string;
  onRole: (role: Role) => void;
  onRemove?: () => void;
}) {
  const { member, role } = props;
  const name = memberLabel(member);
  return (
    <li className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-accent">
      <Identicon seed={member.address} size={24} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm">{name}</span>
          {unnamed(member) && (
            <span
              title={t("members.noName.title")}
              className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
            >
              {t("members.noName")}
            </span>
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {`@${member.handle}`}
          {member.githubLogin ? ` · ${member.githubLogin}` : ""}
        </span>
      </span>
      {props.roles && role ? (
        <select
          aria-label={t("members.roleOf", { name })}
          title={props.locked ? props.lockedReason : undefined}
          disabled={props.locked}
          value={role}
          onChange={(event) => props.onRole(event.target.value as Role)}
          className="h-7 rounded-sm border bg-background px-1.5 text-xs disabled:opacity-50"
        >
          {ASSIGNABLE.filter(
            (option) =>
              option === role ||
              (!props.locked && props.roles!.includes(option)),
          ).map((option) => (
            <option key={option} value={option}>
              {t(ROLE_LABEL[option])}
            </option>
          ))}
        </select>
      ) : (
        <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs">
          {role ? t(ROLE_LABEL[role]) : t("role.former")}
        </span>
      )}
      {props.canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("members.more", { name })}
            >
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuItem
              onSelect={() =>
                void navigator.clipboard.writeText(member.address)
              }
            >
              <Copy aria-hidden />
              {t("members.copyAddress")}
            </DropdownMenuItem>
            {props.onRemove && (
              <DropdownMenuItem variant="destructive" onSelect={props.onRemove}>
                <UserMinus aria-hidden />
                {t("members.removeFromWorkspace")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

function RemoveMemberDialog(props: {
  api: IndexApi;
  workspaceId: string;
  member: MemberProfile;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const name = memberLabel(props.member);
  async function remove() {
    setBusy(true);
    setFailed(undefined);
    try {
      await props.api.removeMember({
        workspaceId: props.workspaceId,
        address: props.member.address,
      });
      props.onClose();
    } catch (error) {
      setFailed(
        errorCodeOf(
          error as { message?: string; code?: string; kind?: string },
        ),
      );
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{t("members.remove.title", { name })}</DialogTitle>
          <DialogDescription>
            {t("members.remove.description", { name })}
          </DialogDescription>
        </DialogHeader>
        {failed && (
          <p role="alert" className="text-xs text-destructive-text">
            {errorSentence(failed)}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => void remove()}
          >
            {busy ? t("members.remove.working") : t("members.remove.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
