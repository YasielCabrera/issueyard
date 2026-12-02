// Saved view documents (06 "Saved views"): create, rename, change icon,
// duplicate, share and delete, and the per-person tab order, hidden tabs and
// favorites kept in the account document (03 "Account preferences").
import { addDocument, useReactorClient } from "@powerhousedao/reactor-browser";
import type { Action } from "document-model";
import { useCallback, useMemo } from "react";
import { AccountV1, ViewV1 } from "../../../../document-models/index.js";
import { useIndexClient } from "../../../lib/index-client.js";
import {
  useWorkspace,
  useWorkspaceViews,
} from "../../../lib/workspace-root.js";
import { useAccount } from "./use-account.js";
import type { Layout } from "../model/display.js";
import {
  savedViewOf,
  type SavedView,
  type ViewBase,
} from "../model/view-state.js";

/** The icons a view may take (03: kebab-case names of the UI's fixed set). */
export const VIEW_ICONS = [
  "layers",
  "star",
  "bug",
  "flag",
  "inbox",
  "zap",
  "target",
  "rocket",
  "users",
  "calendar",
] as const;
export type ViewIcon = (typeof VIEW_ICONS)[number];

export type TabScope =
  | { kind: "workspace" }
  | { kind: "project"; projectId: string };
export const tabScopeKey = (scope: TabScope) =>
  scope.kind === "workspace" ? "workspace" : scope.projectId;

type TabPrefs = { order: string[]; hidden: string[] };
export type Favorite = {
  id: string;
  kind: "view" | "dashboard" | "initiative";
  position: number;
};

type Preferences = Record<string, unknown>;

function readPrefs(text: string | undefined): Preferences {
  try {
    const value = JSON.parse(text ?? "{}") as unknown;
    return typeof value === "object" && value ? (value as Preferences) : {};
  } catch {
    return {};
  }
}

/** The saved views a person sees in a scope's tab row, in their order (06 "Tabs"). */
export function useScopeViews(scope: TabScope) {
  const data = useWorkspace();
  const docs = useWorkspaceViews();
  const account = useAccount();
  const prefs = useMemo(
    () => readPrefs(account?.preferences),
    [account?.preferences],
  );
  return useMemo(() => {
    const workspaceId = data?.workspaceId ?? "";
    const tabs = (
      prefs[`viewTabs:${tabScopeKey(scope)}`] as
        | Record<string, TabPrefs>
        | undefined
    )?.[workspaceId] ?? {
      order: [],
      hidden: [],
    };
    const views = docs
      .map(savedViewOf)
      .filter((view): view is SavedView => !!view)
      .filter((view) =>
        scope.kind === "workspace"
          ? view.scope.kind === "WORKSPACE"
          : view.scope.kind === "PROJECT" &&
            view.scope.projectId === scope.projectId,
      )
      .filter((view) => !view.private || view.ownerAddress === data?.viewer);
    const rank = (view: SavedView) => {
      const index = tabs.order.indexOf(view.id);
      return index === -1 ? Number.MAX_SAFE_INTEGER : index;
    };
    views.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        a.position - b.position ||
        a.name.localeCompare(b.name),
    );
    const favorites = (
      (prefs.favorites as Record<string, Favorite[]> | undefined)?.[
        workspaceId
      ] ?? []
    ).map((f) => f.id);
    return {
      visible: views.filter((view) => !tabs.hidden.includes(view.id)),
      hidden: views.filter((view) => tabs.hidden.includes(view.id)),
      favorites: new Set(favorites),
      tabs,
    };
  }, [data, docs, prefs, scope]);
}

/** Favorite views of the workspace, for the sidebar (06 "Favorites"). */
export function useFavoriteViews(): SavedView[] {
  const data = useWorkspace();
  const docs = useWorkspaceViews();
  const account = useAccount();
  return useMemo(() => {
    const prefs = readPrefs(account?.preferences);
    const favorites =
      (prefs.favorites as Record<string, Favorite[]> | undefined)?.[
        data?.workspaceId ?? ""
      ] ?? [];
    const views = new Map(
      docs
        .map(savedViewOf)
        .filter((view): view is SavedView => !!view)
        .filter((view) => !view.private || view.ownerAddress === data?.viewer)
        .map((view) => [view.id, view]),
    );
    return [...favorites]
      .sort((a, b) => a.position - b.position)
      .map((f) => views.get(f.id))
      .filter((view): view is SavedView => !!view);
  }, [account?.preferences, data, docs]);
}

export function useSavedViewActions() {
  const client = useReactorClient();
  const index = useIndexClient();
  const data = useWorkspace();
  const account = useAccount();

  const run = useCallback(
    async (id: string, actions: Action[]) => {
      if (!client) throw new Error("offline");
      const handle = await client.write.execute(id, "main", actions);
      await handle.written;
    },
    [client],
  );

  const setPreference = useCallback(
    async (input: {
      key: string;
      scope?: string;
      itemId?: string;
      value: unknown;
    }) => {
      if (!account) return;
      await run(account.id, [
        AccountV1.actions.setPreference({
          key: input.key,
          scope: input.scope ?? null,
          itemId: input.itemId ?? null,
          value: input.value === null ? null : JSON.stringify(input.value),
          at: new Date().toISOString(),
        }),
      ]);
    },
    [account, run],
  );

  return useMemo(
    () => ({
      async create(input: {
        name: string;
        icon: ViewIcon | null;
        shared: boolean;
        scope: TabScope;
        base: ViewBase & { layout: Layout };
        position: number;
      }) {
        if (!data) throw new Error("no workspace");
        const created = await addDocument(
          data.driveId,
          input.name,
          ViewV1.documentModel.global.id,
        );
        await run(created.id, [
          ViewV1.actions.initView({
            name: input.name,
            icon: input.icon,
            scope:
              input.scope.kind === "workspace"
                ? { kind: "WORKSPACE" }
                : { kind: "PROJECT", projectId: input.scope.projectId },
            layout: input.base.layout.toUpperCase() as "BOARD",
            filters: JSON.stringify(input.base.filters),
            display: JSON.stringify(input.base.display),
            private: !input.shared,
            position: input.position,
            at: new Date().toISOString(),
          }),
        ]);
        return created.id;
      },
      rename: (id: string, name: string) =>
        run(id, [
          ViewV1.actions.setViewName({ name, at: new Date().toISOString() }),
        ]),
      setIcon: (id: string, icon: string | null) =>
        run(id, [
          ViewV1.actions.setViewIcon({ icon, at: new Date().toISOString() }),
        ]),
      share: (id: string) =>
        run(id, [ViewV1.actions.shareView({ at: new Date().toISOString() })]),
      async remove(id: string) {
        if (!index || !data) throw new Error("offline");
        await index.deleteWorkspaceDocument(data.workspaceId, id);
      },
      async setTabs(scope: TabScope, tabs: TabPrefs) {
        if (!data) return;
        await setPreference({
          key: `viewTabs:${tabScopeKey(scope)}`,
          scope: data.workspaceId,
          value: tabs,
        });
      },
      async setFavorite(id: string, on: boolean, position: number) {
        if (!data) return;
        await setPreference({
          key: "favorites",
          scope: data.workspaceId,
          itemId: id,
          value: on ? { id, kind: "view", position } : null,
        });
      },
    }),
    [data, index, run, setPreference],
  );
}
