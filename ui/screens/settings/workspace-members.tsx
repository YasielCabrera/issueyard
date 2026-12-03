import { Info } from "lucide-react";
import { shortAddress } from "../../shell/account-menu.js";
import type {
  MemberProfile,
  Role,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { t, type MessageKey } from "../../strings/index.js";
import { SettingsGroup, SettingsPage } from "./layout.js";

const ROLE_LABEL: Record<Role, MessageKey> = {
  owner: "role.owner",
  admin: "role.admin",
  member: "role.member",
  guest: "role.guest",
};

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/;

/** Whether a desktop owns the workspace: its owner's URL is on loopback, or unset. */
export const desktopOwned = (workspace: WorkspaceDocument) => {
  const url = workspace.state.global.switchboard.url;
  return !url || LOOPBACK.test(url);
};

export function WorkspaceMembersRoute() {
  const { workspace, roleFor } = useWorkspace();
  return <WorkspaceMembers workspace={workspace} roleFor={roleFor} />;
}

/**
 * Workspace → Members (12 §5.9). Roles change with setRole and invitations
 * need a hosted owner, both from M8, so M1 lists the members and says how
 * to invite people.
 */
export function WorkspaceMembers(props: {
  workspace: WorkspaceDocument;
  roleFor: (address: string) => Role | null;
}) {
  const members = props.workspace.state.global.members;
  return (
    <SettingsPage
      title={t("settings.members")}
      description={t("settings.workspace.members.description")}
    >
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
          {members.map((member) => (
            <MemberRow
              key={member.address}
              member={member}
              role={props.roleFor(member.address)}
            />
          ))}
        </ul>
      </SettingsGroup>
    </SettingsPage>
  );
}

function MemberRow(props: { member: MemberProfile; role: Role | null }) {
  const { member, role } = props;
  const name = member.displayName ?? member.handle;
  return (
    <li className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-accent">
      <span
        aria-hidden
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium"
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">{name}</span>
        <span className="truncate text-xs text-muted-foreground">
          {`@${member.handle} · ${shortAddress(member.address)}`}
          {member.githubLogin ? ` · ${member.githubLogin}` : ""}
        </span>
      </span>
      <span className="rounded-sm bg-muted px-1.5 py-0.5 text-xs">
        {role ? t(ROLE_LABEL[role]) : t("role.former")}
      </span>
    </li>
  );
}
