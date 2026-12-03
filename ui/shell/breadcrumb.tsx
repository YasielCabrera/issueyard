// The header breadcrumb (12 §4.2). The route on screen names its own
// segments: its `staticData.breadcrumb` is a component that renders
// <Crumbs>, so a later screen (plans, cycles, initiatives) adds its form in
// its own route file and the header never changes.
import { useParams, useRouterState } from "@tanstack/react-router";
import {
  createElement,
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "../components/ui/breadcrumb.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import { AppLink } from "../lib/links.js";
import { cn } from "../lib/utils.js";
import { t } from "../strings/index.js";

/** One step of the trail. Every segment but the last links somewhere. */
export type Segment = {
  /** Stable among its siblings. */
  id: string;
  /** Plain text, for the ellipsis menu and for measuring. */
  text: string;
  /** What the trail shows, when it is more than the text. */
  label?: ReactNode;
  href: string;
};

/** What a route gives in `staticData.breadcrumb`: renders <Crumbs>, or nothing. */
export type BreadcrumbSource = ComponentType<{
  params: Record<string, string>;
}>;

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    breadcrumb?: BreadcrumbSource;
  }
}

/**
 * The deepest matched route's breadcrumb. Only the leaf counts: a layout's
 * trail (a project's `Project › All`) would be wrong on a child screen that
 * hasn't named its own yet.
 */
export function HeaderBreadcrumb() {
  // Selects stable values only: a selector that returns a new object each
  // time makes the router's store re-render without end.
  const leaf = (state: { matches: unknown[] }) =>
    state.matches.at(-1) as
      | { routeId: string; staticData: { breadcrumb?: BreadcrumbSource } }
      | undefined;
  const routeId = useRouterState({ select: (state) => leaf(state)?.routeId });
  const Source = useRouterState({
    select: (state) => leaf(state)?.staticData.breadcrumb,
  });
  const params: Record<string, string> = useParams({ strict: false });
  // A basis of its own, not 0: the search button beside it is 20rem, and
  // with no basis the trail would get only what is left, which a narrow
  // header doesn't have. Both shrink together instead.
  return (
    <div className="flex min-w-0 flex-[1_1_12rem]">
      {/* A route's own component, declared once in its file, so it keeps
          its state across renders of the header. */}
      {Source && createElement(Source, { key: routeId, params })}
    </div>
  );
}

/**
 * How many segments to fold into the ellipsis so the rest fits, earliest
 * first. `lefts` are the segments' left edges and `right` the last one's
 * right edge, laid out in one row; `prefix` is what the ellipsis and its
 * separator add in front. The last segment always shows, truncated by CSS
 * when even it alone is too wide.
 */
export function collapsedCount(
  lefts: readonly number[],
  right: number,
  prefix: number,
  available: number,
): number {
  for (let k = 0; k < lefts.length - 1; k++) {
    const width = right - lefts[k] + (k > 0 ? prefix : 0);
    if (width <= available) return k;
  }
  return Math.max(lefts.length - 1, 0);
}

const LIST = "flex-nowrap gap-1.5 font-medium sm:gap-1.5 whitespace-nowrap";

/**
 * The trail in `text-sm font-medium`, truncating from the start: when the
 * header is narrow the earliest segments fold into an ellipsis menu so the
 * current page stays readable. An invisible copy laid out at natural width
 * gives the measurements, so folding never depends on what is shown.
 */
export function Crumbs(props: { segments: Segment[] }) {
  const { segments } = props;
  const nav = useRef<HTMLElement>(null);
  const ruler = useRef<HTMLOListElement>(null);
  const [hidden, setHidden] = useState(0);
  // The sources build a new array on every render; measure again only when
  // what the ruler shows changes.
  const shape = segments.map((s) => `${s.id}\u0000${s.text}`).join("\u0001");

  useLayoutEffect(() => {
    const box = nav.current;
    const row = ruler.current;
    if (!box || !row) return;
    const measure = () => {
      const left = (el: Element | null) =>
        el?.getBoundingClientRect().left ?? 0;
      const items = [...row.querySelectorAll("[data-crumb-ruler]")];
      if (items.length === 0) return;
      const lefts = items.map(left);
      const right = items.at(-1)!.getBoundingClientRect().right;
      const prefix =
        lefts[0] - left(row.querySelector("[data-ellipsis-ruler]"));
      setHidden(collapsedCount(lefts, right, prefix, box.clientWidth));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // The header's width changes with the window and the sidebar, and the
    // ruler's when the web font arrives.
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(row);
    return () => observer.disconnect();
  }, [shape]);

  const folded = segments.slice(0, hidden);
  const shown = segments.slice(hidden);
  return (
    <Breadcrumb
      ref={nav}
      aria-label={t("breadcrumb.label")}
      data-hidden-segments={hidden}
      className="relative min-w-0 flex-1 overflow-hidden"
    >
      <BreadcrumbList className={LIST}>
        {folded.length > 0 && (
          <>
            <BreadcrumbItem className="shrink-0">
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={t("breadcrumb.earlier")}
                  className="rounded-sm hover:text-foreground"
                >
                  <BreadcrumbEllipsis className="size-6" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {folded.map((segment) => (
                    <DropdownMenuItem key={segment.id} asChild>
                      <AppLink href={segment.href}>{segment.text}</AppLink>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </BreadcrumbItem>
            <BreadcrumbSeparator className="shrink-0" />
          </>
        )}
        {shown.map((segment, index) => {
          const last = index === shown.length - 1;
          return (
            <Fragment key={segment.id}>
              {last ? (
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage className="truncate font-medium">
                    {segment.label ?? segment.text}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              ) : (
                <>
                  <BreadcrumbItem className="shrink-0">
                    <BreadcrumbLink asChild>
                      <AppLink href={segment.href}>
                        {segment.label ?? segment.text}
                      </AppLink>
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator className="shrink-0" />
                </>
              )}
            </Fragment>
          );
        })}
      </BreadcrumbList>
      <BreadcrumbList
        ref={ruler}
        aria-hidden
        className={cn(
          LIST,
          "pointer-events-none invisible absolute start-0 top-0 w-max",
        )}
      >
        <li data-ellipsis-ruler className="inline-flex size-6" />
        <BreadcrumbSeparator />
        {segments.map((segment, index) => (
          <Fragment key={segment.id}>
            {index > 0 && <BreadcrumbSeparator />}
            <li data-crumb-ruler className="inline-flex">
              {segment.text}
            </li>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
