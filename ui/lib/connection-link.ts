// The link a QR code carries from one device to another: a workspace's
// address and the key of the server that holds it, so nobody types either.
import { isHomeUrl } from "./home-store.js";
import { localSwitchboardOrigin } from "./loopback.js";
import { driveAddress, publicOwner, serverOf } from "./organization-owner.js";
import { driveText } from "../strings/drive.js";

export type ConnectionLink = {
  /** The workspace's address, or the server's. */
  address: string;
  origin: string;
  driveId?: string;
  appKey?: string;
};

/** `issueyard://connect?url=<workspace address>&key=<server key>`. */
export function connectionLink(target: {
  origin: string;
  driveId: string;
  appKey: string;
}): string {
  return `issueyard://connect?${new URLSearchParams({
    url: driveAddress(target.origin, target.driveId),
    key: target.appKey,
  })}`;
}

/** What a scanned code or a copied address names, or undefined for any other
 * text. A loopback address names another server on each device, so no code
 * carries one. */
export function readConnectionLink(text: string): ConnectionLink | undefined {
  let link: URL;
  try {
    link = new URL(text.trim());
  } catch {
    return undefined;
  }
  let address = link.href;
  let appKey: string | undefined;
  if (link.protocol === "issueyard:") {
    if ((link.host || link.pathname.replace(/^\/+/, "")) !== "connect")
      return undefined;
    address = link.searchParams.get("url") ?? "";
    appKey = link.searchParams.get("key")?.trim() || undefined;
  }
  if (!isHomeUrl(address) || localSwitchboardOrigin(address)) return undefined;
  const server = new URL(serverOf(address));
  if (server.pathname !== "/" || server.search || server.hash) return undefined;
  const id = /\/d\/([^/?#]+)\/?$/.exec(address)?.[1];
  return {
    address: id
      ? driveAddress(server.origin, decodeURIComponent(id))
      : server.origin,
    origin: server.origin,
    ...(id && { driveId: decodeURIComponent(id) }),
    ...(appKey && { appKey }),
  };
}

/** Refuses a server that isn't the one the scanned code names. */
export async function checkConnection(link: ConnectionLink): Promise<void> {
  const { appKey } = await publicOwner(link.origin);
  if (link.appKey && link.appKey !== appKey)
    throw new Error(driveText("drive.pairing.wrongKey"));
}
