/** @module-tag slow */
// Run with no project sources next to the package. This is the resolution path
// ph-cli's host loader uses when the operator consumes a published package.
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  renameSync,
  symlinkSync,
  mkdirSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { packFixture } from "./site.js";

it.skipIf(!process.env.ISSUEYARD_CONNECT_FIXTURE)(
  "ships a resolvable Switchboard composition and an integrity manifest for both browser consumers",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "issueyard-operator-"));
    try {
      const archive = packFixture(dir);
      const metadata = JSON.parse(
        readFileSync(join(archive, "package.json"), "utf8"),
      ) as {
        name: string;
        version: string;
        peerDependencies: Record<string, string>;
      };
      const read = (file: string) => readFileSync(join(archive, "dist", file));
      const { assets, name, version } = JSON.parse(
        read("offline-assets.json").toString(),
      ) as { assets: Record<string, string>; name: string; version: string };
      expect({ name, version }).toEqual({
        name: metadata.name,
        version: metadata.version,
      });
      for (const required of [
        "browser/index.js",
        "browser/reactor/index.js",
        "powerhouse.manifest.json",
        "style.css",
      ])
        expect(assets).toHaveProperty([required]);
      for (const [file, sha] of Object.entries(assets)) {
        expect(file).not.toMatch(/(^|\/)\.\.|^\/|^hosts|^node|\.map$/);
        expect(
          createHash("sha256").update(read(file)).digest("hex"),
          file,
        ).toBe(sha);
      }
      mkdirSync(join(dir, "node_modules"));
      renameSync(archive, join(dir, "node_modules", name));
      // Only peers declared by the package can be resolved here.
      for (const peer of Object.keys(metadata.peerDependencies)) {
        const dest = join(dir, "node_modules", peer);
        mkdirSync(join(dest, ".."), { recursive: true });
        symlinkSync(
          join(process.env.ISSUEYARD_CONNECT_FIXTURE!, "node_modules", peer),
          dest,
          "junction",
        );
      }
      const probe = execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `
      import {createRequire} from "node:module";
      import host from "issueyard/hosts/switchboard";
      await Promise.all(["issueyard/document-models","issueyard/subgraphs","issueyard/processors"].map(entry=>import(entry)));
      const require=createRequire(import.meta.url), plugins=[];
      for(const entry of host.runner.plugins){
        const module=typeof entry==="string"?entry:entry.module;
        if(module.startsWith("@powerhousedao/"))continue;
        const {default:value}=await import(require.resolve(module));
        plugins.push((typeof value==="function"?value(entry.config):value).name);
      }
      console.log(JSON.stringify({plugins,protocol:host.reactor.protocol}));
    `,
        ],
        { cwd: dir, encoding: "utf8" },
      );
      const { plugins, protocol } = JSON.parse(probe) as {
        plugins: string[];
        protocol: unknown;
      };
      expect(plugins).toEqual([
        "issueyard-hosted-guard",
        "issueyard-attachment-guard",
        "issueyard-reactor-writes",
        "issueyard-origin-check",
        "issueyard-agent-revocation",
        "issueyard-protect-drives",
      ]);
      expect(protocol).toMatchObject({
        createSignaturePolicy: "v2-required",
        unsupportedStoredDocuments: "refuse",
        featureFlags: {
          authEnforcement: true,
          authConditions: true,
          authGroups: true,
          documentDecisions: true,
        },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
