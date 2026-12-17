import { Search } from "lucide-react";
import { useRef } from "react";
import { t } from "../../../strings/index.js";

/** Menus longer than this get a search field. */
const SEARCH_FROM = 8;

export const searches = (count: number) => count >= SEARCH_FROM;

export const matches = (query: string, ...texts: string[]) =>
  texts.some((text) => text.toLowerCase().includes(query.trim().toLowerCase()));

/** A search field at the top of a dropdown menu. Arrow Down goes to its items. */
export function MenuSearch(props: {
  query: string;
  onChange: (query: string) => void;
  /** Nothing matches the query. */
  empty: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  return (
    <>
      <div
        ref={row}
        className="sticky -top-1 z-10 -mx-1 -mt-1 mb-1 flex items-center gap-2 border-b bg-popover px-3"
      >
        <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          aria-label={t("settings.myAgents.search")}
          placeholder={t("settings.myAgents.search")}
          value={props.query}
          autoComplete="off"
          className="h-9 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          onChange={(event) => props.onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              row.current?.parentElement
                ?.querySelector<HTMLElement>("[role^=menuitem]")
                ?.focus();
            }
            // The menu would take any other key as a jump to an item.
            if (event.key !== "Escape" && event.key !== "Tab")
              event.stopPropagation();
          }}
        />
      </div>
      {props.empty && (
        <p
          role="status"
          className="px-2 py-1.5 text-sm wrap-anywhere text-muted-foreground"
        >
          {t("settings.myAgents.noMatch", { query: props.query.trim() })}
        </p>
      )}
    </>
  );
}
