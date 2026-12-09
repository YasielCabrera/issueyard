import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { useRouterState } from "@tanstack/react-router";
import { Download, HardDriveDownload } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import packageJson from "../../../package.json" with { type: "json" };
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  backupStatus,
  type BackupCall,
  type BackupState,
  desktopShell,
  type DesktopShell,
  requestBackup,
} from "../../lib/desktop-backup.js";
import { localSwitchboardOrigin } from "../../lib/first-run.js";
import type { IndexApi, ServerInfo } from "../../lib/index-api.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { atLeast, type Role } from "../../lib/workspace.js";
import { Scenery } from "../../shell/art.js";
import { t } from "../../strings/index.js";
import { SettingsGroup, SettingsPage, SettingsRow } from "./layout.js";

export function AccountAboutRoute() {
  const api = useIndexApi();
  const origin = localSwitchboardOrigin(useDefaultDrivesUrl());
  const role = useOptionalWorkspace()?.role ?? null;
  const returnTo = useRouterState({ select: (s) => s.location.pathname });
  const shell = desktopShell();
  const backup = useMemo<BackupAccess | undefined>(() => {
    // The desktop app only (15 "Desktop backup"): the shell's bridge and a
    // local Switchboard, and only for an owner of the open workspace.
    if (!shell || !origin || !backupOffered({ shell, origin, role }))
      return undefined;
    const token = async () => (await ambientRenownTokenProvider()) ?? "";
    return {
      shell,
      returnTo,
      status: async () => backupStatus(origin, await token()),
      request: async (destination) =>
        requestBackup(origin, await token(), destination),
    };
  }, [shell, origin, role, returnTo]);
  return <AccountAbout api={api} backup={backup} />;
}

/**
 * Whether About offers the backup: in the desktop app, which has the shell's
 * bridge and a Switchboard on loopback, to an owner of the open workspace.
 */
export function backupOffered(input: {
  shell: DesktopShell | undefined;
  origin: string | undefined;
  role: Role | null;
}): boolean {
  return Boolean(input.shell && input.origin && atLeast(input.role, "owner"));
}

/** What the Backup group needs; absent outside the desktop app or for a non-owner. */
export type BackupAccess = {
  shell: DesktopShell;
  /** The page the restarted app comes back to. */
  returnTo: string;
  status: () => Promise<BackupCall<BackupState>>;
  request: (destination: string) => Promise<BackupCall<BackupState>>;
};

/**
 * Account → About (12 §5.9): the version, the home's minimum client version
 * and Export diagnostics, which writes a file here and sends nothing (17
 * "Telemetry").
 */
export function AccountAbout(props: {
  api: IndexApi | undefined;
  backup?: BackupAccess | undefined;
}) {
  const [server, setServer] = useState<ServerInfo | "unreachable">();
  useEffect(() => {
    let current = true;
    props.api?.serverInfo().then(
      (info) => current && setServer(info),
      () => current && setServer("unreachable"),
    );
    return () => {
      current = false;
    };
  }, [props.api]);
  const info = typeof server === "object" ? server : undefined;
  return (
    <SettingsPage
      title={t("settings.about")}
      description={t("settings.account.about.description")}
      banner={
        <Scenery
          sizes="(max-width: 768px) 100vw, 704px"
          className="mb-8 h-40 w-full rounded-xl object-[center_70%] [mask-image:linear-gradient(to_bottom,#000_55%,transparent)]"
        />
      }
    >
      <SettingsGroup title={t("settings.account.about.versions")}>
        <SettingsRow label={t("settings.account.about.version")}>
          <p className="text-sm tabular-nums">{packageJson.version}</p>
        </SettingsRow>
        <SettingsRow label={t("settings.account.about.server")}>
          <p className="text-sm text-muted-foreground tabular-nums">
            {server === "unreachable"
              ? t("settings.account.about.unreachable")
              : (info?.version ?? "…")}
          </p>
        </SettingsRow>
        <SettingsRow label={t("settings.account.about.minimum")}>
          <p className="text-sm text-muted-foreground tabular-nums">
            {info?.minimumClientVersion ?? "…"}
          </p>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={t("settings.account.about.diagnostics")}
        description={t("settings.account.about.diagnostics.description")}
      >
        <div className="py-4">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              exportDiagnostics({
                version: packageJson.version,
                server: info ?? null,
                userAgent: navigator.userAgent,
                exportedAt: new Date().toISOString(),
              })
            }
          >
            <Download aria-hidden />
            {t("settings.account.about.export")}
          </Button>
        </div>
      </SettingsGroup>
      {props.backup && <BackupGroup access={props.backup} />}
    </SettingsPage>
  );
}

