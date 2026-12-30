/**
 * The tailnet resolver the desktop's tailnet plugin publishes
 * (`hosts/desktop/plugins/tailnet.js`). The gateway runs in Connect too, so
 * it reads the resolver from `globalThis` instead of importing the plugin.
 */
export type TailnetCaller = { device: string; os: string; dnsName: string };

export type TailnetStatus = {
  state: "unavailable" | "stopped" | "running";
  dnsName: string | null;
  serving: string | null;
  missing: string[];
  /** The https URL another device syncs with, when every sync path is shared. */
  sync: { url: string | null };
};

export type Tailnet = {
  callerOf(req: {
    socket?: { remoteAddress?: string | undefined };
    headers: Record<string, string | string[] | undefined>;
  }): Promise<TailnetCaller | null>;
  status(): Promise<TailnetStatus>;
  /** Adds the sync paths to Tailscale Serve; says why when it can't. */
  share(): Promise<
    TailnetStatus & { enableUrl?: string; conflicts?: string[] }
  >;
  owner(): string | null;
  /** This Switchboard's own loopback address. */
  origin(): string | null;
};

const TAILNET = Symbol.for("issueyard.tailnet");

/** The resolver, or undefined off the desktop. */
export function tailnet(): Tailnet | undefined {
  return Reflect.get(globalThis, TAILNET) as Tailnet | undefined;
}
