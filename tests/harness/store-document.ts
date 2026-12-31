import type { IReactorClient } from "@powerhousedao/reactor";
import type { Action, PHAuthState } from "document-model";

/** Stores a document born with `policy` in the drive, runs `actions` on it and returns its id. */
export async function storeDocument(
  client: IReactorClient,
  driveId: string,
  type: string,
  policy: PHAuthState,
  actions: Action[],
  version?: number,
): Promise<string> {
  const document = await client.read.newDocument(type, {
    ...(version && { documentModelVersion: version }),
    initialState: { auth: policy },
  });
  (document.state as { auth?: unknown }).auth = policy;
  const added = await client.write.drives.addFile(driveId, document);
  await added.readable;
  const written = await client.write.execute(added.documentId, "main", actions);
  await written.readable;
  return added.documentId;
}
