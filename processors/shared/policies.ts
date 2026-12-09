/**
 * 04 "Building and adopting a policy": the templates the bot compares a
 * document with before it adopts it, and the drive and roster policies that
 * `createWorkspace` writes. Document templates come from each model's
 * `policy.ts`; drives and rosters have no model of ours, so theirs live here.
 */
import { dashboardPolicy } from "../../document-models/dashboard/policy.js";
import { initiativePolicy } from "../../document-models/initiative/policy.js";
import { planPolicy } from "../../document-models/plan/policy.js";
import { projectPolicy } from "../../document-models/project/policy.js";
import {
  AUTH_LANGUAGE_VERSION,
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

export type TemplateBuilder = (
  rosters: RosterIds,
  foundingBotAddress: string,
) => Policy;

const TEMPLATES: Record<string, TemplateBuilder> = {
  [DOCUMENT_TYPES.ticket]: ticketPolicy,
  [DOCUMENT_TYPES.plan]: planPolicy,
  [DOCUMENT_TYPES.project]: projectPolicy,
  [DOCUMENT_TYPES.workspace]: workspacePolicy,
  [DOCUMENT_TYPES.view]: viewPolicy,
  [DOCUMENT_TYPES.initiative]: initiativePolicy,
  [DOCUMENT_TYPES.dashboard]: dashboardPolicy,
};

const id = (name: string) => `iy${POLICY_VERSION}-${name}`;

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
    version: AUTH_LANGUAGE_VERSION,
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
    version: AUTH_LANGUAGE_VERSION,
    grants: [
      allow("roster-read", { anyone: true }, { can: "read" }),
      ...botAddresses.map((address, index) =>
        allow(`roster-bot-${index}`, { address }, { can: "execute" }),
      ),
    ],
  };
}

/**
 * Every template version this release knows, by version and document type.
 * When a release changes a template, the previous version stays here, so a
 * document born with it still counts as on-template and adoption brings it
 * to the current version. Grant ids start with their version (`tl1-`), so
 * two versions never share a grant id.
 */
export type TemplateVersions = ReadonlyMap<
  number,
  Readonly<Record<string, TemplateBuilder>>
>;

export const TEMPLATE_VERSIONS: TemplateVersions = new Map([
  [POLICY_VERSION, TEMPLATES],
]);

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
 * The check before adoption: the same grants as a template of the
 * document's type, in the same order, with the same ids, principals and
 * capabilities, and no `creator`. The founding bot may be any address the
 * workspace's bot has signed in as. Returns the version of the template the
 * policy matches and the founding bot it names, or undefined for an
 * off-template policy.
 */
export function matchTemplate(
  documentType: string,
  auth: { grants?: unknown[]; creator?: unknown } | undefined,
  rosters: RosterIds,
  botAddresses: readonly string[],
  known: TemplateVersions = TEMPLATE_VERSIONS,
): { version: number; foundingBotAddress: string } | undefined {
  if (!auth || auth.creator) return undefined;
  const grants = auth.grants ?? [];
  for (const [version, templates] of known) {
    const build = templates[documentType];
    if (!build) continue;
    const foundingBotAddress = botAddresses.find((address) => {
      const template = build(rosters, address);
      return (
        template.grants.length === grants.length &&
        template.grants.every(
          (grant, index) => canonical(grant) === canonical(grants[index]),
        )
      );
    });
    if (foundingBotAddress !== undefined)
      return { version, foundingBotAddress };
  }
  return undefined;
}

/** True when the policy is a template this release knows, of any version. */
export function onTemplate(
  documentType: string,
  auth: { grants?: unknown[]; creator?: unknown } | undefined,
  rosters: RosterIds,
  botAddresses: readonly string[],
  known: TemplateVersions = TEMPLATE_VERSIONS,
): boolean {
  return (
    matchTemplate(documentType, auth, rosters, botAddresses, known) !==
    undefined
  );
}

/** The grants adoption sends again: every grant that names a roster, in order. */
export function adoptionGrants(policy: { grants?: unknown[] }): Grant[] {
  return ((policy.grants ?? []) as Grant[]).filter(
    (grant) => "group" in grant.principal,
  );
}
