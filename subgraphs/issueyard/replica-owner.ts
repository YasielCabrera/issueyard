import {
  CLIENT_VERSION,
  compareVersions,
} from "../../packages/agent-client/src/version.js";

type Authority = {
  origin: string;
  driveId: string;
  expected?: string;
  localKey: string;
};
export type ReplicaAccess = {
  authorize: () => Promise<string>;
  signal: AbortSignal;
};

/**
 * The URL came from the local account's explicit choice or an existing
 * replica. Verify its public identity before sending the user's credential,
 * then bind the returned drive ID and advertised sync route to that origin.
 */
export async function verifyReplicaOwner(
  { origin, driveId, expected, localKey }: Authority,
  { authorize, signal }: ReplicaAccess,
  fetchFn = fetch,
) {
  signal.throwIfAborted();
  if (!driveId || /[./?#:\\]/.test(driveId))
    throw new Error("A valid signed-in drive is required.");
  const options = {
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  } as const;
  const answer = await fetchFn(origin + "/graphql/issueyard-public", {
    ...options,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      query: "{publicServerInfo{appKey trustedTeamMode minimumClientVersion}}",
    }),
  });
  if (!answer.ok) throw new Error("The replica owner is unavailable.");
  const body = (await answer.json()) as {
    data?: {
      publicServerInfo?: {
        appKey: string;
        trustedTeamMode: boolean;
        minimumClientVersion: string;
      };
    };
    errors?: unknown[];
  };
  const info = body.data?.publicServerInfo;
  if (
    !info?.appKey ||
    info.appKey === localKey ||
    (expected && expected !== info.appKey) ||
    info.trustedTeamMode !== false ||
    body.errors?.length
  )
    throw new Error(
      "Verify the owner’s Switchboard key and workspace permissions before syncing.",
    );
  if (compareVersions(CLIENT_VERSION, info.minimumClientVersion) < 0)
    throw new Error("Update Issueyard before reconnecting this drive.");
  options.signal.throwIfAborted();
  const authorization = await authorize();
  options.signal.throwIfAborted();
  if (!authorization) throw new Error("Sign in to reconnect to this drive.");
  const response = await fetchFn(origin + "/d/" + encodeURIComponent(driveId), {
    ...options,
    headers: { authorization },
  });
  if (!response.ok)
    throw new Error("This account cannot open the requested drive.");
  signal.throwIfAborted();
  const drive = (await response.json()) as {
    id?: string;
    graphqlEndpoint?: string;
  };
  if (drive.id !== driveId || drive.graphqlEndpoint !== origin + "/graphql/r")
    throw new Error("The owner returned a different drive or endpoint.");
  return info.appKey;
}
