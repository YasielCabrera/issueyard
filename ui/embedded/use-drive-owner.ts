import {
  ambientRenownTokenProvider,
  getPHStore,
} from "@powerhousedao/reactor-browser";
import { useMemo, useEffect, useLayoutEffect, useState } from "react";
import type { DriveWrites } from "../lib/drive-context.js";
import { isReconnecting } from "../lib/browser-drive.js";
import { driveText } from "../strings/drive.js";
import { expiredBrowserSession } from "../lib/browser-profile.js";
import { pendingStore } from "../lib/owner-receipts.js";
import type { Organization } from "../lib/organization-owner.js";
import type { OrganizationAccess } from "../lib/organization-access.js";

function createDriveWrites(
  driveId: string,
  address: string,
  receipts: ReturnType<typeof pendingStore>,
  publish: () => void,
) {
  let active = false;
  const mount = () => {
    active = true;
    return () => {
      active = false;
    };
  };
  const current = () =>
    active && getPHStore()?.renown?.user?.address.toLowerCase() === address;
  const check = () => {
    if (!current() || expiredBrowserSession())
      throw new Error(driveText("drive.save.signIn"));
  };
  let targets: Parameters<DriveWrites["bind"]>[0];
  const creating = new Set<string>();
  let publishing = false;
  const announce = () => {
    if (publishing) return;
    publishing = true;
    queueMicrotask(() => {
      publishing = false;
      if (current()) publish();
    });
  };
  const writes: DriveWrites = {
    driveId,
    check,
    clients: new WeakMap(),
    bind(next) {
      targets = next;
      if (next)
        for (const id of creating)
          if (next.documents.has(id)) creating.delete(id);
    },
    added(id) {
      if (!targets?.documents.has(id)) creating.add(id);
    },
    record(id, actions) {
      check();
      if (!targets) throw new Error(driveText("drive.scope.outside"));
      if (!creating.has(id)) targets.validate(id, actions);
      for (const action of actions) {
        receipts.record(id, action.id, action.type, action.input);
      }
      announce();
    },
    discard(actions) {
      for (const action of actions) receipts.remove(action.id);
      announce();
    },
  };
  return { writes, current, mount };
}

/** Bound to one verified (account, owner, workspace, drive) for the life
 * of an editor. Closing it prevents late replies from changing the next view. */
export function useDriveOwner(
  owner: Organization,
  address: string,
  access: OrganizationAccess,
) {
  const { driveId } = owner;
  const { online, api, verified } = access;
  const receipts = useMemo(
    () => pendingStore(address, owner),
    [address, owner],
  );
  const [pending, setPending] = useState(receipts.entries);
  const refused = pending.some((row) => row.refused);
  const [confirmation, setConfirmation] = useState<
    "checking" | "connected" | "unavailable"
  >("checking");
  const [attempt, setAttempt] = useState(0);
  const { writes, current, mount } = useMemo(
    () =>
      createDriveWrites(driveId, address, receipts, () =>
        setPending(receipts.entries()),
      ),
    [driveId, address, receipts],
  );
  useLayoutEffect(mount, [mount]);
  useEffect(() => {
    if (!verified) return;
    const controller = new AbortController();
    const valid = () => current() && !controller.signal.aborted;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      try {
        if (!valid() || expiredBrowserSession()) return;
        const token = await ambientRenownTokenProvider();
        if (!valid()) return;
        if (!token) {
          setConfirmation("unavailable");
          return;
        }
        const result = await receipts.refresh(token, controller.signal);
        if (!valid()) return;
        setPending(result.pending);
        setConfirmation("connected");
      } catch {
        if (valid()) setConfirmation("unavailable");
      } finally {
        if (valid())
          timer = setTimeout(
            () => void check(),
            receipts.entries().length ? 3500 : 30000,
          );
      }
    };
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [verified, receipts, pending.length, attempt, current]);
  useEffect(() => {
    if (!pending.length) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (!isReconnecting()) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending.length]);
  const retry = () => {
    const sync =
      getPHStore()?.reactorClientModule?.reactorModule?.syncModule?.syncManager;
    for (const remote of sync?.list() ?? [])
      if (remote.meta.collectionId.driveId === driveId)
        sync?.triggerPull(remote.meta.name);
    setPending(receipts.entries());
    access.recheck();
    setAttempt((n) => n + 1);
  };
  return {
    writes,
    online,
    checked: verified && confirmation === "connected",
    unavailable:
      access.unavailable || (verified && confirmation === "unavailable"),
    current,
    api,
    receipts,
    pending,
    refused,
    retry,
    readPending: () => setPending(receipts.entries()),
  };
}
