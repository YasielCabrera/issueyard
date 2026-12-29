import { useRenownAuthAsync, useUser } from "@powerhousedao/reactor-browser";
import { Link, useLocation } from "@tanstack/react-router";
import { Button } from "../components/ui/button.js";
import { browserProfile } from "../lib/browser-profile.js";
import { t } from "../strings/index.js";
import { Scenery } from "./art.js";
import { EmptyState } from "./empty-state.js";

/** Our 404, inside the shell: unknown paths, unknown workspaces and drives.
 * The courtyard, faded at its edges, stands where the icon would. */
export function NotFound() {
  const signedIn = useUser() !== undefined;
  const { state } = useRenownAuthAsync();
  const { pathname } = useLocation();
  // Before a sign-in, a browser can't tell a wrong link from a private one.
  if (browserProfile() && !signedIn)
    return state === "resolving" ? null : (
      <EmptyState
        art="error"
        size="md"
        title={t("notFound.signIn.title")}
        description={t("notFound.signIn.body")}
        action={
          <Button asChild>
            <a
              href={`/onboarding?${new URLSearchParams({ next: pathname }).toString()}`}
            >
              {t("onboarding.signIn")}
            </a>
          </Button>
        }
      />
    );
  return (
    <div className="flex h-full min-h-64 flex-col items-center justify-center gap-1 p-8 text-center">
      <Scenery
        sizes="420px"
        className="mb-4 aspect-video w-[min(420px,70%)] [mask-image:radial-gradient(closest-side,#000_60%,transparent)]"
      />
      <p className="text-sm font-medium">{t("notFound.title")}</p>
      <p className="text-xs text-muted-foreground">{t("notFound.body")}</p>
      <div className="mt-4">
        <Button asChild size="sm">
          <Link to="/">{t("notFound.home")}</Link>
        </Button>
      </div>
    </div>
  );
}
