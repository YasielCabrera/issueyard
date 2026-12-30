import { driveText } from "../strings/drive.js";
import {
  CLIENT_VERSION,
  compareVersions,
} from "../../packages/agent-client/src/version.js";
import {
  expiredBrowserSession,
  sessionAddress,
  browserProfile,
} from "./browser-profile.js";
import { isHomeUrl, seenFromHere } from "./home-store.js";
import { localSwitchboardOrigin } from "./loopback.js";
import {
  graphqlIndexApi,
  IndexApiError,
  type IndexApi,
  type OwnerMembership,
  type ServerInfo,
} from "./index-api.js";

export type Owner = { origin: string; appKey: string };
export type Organization = Owner &
  Pick<OwnerMembership, "driveId" | "workspaceId" | "slug" | "name">;
export type Session = { address: string; current: () => boolean };

/** The address of a stored owner, as this device reaches it. Releases up to
 * 1.0.17 stored a hosted server behind TLS as http://host. */
export function storedAddress(value: string) {
  const url = new URL(seenFromHere(value));
  if (url.protocol === "http:" && !url.port && !isHomeUrl(value))
    url.protocol = "https:";
  return url.origin;
}

/** The server a workspace names as its owner. A desktop's workspace names the
 * desktop's loopback address, so on another device the approved server with
 * the same key is the owner. */
export function workspaceOwner(
  { url, appKey }: { url?: string | null; appKey?: string | null },
  approved?: Owner,
) {
  if (!url) return undefined;
  if (approved && approved.appKey === appKey && localSwitchboardOrigin(url))
    return approved.origin;
  return storedAddress(url);
}

