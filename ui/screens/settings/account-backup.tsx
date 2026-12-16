import {
  ambientRenownTokenProvider,
  getPHStore,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { useRouterState } from "@tanstack/react-router";
import { Archive, FolderOpen, HardDriveDownload, History } from "lucide-react";
import { useEffect, useMemo, useState, type ComponentProps } from "react";
import { CopyIconButton } from "../../components/copy-button.js";
import { Failure } from "../../components/failure.js";
import { ShortValue } from "../../components/short-value.js";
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
  type BackupOutcome,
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
  type RestoreOutcome,
  type RestoreState,
} from "../../lib/desktop-backup.js";
import { plainSentence, rawError } from "../../lib/errors.js";
import { localSwitchboardOrigin } from "../../lib/first-run.js";
import { folderName, parentFolder, pathEnd } from "../../lib/short-names.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { formatDateTime, t } from "../../strings/index.js";
import { backupOffered } from "./backup-offered.js";
import { SettingsGroup, SettingsPage, SettingsRow } from "./layout.js";

export function AccountBackupRoute() {
  const origin = localSwitchboardOrigin(useDefaultDrivesUrl());
  const role = useOptionalWorkspace()?.role ?? null;
  // The restarted app comes back to this page.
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
  return <AccountBackup backup={backup} />;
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
 * This computer → Backup & restore (12 §5.9, 15 "Desktop backup"), or a
 * note where it isn't offered.
 */
export function AccountBackup(props: { backup: BackupAccess | undefined }) {
  return (
    <SettingsPage
      title={t("settings.backup")}
      description={t("settings.backup.pageDescription")}
      scope="device"
    >
      {props.backup ? (
        <BackupGroup access={props.backup} />
      ) : (
        <p role="note" className="text-sm text-muted-foreground">
          {t("settings.backup.notOffered")}
        </p>
      )}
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

/** When a backup was made, or its folder's name when it doesn't say. */
const nameOf = (backup: { createdAt: string | null; path: string }) =>
  backup.createdAt ? formatDateTime(backup.createdAt) : folderName(backup.path);

type Failed<T> = Extract<T, { ok: false }>;
type DialogFailure = Pick<
  ComponentProps<typeof Failure>,
  "title" | "text" | "details"
>;

/** Why the last backup failed: its own reason when that is a sentence, else the raw error under details. */
function backupFailure(last: Failed<BackupOutcome>) {
  const reason = plainSentence(last.reason);
  if (reason) return { text: t("settings.backup.failed.folder", { reason }) };
  return {
    text: /^(ENOSPC|EDQUOT)\b/.test(last.reason)
      ? t("settings.backup.failed.diskFull")
      : t("settings.backup.failed.other"),
    details: [
      [t("failure.error"), last.reason],
      [t("settings.backup.folder"), last.destination],
      [t("failure.time"), formatDateTime(last.at)],
    ] as const,
  };
}

/** Why the last restore failed. Only RESTORE_FAILED holds a raw error (restore.js). */
function restoreFailure(last: Failed<RestoreOutcome>) {
  if (last.code !== "RESTORE_FAILED")
    return {
      text: t("settings.restore.failed.reason", { reason: last.reason }),
    };
  return {
    text: t("settings.restore.failed.other"),
    details: [
      [t("failure.error"), last.reason],
      [t("settings.backup.folder"), last.source],
      [t("failure.time"), formatDateTime(last.at)],
    ] as const,
  };
}

/** Why the local Switchboard didn't take a request: its sentence, or no answer at all. */
function callFailure(
  call: Failed<BackupCall<unknown>>,
  kind: "backup" | "restore",
): DialogFailure {
  if (call.message && call.code !== "UNREACHABLE")
    return {
      title: t(
        kind === "backup"
          ? "settings.backup.notRequested"
          : "settings.restore.refused",
      ),
      text: call.message,
    };
  return {
    title: t(`settings.${kind}.notRequested`),
    text: t("settings.backup.noAnswer"),
    details: [
      [t("failure.error"), rawError(call)],
      [t("failure.time"), formatDateTime(new Date())],
    ],
  };
}

/** The request is stored, but the shell didn't restart the stack. */
const restartFailure = (
  reason: unknown,
  kind: "backup" | "restore",
): DialogFailure => ({
  title: t("settings.backup.notRestarted"),
  text: t(`settings.${kind}.notRestarted.text`),
  details: [
    [t("failure.error"), rawError(reason)],
    [t("failure.time"), formatDateTime(new Date())],
  ],
});

/** Copies a folder's full path, beside its short name. */
function CopyPath(props: { path: string }) {
  return (
    <CopyIconButton
      value={props.path}
      label={t("settings.backup.copyPath")}
      className="size-7 shrink-0"
    />
  );
}

/** A folder by a short name, with its full path in a tooltip and to copy. */
function Folder(props: { short: string; path: string }) {
  return (
    <div className="flex items-center gap-1 text-xs text-muted-foreground">
      <ShortValue short={props.short} full={props.path} />
      <CopyPath path={props.path} />
    </div>
  );
}

const inParent = (path: string) =>
  t("settings.backup.in", { folder: folderName(parentFolder(path)) });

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
      title={t("settings.backup.title")}
      description={t("settings.backup.description")}
      action={
        <div className="flex flex-wrap gap-2 sm:justify-end">
          <Button
            variant="outline"
            size="sm"
            disabled={!info}
            onClick={() => setConfirming({ kind: "restore" })}
          >
            <FolderOpen aria-hidden />
            {t("settings.restore.open")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!info}
            onClick={() => setConfirming({ kind: "backup" })}
          >
            <HardDriveDownload aria-hidden />
            {t("settings.backup.now")}
          </Button>
        </div>
      }
    >
      <SettingsRow stacked label={t("settings.backup.dataDir")}>
        {info ? (
          <Folder short={pathEnd(info.dataDir)} path={info.dataDir} />
        ) : (
          <p className="text-xs text-muted-foreground">
            {state === "unavailable" ? t("settings.backup.unavailable") : "…"}
          </p>
        )}
      </SettingsRow>
      <SettingsRow stacked label={t("settings.backup.last")}>
        <div className="flex min-w-0 flex-col gap-1 text-sm">
          {!info ? (
            <p className="text-muted-foreground">…</p>
          ) : !last ? (
            <p className="text-muted-foreground">
              {t("settings.backup.never")}
            </p>
          ) : last.ok ? (
            <>
              <p className="tabular-nums">
                {t("settings.backup.made", {
                  when: formatDateTime(last.at),
                  size: formatSize(last.bytes),
                })}
              </p>
              <Folder short={inParent(last.path)} path={last.path} />
            </>
          ) : (
            <Failure
              title={t("settings.backup.failed", {
                when: formatDateTime(last.at),
              })}
              {...backupFailure(last)}
            />
          )}
          {info?.pending && (
            <p className="text-xs text-muted-foreground">
              {t("settings.backup.pending", {
                destination: folderName(info.pending.destination),
              })}
            </p>
          )}
        </div>
      </SettingsRow>
      {(restore?.last || restore?.pending) && (
        <SettingsRow stacked label={t("settings.restore.last")}>
          <LastRestore state={restore} />
        </SettingsRow>
      )}
      {restore && (
        <BackupList
          backups={restore.backups}
          dataDir={info?.dataDir}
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
  dataDir: string | undefined;
  disabled: boolean;
  onRestore: (source: string) => void;
}) {
  return (
    <div className="flex flex-col gap-0.5 pt-4">
      <h3 className="text-sm">{t("settings.restore.list")}</h3>
      <p className="text-xs text-muted-foreground">
        {t("settings.restore.list.description")}
      </p>
      {props.backups.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">
          {t("settings.restore.list.empty")}
        </p>
      ) : (
        <ul
          aria-label={t("settings.restore.list")}
          className="mt-2 flex flex-col divide-y"
        >
          {props.backups.map((backup) => {
            const when = nameOf(backup);
            const place =
              parentFolder(backup.path) === props.dataDir
                ? t("settings.backup.inDataDir")
                : inParent(backup.path);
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
                        ? "settings.restore.list.before"
                        : "settings.restore.list.backup",
                      { when },
                    )}
                  </p>
                  <ShortValue
                    short={[
                      formatSize(backup.bytes),
                      backup.version &&
                        t("settings.restore.list.version", {
                          version: backup.version,
                        }),
                      place,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    full={backup.path}
                    className="max-w-full self-start text-xs text-muted-foreground"
                  />
                  {backup.refusal && (
                    <p className="text-xs text-destructive-text">
                      {backup.refusal.reason}
                    </p>
                  )}
                </div>
                <CopyPath path={backup.path} />
                {!backup.refusal && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={props.disabled}
                    aria-label={t("settings.restore.list.restoreLabel", {
                      when,
                    })}
                    onClick={() => props.onRestore(backup.path)}
                  >
                    {t("settings.restore.list.restore")}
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
            {t("settings.restore.made", {
              when: formatDateTime(last.at),
              backup: last.backup.createdAt
                ? formatDateTime(last.backup.createdAt)
                : folderName(last.source),
            })}
          </p>
          <Folder
            short={t("settings.restore.before", {
              folder: folderName(last.before),
            })}
            path={last.before}
          />
        </>
      )}
      {last && !last.ok && (
        <Failure
          title={t("settings.restore.failed", {
            when: formatDateTime(last.at),
          })}
          {...restoreFailure(last)}
        />
      )}
      {pending && (
        <p className="text-xs text-muted-foreground">
          {t("settings.restore.pending", {
            source: folderName(pending.source),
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
  const [error, setError] = useState<DialogFailure>();
  // The folder to check: the listed backup, then each folder the owner picks.
  const [target, setTarget] = useState(source ? { folder: source } : undefined);
  useEffect(() => {
    if (!target) return;
    let current = true;
    void access.checkRestore(target.folder).then((checked) => {
      if (!current) return;
      setPhase("idle");
      if (checked.ok) setBackup(checked.value.backup);
      else setError(callFailure(checked, "restore"));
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
      setError(callFailure(requested, "restore"));
      setPhase("idle");
      return;
    }
    setPhase("restarting");
    try {
      // Through the first run, which attaches the workspace's drive again
      // in the window's emptied store, then back to this page.
      await access.shell.restartStack(
        `/onboarding?next=${encodeURIComponent(access.returnTo)}`,
        t("settings.restore.restarting"),
      );
    } catch (reason) {
      setError(restartFailure(reason, "restore"));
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
          <DialogTitle>{t("settings.restore.confirm.title")}</DialogTitle>
          <DialogDescription>
            {backup
              ? t("settings.restore.confirm.backup", {
                  when: nameOf(backup),
                  size: formatSize(backup.bytes),
                })
              : source
                ? t("settings.restore.confirm.checking")
                : t("settings.restore.confirm.pick")}
          </DialogDescription>
        </DialogHeader>
        {backup && (
          <>
            <Folder short={inParent(backup.path)} path={backup.path} />
            <p className="text-sm text-muted-foreground">
              {t("settings.restore.confirm.replace")}
            </p>
            {!backup.sameKey && (
              <p className="text-sm text-destructive-text">
                {t("settings.restore.confirm.otherKey")}
              </p>
            )}
          </>
        )}
        {error && <Failure {...error} />}
        {phase === "restarting" && (
          <p role="status" className="text-sm">
            {t("settings.restore.restarting")}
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
              {t("settings.restore.confirm.submit")}
            </Button>
          ) : source ? null : (
            <Button disabled={phase !== "idle"} onClick={() => void choose()}>
              {t("settings.restore.confirm.choose")}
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
  const [error, setError] = useState<DialogFailure>();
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
      setError(callFailure(requested, "backup"));
      setPhase("idle");
      return;
    }
    setPhase("restarting");
    try {
      await access.shell.restartStack(
        access.returnTo,
        t("settings.backup.restarting"),
      );
    } catch (reason) {
      setError(restartFailure(reason, "backup"));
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
          <DialogTitle>{t("settings.backup.confirm.title")}</DialogTitle>
          <DialogDescription>
            {t("settings.backup.confirm.restart", {
              size: formatSize(props.bytes),
            })}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {t("settings.backup.confirm.private")}
        </p>
        {error && <Failure {...error} />}
        {phase === "restarting" && (
          <p role="status" className="text-sm">
            {t("settings.backup.restarting")}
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
            {t("settings.backup.confirm.choose")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
