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
};

export type Tailnet = {
  callerOf(req: {
    socket?: { remoteAddress?: string | undefined };
    headers: Record<string, string | string[] | undefined>;
  }): Promise<TailnetCaller | null>;
  status(): Promise<TailnetStatus>;
  owner(): string | null;
};

const TAILNET = Symbol.for("issueyard.tailnet");

/** The resolver, or undefined off the desktop. */
export function tailnet(): Tailnet | undefined {
  return Reflect.get(globalThis, TAILNET) as Tailnet | undefined;
}
