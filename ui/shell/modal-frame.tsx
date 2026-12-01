import type { ModalFrameProps } from "@powerhousedao/connect/layout";
import { ModalDialog } from "@powerhousedao/connect/layout";

/** Core's modals (login, createDocument, confirmations) in our dialog look:
 * 440 px, popover surface, modal shadow. Core's own content and buttons
 * keep their markup, so they are styled from here. */
export function ModalFrame({
  title,
  titleId,
  actions,
  children,
}: ModalFrameProps) {
  return (
    <ModalDialog
      labelledBy={titleId}
      className="elevation-modal w-[440px] max-w-[calc(100vw-2rem)] rounded-lg bg-popover p-6 text-popover-foreground backdrop:bg-black/40 [&_button]:rounded-md [&_button]:text-sm"
    >
      <h2 id={titleId} className="text-lg font-semibold leading-snug">
        {title}
      </h2>
      <div className="mt-3 text-sm text-muted-foreground">{children}</div>
      <footer className="mt-6 flex justify-end gap-2">{actions}</footer>
    </ModalDialog>
  );
}
