import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { DEFAULT_RENOWN_URL } from "@renown/sdk/node";
import { ph } from "document-model";
import { GraphQLError } from "graphql";
import path from "node:path";
import { installDir } from "./bootstrap-claim.js";
import {
  CredentialKeep,
  lookupCredentials,
  renownUpstream,
} from "./kept-credentials.js";

const RenownCredentialsInput = ph.input("RenownCredentialsInput", {
  fields: {
    driveId: ph.String({ required: true }),
    ethAddress: ph.String({ required: true }),
    did: ph.String(),
    includeRevoked: ph.Boolean(),
  },
});

const RenownUsersInput = ph.input("RenownUsersInput", {
  fields: {
    driveId: ph.String(),
    ethAddresses: ph.list(ph.String({ required: true })),
  },
});

const RenownUser = ph.object("RenownUser", {
  fields: {
    documentId: ph.String({ required: true }),
    username: ph.String(),
    ethAddress: ph.String({ required: true }),
    userImage: ph.String(),
    createdAt: ph.String(),
    updatedAt: ph.String(),
  },
});

const MAX_PROFILES_PER_QUERY = 10;

type Profile = {
  documentId: string;
  username: string | null;
  ethAddress: string;
  userImage: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

/**
 * Renown's profile of `address`, from the URL this Switchboard was given
 * (`TICKET_LANDIA_RENOWN_URL`). Null when that URL is unset, Renown has no
 * profile, or Renown can't be reached.
 */
export async function lookupRenownProfile(address: string): Promise<{
  username: string | null;
  userImage: string | null;
} | null> {
  const renownUrl = process.env.TICKET_LANDIA_RENOWN_URL;
  if (!renownUrl) return null;
  const profile = await fetchProfile(renownUrl, address);
  if (!profile) return null;
  return {
    username: profile.username?.trim() || null,
    userImage: profile.userImage,
  };
}

/** Renown's profile of `address` from `/api/profile`, as the SDK's own fetcher asks; null when it has none or can't be reached. */
async function fetchProfile(
  renownUrl: string,
  address: string,
): Promise<Profile | null> {
  try {
    const response = await fetch(new URL("/api/profile", renownUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ethAddress: address }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return null;
    const { profile } = (await response.json()) as {
      profile?: Partial<Profile> | null;
    };
    if (!profile?.documentId) return null;
    return {
      documentId: profile.documentId,
      username: profile.username ?? null,
      ethAddress: profile.ethAddress ?? address,
      userImage: profile.userImage ?? null,
      createdAt: profile.createdAt ?? null,
      updatedAt: profile.updatedAt ?? null,
    };
  } catch {
    return null;
  }
}

/** The credentials the desktop Switchboard keeps, in its install folder. */
export function desktopCredentialKeep(env = process.env): CredentialKeep {
  return new CredentialKeep(
    path.join(installDir(env), "kept-credentials.json"),
  );
}

const strings = () =>
  ph.list(ph.String({ required: true }), { required: true });

const RenownCredential = ph.object("RenownCredential", {
  fields: {
    documentId: ph.String({ required: true }),
    credentialId: ph.String({ required: true }),
    context: strings(),
    type: strings(),
    issuerId: ph.String({ required: true }),
    issuerEthereumAddress: ph.String({ required: true }),
    issuanceDate: ph.String({ required: true }),
    expirationDate: ph.String(),
    credentialSubjectId: ph.String(),
    credentialSubjectApp: ph.String({ required: true }),
    credentialStatusId: ph.String(),
    credentialStatusType: ph.String(),
    credentialSchemaId: ph.String({ required: true }),
    credentialSchemaType: ph.String({ required: true }),
    proofVerificationMethod: ph.String({ required: true }),
    proofEthereumAddress: ph.String({ required: true }),
    proofCreated: ph.String({ required: true }),
    proofPurpose: ph.String({ required: true }),
    proofType: ph.String({ required: true }),
    proofValue: ph.String({ required: true }),
    proofEip712Domain: ph.String({ required: true }),
    proofEip712PrimaryType: ph.String({ required: true }),
    revoked: ph.Boolean(),
  },
});

type ReadModelDeps = Parameters<typeof lookupCredentials>[1] & {
  renownUrl: string;
};

/**
 * The desktop Switchboard's Renown read model (spec 04 "Offline and
 * credential expiry"). The desktop host sets `auth.renown.source` to
 * `self`, so the Switchboard's trust policy and its bearer-token check both
 * read credentials through this subgraph, in process, and it points
 * Connect's `renown.switchboardUrl` here, so Connect's trust policy and
 * Renown client read them over HTTP, without a token. Each credential query
 * asks Renown first and keeps what it verified; when Renown gives no answer,
 * the kept credentials answer, so a restart without a network still accepts
 * the signers this install verified online, the bot's host key among them.
 * Profiles pass through to Renown. Off a desktop it refuses every query.
 */
export class RenownReadModelSubgraph extends Subgraph {
  static override readonly subgraphName = "renown-read-model";

  static override getSchema(
    schema: SchemaBuilder<RenownReadModelSubgraph>,
  ): readonly SubgraphSchemaEntry<RenownReadModelSubgraph>[] {
    return [
      schema.query("renownCredentials", {
        args: { input: ph.ref(RenownCredentialsInput, { required: true }) },
        type: ph.list(ph.ref(RenownCredential, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, subgraph }) => {
          const { input } = args;
          if (!input.did) return [];
          const { rows, from } = await lookupCredentials(
            { ...input, did: input.did },
            subgraph.deps(),
          );
          if (from === "kept") {
            console.warn(
              JSON.stringify({
                ts: new Date().toISOString(),
                level: "warn",
                component: "renown-read-model",
                event: "renown_unreachable_kept_credentials",
                address: input.ethAddress.toLowerCase(),
                kept: rows.length,
              }),
            );
          }
          return rows;
        },
      }),
      schema.query("renownUsers", {
        args: { input: ph.ref(RenownUsersInput, { required: true }) },
        type: ph.list(ph.ref(RenownUser, { required: true }), {
          required: true,
        }),
        resolve: async ({ args, subgraph }) => {
          const { renownUrl } = subgraph.deps();
          // The path takes callers without a token; Connect asks for one.
          const addresses = (args.input.ethAddresses ?? []).slice(
            0,
            MAX_PROFILES_PER_QUERY,
          );
          const profiles = await Promise.all(
            addresses.map((address) => fetchProfile(renownUrl, address)),
          );
          return profiles.filter((profile) => profile !== null);
        },
      }),
    ];
  }

  #deps: ReadModelDeps | undefined;

  deps(): ReadModelDeps {
    if (process.env.TICKET_LANDIA_DESKTOP !== "1") {
      throw new GraphQLError(
        "The Renown read model serves the desktop Switchboard only.",
        { extensions: { code: "NOT_A_DESKTOP" } },
      );
    }
    const renownUrl =
      process.env.TICKET_LANDIA_RENOWN_URL || DEFAULT_RENOWN_URL;
    this.#deps ??= {
      renownUrl,
      upstream: renownUpstream(renownUrl),
      keep: desktopCredentialKeep(),
      now: () => new Date(),
    };
    return this.#deps;
  }
}
