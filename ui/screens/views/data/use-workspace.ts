// The route's workspace as the list screens read it, derived from the one
// provided by ui/lib/workspace-context.tsx.
import { useMemo } from "react";
import { useOptionalWorkspace } from "../../../lib/workspace-context.js";
import { viewsWorkspace, type ViewsWorkspace } from "../model/workspace.js";

/** The open workspace; null outside a workspace route or while it loads. */
export function useViewsWorkspace(): ViewsWorkspace | null {
  const data = useOptionalWorkspace();
  return useMemo(() => (data ? viewsWorkspace(data) : null), [data]);
}
