import { describe, expect, it, vi } from "vitest";
import { verifyReplicaOwner } from "./replica-owner.js";

const origin = "https://south.example";
const target = {
  origin,
  driveId: "south",
  expected: "south-key",
  localKey: "my-install",
};
const identity = {
  appKey: target.expected,
  trustedTeamMode: false,
  minimumClientVersion: "1.0.0",
};
const drive = { id: target.driveId, graphqlEndpoint: origin + "/graphql/r" };
const access = () => ({
  authorize: vi.fn(() => Promise.resolve("Bearer signed")),
  signal: new AbortController().signal,
});
const lookup = (info = identity, doc = drive) =>
  vi.fn((url: URL | RequestInfo) => {
    if (url === origin + "/graphql/issueyard-public")
      return Promise.resolve(
        Response.json({ data: { publicServerInfo: info } }),
      );
    if (url === origin + "/d/south") return Promise.resolve(Response.json(doc));
    throw new Error("Unexpected request");
  });

describe("desktop replica preflight", () => {
  it.each([
    { appKey: "changed" },
    { appKey: "my-install" },
    { trustedTeamMode: true },
    { minimumClientVersion: "999.0.0" },
  ])("never sends a credential to an incompatible owner %o", async (patch) => {
    const request = lookup({ ...identity, ...patch });
    const session = access();
    await expect(
      verifyReplicaOwner(target, session, request),
    ).rejects.toThrow();
    expect(session.authorize).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      origin + "/graphql/issueyard-public",
      expect.objectContaining({
        headers: { "content-type": "application/json" },
        redirect: "error",
        credentials: "omit",
      }),
    );
  });
  it.each([
    { id: "north" },
    { graphqlEndpoint: "https://north.example/graphql/r" },
    { graphqlEndpoint: origin + "/graphql/r?other" },
  ])("does not follow a changed drive or endpoint %o", async (patch) => {
    const request = lookup(identity, { ...drive, ...patch });
    await expect(verifyReplicaOwner(target, access(), request)).rejects.toThrow(
      /different drive or endpoint/,
    );
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("requests a fresh credential only after verifying the owner", async () => {
    const request = lookup();
    const session = access();
    session.authorize.mockImplementation(() => {
      expect(request).toHaveBeenCalledTimes(1);
      return Promise.resolve("Bearer fresh");
    });
    await verifyReplicaOwner(target, session, request);
    expect(request).toHaveBeenLastCalledWith(
      origin + "/d/south",
      expect.objectContaining({ headers: { authorization: "Bearer fresh" } }),
    );
    expect(session.authorize).toHaveBeenCalledOnce();
  });
  it("discards a credential when the replica was paused during signing", async () => {
    const request = lookup();
    const controller = new AbortController();
    const session = {
      signal: controller.signal,
      authorize: () => {
        controller.abort();
        return Promise.resolve("Bearer stale");
      },
    };
    await expect(
      verifyReplicaOwner(target, session, request),
    ).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("accepts only the verified drive and key and stops at disconnect", async () => {
    const request = lookup();
    expect(await verifyReplicaOwner(target, access(), request)).toBe(
      target.expected,
    );
    expect(request).toHaveBeenLastCalledWith(
      origin + "/d/south",
      expect.objectContaining({
        headers: { authorization: "Bearer signed" },
        redirect: "error",
        credentials: "omit",
      }),
    );
    const controller = new AbortController();
    controller.abort();
    const closed = lookup();
    await expect(
      verifyReplicaOwner(
        target,
        { ...access(), signal: controller.signal },
        closed,
      ),
    ).rejects.toThrow();
    expect(closed).not.toHaveBeenCalled();
  });
});