function formatSize(bytes: number) {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return new Intl.NumberFormat(undefined, {
    style: "unit",
    unit: units[unit],
    unitDisplay: "short",
    maximumFractionDigits: 1,
  }).format(value);
}

function formatWhen(iso: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

/** The Backup group of 12 §5.9 (15 "Desktop backup"). */
function BackupGroup(props: { access: BackupAccess }) {
  const { access } = props;
  const [state, setState] = useState<BackupState | "unavailable">();
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    let current = true;
    void access.status().then((result) => {
      if (current) setState(result.ok ? result.value : "unavailable");
    });
    return () => {
      current = false;
    };
  }, [access]);
  const info = typeof state === "object" ? state : undefined;
  const last = info?.last;
  return (
    <SettingsGroup
      title={t("settings.account.about.backup")}
      description={t("settings.account.about.backup.description")}
      action={
        <Button
          variant="outline"
          size="sm"
          disabled={!info}
          onClick={() => setConfirming(true)}
        >
          <HardDriveDownload aria-hidden />
          {t("settings.account.about.backup.now")}
        </Button>
      }
    >
      <SettingsRow label={t("settings.account.about.backup.dataDir")}>
        <p className="font-mono text-xs break-all text-muted-foreground">
          {state === "unavailable"
            ? t("settings.account.about.backup.unavailable")
            : (info?.dataDir ?? "…")}
        </p>
      </SettingsRow>
      <SettingsRow label={t("settings.account.about.backup.last")}>
        <div className="flex min-w-0 flex-col gap-1 text-sm sm:items-end sm:text-right">
          {!info ? (
            <p className="text-muted-foreground">…</p>
          ) : !last ? (
            <p className="text-muted-foreground">
              {t("settings.account.about.backup.never")}
            </p>
          ) : last.ok ? (
            <>
              <p className="tabular-nums">
                {t("settings.account.about.backup.made", {
                  when: formatWhen(last.at),
                  size: formatSize(last.bytes),
                })}
              </p>
              <p className="font-mono text-xs break-all text-muted-foreground">
                {last.path}
              </p>
            </>
          ) : (
            <p role="alert" className="text-destructive">
              {t("settings.account.about.backup.failed", {
                when: formatWhen(last.at),
                reason: last.reason,
              })}
            </p>
          )}
          {info?.pending && (
            <p className="text-xs text-muted-foreground">
              {t("settings.account.about.backup.pending", {
                destination: info.pending.destination,
              })}
            </p>
          )}
        </div>
      </SettingsRow>
      {confirming && info && (
        <BackupDialog
          access={access}
          bytes={info.bytes}
          onClose={() => setConfirming(false)}
        />
      )}
    </SettingsGroup>
  );
}

function BackupDialog(props: {
  access: BackupAccess;
  bytes: number;
  onClose: () => void;
}) {
  const { access } = props;
  const [phase, setPhase] = useState<"idle" | "working" | "restarting">("idle");
  const [error, setError] = useState<string>();
  const choose = async () => {
    setError(undefined);
    setPhase("working");
    const destination = await access.shell.pickBackupFolder().catch(() => null);
    if (!destination) {
      setPhase("idle");
      return;
    }
    const requested = await access.request(destination);
    if (!requested.ok) {
      setError(requested.message || requested.code);
      setPhase("idle");
      return;
    }
    setPhase("restarting");
    try {
      await access.shell.restartStack(
        access.returnTo,
        t("settings.account.about.backup.restarting"),
      );
    } catch (reason) {
      setError(
        t("settings.account.about.backup.notRestarted", {
          reason: String(reason),
        }),
      );
      setPhase("idle");
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && phase === "idle" && props.onClose()}
    >
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>
            {t("settings.account.about.backup.confirm.title")}
          </DialogTitle>
          <DialogDescription>
            {t("settings.account.about.backup.confirm.restart", {
              size: formatSize(props.bytes),
            })}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {t("settings.account.about.backup.confirm.private")}
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {phase === "restarting" && (
          <p role="status" className="text-sm">
            {t("settings.account.about.backup.restarting")}
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={phase !== "idle"}
            onClick={props.onClose}
          >
            {t("common.cancel")}
          </Button>
          <Button disabled={phase !== "idle"} onClick={() => void choose()}>
            {t("settings.account.about.backup.confirm.choose")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function exportDiagnostics(data: object) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "issueyard-diagnostics.json";
  link.click();
  URL.revokeObjectURL(url);
}
