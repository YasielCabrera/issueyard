// The favorites of one sidebar scope: the shared `favorites` list of the
// account (saved views, dashboards and initiatives) in `position` order, with
// names read from the documents in the drive (06 "Favorites", 09, 11).
import { Link, useLocation } from "@tanstack/react-router";
import { Target } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { useAccount } from "../lib/account.js";
import {
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "../components/ui/sidebar.js";
import { filesOfType, useDocuments } from "../lib/workspace.js";
import { useWorkspaceFiles } from "../lib/workspace-shell.js";
import { useAllDashboards } from "../screens/dashboards/documents.js";
import { INITIATIVE_TYPE } from "../screens/initiatives/documents.js";
import {
  useFavoriteViews,
  type Favorite,
} from "../screens/views/data/saved-views.js";
import { useViewsWorkspace } from "../screens/views/data/use-workspace.js";
import { ViewIconGlyph } from "../screens/views/view-tabs.js";

export type FavoritesScope =
  | { kind: "WORKSPACE" }
  | { kind: "PROJECT"; projectId: string; projectKey: string };

type Item = {
  id: string;
  name: string;
  href: string;
  icon: ReactNode;
};

function useInitiativeNames(): Map<string, string> {
  const files = useWorkspaceFiles();
  const ids = useMemo(
    () => filesOfType(files ?? [], INITIATIVE_TYPE).map((node) => node.id),
    [files],
  );
  const documents = useDocuments(ids);
  return useMemo(
    () =>
      new Map(
        documents.flatMap((doc) => {
          const title = (
            doc.state as unknown as { global?: { title?: string } }
          ).global?.title;
          return title ? [[doc.header.id, title] as const] : [];
        }),
      ),
    [documents],
  );
}

export function SidebarFavorites(props: {
  scope: FavoritesScope;
  slug: string;
}) {
  const { scope, slug } = props;
  const data = useViewsWorkspace();
  const account = useAccount();
  const views = useFavoriteViews();
  const dashboards = useAllDashboards();
  const initiatives = useInitiativeNames();
  const { pathname } = useLocation();
  const at = (path: string) => pathname.toLowerCase() === path.toLowerCase();
  const stored: Favorite[] =
    account.status === "ready" && data
      ? ((
          account.preferences.favorites as
            | Record<string, Favorite[]>
            | undefined
        )?.[data.workspaceId] ?? [])
      : [];
  const projectKey = scope.kind === "PROJECT" ? scope.projectKey : null;
  const inScope = (kind: string, projectId: string | null) =>
    scope.kind === "WORKSPACE"
      ? kind === "WORKSPACE"
      : kind === "PROJECT" && projectId === scope.projectId;

  const items: Item[] = [...stored]
    .sort((a, b) => a.position - b.position)
    .flatMap((favorite): Item[] => {
      if (favorite.kind === "view") {
        const view = views.find((v) => v.id === favorite.id);
        if (!view || !inScope(view.scope.kind, view.scope.projectId)) return [];
        return [
          {
            id: view.id,
            name: view.name,
            href: projectKey
              ? `/${slug}/${projectKey}/view/${view.id}`
              : `/${slug}/all/view/${view.id}`,
            icon: <ViewIconGlyph icon={view.icon} />,
          },
        ];
      }
      if (favorite.kind === "dashboard") {
        const dashboard = dashboards.find((d) => d.id === favorite.id);
        if (
          !dashboard ||
          !inScope(dashboard.scope.kind, dashboard.scope.projectId)
        )
          return [];
        return [
          {
            id: dashboard.id,
            name: dashboard.name,
            href: projectKey
              ? `/${slug}/${projectKey}/dashboards/${dashboard.id}`
              : `/${slug}/dashboards/${dashboard.id}`,
            icon: <ViewIconGlyph icon={dashboard.icon ?? "layers"} />,
          },
        ];
      }
      const title = initiatives.get(favorite.id);
      if (!title || scope.kind !== "WORKSPACE") return [];
      return [
        {
          id: favorite.id,
          name: title,
          href: `/${slug}/initiatives/${favorite.id}`,
          icon: <Target />,
        },
      ];
    });

  return items.map((item) => {
    const link = (
      <Link to={item.href}>
        {item.icon}
        <span>{item.name}</span>
      </Link>
    );
    return scope.kind === "WORKSPACE" ? (
      <SidebarMenuItem key={item.id}>
        <SidebarMenuButton asChild isActive={at(item.href)} className="ps-6">
          {link}
        </SidebarMenuButton>
      </SidebarMenuItem>
    ) : (
      <SidebarMenuSubItem key={item.id}>
        <SidebarMenuSubButton asChild isActive={at(item.href)}>
          {link}
        </SidebarMenuSubButton>
      </SidebarMenuSubItem>
    );
  });
}
