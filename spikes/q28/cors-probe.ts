// Q28: can a page on another origin call the loopback Switchboard?
//
// Usage: node spikes/q28/cors-probe.ts <switchboard url> [page port]
// Start the desktop stack first (tests/desktop/stack.ts). The script
//   1. sends a preflight and a request with a foreign Origin to /graphql and
//      to the package route, and prints the CORS headers;
//   2. serves a page on 127.0.0.1:<page port>, opens it in headless Chromium
//      (spikes/q33/browser-probe.ts), and prints what the page could read;
//   3. prints the line of the installed reactor-api that installs CORS, which
//      shows whether a host can configure it.
import { execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { promisify } from "node:util";

const [switchboard, pagePortArg = "16999"] = process.argv.slice(2);
if (!switchboard) {
  console.error(
    "usage: node spikes/q28/cors-probe.ts <switchboard url> [page port]",
  );
  process.exit(2);
}
const foreign = `http://127.0.0.1:${pagePortArg}`;
const targets = ["/graphql", "/api/ticket-landia/bootstrap/claim"];
const corsHeaders = (response: Response) =>
  [...response.headers]
    .filter(([name]) => name.startsWith("access-control-"))
    .map(([name, value]) => `${name}: ${value}`)
    .join("; ") || "(no CORS headers)";

console.log(`## HTTP, Origin ${foreign}`);
for (const target of targets) {
  const preflight = await fetch(switchboard + target, {
    method: "OPTIONS",
    headers: {
      Origin: foreign,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });
  console.log(
    `OPTIONS ${target} -> ${preflight.status}; ${corsHeaders(preflight)}`,
  );
  const actual = await fetch(switchboard + target, {
    method: "POST",
    headers: { Origin: foreign, "content-type": "application/json" },
    body: JSON.stringify({ query: "{ __typename }" }),
  });
  console.log(`POST ${target} -> ${actual.status}; ${corsHeaders(actual)}`);
}

const page = `<!doctype html><meta charset="utf-8"><pre id="out">running</pre><script>
const targets = ${JSON.stringify(targets)};
const lines = [];
(async () => {
  for (const target of targets) {
    for (const token of [false, true]) {
      const headers = { "content-type": "application/json" };
      if (token) headers.authorization = "Bearer not-a-real-token";
      try {
        const r = await fetch(${JSON.stringify(switchboard)} + target, { method: "POST", headers, body: '{"query":"{ __typename }"}' });
        lines.push(target + (token ? " with" : " without") + " a bearer: readable, status " + r.status + ", body " + (await r.text()).slice(0, 80));
      } catch (e) {
        lines.push(target + (token ? " with" : " without") + " a bearer: blocked (" + e + ")");
      }
    }
  }
  document.getElementById("out").textContent = lines.join("\\n");
})();
</script>`;
const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end(page);
});
await new Promise<void>((resolve) =>
  server.listen(Number(pagePortArg), "127.0.0.1", resolve),
);
console.log(`\n## Browser, page at ${foreign}/`);
const probe = await promisify(execFile)(process.execPath, [
  path.join("spikes", "q33", "browser-probe.ts"),
  `${foreign}/`,
  "6",
]);
console.log(
  probe.stdout
    .split("--- page text")[1]
    ?.split("\n")
    .slice(1)
    .join("\n")
    .trim(),
);
server.close();

console.log("\n## Where reactor-api installs CORS");
const pnpmDir = path.join("node_modules", ".pnpm");
const reactorApi = readdirSync(pnpmDir).find((name) =>
  name.startsWith("@powerhousedao+reactor-api@"),
);
const index = path.join(
  pnpmDir,
  reactorApi ?? "",
  "node_modules",
  "@powerhousedao",
  "reactor-api",
  "dist",
  "index.mjs",
);
const source = readFileSync(index, "utf8").split("\n");
source.forEach((line, i) => {
  if (line.includes("setupMiddleware(")) {
    console.log(`${index}:${i + 1}: ${line.trim()}`);
  }
});
