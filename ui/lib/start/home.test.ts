// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { FakeIndexApi } from "../../screens/testing/fake-index-api.js";
import { chosenHome, chooseHome } from "../home-store.js";
import type { StartContext } from "./context.js";
import { followHome } from "./home.js";

const OLD = "https://old.example.com";
const NEW = "https://new.example.com";
const LOCAL = "http://127.0.0.1:7879";

let fakes: Map<string, FakeIndexApi>;
let local: FakeIndexApi;

beforeEach(() => {
  localStorage.clear();
  fakes = new Map([OLD, NEW, LOCAL].map((o) => [o, new FakeIndexApi()]));
  local = fakes.get(LOCAL)!;
  local.moveFake.attachReplica = () => true;
  local.moveFake.detachReplica = () => true;
  fakes.get(OLD)!.homeFake.homeUrl = OLD;
  fakes.get(NEW)!.homeFake.homeUrl = NEW;
});

const context = (change: Partial<StartContext> = {}): StartContext => ({
  api: local,
  memberships: [],
  devices: [],
  homeUrl: OLD,
  local,
  localOrigin: LOCAL,
  apiFor: (url) => fakes.get(new URL(url).origin)!,
  ...change,
});

async function accountOn(origin: string, driveId: string) {
  const fake = fakes.get(origin)!;
  fake.account_ = {
    address: fake.address,
    homeUrl: origin,
    driveId,
    documentId: `doc-${driveId}`,
    memberships: [],
    createdAt: "2026-12-01T10:00:00.000Z",
  };
}

describe("a device that still points at the old home", () => {
  // AC 04-15
  it("follows the new homeUrl at its next start, and replicates the new home's drive in place of the old one", async () => {
    chooseHome(OLD);
    await accountOn(OLD, "old-drive");
    await accountOn(NEW, "new-drive");
    await fakes.get(OLD)!.changeHome({ homeUrl: NEW });

    await followHome(context());

    expect(chosenHome()).toBe(NEW);
    expect(local.calls).toEqual([
      {
        method: "attachReplica",
        input: { ownerUrl: NEW, driveId: "new-drive", membershipId: null },
      },
      { method: "detachReplica", input: { driveId: "old-drive" } },
    ]);
  });

  it("follows on a browser-only Connect too, with no replica to move", async () => {
    chooseHome(OLD);
    await accountOn(OLD, "old-drive");
    await accountOn(NEW, "new-drive");
    await fakes.get(OLD)!.changeHome({ homeUrl: NEW });
    await followHome(context({ local: undefined, localOrigin: undefined }));
    expect(chosenHome()).toBe(NEW);
    expect(local.calls).toEqual([]);
  });

  it("does nothing while the home hasn't moved, and for a desktop's own account", async () => {
    chooseHome(OLD);
    await accountOn(OLD, "old-drive");
    await followHome(context());
    expect(chosenHome()).toBe(OLD);
    expect(local.calls).toEqual([]);

    chooseHome(undefined);
    await accountOn(LOCAL, "local-drive");
    // A desktop's port changes between runs; the registry still says the old one.
    local.account_!.homeUrl = "http://127.0.0.1:7123";
    await followHome(context({ homeUrl: "http://127.0.0.1:7123" }));
    expect(chosenHome()).toBeUndefined();
    expect(local.calls.map((c) => c.method)).toEqual(["account"]);
  });

  it("stays where it is when the new home can't be read", async () => {
    chooseHome(OLD);
    await accountOn(OLD, "old-drive");
    await fakes.get(OLD)!.changeHome({ homeUrl: NEW });
    await followHome(context());
    expect(chosenHome()).toBe(OLD);
  });
});
