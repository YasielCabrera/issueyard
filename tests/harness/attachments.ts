import { createHash } from "node:crypto";
import type { TestIdentity } from "./renown/index.js";

/** What a reservation declares; `sizeBytes` is the bytes' own unless given. */
type Declared = {
  mimeType: string;
  fileName: string;
  sizeBytes?: number;
  documentId?: string;
};

const bearer = async (caller: TestIdentity) => ({
  authorization: `Bearer ${await caller.bearerToken()}`,
});

export const hashOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

export const reserve = async (
  url: string,
  caller: TestIdentity,
  bytes: Uint8Array,
  file: Declared,
) =>
  fetch(`${url}/attachments/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await bearer(caller)) },
    body: JSON.stringify({
      clientHash: hashOf(bytes),
      sizeBytes: bytes.length,
      ...file,
    }),
  });

export const upload = async (
  url: string,
  caller: TestIdentity,
  reservationId: string,
  bytes: Uint8Array,
) =>
  fetch(`${url}/attachments/reservations/${reservationId}`, {
    method: "PUT",
    headers: {
      "content-type": "application/octet-stream",
      ...(await bearer(caller)),
    },
    body: bytes as Uint8Array<ArrayBuffer>,
  });

/** Reserves and uploads, and throws when either is refused. */
export async function uploadBytes(
  url: string,
  caller: TestIdentity,
  bytes: Uint8Array,
  file: Declared,
): Promise<void> {
  const reserved = await reserve(url, caller, bytes, file);
  if (!reserved.ok) throw new Error(`reservation: HTTP ${reserved.status}`);
  const { reservationId } = (await reserved.json()) as {
    reservationId: string;
  };
  const uploaded = await upload(url, caller, reservationId, bytes);
  if (!uploaded.ok) throw new Error(`upload: HTTP ${uploaded.status}`);
}

export const download = async (
  url: string,
  caller: TestIdentity,
  bytes: Uint8Array,
  documentId: string,
) =>
  fetch(`${url}/attachments/${hashOf(bytes)}?documentId=${documentId}`, {
    headers: await bearer(caller),
  });
