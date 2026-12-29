// @ts-check
import { join } from "node:path";
// The hosted start guard of spec 15 (Run your own home, step 6): a hosted
// Switchboard refuses to start without the variables its environment table
// marks required. Without the two database URLs it would keep its documents
// in a PGlite folder inside the container, which a replaced container loses;
// without the origin list the origin check (14 §2) would check nothing.
// Development opts out with ISSUEYARD_DEV=1. The desktop, dev and vetra
// hosts take this plugin out of their composition.

export const DEV_OPT_OUT = "ISSUEYARD_DEV";

/** What the environment table of spec 15 requires on a hosted start. */
export const REQUIRED = /** @type {const} */ ([
  "PH_REACTOR_DATABASE_URL",
  "DATABASE_URL",
  "ISSUEYARD_ALLOWED_ORIGINS",
]);

/**
 * The required variables that are unset or blank, or none when development
 * opted out.
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
export function missingVariables(env) {
  if (env[DEV_OPT_OUT] === "1") return [];
  return REQUIRED.filter((name) => (env[name] ?? "").trim() === "");
}

/**
 * @param {Record<string, string | undefined>} env
 * @throws when a required variable is missing, naming each
 */
export function assertHostedEnvironment(env) {
  const missing = missingVariables(env);
  if (missing.length === 0) return;
  throw new Error(
    `A hosted Switchboard needs ${missing.join(", ")}. Set ${missing.length === 1 ? "it" : "them"} as the environment table of spec 15 says (${DEV_OPT_OUT}=1 opts out for development only).`,
  );
}

/** @type {import("@powerhousedao/host-core").HostPlugin<{ transformServerOptions: (options: unknown) => unknown }>} */
export default {
  name: "issueyard-hosted-guard",
  appliesTo: "switchboard",
  enforce: "pre",
  hooks: {
    transformServerOptions: (options) => {
      assertHostedEnvironment(process.env);
      // The upstream Postgres default uses the temporary directory. Share
      // the persistent path with the backup and restore containers.
      const data = process.env.PH_USER_DATA_DIR;
      if (
        data &&
        process.env.PH_ATTACHMENT_STORAGE !== "s3" &&
        typeof options === "object" &&
        options
      )
        return {
          ...options,
          attachmentStoragePath: join(data, ".ph", "attachments"),
        };
      return options;
    },
  },
};
