import { createContext, useContext } from "react";

/** What an inbox item asks the issue page to highlight (11 "What each type stores and opens"). */
export type IssueFocus = {
  commentId?: string;
  description?: boolean;
  /** Opens "Changes that didn't apply" (`edit_not_applied`). */
  unapplied?: boolean;
};

export const IssueFocusContext = createContext<IssueFocus | null>(null);

export const useIssueFocus = () => useContext(IssueFocusContext);
