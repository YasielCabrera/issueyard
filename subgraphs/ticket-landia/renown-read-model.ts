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

/**
 * The desktop Switchboard's Renown read model (spec 04 "Offline and
 * credential expiry"). The desktop host sets `auth.renown.source` to
 * `self`, so the Switchboard's trust policy and its bearer-token check both
 * read credentials through this subgraph, in process. Each query asks Renown
 * first and keeps what it verified; when Renown gives no answer, the kept
 * credentials answer, so a restart without a network still accepts the
 * signers this install verified online. Off a desktop it refuses every
 * query.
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
    ];
  }

  #deps: Parameters<typeof lookupCredentials>[1] | undefined;

  deps(): Parameters<typeof lookupCredentials>[1] {
    if (process.env.TICKET_LANDIA_DESKTOP !== "1") {
      throw new GraphQLError(
        "The Renown read model serves the desktop Switchboard only.",
        { extensions: { code: "NOT_A_DESKTOP" } },
      );
    }
    this.#deps ??= {
      upstream: renownUpstream(
        process.env.TICKET_LANDIA_RENOWN_URL || DEFAULT_RENOWN_URL,
      ),
      keep: new CredentialKeep(
        path.join(installDir(), "kept-credentials.json"),
      ),
      now: () => new Date(),
    };
    return this.#deps;
  }
}
