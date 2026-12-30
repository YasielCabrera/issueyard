import { t } from "../strings/index.js";
import { Button } from "./ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog.js";

/** One question before an action. `onConfirm` closes the dialog itself. */
export function ConfirmDialog(props: {
  open?: boolean;
  title: string;
  body: string;
  confirm: string;
  /** The confirm button's look; destructive by default. */
  variant?: "default" | "destructive";
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={props.open ?? true}
      onOpenChange={(open) => !open && props.onClose()}
    >
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant={props.variant ?? "destructive"}
            onClick={props.onConfirm}
          >
            {props.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
