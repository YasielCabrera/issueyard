// Whether the person's own Tailscale devices, such as a phone, can sync with
// this desktop, and the request that lets them (15 "The phone app").
import { clientVersionHeaders } from "./client-gate.js";
import { ownerToken } from "./owner-authorization.js";

export type TailnetSharing = {
  state: "unavailable" | "stopped" | "running";
  /** The https address another device syncs with, when every path is shared. */
  sync: { url: string | null };
  /** Where Tailscale lets the person turn on HTTPS sharing, when it is off. */
  enableUrl?: string;
  /** Paths that Tailscale Serve already sends to another app. */
  conflicts?: string[];
};

/** `share` asks the desktop to add its paths to Tailscale Serve first. */
export async function tailnetSharing(
  origin: string,
  { share = false } = {},
): Promise<TailnetSharing> {
  const token = await ownerToken(origin)();
  const response = await fetch(`${origin}/api/issueyard/bridge/tailnet`, {
    method: share ? "POST" : "GET",
    headers: {
      ...clientVersionHeaders,
      ...(token && { authorization: `Bearer ${token}` }),
    },
  });
  if (!response.ok) throw new Error(String(response.status));
  return (await response.json()) as TailnetSharing;
}
