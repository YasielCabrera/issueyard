import { registerHooks } from "node:module";

let enabled = false;

/**
 * Lets Node load this repository's TypeScript sources natively, the way
 * Switchboard's package loader imports a package: Node strips the types, and
 * this hook resolves a relative `./x.js` import to `./x.ts` when only the
 * `.ts` file exists. Files under node_modules are never rewritten.
 */
export function enableNativeTs(): void {
  if (enabled) {
    return;
  }
  enabled = true;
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
        if (!rewritable) {
          throw error;
        }
        return nextResolve(specifier.replace(/\.js$/, ".ts"), context);
      }
    },
  });
}
