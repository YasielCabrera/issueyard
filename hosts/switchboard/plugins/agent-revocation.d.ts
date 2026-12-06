import type { HostPlugin } from "@powerhousedao/host-core";
import type { IncomingMessage, Server } from "node:http";

export function bearerKey(
  authorization: string | undefined,
): string | undefined;
export function revokedCaller(
  req: Pick<IncomingMessage, "url" | "headers">,
): boolean;
export function bearerAddress(
  authorization: string | undefined,
): string | undefined;
export function refusedDeviceCaller(
  req: Pick<IncomingMessage, "headers">,
): boolean;
export function refuseRevokedAgents(server: Server): void;
declare const plugin: HostPlugin;
export default plugin;
