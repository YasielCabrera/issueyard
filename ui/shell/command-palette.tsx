// The command palette (06 "Command palette") and the global shortcuts of 06
// "Keyboard shortcuts", mounted once in the shell.
import { defaultFilter } from "cmdk";
import { useTheme } from "@powerhousedao/reactor-browser";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  FolderKanban,
  LayoutGrid,
  ListTodo,
  Monitor,
  Moon,
  Plus,
  Rows3,
  Sun,
  Ticket as IssueIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "../components/ui/command.js";
import { useSidebar } from "../components/ui/sidebar.js";
import { useOpenIssue } from "../lib/links.js";
import { type SearchHit, type IssueRow } from "../lib/index-api.js";
import { useIndexApi } from "../lib/use-index-api.js";
import { useViewsWorkspace } from "../screens/views/data/use-workspace.js";
import { useWorkspaceViews } from "../lib/workspace-shell.js";
import { useDebounced } from "../screens/views/hooks.js";
import { savedViewOf } from "../screens/views/model/view-state.js";
import { isAdmin, issueKey } from "../screens/views/model/workspace.js";
import { t } from "../strings/index.js";
import { useActionTarget } from "../screens/views/actions/action-target.js";
import { Hits } from "../screens/views/search/hits.js";
import {
  RecentIssues,
  IssueActionPage,
  IssueActions,
  type ActionPage,
} from "./palette-issues.js";
import { ShortcutsDialog } from "./shortcuts-dialog.js";
import { isMod, isSingleKeyTarget, onShortcut } from "./shortcuts.js";
import { CompactEmpty } from "./empty-state.js";

const listeners = new Set<() => void>();
/** Opens the palette from anywhere, such as the header's search button. */
export function openPalette() {
  for (const listener of listeners) listener();
}

/** A query that looks like a reference `resolveRef` can answer (06 "Refs"). */
export const looksLikeRef = (text: string) =>
  /^[A-Za-z][A-Za-z0-9]{0,9}-(·?[0-9A-Za-z]+)$/.test(text.trim()) ||
  /^[\w.-]+\/[\w.-]+#\d+$/.test(text.trim()) ||
  /^https?:\/\/github\.com\//.test(text.trim());

/**
 * The project of the route's `$projectKey` segment. It is read from the
 * path because the type of useParams({ strict: false }) depends on which
 * route tree is generated: with .ph/connect-routes.gen.ts present it
 * carries projectKey, without it it doesn't, so a type assertion was needed
 * by tsc in one case and reported as unnecessary by lint in the other.
 */
function useRouteProjectKey(): string | undefined {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const data = useViewsWorkspace();
  const segment = decodeURIComponent(pathname.split("/")[2] ?? "");
  return data?.projects.find(
    (p) => p.key.toLowerCase() === segment.toLowerCase(),
  )?.key;
}

/**
 * The index already ranked the issue hits, with a resolved ref first, so
 * they keep its order; cmdk's fuzzy score only orders the commands.
 */
const paletteFilter = (value: string, search: string, keywords?: string[]) =>
  value.startsWith("issue ") ? 1 : defaultFilter(value, search, keywords);

