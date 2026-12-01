import { useTheme } from "@powerhousedao/reactor-browser";
import { createFileRoute } from "@tanstack/react-router";
import { Building2 } from "lucide-react";
import { EmptyState } from "../shell/empty-state.js";
import { t } from "../strings/index.js";

// First run (12 §5.10), a full page without the shell. M0 shows a placeholder.
export const Route = createFileRoute("/onboarding")({
  component: Onboarding,
});

function Onboarding() {
  useTheme();
  return (
    <main className="flex min-h-svh flex-col items-center justify-center bg-background p-8 text-foreground">
      <div className="w-full max-w-md">
        <p className="mb-6 text-center text-sm font-semibold">
          {t("app.name")}
        </p>
        <EmptyState
          icon={Building2}
          title={t("onboarding.noWorkspace.title")}
          description={t("onboarding.noWorkspace.body")}
        />
      </div>
    </main>
  );
}
