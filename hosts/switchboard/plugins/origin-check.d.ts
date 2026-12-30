import type { HostPlugin } from "@powerhousedao/host-core";
import type { IncomingMessage, Server } from "node:http";

export const GUARDED: RegExp[];
export const PHONE_ORIGINS: string[];
export function acceptedOrigins(
  env: Record<string, string | undefined>,
): string[] | null;
export function originRefused(
  req: Pick<IncomingMessage, "url" | "headers">,
  env: Record<string, string | undefined>,
): boolean;
export function refusalBody(path: string): string;
export function guardOrigins(
  server: Server,
  env?: Record<string, string | undefined>,
): void;
declare const plugin: HostPlugin;
export default plugin;
