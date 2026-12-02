import { Outlet, useChildMatches } from "@tanstack/react-router";
import type { ReactNode } from "react";

/** A layout's child, or `index` at the layout's own URL. builder-tools
 * 6.3.0-dev.17 refuses a layout and an `index.tsx` at one URL (Q1,
 * spikes/q01), so a layout renders its index page itself. */
export function LayoutOutlet(props: { readonly index: ReactNode }) {
  const children = useChildMatches();
  return children.length > 0 ? <Outlet /> : props.index;
}

/** Whether `pathname` is the layout URL `url` itself. Static segments match
 * case-insensitively, so the comparison does too. */
export function isLayoutUrl(pathname: string, url: string) {
  const trim = (path: string) => path.replace(/\/+$/, "").toLowerCase();
  return trim(pathname) === trim(url);
}
