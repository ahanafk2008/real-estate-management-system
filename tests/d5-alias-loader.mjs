/**
 * Minimal `@/*` alias resolver so Node can load the app's TypeScript modules
 * directly (Node 24 strips types natively). Used only by
 * tests/d5-amount-rule-verify.mjs:
 *   node --import ./tests/d5-alias-loader.mjs tests/d5-amount-rule-verify.mjs
 */
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      let target = path.join(root, specifier.slice(2));
      if (!/\.[a-z]+$/i.test(target)) {
        for (const ext of [".ts", ".tsx", ".mjs", ".js"]) {
          if (existsSync(target + ext)) {
            target += ext;
            break;
          }
        }
      }
      return { url: pathToFileURL(target).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
