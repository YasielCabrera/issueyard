// Open as view (11 "Dashboards page"): the widget's filters become the
// filters of the unsaved overlay of the scope's fixed All tab (its display and
// layout stay), then the page navigates there. No view document changes;
// "Save as new view" keeps the result.
import type { FilterSet } from "../../../packages/filters/src/index.js";
import {
  fixedOverlayId,
  readViewOverlay,
  seedViewOverlay,
} from "../views/data/use-view-state.js";

export type OpenAsViewTarget = {
  slug: string;
  workspaceId: string;
  projectId: string | null;
  projectKey: string | null;
};

/** The route of the scope's fixed All tab. */
export const allTabPath = (target: OpenAsViewTarget) =>
  target.projectKey
    ? `/${target.slug}/${encodeURIComponent(target.projectKey)}`
    : `/${target.slug}/all`;

export async function openAsView(
  target: OpenAsViewTarget,
  filters: FilterSet,
  go: (href: string) => void,
): Promise<void> {
  const overlayId = fixedOverlayId({
    workspaceId: target.workspaceId,
    ...(target.projectId ? { projectId: target.projectId } : {}),
  });
  const existing = await readViewOverlay(overlayId);
  await seedViewOverlay(overlayId, { ...existing, filters });
  go(allTabPath(target));
}
