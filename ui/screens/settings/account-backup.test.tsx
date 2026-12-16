// @vitest-environment happy-dom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  desktopShell,
  type BackupCall,
  type BackupState,
  type BackupSummary,
  type DesktopShell,
  type ListedBackup,
  type RestoreState,
} from "../../lib/desktop-backup.js";
import { t } from "../../strings/index.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { AccountAbout } from "./account-about.js";
import { AccountBackup, type BackupAccess } from "./account-backup.js";
import { backupOffered } from "./backup-offered.js";

afterEach(cleanup);

const STATE: BackupState = {
  dataDir: "/Users/ada/Library/Application Support/com.cabyas.issueyard",
  last: {
    ok: true,
    at: "2026-12-09T11:00:05.000Z",
    path: "/Volumes/Spare/issueyard-backup-20261209-110005",
    bytes: 52_000_000,
    files: 412,
    version: "1.0.0",
  },
  pending: null,
  bytes: 52_000_000,
};

const BACKUP: BackupSummary = {
  path: "/Volumes/Spare/issueyard-backup-20261208-090000",
  createdAt: "2026-12-08T09:00:00.000Z",
  version: "1.0.0",
  storesVersion: "1.0.0",
  bytes: 48_000_000,
  files: 390,
  sameKey: true,
};

function shell(folder: string | null = "/Volumes/Spare"): DesktopShell {
  return {
    pickBackupFolder: vi.fn(() => Promise.resolve(folder)),
    restartStack: vi.fn(() => Promise.resolve()),
  };
}

function access(
  bridge: DesktopShell,
  request: BackupCall<BackupState> = { ok: true, value: STATE },
  restore: {
    state?: RestoreState;
    check?: BackupCall<{ backup: BackupSummary }>;
  } = {},
): BackupAccess & {
  request: ReturnType<typeof vi.fn>;
  checkRestore: ReturnType<typeof vi.fn>;
  requestRestore: ReturnType<typeof vi.fn>;
  clearWindowStore: ReturnType<typeof vi.fn>;
} {
  const check = restore.check ?? { ok: true, value: { backup: BACKUP } };
  return {
    shell: bridge,
    returnTo: "/acme/settings/backup",
    status: () => Promise.resolve({ ok: true, value: STATE }),
    request: vi.fn(() => Promise.resolve(request)),
    restoreStatus: () =>
      Promise.resolve({
        ok: true,
        value: restore.state ?? { last: null, pending: null, backups: [] },
      }),
    checkRestore: vi.fn(() => Promise.resolve(check)),
    requestRestore: vi.fn(() => Promise.resolve(check)),
    clearWindowStore: vi.fn(() => Promise.resolve()),
  };
}

const restoreButton = () =>
  screen.findByRole("button", {
    name: t("settings.restore.open"),
  });

