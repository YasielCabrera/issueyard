import { driveText } from "../strings/drive.js";
import {
  ambientRenownTokenProvider,
  getPHStore,
} from "@powerhousedao/reactor-browser";
import type { OpeningOrganization } from "./owner-preview.js";
import { attachBrowserDrive } from "./browser-drive.js";
import { chosenHome, seenFromHere } from "./home-store.js";
import { readHostedSettings } from "./hosted-home.js";
import {
  active,
  originOf,
  pairOwner,
  pinOrganization,
  publicOwner,
  savedOrganization,
  serverPin,
  rememberServer,
  selectedMembership,
} from "./organization-owner.js";

/** The operator's origin or the address entered at sign-in is the trust
 * anchor. An account membership by itself cannot introduce a new server. */
export async function attachStandaloneDrive(
  url: string,
  driveId: string,
  account = false,
  expectedWorkspaceId?: string,
  onVerified?: (opening: OpeningOrganization) => void,
) {
  const origin = originOf(seenFromHere(url));
  const signedIn = () => getPHStore()?.renown?.user?.address.toLowerCase();
  const address = signedIn();
  if (!address) throw new Error(driveText("drive.attach.signIn"));
  const session = { address, current: () => signedIn() === address };
  const saved = savedOrganization(address, driveId);
  const configured = await readHostedSettings();
  const explicit = chosenHome();
  const home = explicit ? originOf(explicit) : configured?.homeUrl;
  if (saved && saved.origin !== origin)
    throw new Error(driveText("drive.attach.otherOwner"));
  const homeKey = serverPin(address, origin);
  const known = localStorage.getItem(homeKey);
  if (!saved && !known && origin !== home)
    throw new Error(driveText("drive.authorization.join"));
  const expected =
    saved?.appKey ??
    (configured?.homeUrl === origin ? configured.appKey : undefined) ??
    known;
  const info = await publicOwner(origin);
  active(session);
  if (
    (expected && expected !== info.appKey) ||
    (known && known !== info.appKey) ||
    info.trustedTeamMode
  )
    throw new Error(driveText("drive.authorization.verify"));
  if (origin === home) rememberServer(address, info);
  if (account) {
    if (saved || origin !== home)
      throw new Error(driveText("drive.attach.unexpected"));
    await attachBrowserDrive(info, driveId, session.current);
    return;
  }
  const { api, owner } = await pairOwner(
    { origin, appKey: info.appKey },
    session,
    ambientRenownTokenProvider,
    fetch,
    undefined,
    info,
  );
  const found = (await api.myMemberships()).filter(
    (m) => m.driveId === driveId,
  );
  active(session);
  if (
    found.length !== 1 ||
    (expectedWorkspaceId && found[0].workspaceId !== expectedWorkspaceId)
  )
    throw new Error(driveText("drive.pairing.membership"));
  const { workspaceId, name, slug } = found[0];
  const organization = { ...owner, driveId, workspaceId, name, slug };
  pinOrganization(session, organization);
  if (info.primaryDriveScope)
    onVerified?.({ address, organization, identity: info });
  await attachBrowserDrive(info, driveId, session.current);
  // Restricted projects are independent collections. Their absence never
  // invalidates the primary workspace or silently broadens its permissions.
  if (found[0].restrictedDriveIds.length) {
    const allowed = await selectedMembership(api, organization);
    active(session);
    await Promise.allSettled(
      [...new Set(allowed.restrictedDriveIds)]
        .filter((id) => id !== driveId)
        .map((id) => attachBrowserDrive(info, id, session.current)),
    );
  }
}
