// The routing rules of the replica attachment proxy (Q35 fallback). The
// round trip across two real Switchboards is tests/api/replica-attachments.test.ts.
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { guardAttachmentRoutes } from "./attachment-guard.js";

type Req = IncomingMessage & { params?: Record<string, string> };
type Handler = (req: Req, res: ServerResponse, body?: unknown) => unknown;
type Mount = (method: string, path: string, handler: Handler) => void;

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((r) => server.close(r))),
  );
});

async function listen(handler: Parameters<typeof createServer>[1]) {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const text = (res: ServerResponse, status: number, body: string) => {
  res.statusCode = status;
  res.end(body);
};

/** A Switchboard whose own routes answer "local", with the guard and its owners in front. */
async function replica(owners: string[]) {
  const routes: { method: string; match: RegExp; handler: Handler }[] = [];
  const adapter: { mountNodeRoute: Mount } = {
    mountNodeRoute: (method, path, handler) => {
      routes.push({
        method,
        match: new RegExp(`^${path.replace(/:\w+/g, "([^/?]+)")}(?:[?].*)?$`),
        handler,
      });
    },
  };
  guardAttachmentRoutes(adapter, {
    owners: (drive) =>
      drive ? owners.filter((_, i) => drive === "drive-" + i) : owners,
  });
  const local: Handler = (_req, res) => text(res, 404, "local");
  for (const [method, path] of [
    ["POST", "/attachments/reservations"],
    ["PUT", "/attachments/reservations/:reservationId"],
    ["GET", "/attachments/:hash"],
  ] as const)
    adapter.mountNodeRoute(method, path, local);
  return listen((req: Req, res) => {
    void (async () => {
      const route = routes.find(
        (candidate) =>
          candidate.method === req.method &&
          candidate.match.test(req.url ?? ""),
      );
      if (!route) return text(res, 404, "no route");
      const id = route.match.exec(req.url ?? "")?.[1];
      if (req.method === "PUT") req.params = { reservationId: id ?? "" };
      let body: unknown;
      if (req.method === "POST") {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      }
      await route.handler(req, res, body);
    })();
  });
}

const HASH = "a".repeat(64);
const ask = (
  base: string,
  path: string,
  init: Omit<RequestInit, "headers"> & {
    headers?: Record<string, string>;
  } = {},
) =>
  fetch(`${base}${path}`, {
    ...init,
    headers: { authorization: "Bearer alice", ...init.headers },
  });

describe("attachment proxy", () => {
  it("runs the routes itself when it replicates nothing", async () => {
    const base = await replica([]);
    expect((await ask(base, `/attachments/${HASH}?documentId=d`)).status).toBe(
      404,
    );
    expect(
      await (await ask(base, `/attachments/${HASH}?documentId=d`)).text(),
    ).toBe("local");
  });

  it("routes only to the selected drive and refuses an ambiguous download", async () => {
    const seen: (string | undefined)[] = [];
    const empty = await listen((req, res) => {
      seen.push(req.headers.authorization);
      text(res, 404, "none");
    });
    const holder = await listen((req, res) => {
      seen.push(`${req.headers.authorization} ${req.url}`);
      text(res, 200, "bytes");
    });
    const base = await replica([empty, holder]);
    const path = `/attachments/${HASH}?documentId=issue`;
    expect((await ask(base, path)).status).toBe(409);
    expect((await ask(base, path + "&issueyardDrive=drive-77")).status).toBe(
      409,
    );
    expect(await (await ask(base, path + "&issueyardDrive=")).text()).toBe(
      "local",
    );
    expect(seen).toEqual([]);
    const answer = await ask(base, path + "&issueyardDrive=drive-1");
    expect(answer.status).toBe(200);
    expect(await answer.text()).toBe("bytes");
    expect(seen).toEqual([
      `Bearer alice /attachments/${HASH}?documentId=issue`,
    ]);
  });

  it("keeps reservations on their original drive across switches and disconnects", async () => {
    const calls: string[] = [];
    const one = await listen((req, res) => {
      calls.push(req.url ?? "");
      text(
        res,
        req.method === "POST" ? 201 : 200,
        JSON.stringify({ reservationId: "r1" }),
      );
    });
    const two = await listen((_req, res) => {
      calls.push("other");
      text(res, 200, "wrong owner");
    });
    const owners = [one, two];
    const base = await replica(owners);
    const path = "/attachments/reservations";
    expect(
      (
        await ask(base, path + "?issueyardDrive=drive-0", {
          method: "POST",
          body: "{}",
        })
      ).status,
    ).toBe(201);
    const put = (index: number) =>
      ask(base, path + "/r1?issueyardDrive=drive-" + index, {
        method: "PUT",
        body: "bytes",
      });
    expect((await put(1)).status).toBe(409);
    owners.shift();
    expect((await put(0)).status).toBe(409);
    owners.unshift(one);
    expect((await put(0)).status).toBe(200);
    expect(calls).toEqual([path, path + "/r1"]);
  });

  it("falls back to its own store when no owner has the bytes or none answers", async () => {
    const empty = await listen((_req, res) => text(res, 404, "none"));
    // The interface names the drive. The bytes may never have left this disk.
    for (const owner of [empty, "http://127.0.0.1:9"])
      expect(
        await (
          await ask(
            await replica([owner]),
            `/attachments/${HASH}?documentId=issue&issueyardDrive=drive-0`,
          )
        ).text(),
      ).toBe("local");
    expect(
      await (await ask(await replica([empty]), `/attachments/${HASH}`)).text(),
    ).toBe("local");
    expect(
      await (
        await ask(await replica(["http://127.0.0.1:9"]), `/attachments/${HASH}`)
      ).text(),
    ).toBe("local");
  });

  it("sends a reservation and its upload to the one owner, with the body and credentials", async () => {
    const calls: string[] = [];
    const owner = await listen(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks).toString("utf8");
      calls.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      if (req.method === "POST") {
        res.statusCode = 201;
        res.end(JSON.stringify({ reservationId: "r1", ref: "attachment://x" }));
      } else text(res, 200, `stored ${body}`);
    });
    const base = await replica([owner]);
    const reserved = await ask(base, "/attachments/reservations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fileName: "a.png" }),
    });
    expect(reserved.status).toBe(201);
    expect(await reserved.json()).toMatchObject({ reservationId: "r1" });
    const uploaded = await ask(base, "/attachments/reservations/r1", {
      method: "PUT",
      body: "BYTES",
    });
    expect(await uploaded.text()).toBe("stored BYTES");
    expect(calls).toEqual([
      "POST /attachments/reservations Bearer alice",
      "PUT /attachments/reservations/r1 Bearer alice",
    ]);
    expect(
      await (
        await ask(base, "/attachments/reservations/unknown", {
          method: "PUT",
          body: "x",
        })
      ).text(),
    ).toBe("local");
  });

  it("refuses a reservation with 409 when two owners could take it, and 502 when the owner is down", async () => {
    const owner = await listen((_req, res) => text(res, 201, "{}"));
    const post = (base: string) =>
      ask(base, "/attachments/reservations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
    const two = await post(await replica([owner, owner + "/other"]));
    expect(two.status).toBe(409);
    expect(await two.json()).toEqual({ error: "ambiguous_owner" });
    const down = await post(await replica(["http://127.0.0.1:9"]));
    expect(down.status).toBe(502);
    expect(await down.json()).toEqual({ error: "owner_unreachable" });
  });
});
