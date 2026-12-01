// The spike's Connect entry, as the scaffold's main.tsx, loading this
// folder's package: the throwaway model and nothing else.
import { startConnect } from "@powerhousedao/connect";

startConnect(() => import("./index.js"));
