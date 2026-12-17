import { ContentOutlet } from "@powerhousedao/connect/layout";
import { options } from "@powerhousedao/connect/routes/_app";
import { createFileRoute } from "@tanstack/react-router";
import { ContentSkeleton } from "../shell/content-skeleton.js";
import { ModalFrame } from "../shell/modal-frame.js";
import { OpenInApp } from "../shell/open-in-app.js";
import { SessionGate } from "../shell/session-gate.js";
import { Shell } from "../shell/shell.js";
import { SignInNoticeProvider } from "../lib/sign-in-notice.js";
import { letFirstRunOwnSignIn } from "../lib/sign-in-refusal.js";

letFirstRunOwnSignIn();

// Our shell replaces Connect's layout. It imports only from
// @powerhousedao/connect/layout, so the generic plugin's UI never loads.
export const Route = createFileRoute("/_app")({
  ...options,
  staticData: { modalFrame: ModalFrame },
  // The prerendered loading screen's content, and the layout's pending view.
  pendingComponent: ContentSkeleton,
  component: () => (
    <>
      <SignInNoticeProvider>
        <SessionGate>
          <Shell>
            <ContentOutlet />
          </Shell>
        </SessionGate>
      </SignInNoticeProvider>
      <OpenInApp />
    </>
  ),
});
