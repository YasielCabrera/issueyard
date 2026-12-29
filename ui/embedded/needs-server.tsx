import type { ReactNode } from "react";
import { Failure } from "../components/failure.js";
import { Button } from "../components/ui/button.js";
import { useDriveSession } from "../lib/drive-context.js";
import { driveText } from "../strings/drive.js";

/**
 * For a view that only the server can fill: says so while the installed
 * editor can't reach it, in place of `children`, an endless "Loading".
 */
export function NeedsServer({ children }: { children?: ReactNode }) {
  const drive = useDriveSession();
  if (!drive || drive.api || (drive.online && !drive.unavailable))
    return children;
  return (
    <div className="p-4">
      <Failure
        role="status"
        title={driveText("drive.view.offline")}
        action={
          <Button size="sm" variant="outline" onClick={drive.retry}>
            {driveText("drive.setup.retry")}
          </Button>
        }
      />
    </div>
  );
}
