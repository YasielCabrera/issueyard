import { Link } from "@tanstack/react-router";
import { SearchX } from "lucide-react";
import { Button } from "../components/ui/button.js";
import { t } from "../strings/index.js";
import { EmptyState } from "./empty-state.js";

/** Our 404, inside the shell: unknown paths, unknown workspaces and drives. */
export function NotFound() {
  return (
    <EmptyState
      icon={SearchX}
      title={t("notFound.title")}
      description={t("notFound.body")}
      action={
        <Button asChild size="sm">
          <Link to="/">{t("notFound.home")}</Link>
        </Button>
      }
    />
  );
}
