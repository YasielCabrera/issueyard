/**
 * 04 "Building and adopting a policy": the templates the bot compares a
 * document with before it adopts it, and the drive and roster policies that
 * `createWorkspace` writes. Document templates come from each model's
 * `policy.ts`; drives and rosters have no model of ours, so theirs live here.
 */
import { projectPolicy } from "../../document-models/project/policy.js";
import {
  POLICY_VERSION,
  type Grant,
  type Policy,
  type RosterIds,
} from "../../document-models/shared/policy.js";
import { ticketPolicy } from "../../document-models/ticket/policy.js";
import { viewPolicy } from "../../document-models/view/policy.js";
import { workspacePolicy } from "../../document-models/workspace/policy.js";
import { DOCUMENT_TYPES } from "./operations.js";

export type { Grant, Policy, RosterIds };

const TEMPLATES: Record<
  string,
  (rosters: RosterIds, foundingBotAddress: string) => Policy
> = {
  [DOCUMENT_TYPES.ticket]: ticketPolicy,
  [DOCUMENT_TYPES.project]: projectPolicy,
  [DOCUMENT_TYPES.workspace]: workspacePolicy,
  [DOCUMENT_TYPES.view]: viewPolicy,
};

const id = (name: string) => `tl${POLICY_VERSION}-${name}`;

const allow = (
  name: string,
  principal: Grant["principal"],
  capability: Grant["capability"],
): Grant => ({
  id: id(name),
  description: name,
  effect: "allow",
  principal,
  capability,
});

/** A workspace drive: the rosters read it, members and above add files, the bots do everything. */
export function drivePolicy(
  rosters: RosterIds,
  foundingBotAddress: string,
): Policy {
  const editors = [rosters.members, rosters.admins, rosters.owners];
  return {
    version: POLICY_VERSION,
    grants: [
      ...[rosters.guests, ...editors, rosters.bots].map((group, index) =>
        allow(`drive-reader-${index}`, { group }, { can: "read" }),
      ),
      ...editors.flatMap((group, index) => [
        allow(
          `drive-editor-${index}-files`,
          { group },
          {
            can: "execute",
            scope: "global",
            operation: ["ADD_FILE", "ADD_FOLDER"],
          },
        ),
        allow(
          `drive-editor-${index}-link`,
          { group },
          {
            can: "execute",
            scope: "document",
            operation: ["ADD_RELATIONSHIP"],
          },
        ),
      ]),
      allow("drive-bots", { group: rosters.bots }, { can: "execute" }),
      allow(
        "drive-administrator",
        { address: foundingBotAddress },
        { can: "execute" },
      ),
    ],
  };
}

/** A roster names addresses only: anyone the drive gate admits reads it, the bot edits it. */
export function rosterPolicy(botAddresses: readonly string[]): Policy {
  return {
    version: POLICY_VERSION,
    grants: [
      allow("roster-read", { anyone: true }, { can: "read" }),
      ...botAddresses.map((address, index) =>
        allow(`roster-bot-${index}`, { address }, { can: "execute" }),
      ),
    ],
  };
}

export function templateFor(
  documentType: string,
  rosters: RosterIds,
  foundingBotAddress: string,
): Policy | undefined {
  return TEMPLATES[documentType]?.(rosters, foundingBotAddress);
}

/** A grant as the check compares it; an address principal compares without case. */
const canonical = (grant: unknown) => {
  const { id: grantId, effect, principal, capability } = grant as Grant;
  const who =
    "address" in principal
      ? { address: principal.address.toLowerCase() }
      : principal;
  return JSON.stringify({ grantId, effect, who, capability });
};

/**
 * The check before adoption: the same grants as the template of the
 * document's type, in the same order, with the same ids, principals and
 * capabilities, and no `creator`. The founding bot may be any address the
 * workspace's bot has signed in as.
 */
export function onTemplate(
  documentType: string,
  auth: { grants?: unknown[]; creator?: unknown } | undefined,
  rosters: RosterIds,
  botAddresses: readonly string[],
): boolean {
  if (!auth || auth.creator) return false;
  const grants = auth.grants ?? [];
  return botAddresses.some((address) => {
    const template = templateFor(documentType, rosters, address);
    return (
      template !== undefined &&
      template.grants.length === grants.length &&
      template.grants.every(
        (grant, index) => canonical(grant) === canonical(grants[index]),
      )
    );
  });
}

/** The grants adoption sends again: every grant that names a roster, in order. */
export function adoptionGrants(policy: { grants?: unknown[] }): Grant[] {
  return ((policy.grants ?? []) as Grant[]).filter(
    (grant) => "group" in grant.principal,
  );
}
