import { memberLabel } from "../../../document-models/shared/handles.js";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { errorSentence } from "../../lib/errors.js";
import {
  errorCode,
  type IndexApi,
  type PendingUpgrade,
} from "../../lib/index-api.js";
import { shortAddress } from "../../lib/short-address.js";
import {
  atLeast,
  type Role,
  type WorkspaceDocument,
} from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { SettingsGroup, SettingsRow } from "./layout.js";
import type { OwnerIndexApi } from "./owner-index-api.js";

/** What the messages about one model's documents are filled with. */
const valuesOf = (upgrade: PendingUpgrade) => ({
  kind: upgrade.documentType === "issueyard/issue" ? "issue" : "other",
  type: upgrade.documentType,
  count: upgrade.documents,
  release: upgrade.release,
});

/**
 * General → documents waiting to upgrade (15 "Upgrades and version skew"):
 * for admins, each model whose documents wait, the devices they wait for, and
 * Upgrade anyway, or Upgrade now when no device holds them. Nothing when no
 * document waits; a check that is slow or fails says so.
 */
export function WorkspaceUpgradesGroup(props: {
  workspace: WorkspaceDocument;
  role: Role | null;
  owner: OwnerIndexApi;
}) {
  const { api, host } = props.owner;
  const workspaceId = props.workspace.header.id;
  const admin = atLeast(props.role, "admin");
  /** Undefined until the owner answered once. */
  const [pending, setPending] = useState<PendingUpgrade[]>();
  const [failure, setFailure] = useState<string>();
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((n) => n + 1), []);

  useEffect(() => {
    if (!admin || !api) return;
    let live = true;
    api.pendingUpgrades({ workspaceId }).then(
      (rows) => {
        if (!live) return;
        setPending(rows);
        setFailure(undefined);
      },
      (error: unknown) => live && setFailure(errorCode(error)),
    );
    window.addEventListener("online", reload);
    return () => {
      live = false;
      window.removeEventListener("online", reload);
    };
  }, [admin, api, workspaceId, version, reload]);

  if (!admin || !api) return null;
  const offline =
    failure === "NETWORK" ? t("upgrades.offline", { host }) : undefined;
  const problem = offline ?? (failure && t("upgrades.loadFailed"));
  if (!pending)
    return problem ? (
      <SettingsGroup title={t("upgrades.status.title")}>
        <div className="flex items-center gap-3">
          <p role="alert" className="text-xs text-destructive-text">
            {problem}
          </p>
          <Button variant="outline" size="sm" onClick={reload}>
            {t("upgrades.retry")}
          </Button>
        </div>
      </SettingsGroup>
    ) : (
      <Checking />
    );

  const members = props.workspace.state.global.members;
  const who = (address: string) => {
    const member = members.find(
      (m) => m.address.toLowerCase() === address.toLowerCase(),
    );
    return member ? memberLabel(member) : shortAddress(address);
  };
  return pending.map((upgrade) => {
    const values = valuesOf(upgrade);
    const blocked = upgrade.blockingDevices.length > 0;
    return (
      <SettingsGroup
        key={upgrade.documentType}
        title={t("upgrades.title", values)}
        description={t(
          blocked ? "upgrades.description" : "upgrades.description.unblocked",
          values,
        )}
      >
        {problem && (
          <p role="alert" className="mb-2 text-xs text-destructive-text">
            {problem}
          </p>
        )}
        {upgrade.failed > 0 && (
          <p className="mb-2 text-xs text-destructive-text">
            {t("upgrades.failed", { ...values, count: upgrade.failed })}
          </p>
        )}
        {blocked && (
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                {(
                  [
                    "upgrades.column.device",
                    "upgrades.column.member",
                    "upgrades.column.version",
                  ] as const
                ).map((key) => (
                  <th key={key} className="py-1 pr-3 font-normal">
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {upgrade.blockingDevices.map((device) => (
                <tr key={device.switchboardKey} className="border-t">
                  <td className="py-2 pr-3">{device.label}</td>
                  <td className="py-2 pr-3">{who(device.accountAddress)}</td>
                  <td className="py-2 pr-3">
                    {device.clientVersion ?? t("upgrades.version.none")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <UpgradeRow
          api={api}
          host={host}
          workspaceId={workspaceId}
          upgrade={upgrade}
          offline={offline}
          onDone={reload}
        />
      </SettingsGroup>
    );
  });
}

/** Shown only when the owner takes a moment, as while a pass runs there. */
function Checking() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return show ? (
    <SettingsGroup title={t("upgrades.status.title")}>
      <p role="status" className="text-xs text-muted-foreground">
        {t("upgrades.loading")}
      </p>
    </SettingsGroup>
  ) : null;
}

/** Upgrade anyway, confirmed first, while a device holds the upgrade; else Upgrade now. */
function UpgradeRow(props: {
  api: IndexApi;
  host: string;
  workspaceId: string;
  upgrade: PendingUpgrade;
  /** Why the owner can't be asked, when it can't. */
  offline: string | undefined;
  onDone: () => void;
}) {
  const { upgrade } = props;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const values = valuesOf(upgrade);
  const blocked = upgrade.blockingDevices.length > 0;

  async function run() {
    setBusy(true);
    setProblem(undefined);
    try {
      const { upgraded, failed } = await props.api.forceUpgrade({
        workspaceId: props.workspaceId,
        documentType: upgrade.documentType,
      });
      if (failed > 0)
        setProblem(t("upgrades.force.partial", { upgraded, failed }));
      props.onDone();
    } catch (error) {
      const code = errorCode(error);
      setProblem(
        code === "NETWORK"
          ? t("upgrades.offline", { host: props.host })
          : errorSentence(code),
      );
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <>
      <SettingsRow
        label={t(blocked ? "upgrades.force" : "upgrades.now")}
        description={t(
          blocked ? "upgrades.force.description" : "upgrades.now.description",
          values,
        )}
      >
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !!props.offline}
          title={props.offline}
          onClick={() => (blocked ? setOpen(true) : void run())}
        >
          {t(
            busy
              ? "upgrades.force.working"
              : blocked
                ? "upgrades.force"
                : "upgrades.now",
          )}
        </Button>
      </SettingsRow>
      {problem && (
        <p role="alert" className="text-xs text-destructive-text">
          {problem}
        </p>
      )}
      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>{t("upgrades.force.title")}</DialogTitle>
            <DialogDescription>
              {t("upgrades.force.body", {
                ...values,
                devices: upgrade.blockingDevices
                  .map((device) => device.label)
                  .join(", "),
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => void run()}
            >
              {t(busy ? "upgrades.force.working" : "upgrades.force")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
