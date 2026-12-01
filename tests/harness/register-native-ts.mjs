// For scripts run with `node --import ./tests/harness/register-native-ts.mjs`.
// A .mjs file, because Node loads it before the hook can map `.js` to `.ts`.
import { enableNativeTs } from "./native-ts.ts";

enableNativeTs();
