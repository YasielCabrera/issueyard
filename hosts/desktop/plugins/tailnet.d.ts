import type { HostPlugin } from "@powerhousedao/host-core";
import type {
  Tailnet,
  TailnetStatus,
} from "../../../processors/agent-gateway/tailnet.js";

export type { Tailnet, TailnetStatus };
export const TAILNET: unique symbol;
export const SERVED_PATHS: string[];
export const SYNC_PATHS: string[];
export function tailscaleBinary(
  env?: Record<string, string | undefined>,
  exists?: (path: string) => boolean,
): string;
export function isTailnetAddress(ip: string): boolean;
export function createTailnet(options: {
  bin: string;
  port?: number | undefined;
  owner: () => string | null;
  timeoutMs?: number;
  shareTimeoutMs?: number;
  now?: () => number;
}): Tailnet;
export function installOwner(): string | null;
declare const plugin: () => HostPlugin;
export default plugin;
