import { getPHStore } from "@powerhousedao/reactor-browser";

/** True where the browser runs Reactor itself: the cloud app and the editor
 * installed in Connect. Desktop talks to its own server and keeps its existing
 * local storage keys, including older drafts. */
export function browserProfile() {
  const kind = getPHStore()?.reactorClientModule?.kind;
  return kind === "worker" || kind === "browser";
}

export function sessionAddress() {
  if (!browserProfile()) return;
  return getPHStore()?.renown?.user?.address.toLowerCase();
}

export function userKey(key: string) {
  return browserProfile()
    ? key + ":user:" + (sessionAddress() ?? "signed-out")
    : key;
}

export function organizationKey(
  key: string,
  workspaceId: string,
  driveId: string,
  owner: string,
) {
  return browserProfile()
    ? userKey(key) + ":" + JSON.stringify([owner, workspaceId, driveId])
    : key;
}

/** Check at the point of use. Browser timers can be suspended while hidden. */
export function expiredBrowserSession() {
  if (!browserProfile()) return false;
  const user = getPHStore()?.renown?.user;
  const expires = user?.credential?.expirationDate;
  return !user?.address || (!!expires && !(Date.parse(expires) > Date.now()));
}
