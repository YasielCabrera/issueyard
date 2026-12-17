import { ExternalLink, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import type { RenownPage } from "../lib/host-key.js";
import { t } from "../strings/index.js";
import { Failure, type FailureDetail } from "./failure.js";
import { Button } from "./ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog.js";

/** A dialog that follows an approval a person gives on Renown's page. */
export function RenownDialog(props: {
  title: string;
  text: string | undefined;
  /** The approval is under way. */
  waiting: boolean;
  /** Renown's page, once it opened. */
  page?: RenownPage | undefined;
  failure?:
    | { title: string; text: string; details?: readonly FailureDetail[] }
    | undefined;
  /** The button that closes the dialog, unless `action` is all it needs. */
  close?: string | undefined;
  action?: ReactNode;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="pe-6 leading-snug wrap-anywhere">
            {props.title}
          </DialogTitle>
          <DialogDescription role="status">{props.text}</DialogDescription>
        </DialogHeader>
        {props.failure && <Failure {...props.failure} />}
        <DialogFooter className="sm:items-center">
          {props.waiting && (
            <LoaderCircle
              aria-hidden
              className="size-4 animate-spin self-center text-muted-foreground sm:me-auto"
            />
          )}
          {props.close && (
            <Button type="button" variant="ghost" onClick={props.onClose}>
              {props.close}
            </Button>
          )}
          {props.waiting && props.page && (
            <Button type="button" variant="outline" onClick={props.page.reopen}>
              <ExternalLink aria-hidden />
              {t("settings.agents.openRenown")}
            </Button>
          )}
          {props.action}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
