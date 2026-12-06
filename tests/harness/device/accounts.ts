import type { IReactorClient } from "@powerhousedao/reactor";
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import { accountPolicy } from "../../../document-models/account/policy.js";
import { AccountV1 } from "../../../document-models/index.js";
import type { Tracker } from "../tracker/index.js";

/**
 * An account document born as v1, as one that existed before Account v2
 * shipped, placed in `driveId`. Returns its id.
 */
export async function addV1Account(
  owner: Tracker,
  driveId: string,
  address: string,
): Promise<string> {
  const client = owner.switchboard.client;
  const policy = accountPolicy(address, owner.switchboard.identity.address!);
  const document = await client.read.newDocument("ticket-landia/account", {
    documentModelVersion: 1,
    initialState: { auth: policy },
  });
  (document.state as { auth?: unknown }).auth = policy;
  const added = await client.write.drives.addFile(driveId, document);
  await added.readable;
  const init = await client.write.execute(added.documentId, "main", [
    AccountV1.actions.initAccount({
      address,
      homeUrl: owner.switchboard.url,
      at: new Date().toISOString(),
    }),
  ]);
  await init.readable;
  return added.documentId;
}

/** The model version a stored document is at. */
export async function versionOf(
  client: IReactorClient,
  documentId: string,
): Promise<number> {
  const document = await client.read.get(documentId);
  return (document.state as unknown as { document: { version: number } })
    .document.version;
}

/**
 * The home drive and v1 account document of an address, as an account that
 * existed before Account v2 has them (`createAccount` now creates v2).
 */
export async function addV1Home(
  owner: Tracker,
  address: string,
): Promise<{ driveId: string; documentId: string }> {
  const client = owner.switchboard.client;
  const bot = owner.switchboard.identity.address!;
  const permissions = (
    owner.switchboard.handle as unknown as {
      api: { documentPermissionService: DocumentPermissionService };
    }
  ).api.documentPermissionService;
  const policy = accountPolicy(address, bot);
  const drive = await client.read.newDocument("powerhouse/reactor-drive", {
    name: "Account",
    initialState: { auth: policy },
  });
  (drive.state as { auth?: unknown }).auth = policy;
  drive.header.slug = `account-${address.slice(2, 10)}`;
  await permissions.setDocumentProtection(drive.header.id, true);
  await (
    await client.write.create(drive)
  ).readable;
  const documentId = await addV1Account(owner, drive.header.id, address);
  await permissions.grantPermission(drive.header.id, address, "WRITE", bot);
  return { driveId: drive.header.id, documentId };
}
