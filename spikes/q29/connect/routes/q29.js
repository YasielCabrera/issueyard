// Exposes Connect's own drive functions to the spike script: attach a drive
// a Switchboard serves with addRemoteDrive, and create a document in it with
// addDocument, both at runtime, after Connect has booted. Plain JS without
// JSX, because the route tree imports routes by their `.js` name.
import {
  addDocument,
  getPHStore,
  addRemoteDrive,
  getFullReactorClient,
} from "@powerhousedao/reactor-browser";
import { createFileRoute } from "@tanstack/react-router";
import { createElement as h, useEffect, useState } from "react";

export const Route = createFileRoute("/q29")({ component: Q29 });

const describeError = (error) => {
  const parts = [];
  for (let e = error; e; e = e.cause) {
    parts.push(`${e.name}: ${e.message}`);
  }
  return parts.join(" <- ");
};

window.__q29 = {
  async attach(url) {
    try {
      const id = await addRemoteDrive(url, undefined, {
        awaitInitialSync: true,
        initialSyncTimeoutMs: 60_000,
      });
      const drive = await getFullReactorClient().read.get(id);
      return { ok: true, id, documentType: drive.header.documentType };
    } catch (error) {
      return { ok: false, error: describeError(error) };
    }
  },
  async addDocument(driveId, name, documentType) {
    try {
      const node = await addDocument(driveId, name, documentType);
      return { ok: true, node };
    } catch (error) {
      return { ok: false, error: describeError(error) };
    }
  },
  async sync(documentIds) {
    try {
      const sync =
        getPHStore()?.reactorClientModule?.reactorModule?.syncModule
          ?.syncManager;
      const remotes = [];
      for (const remote of sync.list()) {
        const page = await sync.listDeadLetters(
          remote.meta.name,
          undefined,
          50,
        );
        remotes.push({
          name: remote.meta.name,
          collection: remote.meta.collectionId.key,
          outbox: remote.channel.outbox.items.length,
          inbox: remote.channel.inbox.items.length,
          deadLetters: page.results.map((l) => ({
            documentId: l.documentId,
            errorType: String(l.errorType),
            errorMessage: String(l.errorMessage).slice(0, 400),
          })),
        });
      }
      const client = getFullReactorClient();
      const signer = client?.signer ?? null;
      return {
        ok: true,
        status: Object.fromEntries(
          documentIds.map((id) => [id, sync.getSyncStatus(id) ?? null]),
        ),
        remotes,
        user: getPHStore()?.user?.address ?? null,
        signer: signer ? Object.keys(signer) : null,
      };
    } catch (error) {
      return { ok: false, error: describeError(error) };
    }
  },
  async nodes(driveId) {
    try {
      const page = await getFullReactorClient().read.drives.listNodes(driveId);
      return { ok: true, nodes: page.results.map((n) => n.id) };
    } catch (error) {
      return { ok: false, error: describeError(error) };
    }
  },
};

function Q29() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => {
      if (getFullReactorClient()) {
        setReady(true);
      }
    }, 250);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return h("main", { id: "q29", "data-ready": String(ready) }, "q29");
}
