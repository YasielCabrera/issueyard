// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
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
import {
  AVAILABLE,
  IDLE,
  fakeDesktopUpdates,
} from "../testing/fake-desktop-updates.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import {
  AccountAbout,
  backupOffered,
  type BackupAccess,
} from "./account-about.js";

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
    returnTo: "/acme/settings/about",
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
    name: t("settings.account.about.restore.open"),
  });

describe("the Backup group on Account → About", () => {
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
  it("shows nothing of the backup without access", () => {
    render(<AccountAbout api={new FakeIndexApi()} />);
    expect(
      screen.queryByText(t("settings.account.about.backup.now")),
    ).toBeNull();
    expect(
      screen.queryByText(t("settings.account.about.backup.dataDir")),
    ).toBeNull();
    // AC 15-25
    expect(
      screen.queryByText(t("settings.account.about.restore.open")),
    ).toBeNull();
  });

  // AC 15-19
  it("shows the data folder and the last backup, and backs up into the folder picked", async () => {
    const bridge = shell();
    const backup = access(bridge);
    render(<AccountAbout api={new FakeIndexApi()} backup={backup} />);
    expect(await screen.findByText(STATE.dataDir)).toBeTruthy();
    expect(
      screen.getByText(STATE.last!.ok ? STATE.last!.path : ""),
    ).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.backup.now"),
      }),
    );
    expect(
      screen.getByText(t("settings.account.about.backup.confirm.title")),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.backup.confirm.choose"),
      }),
    );
    await waitFor(() =>
      expect(bridge.restartStack).toHaveBeenCalledWith(
        "/acme/settings/about",
        t("settings.account.about.backup.restarting"),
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
    render(<AccountAbout api={new FakeIndexApi()} backup={backup} />);
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("settings.account.about.backup.now"),
      }),
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.backup.confirm.choose"),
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
    render(<AccountAbout api={new FakeIndexApi()} backup={backup} />);
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("settings.account.about.backup.now"),
      }),
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.backup.confirm.choose"),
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
    render(<AccountAbout api={new FakeIndexApi()} backup={backup} />);
    await userEvent.click(await restoreButton());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.restore.confirm.choose"),
      }),
    );
    expect(backup.checkRestore).toHaveBeenCalledWith(BACKUP.path);
    expect(
      await screen.findByText(
        t("settings.account.about.restore.confirm.replace"),
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(t("settings.account.about.restore.confirm.otherKey")),
    ).toBeTruthy();
    expect(screen.getByText(BACKUP.path)).toBeTruthy();
    expect(backup.requestRestore).not.toHaveBeenCalled();
    expect(bridge.restartStack).not.toHaveBeenCalled();

    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.restore.confirm.submit"),
      }),
    );
    await waitFor(() =>
      expect(bridge.restartStack).toHaveBeenCalledWith(
        "/onboarding?next=%2Facme%2Fsettings%2Fabout",
        t("settings.account.about.restore.restarting"),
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
    render(<AccountAbout api={new FakeIndexApi()} backup={backup} />);
    await userEvent.click(await restoreButton());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.restore.confirm.choose"),
      }),
    );
    await screen.findByText(
      t("settings.account.about.restore.confirm.replace"),
    );
    expect(
      screen.queryByText(t("settings.account.about.restore.confirm.otherKey")),
    ).toBeNull();
  });

  // AC 15-25
  it("says why the Switchboard refused the backup, and doesn't restart", async () => {
    const bridge = shell(BACKUP.path);
    const reason = "The backup lacks read-storage.";
    const backup = access(bridge, undefined, {
      check: { ok: false, code: "BACKUP_INCOMPLETE", message: reason },
    });
    render(<AccountAbout api={new FakeIndexApi()} backup={backup} />);
    await userEvent.click(await restoreButton());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.restore.confirm.choose"),
      }),
    );
    expect(await screen.findByText(reason)).toBeTruthy();
    expect(
      screen.queryByRole("button", {
        name: t("settings.account.about.restore.confirm.submit"),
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
    render(<AccountAbout api={new FakeIndexApi()} backup={backup} />);
    await userEvent.click(await restoreButton());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.restore.confirm.choose"),
      }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("settings.account.about.restore.confirm.submit"),
      }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "already restarting",
    );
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
    const { unmount } = render(
      <AccountAbout api={new FakeIndexApi()} backup={restored} />,
    );
    expect(
      await screen.findByText(t("settings.account.about.restore.last")),
    ).toBeTruthy();
    expect(screen.getByText(before)).toBeTruthy();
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
    render(<AccountAbout api={new FakeIndexApi()} backup={failed} />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "EIO: the disk went away",
    );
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
    render(<AccountAbout api={new FakeIndexApi()} backup={backup} />);
    const list = await screen.findByRole("list", {
      name: t("settings.account.about.restore.list"),
    });
    const rows = [...list.querySelectorAll("li")];
    expect(
      rows.map((row) => row.querySelector(".font-mono")?.textContent),
    ).toEqual(listed.map((entry) => entry.path));
    // The pre-restore folder says what it holds.
    expect(rows[0]?.textContent).toContain("Data from before the restore of");
    // A refused backup says why and offers no Restore.
    expect(rows[2]?.textContent).toContain("The backup lacks read-storage.");
    expect(rows[2]?.querySelector("button")).toBeNull();
    expect(
      screen.getAllByRole("button", { name: /^Restore the backup of / }),
    ).toHaveLength(2);

    await userEvent.click(rows[1].querySelector("button")!);
    expect(backup.checkRestore).toHaveBeenCalledWith(BACKUP.path);
    await screen.findByText(
      t("settings.account.about.restore.confirm.replace"),
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.restore.confirm.submit"),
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
    render(<AccountAbout api={new FakeIndexApi()} backup={backup} />);
    expect(
      await screen.findByText(t("settings.account.about.restore.list.empty")),
    ).toBeTruthy();
    await userEvent.click(await restoreButton());
    await userEvent.click(
      screen.getByRole("button", {
        name: t("settings.account.about.restore.confirm.choose"),
      }),
    );
    expect(bridge.pickBackupFolder).toHaveBeenCalled();
    expect(backup.checkRestore).toHaveBeenCalledWith(BACKUP.path);
  });
});

