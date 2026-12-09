import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { t } from "../../strings/index.js";

/**
 * Unlinking a project leaves its issues linked (09 "Issues and projects"):
 * the dialog says how many stay and offers "Also unlink N issues".
 */
export function RemoveProjectDialog(props: {
  projectName: string;
  linkedIssues: number;
  onCancel: () => void;
  onConfirm: (alsoUnlinkIssues: boolean) => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && props.onCancel()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>
            {t("initiatives.removeProject.title", { name: props.projectName })}
          </DialogTitle>
          <DialogDescription>
            {t("initiatives.removeProject.body", {
              count: props.linkedIssues,
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onCancel}>
            {t("initiatives.removeProject.cancel")}
          </Button>
          <Button variant="outline" onClick={() => props.onConfirm(false)}>
            {t("initiatives.removeProject.confirm")}
          </Button>
          {props.linkedIssues > 0 && (
            <Button onClick={() => props.onConfirm(true)}>
              {t("initiatives.removeProject.alsoIssues", {
                count: props.linkedIssues,
              })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
