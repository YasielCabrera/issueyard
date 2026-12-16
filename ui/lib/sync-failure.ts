import { t, type MessageKey } from "../strings/index.js";

/** The reasons github-sync stores as a plain sentence (08 "UI"). */
const KNOWN: Partial<Record<string, string>> = {
  "Reconnect needed": "reconnect",
  "GitHub can't be reached.": "unreachable",
  "The repository can't be read with this connection.": "unreadable",
  "Issues are disabled on this repository.": "issuesOff",
  "GitHub refused the request.": "refused",
};

export type SyncFailure = {
  /** What stopped the sync. */
  title: string;
  /** What to do next. */
  text: string;
  /** The connection must be connected again. */
  reconnect: boolean;
  /** The stored error, when the title leaves something of it out. */
  raw?: string;
};

const ANSWERED = /^GitHub answered \d+\.$/;

/**
 * Why an issue wasn't sent to GitHub. github-sync stores these as sentences,
 * such as "acme/api is archived on GitHub"; only a status needs words.
 */
export const pushFailure = (error: string) =>
  ANSWERED.test(error) ? t("github.syncError.answered") : error;

/** A repository's stored sync error in plain words, with what to do next. */
export function syncFailure(error: string): SyncFailure {
  const known = KNOWN[error];
  const reason = known ?? (ANSWERED.test(error) ? "answered" : "other");
  return {
    title: t(`github.syncError.${reason}` as MessageKey),
    text: t(`github.syncError.${reason}.next` as MessageKey),
    reconnect: reason === "reconnect",
    ...(known ? {} : { raw: error }),
  };
}
