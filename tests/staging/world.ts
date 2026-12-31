// The callers and the deployment a staging test talks to. Against a real
// staging deployment the callers are bearer tokens the operator supplies;
// in a rehearsal they are Renown-double identities (rehearsal/stack.ts).
import { expect } from "vitest";
import { postGraphql } from "../harness/graphql.ts";
import type { RenownDouble, TestIdentity } from "../harness/renown/index.ts";
import type { Hosted } from "../topology/replica-steps.ts";
import { rehearsal, stagingUrl } from "./env.ts";

export type Role = "operator" | "allowed" | "other";

export type Caller = {
  role: Role;
  /** A bearer token for the Switchboard, fresh at each call. */
  token(): Promise<string>;
  /** The test signer; only a rehearsal has one, because only the double issues a credential for it. */
  signer?: TestIdentity;
};

export type Answer<T> = {
  data: T | null;
  errors: { message: string; extensions?: { code?: string } }[];
};

export type StagingWorld = {
  homeUrl: string;
  renown?: RenownDouble;
  /** The DID the hosted bot was signed in with, when this run signed it in. */
  botKey?: string;
  caller(role: Role): Caller;
  /**
   * Replaces the hosted bot's keypair with a new one of the same wallet
   * (15 "A lost or changed key"), with the Switchboard stopped; rehearsal only.
   */
  signInNewBot?(): Promise<{ appKey: string; address: string }>;
  /** What the alert destination received, when this run hosts it (a rehearsal). */
  delivered?: { rule: string; at: string; detail: string }[];
  index<T = Record<string, unknown>>(
    caller: Caller,
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<Answer<T>>;
};

function build(
  homeUrl: string,
  callers: Record<Role, Caller>,
  extra: Partial<StagingWorld>,
): StagingWorld {
  return {
    homeUrl,
    ...extra,
    caller: (role) => callers[role],
    async index(caller, query, variables = {}) {
      const { body } = await postGraphql<never>(
        `${homeUrl}/graphql/issueyard`,
        query,
        variables,
        { token: await caller.token() },
      );
      return { data: body.data ?? null, errors: body.errors ?? [] };
    },
  };
}

function tokenCaller(role: Role): Caller {
  const name = `ISSUEYARD_STAGING_TOKEN_${role.toUpperCase()}`;
  return {
    role,
    token() {
      const token = process.env[name];
      return token
        ? Promise.resolve(token)
        : Promise.reject(
            new Error(
              `${name} is not set: a bearer token of the ${role} address`,
            ),
          );
    },
  };
}

let world: Promise<StagingWorld> | undefined;

/** Built once per process. */
export function stagingWorld(): Promise<StagingWorld> {
  world ??= (async () => {
    if (!rehearsal) {
      return build(
        stagingUrl,
        {
          operator: tokenCaller("operator"),
          allowed: tokenCaller("allowed"),
          other: tokenCaller("other"),
        },
        {},
      );
    }
    const stack = await import("./rehearsal/stack.ts");
    const started = await stack.startRehearsal();
    const asCaller = (role: Role): Caller => ({
      role,
      token: () => started.identities[role].bearerToken(),
      signer: started.identities[role],
    });
    return build(
      started.homeUrl,
      {
        operator: asCaller("operator"),
        allowed: asCaller("allowed"),
        other: asCaller("other"),
      },
      {
        renown: started.renown,
        botKey: started.botKey,
        delivered: started.delivered,
        signInNewBot: async () => ({
          appKey: await stack.signInBot("staging-bot", true),
          address: started.renown.account("staging-bot"),
        }),
      },
    );
  })();
  return world;
}

/** A workspace and a project on the deployment, owned by the allowed caller. */
export async function hostedWorkspace(
  world: StagingWorld,
  slug: string,
  key: string,
): Promise<Hosted> {
  const owner = world.caller("allowed");
  expect(
    (await world.index(owner, "mutation { createAccount { address } }")).errors,
  ).toEqual([]);
  const created = await world.index<{
    createWorkspace: { workspaceId: string; driveId: string };
  }>(
    owner,
    "mutation ($slug: String!) { createWorkspace(input: { name: $slug, slug: $slug }) { workspaceId driveId } }",
    { slug },
  );
  expect(created.errors).toEqual([]);
  const { workspaceId, driveId } = created.data!.createWorkspace;
  const project = await world.index<{ createProject: { projectId: string } }>(
    owner,
    "mutation ($workspaceId: PHID!, $key: String!) { createProject(input: { workspaceId: $workspaceId, key: $key, name: $key }) { projectId } }",
    { workspaceId, key },
  );
  expect(project.errors).toEqual([]);
  return {
    workspaceId,
    driveId,
    projectId: project.data!.createProject.projectId,
  };
}
