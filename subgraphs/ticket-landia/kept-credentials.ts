import {
  CREDENTIAL_TYPES,
  DEFAULT_RENOWN_CHAIN_ID,
  type PowerhouseVerifiableCredential,
  verifyDelegationProof,
} from "@renown/sdk/node";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

/**
 * One credential as the `renownCredentials` query of a Renown read model
 * returns it. `@renown/sdk`'s `SwitchboardClient` sends that query and
 * rebuilds the credential from these fields, so the names are its.
 */
export type CredentialRow = {
  documentId: string;
  credentialId: string;
  context: string[];
  type: string[];
  issuerId: string;
  issuerEthereumAddress: string;
  issuanceDate: string;
  expirationDate: string | null;
  credentialSubjectId: string | null;
  credentialSubjectApp: string;
  credentialStatusId: string | null;
  credentialStatusType: string | null;
  credentialSchemaId: string;
  credentialSchemaType: string;
  proofVerificationMethod: string;
  proofEthereumAddress: string;
  proofCreated: string;
  proofPurpose: string;
  proofType: string;
  proofValue: string;
  proofEip712Domain: string;
  proofEip712PrimaryType: string;
  revoked: boolean | null;
};

/** The `input` of `renownCredentials`. */
export type CredentialsInput = {
  driveId: string;
  ethAddress: string;
  did: string;
  includeRevoked?: boolean | null;
};

/** What Renown answered for one address and app key. */
export type UpstreamAnswer =
  | { kind: "answer"; rows: CredentialRow[] }
  | { kind: "unreachable"; reason: string };

export type Upstream = (query: {
  address: string;
  appDid: string;
}) => Promise<UpstreamAnswer>;

type KeptEntry = { rows: CredentialRow[]; checkedAt: string };

/**
 * The credentials this Switchboard verified while Renown answered, in one
 * file readable by its owner only. Keyed by address and app key, so a kept
 * credential stands only for the key it was issued to.
 */
