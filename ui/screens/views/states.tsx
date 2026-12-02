// Empty and loading states of 06 "Empty and loading states".
import { CloudOff, Columns3, SearchX, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.js";
import { Skeleton } from "../../components/ui/skeleton.js";
import { t } from "../../strings/index.js";
import type { ListStatus } from "./data/use-ticket-list.js";

function Empty(props: {
  icon: ReactNode;
  title: string;
  body?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center"
    >
      <span className="text-muted-foreground [&_svg]:size-8">{props.icon}</span>
      <p className="text-sm font-medium">{props.title}</p>
      {props.body && (
        <p className="text-xs text-muted-foreground">{props.body}</p>
      )}
      <div className="mt-2 flex gap-2">{props.action}</div>
    </div>
  );
}

function Loading() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 150);
    return () => clearTimeout(timer);
  }, []);
  if (!show) return null;
  return (
    <div aria-label={t("views.state.loading")} className="flex gap-3 p-4">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="flex w-[348px] flex-col gap-2 rounded-md bg-kanban-column p-2"
        >
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ))}
    </div>
  );
}

export function ListState(props: {
  status: ListStatus;
  empty: boolean;
  filtered: boolean;
  search: string;
  myTicketsEmpty?: "assigned" | "created" | "agent";
  onClear: () => void;
  onDiscard?: () => void;
  onRetry: () => void;
  onSearchAll?: () => void;
  children: ReactNode;
}) {
  const { status } = props;
  if (status.kind === "offline")
    return (
      <Empty
        icon={<CloudOff />}
        title={t("views.state.offline")}
        body={t("views.state.offlineBody")}
      />
    );
  if (status.kind === "error") {
    if (status.code === "LIMIT_EXCEEDED")
      return (
        <Empty icon={<Columns3 />} title={t("views.state.tooManyGroups")} />
      );
    return (
      <Empty
        icon={<TriangleAlert />}
        title={t("views.state.error")}
        action={
          <Button size="sm" onClick={props.onRetry}>
            {t("views.state.retry")}
          </Button>
        }
      />
    );
  }
  if (status.kind === "loading") return <Loading />;
  if (props.empty && props.search)
    return (
      <Empty
        icon={<SearchX />}
        title={t("views.state.noSearch", { term: props.search })}
        action={
          props.onSearchAll && (
            <Button size="sm" variant="outline" onClick={props.onSearchAll}>
              {t("views.state.searchAll")}
            </Button>
          )
        }
      />
    );
  if (props.empty && props.myTicketsEmpty)
    return (
      <Empty
        icon={<SearchX />}
        title={t(`views.state.my.${props.myTicketsEmpty}`)}
      />
    );
  if (props.empty && props.filtered)
    return (
      <Empty
        icon={<SearchX />}
        title={t("views.state.noMatch")}
        action={
          <>
            <Button size="sm" onClick={props.onClear}>
              {t("views.filter.clear")}
            </Button>
            {props.onDiscard && (
              <Button size="sm" variant="outline" onClick={props.onDiscard}>
                {t("views.edit.discard")}
              </Button>
            )}
          </>
        }
      />
    );
  return <>{props.children}</>;
}
