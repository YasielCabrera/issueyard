// Powerhouse attachments use immutable, content-addressed objects. A restore
// fills missing objects and verifies them. It never overwrites newer uploads.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, stat, link, unlink, chown } from "node:fs/promises";
import { join, dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  parseAttachmentStorageConfig,
  deriveS3AttachmentKey,
} from "@powerhousedao/reactor-attachments";

type Entry = {
  hash: string;
  size: number;
  revision: string;
  versionId?: string;
  contentType?: string;
};
type Inventory = { storage: "filesystem" | "s3"; entries: Entry[] };

export async function digest(source: AsyncIterable<Uint8Array>) {
  const hash = createHash("sha256");
  await pipeline(
    source,
    new Writable({
      write(chunk: Uint8Array, _encoding, done) {
        hash.update(chunk);
        done();
      },
    }),
  );
  return hash.digest("hex");
}

export const checksum = (file: string) => digest(createReadStream(file));

function relative(hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash))
    throw new Error("Invalid attachment digest");
  return join(hash.slice(0, 2), hash.slice(2, 4), hash);
}
function assertHash(hash: string, actual: string) {
  if (actual !== hash)
    throw new Error("Attachment verification failed for " + hash);
}
export function attachments(data: string) {
  const config = parseAttachmentStorageConfig(process.env);
  const s3 = config.kind === "s3" ? config.s3 : undefined;
  const client =
    s3 &&
    new S3Client({
      endpoint: s3.endpoint,
      region: s3.region,
      forcePathStyle: s3.forcePathStyle,
      credentials: {
        accessKeyId: s3.accessKeyId,
        secretAccessKey: s3.secretAccessKey,
      },
    });
  const target = (hash: string) => ({
    Bucket: s3!.bucket,
    Key: deriveS3AttachmentKey(hash, s3!.prefix),
  });
  const directory = join(data, ".ph", "attachments");
  const uploads = join(directory, ".tmp");

  async function inventory(): Promise<Inventory> {
    const entries: Entry[] = [];
    if (client) {
      let token: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: s3.bucket,
            Prefix: s3.prefix + "/",
            ContinuationToken: token,
          }),
        );
        const objects = page.Contents ?? [];
        for (let i = 0; i < objects.length; i += 16)
          entries.push(
            ...(await Promise.all(
              objects.slice(i, i + 16).map(async (object) => {
                const hash = object.Key?.split("/").pop();
                if (
                  !hash ||
                  target(hash).Key !== object.Key ||
                  object.Size == null ||
                  !object.ETag
                )
                  throw new Error(
                    "Unexpected attachment or incomplete S3 listing",
                  );
                const head = await client.send(
                  new HeadObjectCommand({
                    ...target(hash),
                    IfMatch: object.ETag,
                  }),
                );
                if (
                  head.ContentLength !== object.Size ||
                  head.ETag !== object.ETag
                )
                  throw new Error("Object changed during backup");
                return {
                  hash,
                  size: object.Size,
                  revision: object.ETag,
                  versionId: head.VersionId,
                  contentType: head.ContentType,
                };
              }),
            )),
          );
        token = page.NextContinuationToken;
        if (page.IsTruncated && !token)
          throw new Error("Incomplete S3 listing");
      } while (token);
    } else {
      // An empty installation may have no attachment directory yet.
      const files = await readdir(directory, {
        recursive: true,
        withFileTypes: true,
      }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" && error.path === directory) return [];
        throw error;
      });
      for (const file of files) {
        if (file.isDirectory()) continue;
        const path = join(file.parentPath, file.name);
        // An upload in progress, or one that a stopped server never finished.
        if (file.name.endsWith(".tmp") || file.parentPath === uploads) continue;
        if (!file.isFile() || path !== join(directory, relative(file.name)))
          throw new Error("Unfinished or unexpected file in attachment store");
        const info = await stat(path);
        entries.push({
          hash: file.name,
          size: info.size,
          revision: String(info.mtimeMs),
        });
      }
    }
    return {
      storage: config.kind,
      entries: entries.sort((a, b) => a.hash.localeCompare(b.hash)),
    };
  }

  async function get(entry: Entry, original: boolean) {
    if (!client) return createReadStream(join(directory, relative(entry.hash)));
    const object = await client.send(
      new GetObjectCommand({
        ...target(entry.hash),
        ...(original
          ? { VersionId: entry.versionId, IfMatch: entry.revision }
          : {}),
      }),
    );
    if (
      !object.Body ||
      object.ContentLength !== entry.size ||
      (original && entry.versionId !== object.VersionId)
    )
      throw new Error("Could not retrieve the expected attachment version");
    return object.Body as AsyncIterable<Uint8Array>;
  }
  /** Leaves exactly the snapshot's objects in `dir`, each one verified. An
   * object already there is kept. One that the `earlier` backup holds is
   * linked, so it takes neither a download nor more disk. */
  async function copy(dir: string, snapshot: Inventory, earlier?: string) {
    const folder = join(dir, "attachments");
    await mkdir(folder, { recursive: true });
    const extra = new Set(await readdir(folder));
    for (const entry of snapshot.entries) {
      if (extra.delete(entry.hash)) continue;
      const dest = join(folder, entry.hash);
      const saved = earlier && join(earlier, "attachments", entry.hash);
      if (
        saved &&
        (await checksum(saved).catch(() => undefined)) === entry.hash &&
        (await link(saved, dest).then(
          () => true,
          () => false,
        ))
      )
        continue;
      await pipeline(
        await get(entry, true),
        createWriteStream(dest, { flags: "wx" }),
      );
      assertHash(entry.hash, await checksum(dest));
    }
    for (const name of extra) await unlink(join(folder, name));
  }
  async function verify(
    dir: string,
    snapshot: Inventory,
    required: Map<string, number>,
  ) {
    if (snapshot.storage !== config.kind)
      throw new Error("Select the original storage type before restoring");
    const seen = new Set<string>();
    for (const { hash, size } of snapshot.entries) {
      relative(hash);
      if (seen.has(hash)) throw new Error("Duplicate attachment in backup");
      const path = join(dir, "attachments", hash);
      if (
        (await stat(path)).size !== size ||
        (required.has(hash) && required.get(hash) !== size)
      )
        throw new Error("Attachment size mismatch");
      assertHash(hash, await checksum(path));
      seen.add(hash);
    }
    for (const hash of required.keys())
      if (!seen.has(hash))
        throw new Error("Missing attachment bytes for " + hash);
  }
  async function restore(dir: string, snapshot: Inventory) {
    const existing = new Set(
      (await inventory()).entries.map((entry) => entry.hash),
    );
    for (const entry of snapshot.entries) {
      const { hash } = entry;
      if (!existing.has(hash)) {
        const source = join(dir, "attachments", hash);
        if (client) {
          await client.send(
            new PutObjectCommand({
              ...target(hash),
              IfNoneMatch: "*",
              ContentType: entry.contentType,
              ContentLength: entry.size,
              ChecksumSHA256: Buffer.from(hash, "hex").toString("base64"),
              Body: createReadStream(source),
            }),
          );
        } else {
          const dest = join(directory, relative(hash));
          const tmp = join(data, ".ph", "incoming-" + crypto.randomUUID());
          for (const folder of [
            directory,
            dirname(dirname(dest)),
            dirname(dest),
          ]) {
            const created = await mkdir(folder, {
              recursive: true,
              mode: 0o750,
            });
            if (created && process.getuid?.() === 0)
              await chown(folder, 1000, 1000);
          }
          try {
            await pipeline(
              createReadStream(source),
              createWriteStream(tmp, { flags: "wx" }),
            );
            assertHash(hash, await checksum(tmp));
            if (process.getuid?.() === 0) await chown(tmp, 1000, 1000);
            await link(tmp, dest);
          } finally {
            await unlink(tmp).catch(() => {});
          }
        }
      }
      assertHash(hash, await digest(await get(entry, false)));
    }
  }
  return { inventory, copy, verify, restore, close: () => client?.destroy() };
}
