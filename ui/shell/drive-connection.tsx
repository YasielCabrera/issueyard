import { getPHStore } from "@powerhousedao/reactor-browser";
import { useEffect, useState } from "react";
import { Button } from "../components/ui/button.js";
import {
  pullDrive,
  reconnectDrive,
  sendFirstEdits,
} from "../lib/browser-drive.js";
import { browserProfile } from "../lib/browser-profile.js";
import { useOptionalWorkspace } from "../lib/workspace-context.js";
import { driveText } from "../strings/drive.js";

const EVERY = 15000;

/** Keeps a browser drive syncing. If its connection can't be restored, only a
 * new Reactor start helps: adding the drive again would skip changes that
 * others made while this browser was offline. */
export function DriveConnection() {
  const data = useOptionalWorkspace();
  // Restricted projects have drives of their own, with the same gaps.
  const drives = JSON.stringify(
    data
      ? [
          data.driveId,
          ...new Set(
            data.workspace.state.global.projects
              .map((p) => p.driveId)
              .filter((id) => id !== data.driveId),
          ),
        ]
      : [],
  );
  const [lost, setLost] = useState(false);
  useEffect(() => {
    const [primary, ...restricted] = JSON.parse(drives) as string[];
    if (!primary || !browserProfile()) return;
    const missing = new Map<string, number>();
    const attached = () => [
      primary,
      ...restricted.filter((id) =>
        getPHStore()?.drives?.some((drive) => drive.header.id === id),
      ),
    ];
    let stopped = false;
    const check = async () => {
      if (!navigator.onLine) return;
      let alone = false;
      for (const id of attached()) {
        const times = (await pullDrive(id)) ? 0 : (missing.get(id) ?? 0) + 1;
        missing.set(id, times);
        // The first open adds the connection after the list is on screen.
        alone ||= times > 1;
      }
      if (!stopped) setLost(alone);
    };
    const run = () => void check();
    for (const id of attached()) sendFirstEdits(id).catch(() => undefined);
    run();
    const timer = setInterval(run, EVERY);
    window.addEventListener("online", run);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("online", run);
      setLost(false);
    };
  }, [drives]);
  if (!lost) return null;
  return (
    <div role="alert" className="flex items-center gap-2 text-xs">
      <span title={driveText("drive.reload.hint")}>
        {driveText("drive.disconnected")}
      </span>
      <Button size="xs" variant="outline" onClick={reconnectDrive}>
        {driveText("drive.reload")}
      </Button>
    </div>
  );
}