export function CommandLayer() {
  const [open, setOpen] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const data = useViewsWorkspace();
  const navigate = useNavigate();
  const projectKey = useRouteProjectKey();
  const { toggleSidebar } = useSidebar();

  useEffect(() => {
    const show = () => setOpen(true);
    listeners.add(show);
    return () => {
      listeners.delete(show);
    };
  }, []);

  useEffect(
    () =>
      onShortcut((event) => {
        const key = event.key.toLowerCase();
        if (isMod(event) && !event.altKey && key === "k") {
          setOpen((v) => !v);
          return true;
        }
        if (!data) return false;
        const newIssue = () =>
          void navigate({
            to: ".",
            search: (prev: Record<string, unknown>) => ({
              ...prev,
              newIssue: "1",
            }),
          } as never);
        if (
          isMod(event) &&
          event.altKey &&
          (key === "k" || event.code === "KeyK")
        ) {
          newIssue();
          return true;
        }
        if (
          !isSingleKeyTarget(event.target) ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey
        )
          return false;
        if (event.key === "?") {
          setShortcuts(true);
          return true;
        }
        if (event.shiftKey) return false;
        if (key === "n") {
          newIssue();
          return true;
        }
        if (key === "s" && projectKey && isAdmin(data.role)) {
          void navigate({
            to: "/$workspace/$projectKey/settings",
            params: { workspace: data.slug, projectKey },
          } as never);
          return true;
        }
        if (key === "b" && isAdmin(data.role)) {
          void navigate({
            to: "/$workspace/settings/projects",
            params: { workspace: data.slug },
          } as never);
          return true;
        }
        return false;
      }),
    [data, navigate, projectKey],
  );

  return (
    <>
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title={t("palette.title")}
        description={t("palette.description")}
        className="top-[20%] max-w-[512px] translate-y-0 sm:max-w-[512px]"
        showCloseButton={false}
        filter={paletteFilter}
      >
        {open && (
          <Palette
            close={() => setOpen(false)}
            toggleSidebar={toggleSidebar}
            showShortcuts={() => {
              setOpen(false);
              setShortcuts(true);
            }}
          />
        )}
      </CommandDialog>
      <ShortcutsDialog open={shortcuts} onOpenChange={setShortcuts} />
    </>
  );
}

