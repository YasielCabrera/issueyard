import { Link } from "@tanstack/react-router";
import { Button } from "../components/ui/button.js";
import { t } from "../strings/index.js";
import { Scenery } from "./art.js";

/** Our 404, inside the shell: unknown paths, unknown workspaces and drives.
 * The courtyard, faded at its edges, stands where the icon would. */
export function NotFound() {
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