describe("Check for updates on Account → About", () => {
  const checkButton = () =>
    screen.findByRole("button", { name: t("update.about.check") });

  it("isn't there outside the desktop app, nor in one without a release feed", async () => {
    render(<AccountAbout api={new FakeIndexApi()} />);
    expect(screen.queryByText(t("update.about"))).toBeNull();
    cleanup();
    const { bridge } = fakeDesktopUpdates({ ...IDLE, enabled: false });
    render(<AccountAbout api={new FakeIndexApi()} updates={bridge} />);
    await waitFor(() => expect(bridge.state).toHaveBeenCalled());
    expect(screen.queryByText(t("update.about"))).toBeNull();
  });

  it("asks the feed and says the app is up to date", async () => {
    const { bridge } = fakeDesktopUpdates(IDLE);
    render(<AccountAbout api={new FakeIndexApi()} updates={bridge} />);
    await userEvent.click(await checkButton());
    expect(bridge.check).toHaveBeenCalledOnce();
    expect(await screen.findByText(t("update.about.current"))).toBeTruthy();
  });

  it("says when the feed can't be reached, rather than up to date", async () => {
    const { bridge } = fakeDesktopUpdates(IDLE, () =>
      Promise.reject(new Error("error sending request")),
    );
    render(<AccountAbout api={new FakeIndexApi()} updates={bridge} />);
    await userEvent.click(await checkButton());
    expect((await screen.findByRole("alert")).textContent).toBe(
      t("update.about.unreachable", { error: "error sending request" }),
    );
    expect(screen.queryByText(t("update.about.current"))).toBeNull();
  });

  it("offers what the check found and installs it", async () => {
    const updates = fakeDesktopUpdates(IDLE, () => {
      updates.push(AVAILABLE);
      return Promise.resolve(AVAILABLE);
    });
    render(<AccountAbout api={new FakeIndexApi()} updates={updates.bridge} />);
    await userEvent.click(await checkButton());
    expect(
      await screen.findByText(
        t("update.about.available", { product: "Issueyard", version: "1.0.3" }),
      ),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("update.about.install") }),
    );
    expect(updates.bridge.install).toHaveBeenCalledOnce();
    updates.push({
      ...IDLE,
      state: "downloading",
      version: "1.0.3",
      received: 30,
      total: 40,
    });
    expect(
      screen.getByText(t("update.downloading.percent", { percent: 75 })),
    ).toBeTruthy();
  });
});
