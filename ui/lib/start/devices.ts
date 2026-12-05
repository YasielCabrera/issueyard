// Owner: lane L4. Registers this device with its client version on the home and every owner, and replays revocations that haven't reached an owner (04 "Devices").
import type { StartTask } from "./context.js";

export const registerThisDevice: StartTask = () => Promise.resolve();
