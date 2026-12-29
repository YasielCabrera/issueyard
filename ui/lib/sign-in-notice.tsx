import { userKey } from "./browser-profile.js";
import { useUser } from "@powerhousedao/reactor-browser";
import { createContext, use, useState, type ReactNode } from "react";
import { signInWithRenown } from "./sign-in.js";
import { useSignInRefused } from "./sign-in-refusal.js";
import { useCredentialRenewal } from "./use-credential-renewal.js";

export type SignInNotice =
  | { kind: "expired" }
  | {
      kind: "expiring";
      expiresAt: string;
      /** The person signed in again and Renown kept this credential. */
      kept: boolean;
      dismissed: boolean;
    };

type SignInNoticeValue = {
  notice: SignInNotice | undefined;
  /** Moves an `expiring` notice from the banner to the account menu. */
  dismiss: () => void;
  signInAgain: () => void;
};

const SignInNoticeContext = createContext<SignInNoticeValue | undefined>(
  undefined,
);

const DISMISSED_KEY = "issueyard:sign-in-notice-dismissed";

function readDismissed(): string | undefined {
  try {
    return localStorage.getItem(userKey(DISMISSED_KEY)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Watches the signed-in user's credential for the banner and the account menu. */
export function SignInNoticeProvider(props: { children: ReactNode }) {
  const status = useCredentialRenewal();
  const refused = useSignInRefused();
  const expiresAt = useUser()?.credential?.expirationDate;
  // Both name the credential by its expiry, so a new one starts afresh.
  const [dismissedExpiry, setDismissedExpiry] = useState(readDismissed);
  const [keptExpiry, setKeptExpiry] = useState<string>();

  let notice: SignInNotice | undefined;
  if (refused || status === "expired") {
    notice = { kind: "expired" };
  } else if (status === "failed" && expiresAt) {
    notice = {
      kind: "expiring",
      expiresAt,
      kept: keptExpiry === expiresAt,
      dismissed: dismissedExpiry === expiresAt,
    };
  }

  const dismiss = () => {
    if (!expiresAt) return;
    setDismissedExpiry(expiresAt);
    try {
      localStorage.setItem(userKey(DISMISSED_KEY), expiresAt);
    } catch {
      // Without storage the banner comes back at the next start.
    }
  };
  const signInAgain = () => {
    void signInWithRenown().then((outcome) => {
      if (outcome !== "kept") return;
      setKeptExpiry(expiresAt);
      // The banner says why nothing changed, also after a try from the menu.
      setDismissedExpiry(undefined);
    });
  };
  return (
    <SignInNoticeContext value={{ notice, dismiss, signInAgain }}>
      {props.children}
    </SignInNoticeContext>
  );
}

/** The sign-in notice, or undefined outside `SignInNoticeProvider`. */
export function useSignInNotice(): SignInNoticeValue | undefined {
  return use(SignInNoticeContext);
}