function Palette(props: {
  close: () => void;
  toggleSidebar: () => void;
  showShortcuts: () => void;
}) {
  const data = useViewsWorkspace();
  const views = useWorkspaceViews();
  const index = useIndexApi();
  const navigate = useNavigate();
  const projectKey = useRouteProjectKey();
  const { setTheme } = useTheme();
  const inProject = data?.projects.find(
    (p) => p.key.toLowerCase() === projectKey?.toLowerCase(),
  );
  const [input, setInput] = useState("");
  const [page, setPage] = useState<ActionPage | null>(null);
  const target = useActionTarget();
  const [thisProject, setThisProject] = useState(!!inProject);
  const text = useDebounced(input.trim(), 150);
  const [found, setFound] = useState<{
    key: string;
    ref: IssueRow | null;
    here: SearchHit[];
    elsewhere: SearchHit[];
  } | null>(null);
  const searchable =
    !page && !!data && !!index && (text.length >= 2 || looksLikeRef(text));
  const searchKey = `${text}|${thisProject}`;
  const hits =
    searchable && found?.key === searchKey
      ? found
      : { ref: null, here: [], elsewhere: [] };

  // Keyed on ids, not objects: a re-render of the workspace must not search
  // again (each search counts against the index's rate limit).
  const workspaceId = data?.workspaceId;
  const projectId = inProject?.id ?? null;
  useEffect(() => {
    if (!searchable || !workspaceId || !index) return;
    let live = true;
    const scoped = thisProject ? projectId : null;
    void (async () => {
      const [ref, here, all] = await Promise.all([
        looksLikeRef(text)
          ? index
              .resolveRef({ workspaceId: workspaceId, ref: text })
              .catch(() => null)
          : null,
        index
          .searchIssues({
            workspaceId: workspaceId,
            text,
            projectId: scoped,
            first: 8,
          })
          .catch(() => []),
        scoped
          ? index
              .searchIssues({ workspaceId: workspaceId, text, first: 13 })
              .catch(() => [])
          : [],
      ]);
      const refRow =
        ref?.issueId && (ref.kind === "ISSUE" || ref.kind === "MOVED")
          ? ((
              await index
                .issuesByIds({
                  workspaceId: workspaceId,
                  ids: [ref.issueId],
                })
                .catch(() => [])
            )[0] ?? null)
          : null;
      if (!live) return;
      const skip = new Set([refRow?.id]);
      setFound({
        key: searchKey,
        ref: refRow,
        here: here.filter((h) => !skip.has(h.row.id)),
        elsewhere: all
          .filter((h) => h.row.projectId !== scoped && !skip.has(h.row.id))
          .slice(0, 5),
      });
    })();
    return () => {
      live = false;
    };
  }, [searchable, searchKey, workspaceId, index, text, thisProject, projectId]);

  const go = (to: string, extra: Record<string, string> = {}) => {
    props.close();
    void navigate({
      to,
      params: { workspace: data?.slug ?? "", ...extra },
    } as never);
  };
  const openInMode = useOpenIssue();
  const openIssue = (row: IssueRow) => {
    props.close();
    if (data) openInMode(data.slug, row.key ?? row.id);
  };
  const issueItem = (row: IssueRow, hit?: SearchHit) => {
    if (!data) return null;
    // Degraded search returns no marks; the client marks the query's words (06).
    const degraded = !!hit && hit.titleMarked == null;
    return (
      <CommandItem
        key={row.id}
        value={`issue ${row.id} ${row.key ?? ""} ${row.title}`}
        onSelect={() => openIssue(row)}
      >
        <IssueIcon />
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {issueKey(row, data)}
        </span>
        <span className="flex min-w-0 flex-col">
          <Hits
            text={row.title}
            marked={hit?.titleMarked}
            query={degraded ? text : undefined}
            className="truncate"
          />
          {hit?.snippet && (
            <Hits
              text={hit.snippet}
              marked={degraded ? null : hit.snippet}
              query={degraded ? text : undefined}
              className="truncate text-xs text-muted-foreground"
            />
          )}
        </span>
      </CommandItem>
    );
  };

  const savedViews = views
    .map(savedViewOf)
    .filter((v) => v && (!v.private || v.ownerAddress === data?.viewer));
  const needle = input.trim().toLowerCase();

  return (
    <>
      <div className="relative">
        <CommandInput
          value={input}
          onValueChange={setInput}
          placeholder={t("palette.placeholder")}
          onKeyDown={(event) => {
            if (event.key === "Backspace" && page && input === "") {
              event.preventDefault();
              setPage(null);
              return;
            }
            if (event.key === "Tab" && inProject) {
              event.preventDefault();
              setThisProject((v) => !v);
            }
          }}
        />
        {inProject && (
          <button
            type="button"
            onClick={() => setThisProject((v) => !v)}
            className="absolute end-3 top-1/2 -translate-y-1/2 rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
          >
            {thisProject ? t("palette.scope.project") : t("palette.scope.all")}
          </button>
        )}
      </div>
      <CommandList className="max-h-[420px]">
        {/* cmdk counts only the items it scored, not the index's hits. */}
        {!hits.ref && hits.here.length === 0 && hits.elsewhere.length === 0 && (
          <CommandEmpty className="py-2">
            <CompactEmpty art="search">{t("palette.empty")}</CompactEmpty>
          </CommandEmpty>
        )}
        {page && target && (
          <IssueActionPage target={target} page={page} close={props.close} />
        )}
        {!page && target && (
          <IssueActions
            target={target}
            close={props.close}
            onPage={(next) => {
              setInput("");
              setPage(next);
            }}
          />
        )}
        {!page && data && !needle && (
          <RecentIssues data={data} onOpen={openIssue} />
        )}
        {!page && (
          <>
            {(hits.ref || hits.here.length > 0) && (
              <CommandGroup heading={t("palette.issues")} forceMount>
                {hits.ref && issueItem(hits.ref)}
                {hits.here.map((h) => issueItem(h.row, h))}
              </CommandGroup>
            )}
            {hits.elsewhere.length > 0 && (
              <CommandGroup heading={t("palette.otherProjects")} forceMount>
                {hits.elsewhere.map((h) => issueItem(h.row, h))}
              </CommandGroup>
            )}
            {data && needle && (
              <CommandGroup heading={t("palette.viewsAndProjects")}>
                {data.projects
                  .filter((p) => !p.archived)
                  .map((p) => (
                    <CommandItem
                      key={p.id}
                      value={`project ${p.name} ${p.key}`}
                      onSelect={() =>
                        go("/$workspace/$projectKey", { projectKey: p.key })
                      }
                    >
                      <FolderKanban />
                      {p.name}
                      <CommandShortcut>{p.key}</CommandShortcut>
                    </CommandItem>
                  ))}
                {savedViews.map(
                  (v) =>
                    v && (
                      <CommandItem
                        key={v.id}
                        value={`view ${v.name}`}
                        onSelect={() => {
                          const project = data.projects.find(
                            (p) => p.id === v.scope.projectId,
                          );
                          if (project)
                            go("/$workspace/$projectKey/view/$viewId", {
                              projectKey: project.key,
                              viewId: v.id,
                            });
                          else
                            go("/$workspace/all/view/$viewId", {
                              viewId: v.id,
                            });
                        }}
                      >
                        <LayoutGrid />
                        {v.name}
                      </CommandItem>
                    ),
                )}
              </CommandGroup>
            )}
            <CommandGroup heading={t("palette.commands")}>
              {data && (
                <CommandItem
                  value={t("palette.cmd.newIssue")}
                  onSelect={() => {
                    props.close();
                    void navigate({
                      to: ".",
                      search: (prev: Record<string, unknown>) => ({
                        ...prev,
                        newIssue: "1",
                      }),
                    } as never);
                  }}
                >
                  <Plus />
                  {t("palette.cmd.newIssue")}
                  <CommandShortcut>{t("palette.key.n")}</CommandShortcut>
                </CommandItem>
              )}
              <CommandItem
                value={t("palette.cmd.board")}
                onSelect={() => pressKey("1", props.close)}
              >
                <LayoutGrid />
                {t("palette.cmd.board")}
                <CommandShortcut>{t("palette.key.1")}</CommandShortcut>
              </CommandItem>
              <CommandItem
                value={t("palette.cmd.table")}
                onSelect={() => pressKey("2", props.close)}
              >
                <Rows3 />
                {t("palette.cmd.table")}
                <CommandShortcut>{t("palette.key.2")}</CommandShortcut>
              </CommandItem>
              <CommandItem
                value={t("palette.cmd.sidebar")}
                onSelect={() => {
                  props.close();
                  props.toggleSidebar();
                }}
              >
                {t("palette.cmd.sidebar")}
              </CommandItem>
              <CommandItem
                value={t("palette.cmd.light")}
                onSelect={() => (setTheme("light"), props.close())}
              >
                <Sun />
                {t("palette.cmd.light")}
              </CommandItem>
              <CommandItem
                value={t("palette.cmd.dark")}
                onSelect={() => (setTheme("dark"), props.close())}
              >
                <Moon />
                {t("palette.cmd.dark")}
              </CommandItem>
              <CommandItem
                value={t("palette.cmd.system")}
                onSelect={() => (setTheme("system"), props.close())}
              >
                <Monitor />
                {t("palette.cmd.system")}
              </CommandItem>
              <CommandItem
                value={t("palette.cmd.shortcuts")}
                onSelect={props.showShortcuts}
              >
                {t("palette.cmd.shortcuts")}
                <CommandShortcut>{t("palette.key.question")}</CommandShortcut>
              </CommandItem>
            </CommandGroup>
            {data && (
              <CommandGroup heading={t("palette.navigate")}>
                <CommandItem
                  value={t("sidebar.nav.myIssues")}
                  onSelect={() => go("/$workspace/my")}
                >
                  <ListTodo />
                  {t("sidebar.nav.myIssues")}
                </CommandItem>
                <CommandItem
                  value={t("sidebar.nav.allIssues")}
                  onSelect={() => go("/$workspace/all")}
                >
                  <Rows3 />
                  {t("sidebar.nav.allIssues")}
                </CommandItem>
                <CommandItem
                  value={t("sidebar.nav.inbox")}
                  onSelect={() => go("/$workspace/inbox")}
                >
                  {t("sidebar.nav.inbox")}
                </CommandItem>
                <CommandItem
                  value={t("sidebar.settings")}
                  onSelect={() => go("/$workspace/settings")}
                >
                  {t("sidebar.settings")}
                </CommandItem>
                {data.projects
                  .filter((p) => !p.archived)
                  .map((p) => (
                    <CommandItem
                      key={p.id}
                      value={`go ${p.name}`}
                      onSelect={() =>
                        go("/$workspace/$projectKey", { projectKey: p.key })
                      }
                    >
                      <FolderKanban />
                      {t("palette.goTo", { name: p.name })}
                    </CommandItem>
                  ))}
              </CommandGroup>
            )}
          </>
        )}
      </CommandList>
    </>
  );
}

/** Runs a view shortcut once the palette has closed, through the same handler. */
function pressKey(key: string, close: () => void) {
  close();
  setTimeout(
    () =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true }),
      ),
    0,
  );
}