export class CredentialKeep {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  #read(): Partial<Record<string, KeptEntry>> {
    if (!existsSync(this.#file)) {
      return {};
    }
    return JSON.parse(readFileSync(this.#file, "utf8")) as Partial<
      Record<string, KeptEntry>
    >;
  }

  #write(entries: Partial<Record<string, KeptEntry>>): void {
    mkdirSync(path.dirname(this.#file), { recursive: true, mode: 0o700 });
    const temporary = `${this.#file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(entries, null, 2)}\n`, {
      mode: 0o600,
    });
    chmodSync(temporary, 0o600);
    renameSync(temporary, this.#file);
  }

  get(address: string, appDid: string): CredentialRow[] {
    return this.#read()[keyOf(address, appDid)]?.rows ?? [];
  }

  set(address: string, appDid: string, rows: CredentialRow[], now: Date) {
    const entries = this.#read();
    entries[keyOf(address, appDid)] = { rows, checkedAt: now.toISOString() };
    this.#write(entries);
  }

  delete(address: string, appDid: string): void {
    const entries = this.#read();
    if (!(keyOf(address, appDid) in entries)) {
      return;
    }
    delete entries[keyOf(address, appDid)];
    this.#write(entries);
  }
}

function keyOf(address: string, appDid: string) {
  return `${address.toLowerCase()}|${appDid}`;
}

/** The credential a row describes, as `SwitchboardClient` rebuilds it. */
export function credentialOf(
  row: CredentialRow,
): PowerhouseVerifiableCredential {
  return {
    "@context": row.context,
    type: row.type,
    id: row.credentialId,
    issuer: { id: row.issuerId, ethereumAddress: row.issuerEthereumAddress },
    credentialSubject: {
      id: row.credentialSubjectId ?? "",
      app: row.credentialSubjectApp,
    },
    credentialSchema: {
      id: row.credentialSchemaId,
      type: row.credentialSchemaType,
    },
    ...(row.credentialStatusId
      ? {
          credentialStatus: {
            id: row.credentialStatusId,
            type: row.credentialStatusType ?? "",
          },
        }
      : {}),
    issuanceDate: row.issuanceDate,
    expirationDate: row.expirationDate ?? "",
    proof: {
      type: row.proofType,
      created: row.proofCreated,
      verificationMethod: row.proofVerificationMethod,
      proofPurpose: row.proofPurpose,
      proofValue: row.proofValue,
      ethereumAddress: row.proofEthereumAddress,
      eip712: {
        domain: JSON.parse(row.proofEip712Domain) as {
          version: string;
          chainId: number;
        },
        types: CREDENTIAL_TYPES,
        primaryType: "VerifiableCredential",
      },
    },
  } as PowerhouseVerifiableCredential;
}

/** Renown's REST answer may carry no EIP-712 domain; the SDK adds this one too. */
function eip712DomainOf(
  proof: { eip712?: { domain: unknown } },
  chainId: number,
) {
  return proof.eip712?.domain ?? { version: "1", chainId };
}

/** The row for a credential Renown's REST lookup returned. */
export function rowOf(
  credential: PowerhouseVerifiableCredential,
  chainId: number,
): CredentialRow {
  const { proof } = credential;
  return {
    documentId: "",
    credentialId: credential.id,
    context: credential["@context"],
    type: credential.type,
    issuerId: credential.issuer.id,
    issuerEthereumAddress: credential.issuer.ethereumAddress,
    issuanceDate: credential.issuanceDate,
    expirationDate: credential.expirationDate || null,
    credentialSubjectId: credential.credentialSubject.id || null,
    credentialSubjectApp: credential.credentialSubject.app,
    credentialStatusId: credential.credentialStatus?.id ?? null,
    credentialStatusType: credential.credentialStatus?.type ?? null,
    credentialSchemaId: credential.credentialSchema.id,
    credentialSchemaType: credential.credentialSchema.type,
    proofVerificationMethod: proof.verificationMethod,
    proofEthereumAddress: proof.ethereumAddress,
    proofCreated: proof.created,
    proofPurpose: proof.proofPurpose,
    proofType: proof.type,
    proofValue: proof.proofValue,
    proofEip712Domain: JSON.stringify(eip712DomainOf(proof, chainId)),
    proofEip712PrimaryType: "VerifiableCredential",
    revoked: false,
  };
}

/**
 * Whether a row may stand for `address` and `appDid` while Renown is away:
 * not revoked, issued by that address to that key, and its EIP-712 proof
 * signed by that address. The date is not checked here; see 04 "Offline and
 * credential expiry".
 */
export async function isKeepable(
  row: CredentialRow,
  address: string,
  appDid: string,
): Promise<boolean> {
  if (row.revoked) {
    return false;
  }
  const expected = address.toLowerCase();
  const parts = row.issuerId.split(":");
  if (parts.length !== 5) {
    return false;
  }
  const [scheme, method, , chainId, issuer] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (
    scheme !== "did" ||
    method !== "pkh" ||
    issuer.toLowerCase() !== expected ||
    row.issuerEthereumAddress.toLowerCase() !== expected ||
    row.credentialSubjectId !== appDid
  ) {
    return false;
  }
  try {
    return await verifyDelegationProof(credentialOf(row), Number(chainId));
  } catch {
    return false;
  }
}

/**
 * The answer to one `renownCredentials` query. Renown's answer decides when
 * it gives one: its verified rows are kept, and an answer with none removes
 * what was kept. When Renown gives no answer, the kept rows stand.
 */
export async function lookupCredentials(
  input: CredentialsInput,
  deps: { upstream: Upstream; keep: CredentialKeep; now: () => Date },
): Promise<{ rows: CredentialRow[]; from: "renown" | "kept" }> {
  const address = input.ethAddress.toLowerCase();
  const appDid = input.did;
  const answer = await deps.upstream({ address, appDid });
  if (answer.kind === "unreachable") {
    return { rows: deps.keep.get(address, appDid), from: "kept" };
  }
  const keepable: CredentialRow[] = [];
  for (const row of answer.rows) {
    if (await isKeepable(row, address, appDid)) {
      keepable.push(row);
    }
  }
  if (keepable.length > 0) {
    deps.keep.set(address, appDid, keepable, deps.now());
  } else {
    deps.keep.delete(address, appDid);
  }
  // Never a revoked row, whatever `includeRevoked` asks: the SDK's trust
  // policy asks for them and accepts any row that binds the key.
  return { rows: answer.rows.filter((row) => !row.revoked), from: "renown" };
}

/**
 * Keeps a credential this Switchboard verified itself while Renown answered,
 * such as the host key's delegation when the owner approves it, so the
 * read model can answer for that key offline before anyone asked online.
 */
export async function keepVerified(
  keep: CredentialKeep,
  credential: PowerhouseVerifiableCredential,
  chainId: number,
  now: Date,
): Promise<boolean> {
  const address = credential.issuer.ethereumAddress.toLowerCase();
  const appDid = credential.credentialSubject.id;
  const row = rowOf(credential, chainId);
  if (!(await isKeepable(row, address, appDid))) {
    return false;
  }
  keep.set(address, appDid, [row], now);
  return true;
}

const CREDENTIAL_FIELDS = `documentId credentialId context type issuerId
  issuerEthereumAddress issuanceDate expirationDate credentialSubjectId
  credentialSubjectApp credentialStatusId credentialStatusType
  credentialSchemaId credentialSchemaType proofVerificationMethod
  proofEthereumAddress proofCreated proofPurpose proofType proofValue
  proofEip712Domain proofEip712PrimaryType revoked`;

const UPSTREAM_QUERY = `query RenownCredentials($input: RenownCredentialsInput!) {
  renownCredentials(input: $input) { ${CREDENTIAL_FIELDS} }
}`;

/** How long one question to Renown may take, the SDK's credential check timeout. */
const UPSTREAM_TIMEOUT_MS = 5000;

/**
 * Asks Renown at `renownUrl` the way the SDK's trust policy does: through the
 * Switchboard Renown names at `/api/switchboard`, else over REST. A REST
 * answer of 404 means "none"; a network error, a timeout or another status
 * means no answer.
 */
export function renownUpstream(
  renownUrl: string,
  chainId = Number(DEFAULT_RENOWN_CHAIN_ID),
): Upstream {
  // Renown's answer to `/api/switchboard`, kept once it gave one.
  let endpoint: { url: string | undefined } | undefined;
  const discover = async () => {
    if (endpoint) {
      return endpoint.url;
    }
    const response = await fetch(new URL("/api/switchboard", renownUrl), {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
    const body = response.ok
      ? ((await response.json().catch(() => ({}))) as { endpoint?: string })
      : {};
    endpoint = { url: body.endpoint || undefined };
    return endpoint.url;
  };
  return async ({ address, appDid }) => {
    try {
      const switchboard = await discover();
      if (switchboard) {
        const response = await fetch(switchboard, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            query: UPSTREAM_QUERY,
            variables: {
              input: {
                driveId: `renown-${address}`,
                ethAddress: address,
                did: appDid,
                includeRevoked: true,
              },
            },
          }),
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        const body = (await response.json().catch(() => undefined)) as
          | {
              data?: { renownCredentials?: CredentialRow[] };
              errors?: unknown[];
            }
          | undefined;
        const rows = body?.data?.renownCredentials;
        if (!response.ok || body?.errors?.length || !rows) {
          return { kind: "unreachable", reason: `status ${response.status}` };
        }
        return { kind: "answer", rows };
      }
      const url = new URL("/api/auth/credential", renownUrl);
      url.searchParams.set("address", address);
      url.searchParams.set("chainId", String(chainId));
      url.searchParams.set("connectId", appDid);
      url.searchParams.set("appId", appDid);
      const response = await fetch(url, {
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (response.status === 404) {
        return { kind: "answer", rows: [] };
      }
      if (!response.ok) {
        return { kind: "unreachable", reason: `status ${response.status}` };
      }
      const { credential } = (await response.json()) as {
        credential?: PowerhouseVerifiableCredential | null;
      };
      return {
        kind: "answer",
        rows: credential ? [rowOf(credential, chainId)] : [],
      };
    } catch (error) {
      return {
        kind: "unreachable",
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  };
}
