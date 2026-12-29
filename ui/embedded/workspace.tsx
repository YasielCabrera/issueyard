import {
  RouterProvider,
  useRouter,
  type RouterHistory,
} from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { drivePreferences } from "../lib/account.js";
import { DriveContext, DriveWriteContext } from "../lib/drive-context.js";
import { SignInNoticeProvider } from "../lib/sign-in-notice.js";
import {
  useOrganizationAccess,
  type OrganizationAccess,
} from "../lib/organization-access.js";
import type { Organization } from "../lib/organization-owner.js";
import {
  keepPackageOffline,
  workspaceStylesheet,
} from "../lib/package-files.js";
import { driveText } from "../strings/drive.js";
import { Failure } from "../components/failure.js";
import { Button } from "../components/ui/button.js";
import { DriveApproval } from "./drive-approval.js";
import { SignInSetup } from "./organization-picker.js";
import { OrganizationSetup } from "./organization-setup.js";
import { useDriveOwner } from "./use-drive-owner.js";
import { driveHistory, driveNavigation } from "./navigation.js";
import { driveRouter } from "./router.js";

type DriveProps = { address: string; driveId: string };

/** What Connect shows for an Issueyard drive, from the first open onwards. */
export function DriveApp({
  address,
  driveId,
}: {
  address: string | undefined;
  driveId: string;
}) {
  const [approvals, setApprovals] = useState(0);
  if (!address) return <SignInSetup />;
  return (
    <WorkspaceEditor
      key={approvals}
      address={address}
      driveId={driveId}
      approved={() => setApprovals((n) => n + 1)}
    />
  );
}

function WorkspaceEditor({
  address,
  driveId,
  approved,
}: DriveProps & { approved: () => void }) {
  const access = useOrganizationAccess(address, driveId);
  if (access.blocked)
    return (
      <OrganizationSetup>
        <Failure
          title={access.blocked}
          action={
            <Button size="sm" variant="outline" onClick={access.recheck}>
              {driveText("drive.setup.retry")}
            </Button>
          }
        />
      </OrganizationSetup>
    );
  if (!access.organization)
    return (
      <DriveApproval address={address} driveId={driveId} approved={approved} />
    );
  return (
    <BoundDrive owner={access.organization} address={address} access={access} />
  );
}

function BoundDrive({
  owner,
  address,
  access,
}: {
  owner: Organization;
  address: string;
  access: OrganizationAccess;
}) {
  const history = useRouter().history as RouterHistory;
  const [portal] = useState(() => {
    const container = document.createElement("div");
    container.className = "iy-drive-portals";
    return container;
  });
  useLayoutEffect(() => {
    document.body.appendChild(portal);
    return () => portal.remove();
  }, [portal]);
  useEffect(() => {
    // The next open asks again for whatever is missing.
    void keepPackageOffline().catch(() => undefined);
  }, []);
  const { driveId } = owner;
  const [navigation] = useState(() =>
    driveNavigation(driveId, new URL(window.location.href)),
  );
  const router = useMemo(
    () => driveRouter(driveId, driveHistory(history), navigation.rewrite),
    [driveId, history, navigation],
  );
  const preferences = useMemo(
    () => drivePreferences(address, owner),
    [address, owner],
  );
  const status = useDriveOwner(owner, address, access);
  return (
    <section
      className="iy-workspace"
      data-drive={driveId}
      aria-label={owner.name}
    >
      <link
        rel="stylesheet"
        href={workspaceStylesheet()}
        crossOrigin="anonymous"
      />
      <DriveContext.Provider
        value={{
          address,
          owner,
          ...status,
          href: navigation.href,
          portal,
          preferences,
        }}
      >
        <DriveWriteContext.Provider value={status.writes}>
          <SignInNoticeProvider>
            <RouterProvider router={router} />
          </SignInNoticeProvider>
        </DriveWriteContext.Provider>
      </DriveContext.Provider>
    </section>
  );
}