describe("This computer → Backup & restore", () => {
  // AC 15-19
  it("is offered only in the desktop app, to an owner of the open workspace", () => {
    const bridge = shell();
    const local = "http://127.0.0.1:7879";
    expect(backupOffered({ shell: bridge, origin: local, role: "owner" })).toBe(
      true,
    );
    // A browser Connect, even one pointed at a desktop's Switchboard.
    expect(
      backupOffered({ shell: undefined, origin: local, role: "owner" }),
    ).toBe(false);
    // A hosted Connect.
    expect(
      backupOffered({ shell: bridge, origin: undefined, role: "owner" }),
    ).toBe(false);
    for (const role of ["admin", "member", "guest", null] as const)
      expect(backupOffered({ shell: bridge, origin: local, role })).toBe(false);
    expect(desktopShell({})).toBeUndefined();
    expect(
      desktopShell({
        phDesktop: { pickBackupFolder: () => Promise.resolve(null) },
      }),
    ).toBeUndefined();
    expect(desktopShell({ phDesktop: bridge })).toBe(bridge);
  });

  // AC 15-19
  it("says where it is offered, and shows nothing of the backup, without access", () => {
    render(<AccountBackup backup={undefined} />);
    expect(screen.getByText(t("settings.scope.device"))).toBeTruthy();
    expect(screen.getByText(t("settings.backup.notOffered"))).toBeTruthy();
    expect(screen.queryByText(t("settings.backup.now"))).toBeNull();
    expect(screen.queryByText(t("settings.backup.dataDir"))).toBeNull();
    // AC 15-25
    expect(screen.queryByText(t("settings.restore.open"))).toBeNull();
  });

  it("isn't on About any more", () => {
    render(<AccountAbout api={new FakeIndexApi()} />);
    expect(screen.queryByText(t("settings.backup.title"))).toBeNull();
    expect(screen.queryByText(t("settings.restore.open"))).toBeNull();
  });

  // AC 15-19
  it("shows the data folder and the last backup, and backs up into the folder picked", async () => {
    const bridge = shell();
    const backup = access(bridge);
    render(<AccountBackup backup={backup} />);
    expect(
      await screen.findByText("…/Application Support/com.cabyas.issueyard"),
    ).toBeTruthy();
    expect(screen.getByText("in Spare")).toBeTruthy();
    // The full paths are there to copy.
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue();
    for (const button of screen.getAllByRole("button", {
      name: t("settings.backup.copyPath"),
    }))
      await userEvent.click(button);
    expect(writeText.mock.calls.flat()).toEqual([
      STATE.dataDir,
      STATE.last!.ok && STATE.last!.path,
    ]);
    writeText.mockRestore();

    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.backup.now"),
      }),
    );
    expect(screen.getByText(t("settings.backup.confirm.title"))).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.backup.confirm.choose"),
      }),
    );
    await waitFor(() =>
      expect(bridge.restartStack).toHaveBeenCalledWith(
        "/acme/settings/backup",
        t("settings.backup.restarting"),
      ),
    );
    expect(backup.request).toHaveBeenCalledWith("/Volumes/Spare");
  });

  it("says why the Switchboard refused the folder, and doesn't restart", async () => {
    const bridge = shell();
    const backup = access(bridge, {
      ok: false,
      code: "BACKUP_DESTINATION_INVALID",
      message: "The folder's disk doesn't have room for the backup.",
    });
    render(<AccountBackup backup={backup} />);
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("settings.backup.now"),
      }),
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.backup.confirm.choose"),
      }),
    );
    expect(
      await screen.findByText(
        "The folder's disk doesn't have room for the backup.",
      ),
    ).toBeTruthy();
    expect(bridge.restartStack).not.toHaveBeenCalled();
  });

  it("does nothing when the folder dialog is cancelled", async () => {
    const bridge = shell(null);
    const backup = access(bridge);
    render(<AccountBackup backup={backup} />);
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("settings.backup.now"),
      }),
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.backup.confirm.choose"),
      }),
    );
    await waitFor(() => expect(bridge.pickBackupFolder).toHaveBeenCalled());
    expect(backup.request).not.toHaveBeenCalled();
    expect(bridge.restartStack).not.toHaveBeenCalled();
  });

  // AC 15-25
  it("checks the backup picked, says what it replaces and that the key changes, then restores and restarts", async () => {
    const bridge = shell(BACKUP.path);
    const other = { ...BACKUP, sameKey: false };
    const backup = access(bridge, undefined, {
      check: { ok: true, value: { backup: other } },
    });
    render(<AccountBackup backup={backup} />);
    await userEvent.click(await restoreButton());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.restore.confirm.choose"),
      }),
    );
    expect(backup.checkRestore).toHaveBeenCalledWith(BACKUP.path);
    expect(
      await screen.findByText(t("settings.restore.confirm.replace")),
    ).toBeTruthy();
    expect(
      screen.getByText(t("settings.restore.confirm.otherKey")),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("dialog")).getByText("in Spare"),
    ).toBeTruthy();
    expect(backup.requestRestore).not.toHaveBeenCalled();
    expect(bridge.restartStack).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.restore.confirm.submit"),
      }),
    );
    await waitFor(() =>
      expect(bridge.restartStack).toHaveBeenCalledWith(
        "/onboarding?next=%2Facme%2Fsettings%2Fbackup",
        t("settings.restore.restarting"),
      ),
    );
    expect(backup.requestRestore).toHaveBeenCalledWith(BACKUP.path);
    // AC 15-28: the window drops its own copy once the restart is under way.
    await waitFor(() => expect(backup.clearWindowStore).toHaveBeenCalled());
    expect(
      vi.mocked(bridge.restartStack).mock.invocationCallOrder[0],
    ).toBeLessThan(backup.clearWindowStore.mock.invocationCallOrder[0]);
  });

  // AC 15-25
  it("doesn't warn about the key for a backup of this desktop", async () => {
    const backup = access(shell(BACKUP.path));
    render(<AccountBackup backup={backup} />);
    await userEvent.click(await restoreButton());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.restore.confirm.choose"),
      }),
    );
    await screen.findByText(t("settings.restore.confirm.replace"));
    expect(
      screen.queryByText(t("settings.restore.confirm.otherKey")),
    ).toBeNull();
  });

  // AC 15-25
  it("says why the Switchboard refused the backup, and doesn't restart", async () => {
    const bridge = shell(BACKUP.path);
    const reason = "The backup lacks read-storage.";
    const backup = access(bridge, undefined, {
      check: { ok: false, code: "BACKUP_INCOMPLETE", message: reason },
    });
    render(<AccountBackup backup={backup} />);
    await userEvent.click(await restoreButton());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.restore.confirm.choose"),
      }),
    );
    expect(await screen.findByText(reason)).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: t("settings.restore.confirm.submit"),
      }),
    ).toBeNull();
    expect(backup.requestRestore).not.toHaveBeenCalled();
    expect(bridge.restartStack).not.toHaveBeenCalled();
    expect(backup.clearWindowStore).not.toHaveBeenCalled();
  });

  // AC 15-28
  it("keeps the window's copy when the shell can't restart", async () => {
    const bridge = shell(BACKUP.path);
    vi.mocked(bridge.restartStack).mockRejectedValue("already restarting");
    const backup = access(bridge);
    render(<AccountBackup backup={backup} />);
    await userEvent.click(await restoreButton());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.restore.confirm.choose"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("settings.restore.confirm.submit"),
      }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      t("settings.restore.notRestarted.text"),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("common.showDetails") }),
    );
    expect(screen.getByText("already restarting")).toBeTruthy();
    expect(backup.clearWindowStore).not.toHaveBeenCalled();
  });

  // AC 15-25
  it("shows the last restore and where the data from before went, or why it failed", async () => {
    const before =
      "/Users/ada/Library/Application Support/com.cabyas.issueyard/issueyard-before-restore-20261209-120000";
    const restored = access(shell(), undefined, {
      state: {
        last: {
          ok: true,
          at: "2026-12-09T12:00:00.000Z",
          source: BACKUP.path,
          backup: { createdAt: BACKUP.createdAt, version: "1.0.0" },
          before,
          sameKey: true,
        },
        pending: null,
        backups: [],
      },
    });
    const { unmount } = render(<AccountBackup backup={restored} />);
    expect(await screen.findByText(t("settings.restore.last"))).toBeTruthy();
    expect(
      screen.getByText(
        "The data from before is in issueyard-before-restore-20261209-120000",
      ),
    ).toBeTruthy();
    unmount();

    const failed = access(shell(), undefined, {
      state: {
        last: {
          ok: false,
          at: "2026-12-09T12:00:00.000Z",
          source: BACKUP.path,
          code: "RESTORE_FAILED",
          reason: "EIO: the disk went away",
        },
        pending: null,
        backups: [],
      },
    });
    render(<AccountBackup backup={failed} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(t("settings.restore.failed.other"));
    expect(alert.textContent).not.toContain("EIO");
    await userEvent.click(
      screen.getByRole("button", { name: t("common.showDetails") }),
    );
    expect(screen.getByText("EIO: the disk went away")).toBeTruthy();
    expect(screen.getByText(BACKUP.path)).toBeTruthy();
  });

  // AC 15-21
  it.each([
    {
      reason: "The folder doesn't exist.",
      says: t("settings.backup.failed.folder", {
        reason: "The folder doesn't exist.",
      }),
      raw: false,
    },
    {
      reason: "ENOSPC: no space left on device, copyfile '/a' -> '/b'",
      says: t("settings.backup.failed.diskFull"),
      raw: true,
    },
    {
      reason: "EIO: i/o error, read",
      says: t("settings.backup.failed.other"),
      raw: true,
    },
  ])("says why the last backup failed: $reason", async (failed) => {
    const backup = access(shell());
    backup.status = () =>
      Promise.resolve({
        ok: true,
        value: {
          ...STATE,
          last: {
            ok: false,
            at: "2026-12-14T18:02:00.000Z",
            destination: "/Volumes/Spare",
            reason: failed.reason,
          },
        },
      });
    render(<AccountBackup backup={backup} />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      failed.says,
    );
    const toggle = screen.queryByRole("button", {
      name: t("common.showDetails"),
    });
    expect(!!toggle).toBe(failed.raw);
    if (!toggle) return;
    expect(screen.queryByText(failed.reason)).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByText(failed.reason)).toBeTruthy();
  });

  it("says when the local server didn't answer a backup request", async () => {
    const backup = access(shell(), {
      ok: false,
      code: "UNREACHABLE",
      message: "TypeError: fetch failed",
    });
    render(<AccountBackup backup={backup} />);
    await userEvent.click(
      await screen.findByRole("button", { name: t("settings.backup.now") }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.backup.confirm.choose") }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(t("settings.backup.noAnswer"));
    expect(alert.textContent).not.toContain("TypeError");
  });

  // AC 15-30
  it("lists the backups it found, and restores a listed one without the folder dialog", async () => {
    const bridge = shell();
    const listed: ListedBackup[] = [
      {
        path: "/Users/ada/Library/Application Support/com.cabyas.issueyard/issueyard-before-restore-20261209-120000",
        createdAt: "2026-12-09T12:00:00.000Z",
        version: "1.0.0",
        bytes: 50_000_000,
        beforeRestore: true,
        refusal: null,
      },
      {
        path: BACKUP.path,
        createdAt: BACKUP.createdAt,
        version: "1.0.0",
        bytes: BACKUP.bytes,
        beforeRestore: false,
        refusal: null,
      },
      {
        path: "/Volumes/Spare/issueyard-backup-20261201-090000",
        createdAt: "2026-12-01T09:00:00.000Z",
        version: "1.0.0",
        bytes: 10,
        beforeRestore: false,
        refusal: {
          code: "BACKUP_INCOMPLETE",
          reason: "The backup lacks read-storage.",
        },
      },
    ];
    const backup = access(bridge, undefined, {
      state: { last: null, pending: null, backups: listed },
    });
    render(<AccountBackup backup={backup} />);
    const list = await screen.findByRole("list", {
      name: t("settings.restore.list"),
    });
    const rows = [...list.querySelectorAll("li")];
    expect(
      rows.map((row) => row.querySelector("[tabindex]")?.textContent),
    ).toEqual([
      "50 MB · Issueyard 1.0.0 · in the data folder",
      "48 MB · Issueyard 1.0.0 · in Spare",
      "10 byte · Issueyard 1.0.0 · in Spare",
    ]);
    // The pre-restore folder says what it holds.
    expect(rows[0]?.textContent).toContain("Data from before the restore of");
    // A refused backup says why and offers no Restore.
    expect(rows[2]?.textContent).toContain("The backup lacks read-storage.");
    expect(
      within(rows[2]).queryByRole("button", { name: /^Restore/ }),
    ).toBeNull();
    expect(
      screen.getAllByRole("button", { name: /^Restore the backup of / }),
    ).toHaveLength(2);

    await userEvent.click(
      within(rows[1]).getByRole("button", { name: /^Restore/ }),
    );
    expect(backup.checkRestore).toHaveBeenCalledWith(BACKUP.path);
    await screen.findByText(t("settings.restore.confirm.replace"));
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.restore.confirm.submit"),
      }),
    );
    await waitFor(() => expect(bridge.restartStack).toHaveBeenCalled());
    expect(backup.requestRestore).toHaveBeenCalledWith(BACKUP.path);
    expect(bridge.pickBackupFolder).not.toHaveBeenCalled();
  });

  // AC 15-30
  it("says when it found no backups, and still restores from a folder", async () => {
    const bridge = shell(BACKUP.path);
    const backup = access(bridge);
    render(<AccountBackup backup={backup} />);
    expect(
      await screen.findByText(t("settings.restore.list.empty")),
    ).toBeTruthy();
    await userEvent.click(await restoreButton());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.restore.confirm.choose"),
      }),
    );
    expect(bridge.pickBackupFolder).toHaveBeenCalled();
    expect(backup.checkRestore).toHaveBeenCalledWith(BACKUP.path);
  });
});
