import type { HostPlugin } from "@powerhousedao/host-core";

export function missingVariables(
  env: Record<string, string | undefined>,
): string[];
export function assertHostedEnvironment(
  env: Record<string, string | undefined>,
): void;
declare const plugin: HostPlugin;
export default plugin;
