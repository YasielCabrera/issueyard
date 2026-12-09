// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  desktopShell,
  type BackupCall,
  type BackupState,
  type DesktopShell,
} from "../../lib/desktop-backup.js";
import { t } from "../../strings/index.js";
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

function shell(folder: string | null = "/Volumes/Spare"): DesktopShell {
  return {
    pickBackupFolder: vi.fn(() => Promise.resolve(folder)),
    restartStack: vi.fn(() => Promise.resolve()),
  };
}

function access(
  bridge: DesktopShell,
  request: BackupCall<BackupState> = { ok: true, value: STATE },
): BackupAccess & { request: ReturnType<typeof vi.fn> } {
  return {
    shell: bridge,
    returnTo: "/acme/settings/about",
    status: () => Promise.resolve({ ok: true, value: STATE }),
    request: vi.fn(() => Promise.resolve(request)),
  };
}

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
});
