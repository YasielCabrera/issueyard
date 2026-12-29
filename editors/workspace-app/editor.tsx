import { driveText } from "../../ui/strings/drive.js";
import { useSetPHAppConfig, useUser } from "@powerhousedao/reactor-browser";
import type { EditorProps } from "document-model";
import { lazy, Suspense } from "react";
import { useSelectedDriveSafe } from "../../ui/lib/reactor.js";

import { editorConfig } from "./config.js";

// Only an installed editor constructs the drive router. Desktop and cloud
// initialize the same file routes with their own Connect route tree.
const WorkspaceEditor = lazy(async () => ({
  default: (await import("../../ui/embedded/workspace.js")).DriveApp,
}));

/** Connect owns drive selection, the current identity and the worker lifetime. */
export default function Editor(_props: EditorProps) {
  useSetPHAppConfig(editorConfig);
  const [drive] = useSelectedDriveSafe();
  const address = useUser()?.address.toLowerCase();
  if (!drive) return <p role="status">{driveText("drive.opening")}</p>;
  return (
    <Suspense fallback={<p role="status">{driveText("drive.opening")}</p>}>
      <WorkspaceEditor
        key={(address ?? "") + ":" + drive.header.id}
        address={address}
        driveId={drive.header.id}
      />
    </Suspense>
  );
}
