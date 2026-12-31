import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

/** `${userData}/.ph/issueyard/install.json`, the file the bootstrap plugin reads at start. */
export type InstallRecord = {
  address: string;
  claimedAt: string;
  port?: number;
};

export type ClaimOutcome =
  | { kind: "claimed"; record: InstallRecord }
  | { kind: "same"; record: InstallRecord }
  | { kind: "other"; record: InstallRecord };

export function installDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.PH_USER_DATA_DIR || process.cwd(), ".ph", "issueyard");
}

function readRecord(file: string): InstallRecord {
  return JSON.parse(readFileSync(file, "utf8")) as InstallRecord;
}

/** The lowercase address that claimed the install, or undefined before the claim. */
export function installOwner(dir: string): string | undefined {
  const file = path.join(dir, "install.json");
  return existsSync(file) ? readRecord(file).address.toLowerCase() : undefined;
}

/**
 * Writes the install record for `address` unless one exists. The record is
 * linked into place, so of two concurrent claims exactly one creates it.
 */
export function claimInstall(
  dir: string,
  address: string,
  now: Date,
): ClaimOutcome {
  const file = path.join(dir, "install.json");
  const claimant = address.toLowerCase();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const record: InstallRecord = {
    address: claimant,
    claimedAt: now.toISOString(),
  };
  const temporary = `${file}.${process.pid}.${now.getTime()}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, {
    mode: 0o600,
  });
  try {
    linkSync(temporary, file);
    return { kind: "claimed", record };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = readRecord(file);
    return existing.address.toLowerCase() === claimant
      ? { kind: "same", record: existing }
      : { kind: "other", record: existing };
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** A bootstrap route's verified `ctx.user`. */
export type Caller = { address: string } | undefined;

export type ClaimDeps = {
  dir: string;
  allowedOrigin: string;
  /** The live admin list the Switchboard's auth and authorization services read. */
  admins: string[] | undefined;
  now: () => Date;
  warn: (line: string) => void;
};

export function errorResponse(
  status: number,
  code: string,
  message: string,
  extra: Record<string, string> = {},
) {
  return Response.json({ error: { code, message, ...extra } }, { status });
}

export function logLine(
  component: string,
  event: string,
  fields: Record<string, unknown>,
) {
  return JSON.stringify({
    ts: new Date().toISOString(),
    level: "warn",
    component,
    event,
    ...fields,
  });
}

/**
 * The install's owner when `caller` is the owner, calling from the Connect
 * origin; else the refusal to answer with.
 */
export function requireOwner(
  origin: string | null,
  caller: Caller,
  deps: Pick<ClaimDeps, "dir" | "allowedOrigin" | "warn">,
  route: { component: string; event: string; notOwner: string },
): string | Response {
  if (!caller) return errorResponse(401, "UNAUTHENTICATED", "Sign in first.");
  const actor = caller.address.toLowerCase();
  const refused = (what: string, fields: Record<string, unknown>) =>
    deps.warn(
      logLine(route.component, `${route.event}_refused_${what}`, {
        actor,
        ...fields,
      }),
    );
  if (origin !== null && origin !== deps.allowedOrigin) {
    refused("origin", { origin });
    return errorResponse(
      403,
      "ORIGIN_NOT_ALLOWED",
      "This origin may not call the local Switchboard.",
    );
  }
  const owner = installOwner(deps.dir);
  if (!owner)
    return errorResponse(409, "NOT_CLAIMED", "Claim this install first.");
  if (owner !== actor) {
    refused("caller", {});
    return errorResponse(403, "NOT_OWNER", route.notOwner);
  }
  return owner;
}

const COMPONENT = "route:bootstrap-claim";

/**
 * `POST /api/issueyard/bootstrap/claim` (spec 15, step 6). The route is
 * registered with `auth: "renown"`, so the Switchboard has verified the
 * bearer token before this runs and `caller` is `ctx.user`.
 *
 * `restart` tells Connect whether it must wait for a Switchboard restart
 * before the admin takes effect: false when the claim reached the live admin
 * list, which is how Powerhouse's own `auth.ownerClaim` applies its owner.
 */
export function handleClaim(
  origin: string | null,
  caller: Caller,
  deps: ClaimDeps,
): Response {
  if (!caller) {
    return errorResponse(
      401,
      "UNAUTHENTICATED",
      "Sign in to claim this install.",
    );
  }
  const actor = caller.address.toLowerCase();
  if (origin !== null && origin !== deps.allowedOrigin) {
    deps.warn(logLine(COMPONENT, "claim_refused_origin", { actor, origin }));
    return errorResponse(
      403,
      "ORIGIN_NOT_ALLOWED",
      "This origin may not call the local Switchboard.",
    );
  }
  const outcome = claimInstall(deps.dir, actor, deps.now());
  if (outcome.kind === "other") {
    deps.warn(logLine(COMPONENT, "claim_refused_claimed", { actor }));
    // The owner's address lets the first-run page say whose install this
    // is, so the user can reset it (15, start order).
    return errorResponse(
      403,
      "INSTALL_CLAIMED",
      "This install belongs to another account.",
      { owner: outcome.record.address },
    );
  }
  if (outcome.kind === "same") return Response.json({ restart: false });
  const admins = deps.admins;
  if (!admins) return Response.json({ restart: true });
  if (!admins.includes(actor)) admins.push(actor);
  return Response.json({ restart: false });
}
