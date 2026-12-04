#!/usr/bin/env node
// Node strips the TypeScript types of the sources; this hook maps a
// relative `./x.js` import to `./x.ts` outside node_modules.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      const parent = context.parentURL ?? "";
      const rewritable =
        specifier.startsWith(".") &&
        specifier.endsWith(".js") &&
        parent.startsWith("file:") &&
        !parent.includes("/node_modules/");
      if (!rewritable) throw error;
      return nextResolve(specifier.replace(/\.js$/, ".ts"), context);
    }
  },
});

const { main } = await import("./src/cli.ts");
process.exitCode = await main(process.argv.slice(2));
