// A gateway in front of the hosted Switchboard that a test can cut and resume:
// "a desktop cut off from its owner". It runs in the runner, which is on the
// compose network as `renown`, and serves a certificate that Caddy's internal
// CA signed, so the desktops, which trust that CA, accept it as an owner URL.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpsRequest, createServer } from "node:https";
import type { Duplex } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CA = "/ca/caddy/pki/authorities/local";
const NAME = "renown";
const PORT = 8443;

export type Gateway = {
  url: string;
  /** Drops every connection and refuses the next ones. */
  cut(): void;
  resume(): void;
  stop(): Promise<void>;
};

function certificate() {
  const dir = mkdtempSync(join(tmpdir(), "gateway-"));
  const file = (name: string) => join(dir, name);
  const openssl = (...args: string[]) =>
    execFileSync("openssl", args, { stdio: "pipe" });
  openssl("genrsa", "-out", file("key.pem"), "2048");
  openssl(
    "req",
    "-new",
    "-key",
    file("key.pem"),
    "-subj",
    `/CN=${NAME}`,
    "-out",
    file("csr.pem"),
  );
  writeFileSync(
    file("ext.cnf"),
    `subjectAltName=DNS:${NAME}\nextendedKeyUsage=serverAuth\n`,
  );
  openssl(
    "x509",
    "-req",
    "-in",
    file("csr.pem"),
    "-CA",
    `${CA}/intermediate.crt`,
    "-CAkey",
    `${CA}/intermediate.key`,
    "-CAserial",
    file("ca.srl"),
    "-CAcreateserial",
    "-out",
    file("leaf.pem"),
    "-days",
    "1",
    "-extfile",
    file("ext.cnf"),
  );
  return {
    key: readFileSync(file("key.pem")),
    cert: Buffer.concat([
      readFileSync(file("leaf.pem")),
      readFileSync(`${CA}/intermediate.crt`),
    ]),
  };
}

export async function startGateway(upstreamHost: string): Promise<Gateway> {
  const sockets = new Set<Duplex>();
  let cut = false;
  const server = createServer(certificate(), (req, res) => {
    if (cut) {
      req.socket.destroy();
      return;
    }
    const upstream = httpsRequest(
      {
        host: upstreamHost,
        port: 443,
        path: req.url,
        method: req.method,
        headers: {
          ...req.headers,
          host: upstreamHost,
          "accept-encoding": "identity",
        },
      },
      (answer) => {
        // Caddy sees the internal Host. The desktop must receive the
        // public origin that the test can actually disconnect.
        if (answer.statusCode === 200 && req.url?.startsWith("/d/")) {
          const parts: Buffer[] = [];
          answer.on("data", (chunk: Buffer) => parts.push(chunk));
          answer.on("error", () => res.destroy());
          answer.on("end", () => {
            try {
              const descriptor = JSON.parse(
                Buffer.concat(parts).toString(),
              ) as {
                id: string;
                graphqlEndpoint: string;
              };
              if (
                req.url !== "/d/" + encodeURIComponent(descriptor.id) ||
                descriptor.graphqlEndpoint !==
                  `https://${upstreamHost}/graphql/r`
              )
                throw new Error("Unexpected upstream drive descriptor");
              descriptor.graphqlEndpoint = `https://${NAME}:${PORT}/graphql/r`;
              res.writeHead(200, { "content-type": "application/json" });
              res.end(JSON.stringify(descriptor));
            } catch {
              res.writeHead(502).end();
            }
          });
          return;
        }
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on("error", () => req.socket.destroy());
    req.pipe(upstream);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) =>
    server.listen(PORT, "0.0.0.0", () => resolve()),
  );
  return {
    url: `https://${NAME}:${PORT}`,
    cut() {
      cut = true;
      for (const socket of sockets) socket.destroy();
    },
    resume() {
      cut = false;
    },
    stop: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
