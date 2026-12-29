import type { driveTargets } from "./drive-session.js";
import type { drivePreferences } from "./account.js";
import type { Action } from "document-model";
import { createContext, useContext } from "react";
import type { Organization } from "./organization-owner.js";
import type { useDriveOwner } from "../embedded/use-drive-owner.js";

export type DriveWrites = {
  driveId: string;
  check: () => void;
  record: (id: string, actions: readonly Action[]) => void;
  /** Forgets edits that this browser refused to store. */
  discard: (actions: readonly Action[]) => void;
  clients: WeakMap<object, object>;
  bind: (targets: ReturnType<typeof driveTargets> | undefined) => void;
  added: (documentId: string) => void;
};

export const DriveWriteContext = createContext<DriveWrites | undefined>(
  undefined,
);
export const useDriveWrites = () => useContext(DriveWriteContext);

/** Present only below a verified, single-organization Connect drive editor.
 * Desktop and standalone keep their ordinary workspace resolver and services. */
export type DriveSession = ReturnType<typeof useDriveOwner> & {
  owner: Organization;
  portal: HTMLElement;
  preferences: ReturnType<typeof drivePreferences>;
  address: string;
  href: (path: string) => string;
};
export const DriveContext = createContext<DriveSession | undefined>(undefined);
export const useDriveSession = () => useContext(DriveContext);

/** Produce a shareable URL. The editor includes the selected Connect drive,
 * while the two standalone hosts retain their existing workspace routes. */
export function publicLink(path: string, drive?: Pick<DriveSession, "href">) {
  return window.location.origin + (drive?.href(path) ?? path);
}

export const driveSettings = new Set([
  "general",
  "members",
  "projects",
  "profile",
  "preferences",
  "agents",
  "notifications",
  "github",
  "invites",
  "appearance",
  "about",
]);
