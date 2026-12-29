import type { IndexApi } from "../../lib/index-api.js";
import { useIndexApi, useServiceOrigin } from "../../lib/use-index-api.js";
import type { WorkspaceDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";

export type OwnerIndexApi = {
  api: IndexApi | undefined;
  host: string;
  origin?: string;
};

export function useOwnerIndexApi(_workspace: WorkspaceDocument): OwnerIndexApi {
  const origin = useServiceOrigin("owner");
  const api = useIndexApi("owner");
  return {
    api,
    origin,
    host: origin ? new URL(origin).host : t("offline.host.fallback"),
  };
}
