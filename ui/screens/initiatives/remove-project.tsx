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
 * Unlinking a project leaves its tickets linked (09 "Tickets and projects"):
 * the dialog says how many stay and offers "Also unlink N tickets".
 */
export function RemoveProjectDialog(props: {
  projectName: string;
  linkedTickets: number;
  onCancel: () => void;
  onConfirm: (alsoUnlinkTickets: boolean) => void;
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
              count: props.linkedTickets,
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
          {props.linkedTickets > 0 && (
            <Button onClick={() => props.onConfirm(true)}>
              {t("initiatives.removeProject.alsoTickets", {
                count: props.linkedTickets,
              })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
