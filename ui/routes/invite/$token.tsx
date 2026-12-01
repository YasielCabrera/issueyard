import { createFileRoute } from "@tanstack/react-router";
import { MailOpen } from "lucide-react";
import { EmptyState } from "../../shell/empty-state.js";
import { t } from "../../strings/index.js";

// Accept an invite (12 §5.10), a full page without the shell. M8.
export const Route = createFileRoute("/invite/$token")({
  component: () => (
    <main className="flex min-h-svh items-center justify-center bg-background p-8 text-foreground">
      <EmptyState
        icon={MailOpen}
        title={t("invite.title")}
        description={t("invite.body")}
      />
    </main>
  ),
});
