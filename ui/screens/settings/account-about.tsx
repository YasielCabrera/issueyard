import {
  ambientRenownTokenProvider,
  getPHStore,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { useRouterState } from "@tanstack/react-router";
import {
  Archive,
  Download,
  FolderOpen,
  HardDriveDownload,
  History,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import packageJson from "../../../package.json" with { type: "json" };
import { Button } from "../../components/ui/button.js";
import { Progress } from "../../components/ui/progress.js";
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
  clearWindowStore,
  type BackupState,
  type BackupSummary,
  desktopShell,
  type DesktopShell,
  type ListedBackup,
  type WindowReactor,
  requestBackup,
  requestRestore,
  restoreStatus,
  type RestoreState,
} from "../../lib/desktop-backup.js";
import {
  type DesktopUpdates,
  desktopUpdates,
  downloadPercent,
  useDesktopUpdate,
} from "../../lib/desktop-update.js";
import { localSwitchboardOrigin } from "../../lib/first-run.js";
import type { IndexApi, ServerInfo } from "../../lib/index-api.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { cn } from "../../lib/utils.js";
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
      restoreStatus: async () => restoreStatus(origin, await token()),
      checkRestore: async (source) =>
        requestRestore(origin, await token(), source, true),
      requestRestore: async (source) =>
        requestRestore(origin, await token(), source, false),
      clearWindowStore: () =>
        clearWindowStore(
          (getPHStore() as { reactorClientModule?: WindowReactor } | undefined)
            ?.reactorClientModule,
        ),
    };
  }, [shell, origin, role, returnTo]);
  const [updates] = useState(() => desktopUpdates());
  return <AccountAbout api={api} backup={backup} updates={updates} />;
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
  restoreStatus: () => Promise<BackupCall<RestoreState>>;
  /** Checks a backup folder; writes nothing. */
  checkRestore: (
    source: string,
  ) => Promise<BackupCall<{ backup: BackupSummary }>>;
  /** Checks a backup folder again and asks for its restore at the next start. */
  requestRestore: (
    source: string,
  ) => Promise<BackupCall<{ backup: BackupSummary }>>;
  /** Discards the window's copy of the documents, once the restart is under way. */
  clearWindowStore: () => Promise<void>;
};

/**
 * Account → About (12 §5.9): the version, the home's minimum client version,
 * the desktop app's "Check for updates", and Export diagnostics, which writes
 * a file here and sends nothing (17 "Telemetry").
 */
