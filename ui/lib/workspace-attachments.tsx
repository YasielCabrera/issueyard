import { ownerToken } from "./owner-authorization.js";
import {
  getPHStore,
  useAttachmentPreview as useConnectPreview,
  useAttachments as useConnectAttachments,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { scopedAttachments } from "./attachment-client.js";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { localSwitchboardOrigin } from "./first-run.js";
import { useServiceOrigin } from "./use-index-api.js";
import { useOptionalWorkspace } from "./workspace-context.js";

type Client = NonNullable<ReturnType<typeof useConnectAttachments>>;
const ClientContext = createContext<Client | null | undefined>(undefined);

export function WorkspaceAttachments({ children }: { children: ReactNode }) {
  const local = localSwitchboardOrigin(useDefaultDrivesUrl());
  const origin = useServiceOrigin("owner");
  const workspace = useOptionalWorkspace();
  const address = workspace?.me;
  const driveId = workspace?.driveId;
  const client = useMemo(() => {
    if (!address || !origin || !driveId) return null;
    const provide = ownerToken(local ?? origin);
    return scopedAttachments(origin, local, driveId, async () => {
      if (getPHStore()?.renown?.user?.address.toLowerCase() !== address)
        throw new Error("The attachment account changed.");
      const jwt = await provide();
      if (!jwt) throw new Error("Sign in again before attaching files.");
      return jwt;
    });
  }, [local, origin, address, driveId]);
  return (
    <ClientContext.Provider value={client}>{children}</ClientContext.Provider>
  );
}

export function useAttachments() {
  const selected = useContext(ClientContext);
  const connect = useConnectAttachments();
  return selected === undefined ? connect : (selected ?? undefined);
}

export function useAttachmentPreview(
  input: Parameters<typeof useConnectPreview>[0],
) {
  const selected = useContext(ClientContext);
  const connect = useConnectPreview({
    ...input,
    ref: selected === undefined ? input.ref : null,
  });
  const { documentId, ref } = input;
  const [preview, setPreview] = useState<{
    client: Client;
    documentId: string;
    ref: string;
    url?: string;
  }>();
  useEffect(() => {
    if (!selected || !ref) return;
    const controller = new AbortController();
    let revoke: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function fetchUrl(
      client: Client,
      file: NonNullable<typeof ref>,
      retries: number,
    ) {
      try {
        const result = await client.downloadObjectUrl({
          documentId,
          ref: file,
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          result.revoke();
          return;
        }
        revoke = result.revoke;
        setPreview({ client, documentId, ref: file, url: result.url });
      } catch {
        if (controller.signal.aborted) return;
        if (retries)
          timer = setTimeout(
            () => void fetchUrl(client, file, retries - 1),
            3000,
          );
        else setPreview({ client, documentId, ref: file });
      }
    }
    void fetchUrl(selected, ref, 3);
    return () => {
      controller.abort();
      clearTimeout(timer);
      revoke?.();
    };
  }, [selected, documentId, ref]);
  if (selected === undefined) return connect;
  const same =
    preview &&
    preview.client === selected &&
    preview.documentId === documentId &&
    preview.ref === ref;
  return {
    url: same ? preview.url : undefined,
    loading: !!selected && !!ref && !same,
  };
}
