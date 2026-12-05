import { createContext, useContext } from "react";

/** What an inbox item asks the ticket page to highlight (11 "What each type stores and opens"). */
export type TicketFocus = {
  commentId?: string;
  description?: boolean;
  /** Opens "Changes that didn't apply" (`edit_not_applied`). */
  unapplied?: boolean;
};

export const TicketFocusContext = createContext<TicketFocus | null>(null);

export const useTicketFocus = () => useContext(TicketFocusContext);
