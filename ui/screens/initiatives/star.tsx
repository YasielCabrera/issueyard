import { Star } from "lucide-react";
import { useCallback, useMemo } from "react";
import { Button } from "../../components/ui/button.js";
import { usePreferenceState, useSetPreference } from "../../lib/account.js";
import { cn } from "../../lib/utils.js";
import { t } from "../../strings/index.js";

type Favorite = { id: string; kind: string; position: number };

/** The viewer's favorites in a workspace, in order, and the star's writer (09 "Favorites"). */
export function useInitiativeStar(workspaceId: string, initiativeId: string) {
  const account = usePreferenceState();
  const setPreference = useSetPreference();
  const stored =
    account.status === "ready"
      ? (
          account.preferences.favorites as
            | Record<string, Favorite[]>
            | undefined
        )?.[workspaceId]
      : undefined;
  const list = useMemo(() => stored ?? [], [stored]);
  const starred = list.some((f) => f.id === initiativeId);
  const toggle = useCallback(() => {
    const position =
      list.reduce((most, f) => Math.max(most, f.position), -1) + 1;
    return setPreference({
      key: "favorites",
      scope: workspaceId,
      itemId: initiativeId,
      value: starred
        ? null
        : { id: initiativeId, kind: "initiative", position },
    });
  }, [list, setPreference, workspaceId, initiativeId, starred]);
  return { starred, toggle };
}

export function StarButton(props: {
  starred: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className={cn("size-7", props.className)}
      aria-pressed={props.starred}
      aria-label={t(
        props.starred ? "initiatives.star.remove" : "initiatives.star.add",
      )}
      onClick={props.onToggle}
    >
      <Star
        aria-hidden
        className={cn("size-4", props.starred && "fill-current")}
      />
    </Button>
  );
}
