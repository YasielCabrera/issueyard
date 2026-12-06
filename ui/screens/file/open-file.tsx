// The Connect page behind `<CONNECT_URL>/file/<opaque id>`, the link a
// GitHub issue carries for an attachment (08 "Body rendering"). It asks the
// Switchboard which ticket the id belongs to and opens that ticket; an
// unknown id and a ticket the caller can't read look the same.
import { FileX, LoaderCircle, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import {
  GitHubApiError,
  useHostedGitHubApi,
  type HostedGitHubApi,
} from "../../lib/github-api.js";
import { paths, useGo } from "../../lib/links.js";
import { EmptyState } from "../../shell/empty-state.js";
import { t } from "../../strings/index.js";

type Outcome = "opening" | "notFound" | "unreachable";

export function OpenFileRoute(props: { fileId: string }) {
  return <OpenFile fileId={props.fileId} api={useHostedGitHubApi()} />;
}

export function OpenFile(props: {
  fileId: string;
  api: HostedGitHubApi | undefined;
}) {
  const go = useGo();
  const { api, fileId } = props;
  const [outcome, setOutcome] = useState<Outcome>("opening");
  useEffect(() => {
    if (!api) return;
    let current = true;
    api.file(fileId).then(
      (target) => {
        if (!current) return;
        if (target.workspaceSlug && target.ticketKey)
          go(paths.ticket(target.workspaceSlug, target.ticketKey), {
            replace: true,
          });
        else setOutcome("notFound");
      },
      (error: unknown) => {
        if (!current) return;
        setOutcome(
          error instanceof GitHubApiError &&
            (error.code === "NOT_FOUND" || error.code === "UNAUTHENTICATED")
            ? "notFound"
            : "unreachable",
        );
      },
    );
    return () => {
      current = false;
    };
  }, [api, fileId, go]);

  if (outcome === "notFound")
    return (
      <EmptyState
        icon={FileX}
        title={t("file.notFound.title")}
        description={t("file.notFound.body")}
      />
    );
  if (outcome === "unreachable")
    return (
      <EmptyState
        icon={WifiOff}
        title={t("file.unreachable.title")}
        description={t("file.unreachable.body")}
      />
    );
  return (
    <div
      role="status"
      className="flex h-full min-h-64 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <LoaderCircle aria-hidden className="size-4 animate-spin" />
      {t("file.opening")}
    </div>
  );
}
