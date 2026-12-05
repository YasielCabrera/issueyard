import { useSyncExternalStore, type ReactNode } from "react";

const noChanges = () => () => undefined;

/** Renders its children only in the browser: the shell is prerendered, and reads with no server snapshot fail there. */
export function ClientOnly(props: { children: ReactNode }) {
  const onClient = useSyncExternalStore(
    noChanges,
    () => true,
    () => false,
  );
  return onClient ? props.children : null;
}
