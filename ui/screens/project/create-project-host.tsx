// One create-project dialog for the sidebar, the switcher and the
// new-ticket dialog (12 §4.1, §5.2). `slug` opens the new project;
// without it the caller stays where it is.
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { paths, useGo } from "../../lib/links.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { CreateProjectDialog } from "./create-project-dialog.js";

export type CreateProjectTarget = {
  workspaceId: string;
  slug?: string;
};

const CreateProjectContext = createContext<
  (target: CreateProjectTarget) => void
>(() => undefined);

/** Opens the shell's create-project dialog. */
export const useCreateProject = () => useContext(CreateProjectContext);

export function CreateProjectHost(props: { children: ReactNode }) {
  const api = useIndexApi();
  const go = useGo();
  const [target, setTarget] = useState<CreateProjectTarget | null>(null);
  const open = useCallback((next: CreateProjectTarget) => setTarget(next), []);
  return (
    <CreateProjectContext.Provider value={open}>
      {props.children}
      {target && (
        <CreateProjectDialog
          open
          onOpenChange={(next) => {
            if (!next) setTarget(null);
          }}
          api={api}
          workspaceId={target.workspaceId}
          onCreated={(created) => {
            if (target.slug) go(paths.project(target.slug, created.key));
          }}
        />
      )}
    </CreateProjectContext.Provider>
  );
}
