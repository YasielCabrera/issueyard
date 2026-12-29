import { driveText } from "../strings/drive.js";
import {
  ambientRenownTokenProvider,
  getPHStore,
} from "@powerhousedao/reactor-browser";
import { browserProfile, expiredBrowserSession } from "./browser-profile.js";
import { localSwitchboardOrigin } from "./loopback.js";
import { getFullReactorClient } from "./reactor.js";
import { chosenHome } from "./home-store.js";
import { hostedSettings, type HostSettings } from "./hosted-home.js";
import {
  originOf,
  publicOwner,
  rememberServer,
  serverPin,
  storedAddress,
} from "./organization-owner.js";

type Options = { confirmed?: boolean; current?: () => boolean };
const signedIn = () => getPHStore()?.renown?.user?.address.toLowerCase();
type Check = { expires: number; promise: Promise<void> };
const checked = new Map<string, Check>();

/** A registry or a document is a route hint. Only the configured home, a
 * user-confirmed origin or an existing owner pin can receive credentials. */
export async function authorizeOwner(
  address: string,
  origin: string,
  configured: HostSettings | undefined,
  confirmed: boolean,
  fetchFn = fetch,
) {
  origin = originOf(origin);
  const known = localStorage.getItem(serverPin(address, origin));
  const selected = chosenHome();
  const configuredHere = configured?.homeUrl === origin;
  if (
    !known &&
    !confirmed &&
    !configuredHere &&
    (!selected || originOf(selected) !== origin)
  )
    throw new Error(driveText("drive.authorization.join"));
  const identity = await publicOwner(origin, fetchFn);
  if (
    identity.trustedTeamMode ||
    (configuredHere &&
      configured.appKey &&
      identity.appKey !== configured.appKey) ||
    (known && known !== identity.appKey)
  )
    throw new Error(driveText("drive.authorization.verify"));
  return identity;
}

/**
 * On a desktop, the key that a synced workspace names for its server. Only
 * that server's Switchboard can write it, and the person joined the workspace
 * on purpose. Releases up to 1.0.17 stored no approval of their own.
 */
async function syncedOwner(origin: string): Promise<HostSettings | undefined> {
  const client = getFullReactorClient();
  if (!client) return undefined;
  const keys = new Set<string>();
  let page = await client.find({ type: "issueyard/workspace" });
  for (;;) {
    for (const { state } of page.results) {
      const { appKey, url } =
        (
          state as unknown as {
            global?: { switchboard?: { appKey?: string; url?: string } };
          }
        ).global?.switchboard ?? {};
      if (appKey && url && storedAddress(url) === origin) keys.add(appKey);
    }
    if (!page.next) break;
    page = await page.next();
  }
  const [appKey] = keys;
  return keys.size === 1 ? { homeUrl: origin, appKey } : undefined;
}

export function ownerToken(url: string, options: Options = {}) {
  const origin = originOf(url);
  const initial = signedIn();
  return async () => {
    const address = signedIn();
    const current = () =>
      address === signedIn() &&
      (!initial || initial === address) &&
      (!options.current || options.current()) &&
      !expiredBrowserSession();
    if (!current()) throw new Error(driveText("drive.authorization.signIn"));
    const local = !browserProfile()
      ? localSwitchboardOrigin(getPHStore()?.defaultDrivesUrl)
      : undefined;
    if (!address) return undefined;
    if (origin !== local) {
      const configured = local
        ? await syncedOwner(origin).catch(() => undefined)
        : await hostedSettings();
      if (!current()) throw new Error(driveText("drive.authorization.account"));
      const key = JSON.stringify([
        address,
        origin,
        configured?.appKey,
        chosenHome(),
        options.confirmed,
      ]);
      let check = checked.get(key);
      if (!check || check.expires <= Date.now()) {
        const promise = authorizeOwner(
          address,
          origin,
          configured,
          !!options.confirmed,
        ).then((identity) => {
          if (current()) rememberServer(address, identity);
        });
        check = { expires: Date.now() + 30000, promise };
        checked.set(key, check);
        promise.catch(() => {
          if (checked.get(key) === check) checked.delete(key);
        });
      }
      await check.promise;
    }
    if (!current()) throw new Error(driveText("drive.authorization.account"));
    const token = await ambientRenownTokenProvider();
    if (!current()) throw new Error(driveText("drive.authorization.account"));
    return token;
  };
}
