// @ts-check
// Protects the host's declared drives in the permission tables before the
// runner creates them (spec 14 §3). The Switchboard runs DEFAULT_PROTECTION
// off, so a drive with no table row is open to every authenticated caller;
// createWorkspace protects each workspace drive the same way, by id, before
// the drive exists (spikes/q38). The runner seeds the declared drives after
// the start hooks, so `onReactorReady` comes first. A row that already exists
// keeps its owner and grants; only `protected` is set.
import { z } from "zod";

/**
 * The fields of the permission service the plugin calls.
 * @typedef {object} ProtectionService
 * @property {(documentId: string, isProtected: boolean) => Promise<unknown>} setDocumentProtection
 */

/**
 * The context fields this plugin reads.
 * @typedef {object} ProtectDrivesContext
 * @property {{ documentPermissionService?: ProtectionService | undefined }} api
 * @property {{ info: (message: string) => void }} logger
 */

export const configSchema = z.strictObject({
  driveIds: z.array(z.string().min(1)).min(1),
});

/** @typedef {import("zod").infer<typeof configSchema>} ProtectDrivesConfig */

/**
 * Protects `driveIds`. Without permission tables (auth off, as in vetra and
 * dev) there is nothing to protect, and the call does nothing.
 * @param {ProtectionService | undefined} service
 * @param {string[]} driveIds
 * @returns {Promise<string[]>} the ids it protected
 */
export async function protectDrives(service, driveIds) {
  if (!service) {
    return [];
  }
  for (const id of driveIds) {
    await service.setDocumentProtection(id, true);
  }
  return driveIds;
}

/**
 * @param {ProtectDrivesConfig} config
 * @returns {import("@powerhousedao/host-core").HostPlugin<{ onReactorReady: (ctx: ProtectDrivesContext) => Promise<void> }, ProtectDrivesConfig>}
 */
export default (config) => ({
  name: "ticket-landia-protect-drives",
  appliesTo: "switchboard",
  configSchema,
  hooks: {
    onReactorReady: async (ctx) => {
      const protectedIds = await protectDrives(
        ctx.api.documentPermissionService,
        config.driveIds,
      );
      ctx.logger.info(
        protectedIds.length > 0
          ? `Protected the declared drives ${protectedIds.join(", ")} in the permission tables`
          : "No permission tables: the declared drives are not protected",
      );
    },
  },
});
