import type { HostPlugin } from "@powerhousedao/host-core";

export const BODY_CAP: number;
export const DOWNLOAD_CSP: string;
export function guardAttachmentRoutes(
  adapter: { mountNodeRoute: (...args: never[]) => unknown },
  options?: { cap?: number; owners?: (driveId?: string) => string[] },
): void;
declare const plugin: HostPlugin;
export default plugin;