export function AccountAbout(props: {
  api: IndexApi | undefined;
  backup?: BackupAccess | undefined;
  /** The desktop shell's updater; absent in a browser. */
  updates?: DesktopUpdates | undefined;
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
        {props.updates && <UpdatesRow updates={props.updates} />}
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

type ManualCheck =
  | { kind: "idle" | "checking" | "current" }
  | { kind: "unreachable"; error: string };

/**
 * Check for updates: asks the shell's release feed now, and installs what it
 * finds. The notice at the top follows the same update.
 */
function UpdatesRow(props: { updates: DesktopUpdates }) {
  const { updates } = props;
  const view = useDesktopUpdate(updates);
  const [check, setCheck] = useState<ManualCheck>({ kind: "idle" });
  if (!view?.enabled) return null;
  const ask = async () => {
    setCheck({ kind: "checking" });
    try {
      const answer = await updates.check();
      setCheck({ kind: answer.state === "idle" ? "current" : "idle" });
    } catch (error) {
      // Tauri rejects with the command's error string.
      const reason = error instanceof Error ? error.message : String(error);
      setCheck({ kind: "unreachable", error: reason });
    }
  };
  const install = () => void updates.install().catch(() => undefined);
  const percent = downloadPercent(view);

  let status: string;
  let bad = false;
  let control: ReactNode = null;
  switch (view.state) {
    case "available":
      status = t("update.about.available", {
        product: view.product,
        version: view.version,
      });
      control = (
        <Button size="sm" className="w-full" onClick={install}>
          <Download aria-hidden />
          {t("update.about.install")}
        </Button>
      );
      break;
    case "downloading":
      status =
        percent === null
          ? t("update.downloading")
          : t("update.downloading.percent", { percent });
      control = (
        <Progress value={percent ?? 0} aria-label={status} className="h-1.5" />
      );
      break;
    case "installing":
      status = t("update.about.installing", { version: view.version });
      break;
    case "failed":
      status = t("update.about.failed", {
        version: view.version,
        error: view.error,
      });
      bad = true;
      control = (
        <Button
          size="sm"
          variant="outline"
          className="w-full"
          onClick={install}
        >
          {t("update.tryAgain")}
        </Button>
      );
      break;
    case "idle":
      status =
        check.kind === "current"
          ? t("update.about.current")
          : check.kind === "unreachable"
            ? t("update.about.unreachable", { error: check.error })
            : t("update.about.never");
      bad = check.kind === "unreachable";
      control = (
        <Button
          size="sm"
          variant="outline"
          className="w-full"
          disabled={check.kind === "checking"}
          onClick={() => void ask()}
        >
          {check.kind === "checking" ? (
            <LoaderCircle aria-hidden className="animate-spin" />
          ) : (
            <RefreshCw aria-hidden />
          )}
          {check.kind === "checking"
            ? t("update.about.checking")
            : t("update.about.check")}
        </Button>
      );
  }
  return (
    <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:gap-8">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-sm">{t("update.about")}</p>
        <p
          role={bad ? "alert" : "status"}
          className={cn(
            "text-xs wrap-anywhere",
            bad ? "text-destructive-text" : "text-muted-foreground",
          )}
        >
          {status}
        </p>
      </div>
      <div className="w-full sm:w-44 sm:shrink-0">{control}</div>
    </div>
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
  const [restore, setRestore] = useState<RestoreState>();
  const [confirming, setConfirming] = useState<
    { kind: "backup" } | { kind: "restore"; source?: string }
  >();
  useEffect(() => {
    let current = true;
    void access.status().then((result) => {
      if (current) setState(result.ok ? result.value : "unavailable");
    });
    void access.restoreStatus().then((result) => {
      if (current && result.ok) setRestore(result.value);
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
        <div className="flex flex-wrap gap-2 sm:justify-end">
          <Button
            variant="outline"
            size="sm"
            disabled={!info}
            onClick={() => setConfirming({ kind: "restore" })}
          >
            <FolderOpen aria-hidden />
            {t("settings.account.about.restore.open")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!info}
            onClick={() => setConfirming({ kind: "backup" })}
          >
            <HardDriveDownload aria-hidden />
            {t("settings.account.about.backup.now")}
          </Button>
        </div>
      }
    >
      <SettingsRow stacked label={t("settings.account.about.backup.dataDir")}>
        <p className="font-mono text-xs wrap-anywhere text-muted-foreground">
          {state === "unavailable"
            ? t("settings.account.about.backup.unavailable")
            : (info?.dataDir ?? "…")}
        </p>
      </SettingsRow>
      <SettingsRow stacked label={t("settings.account.about.backup.last")}>
        <div className="flex min-w-0 flex-col gap-1 text-sm">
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
              <p className="font-mono text-xs wrap-anywhere text-muted-foreground">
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
      {(restore?.last || restore?.pending) && (
        <SettingsRow stacked label={t("settings.account.about.restore.last")}>
          <LastRestore state={restore} />
        </SettingsRow>
      )}
      {restore && (
        <BackupList
          backups={restore.backups}
          disabled={!info}
          onRestore={(source) => setConfirming({ kind: "restore", source })}
        />
      )}
      {confirming?.kind === "backup" && info && (
        <BackupDialog
          access={access}
          bytes={info.bytes}
          onClose={() => setConfirming(undefined)}
        />
      )}
      {confirming?.kind === "restore" && (
        <RestoreDialog
          access={access}
          source={confirming.source}
          onClose={() => setConfirming(undefined)}
        />
      )}
    </SettingsGroup>
  );
}

/** The backups the restore route found, each with Restore (15 "The backups About lists"). */
function BackupList(props: {
  backups: ListedBackup[];
  disabled: boolean;
  onRestore: (source: string) => void;
}) {
  return (
    <div className="flex flex-col gap-0.5 pt-4">
      <h3 className="text-sm">{t("settings.account.about.restore.list")}</h3>
      <p className="text-xs text-muted-foreground">
        {t("settings.account.about.restore.list.description")}
      </p>
      {props.backups.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">
          {t("settings.account.about.restore.list.empty")}
        </p>
      ) : (
        <ul
          aria-label={t("settings.account.about.restore.list")}
          className="mt-2 flex flex-col divide-y"
        >
          {props.backups.map((backup) => {
            const when = backup.createdAt
              ? formatWhen(backup.createdAt)
              : backup.path;
            const Icon = backup.beforeRestore ? History : Archive;
            return (
              <li key={backup.path} className="flex items-center gap-4 py-3">
                <Icon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p className="text-sm tabular-nums">
                    {t(
                      backup.beforeRestore
                        ? "settings.account.about.restore.list.before"
                        : "settings.account.about.restore.list.backup",
                      { when, size: formatSize(backup.bytes) },
                    )}
                    {backup.version && (
                      <span className="ml-2 text-xs text-muted-foreground">
                        {t("settings.account.about.restore.list.version", {
                          version: backup.version,
                        })}
                      </span>
                    )}
                  </p>
                  <p className="font-mono text-xs wrap-anywhere text-muted-foreground">
                    {backup.path}
                  </p>
                  {backup.refusal && (
                    <p className="text-xs text-destructive-text">
                      {backup.refusal.reason}
                    </p>
                  )}
                </div>
                {!backup.refusal && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={props.disabled}
                    aria-label={t(
                      "settings.account.about.restore.list.restoreLabel",
                      { when },
                    )}
                    onClick={() => props.onRestore(backup.path)}
                  >
                    {t("settings.account.about.restore.list.restore")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function LastRestore(props: { state: RestoreState }) {
  const { last, pending } = props.state;
  return (
    <div className="flex min-w-0 flex-col gap-1 text-sm">
      {last?.ok && (
        <>
          <p className="tabular-nums">
            {t("settings.account.about.restore.made", {
              when: formatWhen(last.at),
              backup: last.backup.createdAt
                ? formatWhen(last.backup.createdAt)
                : last.source,
            })}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("settings.account.about.restore.before")}
          </p>
          <p className="font-mono text-xs wrap-anywhere text-muted-foreground">
            {last.before}
          </p>
        </>
      )}
      {last && !last.ok && (
        <p role="alert" className="text-destructive">
          {t("settings.account.about.restore.failed", {
            when: formatWhen(last.at),
            reason: last.reason,
          })}
        </p>
      )}
      {pending && (
        <p className="text-xs text-muted-foreground">
          {t("settings.account.about.restore.pending", {
            source: pending.source,
          })}
        </p>
      )}
    </div>
  );
}

/**
 * Checks a listed backup, or one in a folder the owner picks, shows what the
 * Switchboard's check found and what a restore replaces, then asks for the
 * restore and restarts.
 */
function RestoreDialog(props: {
  access: BackupAccess;
  /** A listed backup; without one the dialog asks for a folder. */
  source?: string | undefined;
  onClose: () => void;
}) {
  const { access, source } = props;
  const [phase, setPhase] = useState<"idle" | "working" | "restarting">(
    source ? "working" : "idle",
  );
  const [backup, setBackup] = useState<BackupSummary>();
  const [error, setError] = useState<string>();
  // The folder to check: the listed backup, then each folder the owner picks.
  const [target, setTarget] = useState(source ? { folder: source } : undefined);
  useEffect(() => {
    if (!target) return;
    let current = true;
    void access.checkRestore(target.folder).then((checked) => {
      if (!current) return;
      setPhase("idle");
      if (checked.ok) setBackup(checked.value.backup);
      else setError(checked.message || checked.code);
    });
    return () => {
      current = false;
    };
  }, [access, target]);
  const choose = async () => {
    setError(undefined);
    setPhase("working");
    const picked = await access.shell.pickBackupFolder().catch(() => null);
    if (picked) setTarget({ folder: picked });
    else setPhase("idle");
  };
  const restore = async (chosen: BackupSummary) => {
    setError(undefined);
    setPhase("working");
    const requested = await access.requestRestore(chosen.path);
    if (!requested.ok) {
      setError(requested.message || requested.code);
      setPhase("idle");
      return;
    }
    setPhase("restarting");
    try {
      // Through the first run, which attaches the workspace's drive again
      // in the window's emptied store, then back to this page.
      await access.shell.restartStack(
        `/onboarding?next=${encodeURIComponent(access.returnTo)}`,
        t("settings.account.about.restore.restarting"),
      );
    } catch (reason) {
      setError(
        t("settings.account.about.restore.notRestarted", {
          reason: String(reason),
        }),
      );
      setPhase("idle");
      return;
    }
    // The shell is stopping the stack. The window reopens on what the
    // restored Switchboard holds, not on its own copy (15 "What the window
    // shows").
    await access.clearWindowStore().catch((reason: unknown) => {
      console.warn("[restore] the window's copy wasn't cleared", reason);
    });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && phase === "idle" && props.onClose()}
    >
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>
            {t("settings.account.about.restore.confirm.title")}
          </DialogTitle>
          <DialogDescription>
            {backup
              ? t("settings.account.about.restore.confirm.backup", {
                  when: backup.createdAt
                    ? formatWhen(backup.createdAt)
                    : backup.path,
                  size: formatSize(backup.bytes),
                })
              : source
                ? t("settings.account.about.restore.confirm.checking")
                : t("settings.account.about.restore.confirm.pick")}
          </DialogDescription>
        </DialogHeader>
        {backup && (
          <>
            <p className="font-mono text-xs wrap-anywhere text-muted-foreground">
              {backup.path}
            </p>
            <p className="text-sm text-muted-foreground">
              {t("settings.account.about.restore.confirm.replace")}
            </p>
            {!backup.sameKey && (
              <p className="text-sm text-destructive-text">
                {t("settings.account.about.restore.confirm.otherKey")}
              </p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {phase === "restarting" && (
          <p role="status" className="text-sm">
            {t("settings.account.about.restore.restarting")}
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
          {backup ? (
            <Button
              variant="destructive"
              disabled={phase !== "idle"}
              onClick={() => void restore(backup)}
            >
              {t("settings.account.about.restore.confirm.submit")}
            </Button>
          ) : source ? null : (
            <Button disabled={phase !== "idle"} onClick={() => void choose()}>
              {t("settings.account.about.restore.confirm.choose")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
