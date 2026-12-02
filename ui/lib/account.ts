// The signed-in account's document on its home (03 "Account"): the
// per-person preferences that follow the account to every device.
import { useDocumentById } from "@powerhousedao/reactor-browser";
import { Account } from "document-models/account";
import type { ActionOf, DocumentOf } from "document-model";
import { useCallback, useEffect, useMemo, useState } from "react";
import { at, dispatchAsync, type Dispatch } from "./dispatch.js";
import type { IndexApi } from "./index-api.js";
import { useIndexApi } from "./use-index-api.js";

type AccountDocument = DocumentOf<typeof Account>;
type AccountAction = ActionOf<typeof Account>;

export type Preferences = {
  "ticket.openMode"?: "panel" | "page";
  "ticket.activityOrder"?: "oldest" | "newest";
  [key: string]: unknown;
};

const accountIds = new WeakMap<IndexApi, Promise<string | undefined>>();

/** The account document's id, asked of the home once per client. */
function useAccountDocumentId(api: IndexApi | undefined) {
  const [id, setId] = useState<string>();
  useEffect(() => {
    if (!api) return;
    let promise = accountIds.get(api);
    if (!promise) {
      promise = api.account().then(
        (account) => account?.documentId,
        () => undefined,
      );
      accountIds.set(api, promise);
    }
    let current = true;
    void promise.then((value) => current && setId(value));
    return () => {
      current = false;
    };
  }, [api]);
  return id;
}

export function parsePreferences(text: string | null | undefined): Preferences {
  try {
    const value = JSON.parse(text ?? "{}") as unknown;
    return value && typeof value === "object" ? (value as Preferences) : {};
  } catch {
    return {};
  }
}

/** The account's preferences and a setter for an account-wide key. */
export function useAccountPreferences() {
  const api = useIndexApi();
  const id = useAccountDocumentId(api);
  const [document, dispatch] = useDocumentById(id);
  const account = document as AccountDocument | undefined;
  const preferences = useMemo(
    () => parsePreferences(account?.state.global.preferences),
    [account],
  );
  const set = useCallback(
    (key: string, value: unknown) =>
      dispatchAsync(
        dispatch as Dispatch<AccountAction>,
        Account.actions.setPreference({
          key,
          value: JSON.stringify(value),
          at: at(),
        }),
      ),
    [dispatch],
  );
  return { preferences, set, ready: account !== undefined };
}
