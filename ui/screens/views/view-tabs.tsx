// The tab row of 06 "Saved views": the fixed tab, then saved views, then
// "+". Each saved tab has a menu: Rename, Change icon, Duplicate, Make
// shared, Favorite, Hide, Delete.
import {
  Bug,
  Calendar,
  Flag,
  Inbox,
  Layers,
  Lock,
  MoreHorizontal,
  Plus,
  Rocket,
  Star,
  Target,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useState, type DragEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";
import { VIEW_ICONS, type ViewIcon } from "./data/saved-views.js";
import type { SavedView } from "./model/view-state.js";

export const ICONS: Record<ViewIcon, LucideIcon> = {
  layers: Layers,
  star: Star,
  bug: Bug,
  flag: Flag,
  inbox: Inbox,
  zap: Zap,
  target: Target,
  rocket: Rocket,
  users: Users,
  calendar: Calendar,
};

export function ViewIconGlyph(props: {
  icon: string | null;
  className?: string;
}) {
  const Icon = ICONS[props.icon as ViewIcon] ?? Layers;
  return <Icon aria-hidden className={props.className ?? "size-3.5"} />;
}

export type FixedTab = { id: string; label: string; onSelect: () => void };

export type TabActions = {
  onSelect: (view: SavedView) => void;
  onCreate: () => void;
  onRename: (view: SavedView) => void;
  onIcon: (view: SavedView, icon: ViewIcon) => void;
  onDuplicate: (view: SavedView) => void;
  onShare: (view: SavedView) => void;
  onFavorite: (view: SavedView, on: boolean) => void;
  onHide: (view: SavedView) => void;
  onUnhide: (view: SavedView) => void;
  onDelete: (view: SavedView) => void;
  /** The saved tabs' new order after a drag (06 "Tabs"). */
  onReorder: (ids: string[]) => void;
};

/** `ids` with `moved` placed where `target` was, as a tab dropped on another. */
export function reorderTabs(
  ids: readonly string[],
  moved: string,
  target: string,
) {
  const from = ids.indexOf(moved);
  const to = ids.indexOf(target);
  if (from === -1 || to === -1 || from === to) return [...ids];
  const next = ids.filter((id) => id !== moved);
  next.splice(to, 0, moved);
  return next;
}

type TabDrag = {
  draggable: boolean;
  onDragStart: (event: DragEvent) => void;
  onDragOver: (event: DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (event: DragEvent) => void;
  onDragEnd: () => void;
};

function Tab(props: {
  active: boolean;
  dirty: boolean;
  onSelect: () => void;
  children: ReactNode;
  menu?: ReactNode;
  drag?: TabDrag;
  dropTarget?: boolean;
}) {
  return (
    <div
      role="tab"
      aria-selected={props.active}
      {...props.drag}
      className={cn(
        "group/tab flex h-8 shrink-0 items-center rounded-md text-sm",
        props.active
          ? "bg-secondary font-medium text-secondary-foreground"
          : "text-muted-foreground hover:bg-accent",
        props.dropTarget && "shadow-[-2px_0_0_0_var(--ring)]",
      )}
    >
      <button
        type="button"
        onClick={props.onSelect}
        className="flex h-8 items-center gap-1.5 rounded-md px-2.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {props.children}
        {props.dirty && (
          <span
            data-testid="unsaved-dot"
            aria-label={t("views.tabs.unsaved")}
            className="size-1.5 rounded-full bg-primary"
          />
        )}
      </button>
      {props.menu}
    </div>
  );
}

export function ViewTabs(props: {
  fixed: FixedTab[];
  activeFixed: string | null;
  views: SavedView[];
  hidden: SavedView[];
  activeView: string | null;
  dirty: boolean;
  favorites: ReadonlySet<string>;
  viewer: string | undefined;
  canCreate: boolean;
  canWriteShared: boolean;
  actions: TabActions;
}) {
  const { actions } = props;
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dragFor = (view: SavedView): TabDrag => ({
    draggable: true,
    onDragStart: (event) => {
      event.dataTransfer?.setData("text/plain", view.id);
      setDragged(view.id);
    },
    onDragOver: (event) => {
      if (!dragged || dragged === view.id) return;
      event.preventDefault();
      setOver(view.id);
    },
    onDragLeave: () => setOver((id) => (id === view.id ? null : id)),
    onDrop: (event) => {
      event.preventDefault();
      if (dragged && dragged !== view.id)
        actions.onReorder(
          reorderTabs(
            props.views.map((v) => v.id),
            dragged,
            view.id,
          ),
        );
      setDragged(null);
      setOver(null);
    },
    onDragEnd: () => {
      setDragged(null);
      setOver(null);
    },
  });
  return (
    <div
      role="tablist"
      aria-label={t("views.tabs.label")}
      className="flex min-w-0 items-center gap-1 overflow-x-auto"
    >
      {props.fixed.map((tab) => (
        <Tab
          key={tab.id}
          active={props.activeFixed === tab.id}
          dirty={props.activeFixed === tab.id && props.dirty}
          onSelect={tab.onSelect}
        >
          {tab.label}
        </Tab>
      ))}
      {props.views.map((view) => {
        const owner = view.ownerAddress === props.viewer;
        const writable = view.private ? owner : props.canWriteShared;
        return (
          <Tab
            key={view.id}
            active={props.activeView === view.id}
            dirty={props.activeView === view.id && props.dirty}
            onSelect={() => actions.onSelect(view)}
            drag={dragFor(view)}
            dropTarget={over === view.id}
            menu={
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={t("views.tabs.menu", { name: view.name })}
                  className="me-1 hidden size-6 items-center justify-center rounded-sm outline-none group-hover/tab:flex hover:bg-accent focus-visible:flex focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:flex"
                >
                  <MoreHorizontal className="size-3.5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {writable && (
                    <DropdownMenuItem onSelect={() => actions.onRename(view)}>
                      {t("views.tabs.rename")}
                    </DropdownMenuItem>
                  )}
                  {writable && (
                    <DropdownMenuItem asChild>
                      <div className="flex gap-1">
                        {VIEW_ICONS.map((icon) => (
                          <button
                            key={icon}
                            type="button"
                            aria-label={t("views.icon", { icon })}
                            onClick={() => actions.onIcon(view, icon)}
                            className={cn(
                              "rounded-sm p-1 hover:bg-accent",
                              view.icon === icon && "bg-secondary",
                            )}
                          >
                            <ViewIconGlyph icon={icon} />
                          </button>
                        ))}
                      </div>
                    </DropdownMenuItem>
                  )}
                  {props.canCreate && (
                    <DropdownMenuItem
                      onSelect={() => actions.onDuplicate(view)}
                    >
                      {t("views.tabs.duplicate")}
                    </DropdownMenuItem>
                  )}
                  {view.private && owner && (
                    <DropdownMenuItem onSelect={() => actions.onShare(view)}>
                      {t("views.tabs.share")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onSelect={() =>
                      actions.onFavorite(view, !props.favorites.has(view.id))
                    }
                  >
                    {props.favorites.has(view.id)
                      ? t("views.tabs.unfavorite")
                      : t("views.tabs.favorite")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => actions.onHide(view)}>
                    {t("views.tabs.hide")}
                  </DropdownMenuItem>
                  {writable && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => actions.onDelete(view)}
                      >
                        {t("views.tabs.delete")}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            }
          >
            <ViewIconGlyph icon={view.icon} />
            <span className="max-w-40 truncate">{view.name}</span>
            {view.private && (
              <Lock aria-label={t("views.tabs.private")} className="size-3" />
            )}
          </Tab>
        );
      })}
      {props.hidden.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="text-muted-foreground">
              {t("views.tabs.hidden", { count: props.hidden.length })}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {props.hidden.map((view) => (
              <DropdownMenuItem
                key={view.id}
                onSelect={() => actions.onUnhide(view)}
              >
                {view.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {props.canCreate && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("views.tabs.new")}
          onClick={actions.onCreate}
        >
          <Plus />
        </Button>
      )}
    </div>
  );
}

/** Create, duplicate or rename a view: name, icon and "Share with the workspace" (off by default). */
export function SaveViewDialog(props: {
  open: boolean;
  mode: "create" | "rename";
  initial?: { name: string; icon: string | null };
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: {
    name: string;
    icon: ViewIcon | null;
    shared: boolean;
  }) => Promise<void>;
}) {
  const [name, setName] = useState(props.initial?.name ?? "");
  const [icon, setIcon] = useState<ViewIcon | null>(
    (props.initial?.icon as ViewIcon) ?? "layers",
  );
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const valid = name.trim().length >= 1 && name.trim().length <= 60;
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {props.mode === "create"
              ? t("views.save.title")
              : t("views.rename.title")}
          </DialogTitle>
          {props.mode === "create" && (
            <DialogDescription>{t("views.save.description")}</DialogDescription>
          )}
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || busy) return;
            setBusy(true);
            props
              .onSubmit({ name: name.trim(), icon, shared })
              .then(() => props.onOpenChange(false))
              .catch(() => toast.error(t("views.save.failed")))
              .finally(() => setBusy(false));
          }}
        >
          <label className="flex flex-col gap-1.5 text-sm">
            {t("views.save.name")}
            <input
              autoFocus
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </label>
          {props.mode === "create" && (
            <>
              <fieldset className="flex flex-col gap-1.5 text-sm">
                <legend className="mb-1.5">{t("views.save.icon")}</legend>
                <div className="flex flex-wrap gap-1">
                  {VIEW_ICONS.map((i) => (
                    <button
                      key={i}
                      type="button"
                      aria-label={t("views.icon", { icon: i })}
                      aria-pressed={icon === i}
                      onClick={() => setIcon(i)}
                      className={cn(
                        "rounded-md p-2 hover:bg-accent",
                        icon === i && "bg-secondary",
                      )}
                    >
                      <ViewIconGlyph icon={i} className="size-4" />
                    </button>
                  ))}
                </div>
              </fieldset>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={shared}
                  onChange={(e) => setShared(e.target.checked)}
                  className="mt-0.5 size-4 accent-primary"
                />
                <span className="flex flex-col">
                  {t("views.save.shared")}
                  <span className="text-xs text-muted-foreground">
                    {shared
                      ? t("views.save.sharedHint")
                      : t("views.save.privateHint")}
                  </span>
                </span>
              </label>
            </>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => props.onOpenChange(false)}
            >
              {t("views.save.cancel")}
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {props.mode === "create"
                ? t("views.save.create")
                : t("views.rename.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  body: string;
  confirm: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => props.onOpenChange(false)}>
            {t("views.save.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              props.onConfirm();
              props.onOpenChange(false);
            }}
          >
            {props.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
