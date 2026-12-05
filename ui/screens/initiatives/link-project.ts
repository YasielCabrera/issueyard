import { toast } from "sonner";
import { InitiativeV1 } from "../../../document-models/index.js";
import { at } from "../../lib/dispatch.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { t } from "../../strings/index.js";
import type { TicketWriter } from "../ticket/writer.js";

/**
 * Adds the ticket's project to the initiative a picker chose that doesn't
 * list it (09 "Tickets and projects"), with its toast. Resolves to whether
 * the initiative now lists the project.
 */
export async function linkProject(input: {
  writer: Pick<TicketWriter, "execute"> | undefined;
  initiativeId: string;
  projectId: string;
  projectName: string;
  initiativeName: string | null;
}): Promise<boolean> {
  if (!input.writer) {
    toast.error(t("initiatives.picker.failed"));
    return false;
  }
  try {
    await input.writer.execute(input.initiativeId, [
      InitiativeV1.actions.addInitiativeProject({
        projectId: input.projectId,
        at: at(),
      }),
    ]);
  } catch (error) {
    toast.error(errorSentence(errorCodeOf(error as Error)));
    return false;
  }
  toast(
    t("initiatives.picker.linked", {
      project: input.projectName,
      initiative: input.initiativeName ?? t("initiatives.picker.unknown"),
    }),
  );
  return true;
}
