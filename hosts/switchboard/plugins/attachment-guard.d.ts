import type { HostPlugin } from "@powerhousedao/host-core";

export const IMAGE_LIMIT: number;
export const FILE_LIMIT: number;
export const BODY_CAP: number;
export const DOWNLOAD_CSP: string;
export function limitFor(mimeType: string): number;
export function sniff(bytes: Uint8Array): string | null;
export function servingHeaders(
  sniffed: string | null,
  disposition: string | undefined,
): Record<"Content-Type" | "Content-Disposition", string>;
export function guardAttachmentRoutes(
  adapter: { mountNodeRoute: (...args: never[]) => unknown },
  options?: { cap?: number; owners?: (driveId?: string) => string[] },
): void;
declare const plugin: HostPlugin;
export default plugin;