export function originOf(value: string) {
  if (!isHomeUrl(value)) throw new Error(driveText("drive.pairing.https"));
  const url = new URL(value);
  if (url.pathname !== "/" || url.search || url.hash)
    throw new Error(driveText("drive.pairing.origin"));
  return url.origin;
}
/** The server of an address copied from an organization, which names its drive. */
export const serverOf = (address: string) =>
  address.trim().replace(/\/d\/[^/?#]+\/?$/, "");
export const driveAddress = (origin: string, driveId: string) =>
  origin + "/d/" + encodeURIComponent(driveId);
export function active(session: Session) {
  if (
    !session.address ||
    !session.current() ||
    expiredBrowserSession() ||
    (sessionAddress() && sessionAddress() !== session.address.toLowerCase())
  )
    throw new Error(driveText("drive.pairing.session"));
}

export async function publicOwner(url: string, fetchFn = fetch) {
  const origin = originOf(url);
  const query = async (scope: boolean) => {
    const response = await fetchFn(origin + "/graphql/issueyard-public", {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query:
          "{publicServerInfo{appKey version minimumClientVersion trustedTeamMode" +
          (scope ? " primaryDriveScope" : "") +
          "}}",
      }),
    }).catch(() => {
      // Verifying the owner precedes the authenticated index request.
      // A disconnected browser still needs the synced local list.
      throw new IndexApiError(
        "NETWORK",
        driveText("drive.pairing.unreachable"),
      );
    });
    if (response.status >= 500)
      throw new IndexApiError(
        "NETWORK",
        driveText("drive.pairing.unavailable"),
      );
    if (!response.ok && response.status !== 400)
      throw new Error(driveText("drive.pairing.noAnswer"));
    // Any other website answers with a page.
    return (await response.json().catch(() => {
      throw new Error(driveText("drive.pairing.noAnswer"));
    })) as {
      data?: { publicServerInfo?: ServerInfo };
      errors?: { message?: string }[];
    };
  };
  let body = await query(true);
  // Older owners can serve standalone clients. Without explicit scope
  // support the editor keeps its primary-drive-only local index.
  if (
    body.errors?.length &&
    body.errors.every((e) =>
      /Cannot query field ["']primaryDriveScope["']/.test(e.message ?? ""),
    )
  )
    body = await query(false);
  const info = body.data?.publicServerInfo;
  if (
    typeof info?.appKey !== "string" ||
    !info.appKey.trim() ||
    typeof info.trustedTeamMode !== "boolean" ||
    typeof info.minimumClientVersion !== "string" ||
    body.errors?.length
  )
    throw new Error(driveText("drive.pairing.noIdentity"));
  if (compareVersions(CLIENT_VERSION, info.minimumClientVersion) < 0)
    throw Object.assign(new Error(driveText("drive.pairing.version")), {
      name: "OwnerVersionError",
    });
  return { ...info, origin };
}

export function serverPin(address: string, origin: string) {
  return (
    "issueyard:verified-home:" +
    JSON.stringify([address.toLowerCase(), originOf(origin)])
  );
}
function checkServerPin(address: string, { origin, appKey }: Owner) {
  const key = serverPin(address, origin);
  const known = localStorage.getItem(key);
  if (!appKey || (known && known !== appKey))
    throw new Error(driveText("drive.pairing.changed"));
  return known;
}

export function rememberServer(address: string, owner: Owner) {
  checkServerPin(address, owner);
  localStorage.setItem(serverPin(address, owner.origin), owner.appKey);
}

/** The discovery step is public. An unfamiliar server must be approved in
 * the UI before pairOwner may use Renown. No address, key or link from a
 * different origin can override a configured or previously approved key. */
export async function reviewOwner(
  session: Session,
  input: {
    url: string;
    configured?: Partial<Owner>;
    previous?: Partial<Owner>;
    expectedKey?: string;
  },
  fetchFn = fetch,
) {
  active(session);
  const identity = await publicOwner(serverOf(input.url), fetchFn);
  active(session);
  const { origin, appKey } = identity;
  if (identity.trustedTeamMode)
    throw new Error(driveText("drive.pairing.enforcement"));
  const owner = { origin, appKey };
  const pinned = checkServerPin(session.address, owner);
  const expected = [
    input.configured?.origin === origin && input.configured.appKey,
    input.previous?.origin === origin && input.previous.appKey,
    input.expectedKey?.trim(),
  ];
  if (expected.some((key) => key && key !== appKey))
    throw new Error(driveText("drive.pairing.wrongKey"));
  if (!pinned && !expected.some(Boolean))
    return { kind: "approval", owner } as const;
  return { kind: "known", owner, identity } as const;
}
function bindingKey(address: string, driveId: string) {
  return `issueyard:binding:v1:${address.toLowerCase()}:${driveId}`;
}
export function savedOrganization(
  address: string,
  driveId: string,
): Organization | undefined {
  const json = localStorage.getItem(bindingKey(address, driveId));
  if (!json) return;
  const held = JSON.parse(json) as Organization;
  if (
    held.driveId !== driveId ||
    !held.workspaceId ||
    !held.appKey ||
    originOf(held.origin) !== held.origin
  )
    throw new Error(driveText("drive.pairing.incomplete"));
  return held;
}
export function pinOrganization(session: Session, organization: Organization) {
  active(session);
  const held = savedOrganization(session.address, organization.driveId);
  if (
    held &&
    (held.origin !== organization.origin ||
      held.appKey !== organization.appKey ||
      held.workspaceId !== organization.workspaceId)
  )
    throw new Error(driveText("drive.pairing.linked"));
  rememberServer(session.address, organization);
  localStorage.setItem(
    bindingKey(session.address, organization.driveId),
    JSON.stringify(organization),
  );
}

export async function pairOwner(
  input: Owner,
  session: Session,
  token: () => Promise<string | undefined>,
  fetchFn = fetch,
  primaryDriveId?: string,
  proof?: Awaited<ReturnType<typeof publicOwner>>,
) {
  active(session);
  const identity = proof ?? (await publicOwner(input.origin, fetchFn));
  const { origin, appKey, trustedTeamMode, primaryDriveScope } = identity;
  if (origin !== originOf(input.origin))
    throw new Error(driveText("drive.pairing.originChanged"));
  active(session);
  if (!input.appKey.trim() || appKey !== input.appKey.trim())
    throw new Error(driveText("drive.pairing.wrongKey"));
  if (primaryDriveId && primaryDriveScope !== true)
    throw new Error(driveText("drive.pairing.upgrade"));
  if (trustedTeamMode) throw new Error(driveText("drive.pairing.enforcement"));
  const owner = { origin, appKey };
  checkServerPin(session.address, owner);
  const api = graphqlIndexApi({
    origin,
    primaryDriveId,
    refreshOnSubscribe: browserProfile(),
    token: async () => {
      active(session);
      const value = await token();
      active(session);
      checkServerPin(session.address, owner);
      if (!value) throw new Error(driveText("drive.pairing.signIn"));
      return value;
    },
    fetch: fetchFn,
  });
  return { owner, api, identity };
}

/** Always re-check the exact pair. Never use a display name or a slug for authorization. */
export async function selectedMembership(
  api: IndexApi,
  target: Pick<Organization, "workspaceId" | "driveId">,
) {
  const choices = await api.myMemberships();
  const matches = choices.filter(
    (m) => m.workspaceId === target.workspaceId || m.driveId === target.driveId,
  );
  if (
    matches.length !== 1 ||
    matches[0].workspaceId !== target.workspaceId ||
    matches[0].driveId !== target.driveId
  )
    throw new Error(driveText("drive.pairing.membership"));
  return matches[0];
}

export async function registerSelected(
  home: IndexApi,
  session: Session,
  organization: Organization,
) {
  active(session);
  const account = await home.account();
  active(session);
  if (
    !account ||
    account.address.toLowerCase() !== session.address.toLowerCase()
  )
    throw new Error(driveText("drive.pairing.homeSignIn"));
  const existing = account.memberships.filter(
    (m) =>
      !m.leftAt &&
      (m.driveId === organization.driveId ||
        m.workspaceId === organization.workspaceId),
  );
  const { workspaceId, driveId, origin: ownerUrl, slug, name } = organization;
  if (existing.length) {
    const [held] = existing;
    if (
      existing.length !== 1 ||
      held.driveId !== driveId ||
      held.workspaceId !== workspaceId ||
      storedAddress(held.ownerUrl) !== ownerUrl
    )
      throw new Error(driveText("drive.pairing.conflict"));
    return held;
  }
  const updated = await home.addMembership({
    workspaceId,
    driveId,
    ownerUrl,
    slug,
    name,
  });
  active(session);
  const membership = updated.memberships.find(
    (m) =>
      !m.leftAt &&
      m.workspaceId === workspaceId &&
      m.driveId === driveId &&
      storedAddress(m.ownerUrl) === ownerUrl,
  );
  if (!membership) throw new Error(driveText("drive.pairing.registration"));
  return membership;
}
