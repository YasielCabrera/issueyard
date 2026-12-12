import { Navigate, useRouterState } from "@tanstack/react-router";
import { isNameGateQuiet, useAccount } from "../lib/account.js";

/** Sends an account with no name to the name step and back to this page (04 "First run"). */
export function NameGate() {
  const account = useAccount();
  const location = useRouterState({ select: (state) => state.location });
  const unnamed = account.status === "ready" && !account.displayName;
  // While the router leaves for the name step, the shell still renders at its location.
  const leaving = location.pathname === "/onboarding";
  if (!unnamed || leaving || isNameGateQuiet()) return null;
  return (
    <Navigate
      to="/onboarding"
      search={{ next: location.href, for: "name" }}
      replace
    />
  );
}
