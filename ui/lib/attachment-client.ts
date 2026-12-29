import {
  AttachmentService,
  RemoteAttachmentStore,
  RemoteAttachmentUploadFactory,
  RemoteReservationStore,
  createAttachmentClient,
  createXhrUploadTransport,
} from "@powerhousedao/reactor-attachments/client";

/** Keep presigned S3 targets intact. Only Switchboard requests carry a
 * drive selector, and only while going through the desktop's local proxy. */
export function attachmentRoute(
  url: string,
  owner: string,
  local: string | undefined,
  driveId: string,
) {
  const target = new URL(url);
  if (
    !local ||
    !target.pathname.startsWith("/attachments/") ||
    (target.origin !== local && target.origin !== owner)
  )
    return url;
  const proxy = new URL(target.pathname + target.search, local);
  proxy.searchParams.set("issueyardDrive", owner === local ? "" : driveId);
  return proxy.href;
}

export function scopedAttachments(
  owner: string,
  local: string | undefined,
  driveId: string,
  token: () => Promise<string | undefined>,
) {
  const remoteUrl = local ?? owner;
  const route = (url: string) => attachmentRoute(url, owner, local, driveId);
  const jwtHandler = async (url: string) => {
    if (
      new URL(route(url)).origin !== remoteUrl ||
      !new URL(url).pathname.startsWith("/attachments/")
    )
      throw new Error("The attachment owner changed.");
    return token();
  };
  const fetchFn: typeof fetch = (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const scoped = new Headers(init?.headers).has("authorization")
      ? route(url)
      : url;
    return fetch(scoped, { ...init, redirect: "error", credentials: "omit" });
  };
  const config = { remoteUrl, jwtHandler, fetchFn };
  const send = createXhrUploadTransport();
  return createAttachmentClient(
    new AttachmentService(
      new RemoteAttachmentStore(config),
      new RemoteReservationStore(config),
      new RemoteAttachmentUploadFactory({
        remoteUrl,
        jwtHandler,
        uploadTransport: (request) =>
          send({
            ...request,
            url: new Headers(request.headers).has("authorization")
              ? route(request.url)
              : request.url,
          }),
      }),
    ),
  );
}
