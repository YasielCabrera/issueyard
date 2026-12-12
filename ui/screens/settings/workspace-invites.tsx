import { memberLabel } from "../../../document-models/shared/handles.js";
import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import {
  graphqlIndexApi,
  type IndexApi,
  type IndexRole,
  type Invite,
} from "../../lib/index-api.js";
import { switchboardOrigin, useIndexApi } from "../../lib/use-index-api.js";
import {
  atLeast,
  type ProjectDocument,
  type Role,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { useWorkspace } from "../../lib/workspace-context.js";
import { shortAddress } from "../../lib/short-address.js";
import { formatDate, t, type MessageKey } from "../../strings/index.js";
import { SettingsGroup, SettingsPage } from "./layout.js";
import { desktopOwned } from "./workspace-members.js";
import { CompactEmpty } from "../../shell/empty-state.js";

const ROLES: IndexRole[] = ["OWNER", "ADMIN", "MEMBER", "GUEST"];
const ROLE_LABEL: Record<IndexRole, MessageKey> = {
  OWNER: "role.owner",
  ADMIN: "role.admin",
  MEMBER: "role.member",
  GUEST: "role.guest",
};
const ROLE_HELP: Record<IndexRole, MessageKey> = {
  OWNER: "invites.roles.owner",
  ADMIN: "invites.roles.admin",
  MEMBER: "invites.roles.member",
  GUEST: "invites.roles.guest",
};
const STATE_LABEL: Record<Invite["state"], MessageKey> = {
  VALID: "invites.state.valid",
  EXPIRED: "invites.state.expired",
  SPENT: "invites.state.spent",
  REVOKED: "invites.state.revoked",
};

const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/;

/**
 * Settings → Invites against the workspace's owner: the hosted owner's URL
 * when the workspace names one, else the Switchboard this Connect talks to.
 */
export function WorkspaceInvitesRoute() {
  const { workspace, projects, role } = useWorkspace();
  const local = useIndexApi();
  const localOrigin = switchboardOrigin(useDefaultDrivesUrl());
  const ownerUrl = workspace.state.global.switchboard.url;
  const hosted = ownerUrl && !LOOPBACK.test(ownerUrl) ? ownerUrl : undefined;
  const api = useMemo(
    () =>
      hosted
        ? graphqlIndexApi({
            origin: new URL(hosted).origin,
            token: ambientRenownTokenProvider,
          })
        : localOrigin
          ? local
          : undefined,
    [hosted, local, localOrigin],
  );
  return (
    <WorkspaceInvites
      workspace={workspace}
      projects={projects}
      role={role}
      api={api}
    />
  );
}

/** Workspace → Invites & roles (12 §5.9): the invite links, creating and revoking them. */
export function WorkspaceInvites(props: {
  workspace: WorkspaceDocument;
  projects: ProjectDocument[];
  role: Role | null;
  api: IndexApi | undefined;
  now?: Date;
}) {
  const { workspace, role, api } = props;
  const canManage = atLeast(role, "admin");
  const workspaceId = workspace.header.id;
  const [invites, setInvites] = useState<Invite[] | null | undefined>();
  const [trusted, setTrusted] = useState(false);
  const [error, setError] = useState<string>();
  const [creating, setCreating] = useState(false);
  const manageable = canManage && !desktopOwned(workspace) && api;

  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((n) => n + 1), []);

  useEffect(() => {
    if (!manageable) return;
    api.invites({ workspaceId }).then(
      (rows) => {
        setInvites(rows);
        setError(undefined);
      },
      (failure: unknown) => {
        setInvites(null);
        setError(errorCodeOf(failure as Error));
      },
    );
  }, [manageable, api, workspaceId, version]);

  useEffect(() => {
    if (!manageable) return;
    api.serverInfo().then(
      (info) => setTrusted(info.trustedTeamMode),
      () => undefined,
    );
  }, [manageable, api]);

  const revoke = async (invite: Invite) => {
    if (!api) return;
    try {
      await api.revokeInvite({ workspaceId, id: invite.id });
      reload();
    } catch (failure) {
      setError(errorCodeOf(failure as Error));
    }
  };

  const members = workspace.state.global.members;
  const who = (address: string) => {
    const member = members.find(
      (m) => m.address.toLowerCase() === address.toLowerCase(),
    );
    return member ? memberLabel(member) : shortAddress(address);
  };
  const projectName = (projectId: string) =>
    props.projects.find((p) => p.header.id === projectId)?.state.global.name ??
    projectId;
  const restricted = workspace.state.global.projects.filter(
    (entry) => entry.restricted && !entry.archived,
  );
  const now = props.now ?? new Date();

  return (
    <SettingsPage
      title={t("settings.invites")}
      description={t("invites.settings.description")}
      action={
        manageable ? (
          <Button size="sm" onClick={() => setCreating(true)}>
            {t("invites.settings.create")}
          </Button>
        ) : undefined
      }
    >
      {desktopOwned(workspace) && (
        <p className="flex h-9 items-center rounded-md bg-muted px-4 text-xs">
          {t("invites.settings.desktopOwned")}
        </p>
      )}
      {!canManage && (
        <p className="flex h-9 items-center rounded-md bg-muted px-4 text-xs">
          {t("invites.settings.adminsOnly")}
        </p>
      )}
      {manageable && (
        <SettingsGroup title={t("invites.settings.list")}>
          {error && (
            <p role="alert" className="mb-2 text-xs text-destructive-text">
              {invites === null
                ? t("invites.settings.loadFailed")
                : errorSentence(error)}
            </p>
          )}
          {invites?.length === 0 && (
            <CompactEmpty art="empty">
              {t("invites.settings.empty")}
            </CompactEmpty>
          )}
          {invites && invites.length > 0 && (
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  {(
                    [
                      "invites.column.role",
                      "invites.column.projects",
                      "invites.column.expires",
                      "invites.column.createdBy",
                      "invites.column.uses",
                      "invites.column.state",
                    ] as const
                  ).map((key) => (
                    <th key={key} className="py-1 pr-3 font-normal">
                      {t(key)}
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {invites.map((invite) => (
                  <tr key={invite.id} className="border-t">
                    <td className="py-2 pr-3">{t(ROLE_LABEL[invite.role])}</td>
                    <td className="py-2 pr-3">
                      {invite.projectIds.length
                        ? invite.projectIds.map(projectName).join(", ")
                        : t("invites.projects.none")}
                    </td>
                    <td className="py-2 pr-3">
                      {formatDate(invite.expiresAt, now)}
                    </td>
                    <td className="py-2 pr-3">{who(invite.createdBy)}</td>
                    <td className="py-2 pr-3">
                      {t("invites.uses", {
                        uses: invite.uses,
                        max: invite.maxUses,
                      })}
                    </td>
                    <td className="py-2 pr-3">
                      {t(STATE_LABEL[invite.state])}
                    </td>
                    <td className="py-2 text-right">
                      {invite.state === "VALID" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t("invites.revoke.label", {
                            role: t(ROLE_LABEL[invite.role]),
                          })}
                          onClick={() => void revoke(invite)}
                        >
                          {t("invites.revoke")}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </SettingsGroup>
      )}
      <SettingsGroup title={t("invites.roles.title")}>
        <dl className="flex flex-col gap-2 text-xs">
          {ROLES.filter((r) => !(trusted && r === "GUEST")).map((r) => (
            <div key={r} className="flex gap-3">
              <dt className="w-16 shrink-0 font-medium">{t(ROLE_LABEL[r])}</dt>
              <dd className="text-muted-foreground">{t(ROLE_HELP[r])}</dd>
            </div>
          ))}
        </dl>
      </SettingsGroup>
      {manageable && (
        <CreateInviteDialog
          open={creating}
          onClose={() => setCreating(false)}
          api={api}
          workspaceId={workspaceId}
          mayInviteOwner={role === "owner"}
          trusted={trusted}
          restricted={restricted.map((entry) => ({
            id: entry.projectId,
            name: projectName(entry.projectId),
          }))}
          onCreated={reload}
        />
      )}
    </SettingsPage>
  );
}

function CreateInviteDialog(props: {
  open: boolean;
  onClose: () => void;
  api: IndexApi;
  workspaceId: string;
  mayInviteOwner: boolean;
  trusted: boolean;
  restricted: { id: string; name: string }[];
  onCreated: () => void;
}) {
  const roles = ROLES.filter(
    (r) =>
      (r !== "OWNER" || props.mayInviteOwner) &&
      !(props.trusted && r === "GUEST"),
  );
  const [role, setRole] = useState<IndexRole>("MEMBER");
  const [projectIds, setProjectIds] = useState<string[]>([]);
  const [days, setDays] = useState("7");
  const [maxUses, setMaxUses] = useState("1");
  const [error, setError] = useState<string>();
  const [url, setUrl] = useState<string>();
  const [copied, setCopied] = useState(false);

  const close = () => {
    setUrl(undefined);
    setError(undefined);
    setCopied(false);
    props.onClose();
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    try {
      const invite = await props.api.createInvite({
        workspaceId: props.workspaceId,
        role,
        projectIds,
        expiresInDays: Number(days),
        maxUses: Number(maxUses),
      });
      setUrl(invite.url ?? undefined);
      props.onCreated();
    } catch (failure) {
      setError(errorSentence(errorCodeOf(failure as Error)));
    }
  };
  const field =
    "h-9 w-full rounded-md border bg-transparent px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("invites.dialog.title")}</DialogTitle>
          <DialogDescription>
            {t("invites.dialog.description")}
          </DialogDescription>
        </DialogHeader>
        {url ? (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-muted-foreground">
              {t("invites.dialog.created")}
            </p>
            <Input readOnly aria-label={t("invites.dialog.copy")} value={url} />
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(url)
                    .then(() => setCopied(true))
                }
              >
                {copied ? t("invites.dialog.copied") : t("invites.dialog.copy")}
              </Button>
              <Button onClick={close}>{t("invites.dialog.done")}</Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => void submit(event)}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="invite-role">{t("invites.dialog.role")}</Label>
              <select
                id="invite-role"
                className={field}
                value={role}
                onChange={(event) => setRole(event.target.value as IndexRole)}
              >
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {t(ROLE_LABEL[r])}
                  </option>
                ))}
              </select>
            </div>
            {props.restricted.length > 0 && (
              <fieldset className="grid gap-1.5">
                <legend className="text-sm">
                  {t("invites.dialog.projects")}
                </legend>
                <p className="text-xs text-muted-foreground">
                  {t("invites.dialog.projectsHint")}
                </p>
                {props.restricted.map((project) => (
                  <label
                    key={project.id}
                    className="flex items-center gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={projectIds.includes(project.id)}
                      onChange={(event) =>
                        setProjectIds((ids) =>
                          event.target.checked
                            ? [...ids, project.id]
                            : ids.filter((id) => id !== project.id),
                        )
                      }
                    />
                    {project.name}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="invite-days">
                  {t("invites.dialog.expires")}
                </Label>
                <Input
                  id="invite-days"
                  type="number"
                  min={1}
                  max={30}
                  value={days}
                  onChange={(event) => setDays(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="invite-uses">
                  {t("invites.dialog.maxUses")}
                </Label>
                <Input
                  id="invite-uses"
                  type="number"
                  min={1}
                  max={100}
                  value={maxUses}
                  onChange={(event) => setMaxUses(event.target.value)}
                />
              </div>
            </div>
            {error && (
              <p role="alert" className="text-xs text-destructive-text">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={close}>
                {t("invites.dialog.cancel")}
              </Button>
              <Button type="submit">{t("invites.dialog.submit")}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
