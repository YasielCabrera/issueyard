import { driveText } from "../strings/drive.js";
import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import { useEffect, useState, type ReactNode } from "react";
import { sessionAddress, expiredBrowserSession } from "./browser-profile.js";
import type { IssuePage, IssueQuery } from "./index-api.js";
import {
  pairOwner,
  type Organization,
  savedOrganization,
  selectedMembership,
} from "./organization-owner.js";

export function organizationListQuery(
  workspaceId: string,
  projectId?: string,
  search?: string,
): IssueQuery {
  return {
    workspaceId,
    projectId: projectId || null,
    filters: [],
    search: search?.trim() || null,
    includeArchived: false,
    group: "NONE",
    subGroup: "NONE",
    ordering: { field: "MANUAL", direction: "ASC" },
    subIssues: "ALL",
    today: new Date().toISOString().slice(0, 10),
    timeZone: "UTC",
  };
}

/** Created only after the operator identity and exact workspace membership
 * have both been checked. Discard this lease on navigation or account change. */
export type OpeningOrganization = {
  address: string;
  organization: Organization;
  identity: Awaited<ReturnType<typeof pairOwner>>["identity"];
};

// A new browser can display the first authorized page while its signed
// documents are arriving. The preview offers no commands and never enters
// the offline cache. The editor alone decides when local data is writable.
export function OwnerPreview({
  driveId,
  opening,
  children,
}: {
  driveId: string;
  opening?: OpeningOrganization;
  children: ReactNode;
}) {
  const address = sessionAddress();
  const [saved, setSaved] = useState<{
    address: string;
    driveId: string;
    page: IssuePage;
    name: string;
  }>();
  useEffect(() => {
    if (!address || !navigator.onLine) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const current = () =>
      alive && address === sessionAddress() && !expiredBrowserSession();
    async function load(selected?: OpeningOrganization) {
      if (!current() || !address) return;
      try {
        const owner = savedOrganization(address, driveId);
        if (!owner) return;
        if (
          selected &&
          (selected.address !== address ||
            selected.organization.driveId !== driveId ||
            selected.organization.workspaceId !== owner.workspaceId ||
            selected.organization.origin !== owner.origin ||
            selected.organization.appKey !== owner.appKey)
        )
          return;
        // During setup reuse only the freshly verified identity. The list
        // itself always uses the owner's authorized, primary-only endpoint.
        const { api } = await pairOwner(
          owner,
          { address, current },
          ambientRenownTokenProvider,
          fetch,
          driveId,
          selected?.identity,
        );
        const membership =
          selected?.organization ?? (await selectedMembership(api, owner));
        if (!current()) return;
        const page = await api.listIssues({
          query: organizationListQuery(owner.workspaceId),
          first: 50,
        });
        if (current())
          setSaved({ driveId, address, page, name: membership.name });
      } catch {
        if (alive) setSaved(undefined);
      } finally {
        // Revalidate while a large initial copy is still arriving.
        if (current()) timer = setTimeout(() => void load(), 30000);
        else if (alive) setSaved(undefined);
      }
    }
    timer = setTimeout(() => void load(opening), opening ? 0 : 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [address, driveId, opening]);
  if (
    !saved ||
    saved.driveId !== driveId ||
    saved.address !== address ||
    expiredBrowserSession()
  )
    return <>{children}</>;
  return (
    <section
      aria-busy="true"
      data-issueyard-preview={driveId}
      className="flex max-h-full min-h-0 flex-col gap-3 overflow-auto p-5 text-sm"
    >
      <h2 className="text-base font-semibold wrap-anywhere">{saved.name}</h2>
      <p role="status" className="text-muted-foreground">
        {driveText("drive.firstPage.syncing")}
      </p>
      <ol className="divide-y divide-border">
        {saved.page.rows.map((row) => (
          <li key={row.id} className="flex items-baseline gap-2 py-2">
            <small className="shrink-0 font-mono text-xs text-muted-foreground">
              {row.key}
            </small>
            <span className="wrap-anywhere">{row.title}</span>
          </li>
        ))}
      </ol>
      {saved.page.hasMore && (
        <p className="text-xs text-muted-foreground">
          {driveText("drive.firstPage.count", {
            count: saved.page.rows.length,
          })}
        </p>
      )}
    </section>
  );
}
