// Status updates of an initiative (09 "Initiative detail"): a composer, the
// latest update and the earlier ones, newest first; authors edit and delete
// their own.
import { Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { InitiativeV1 } from "../../../document-models/index.js";
import { Button } from "../../components/ui/button.js";
import { at, dispatchAsync, newId, type Dispatch } from "../../lib/dispatch.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { formatRelative, t } from "../../strings/index.js";
import { Markdown, type MarkdownContext } from "../ticket/markdown.js";
import type { ViewsWorkspace } from "../views/model/workspace.js";
import { memberName } from "../views/model/workspace.js";
import type { InitiativeAction, InitiativeDocument } from "./documents.js";

const BODY_MAX = 10_000;

type Update = InitiativeDocument["state"]["global"]["updates"][number];

export function InitiativeUpdates(props: {
  document: InitiativeDocument;
  dispatch: Dispatch<InitiativeAction>;
  data: ViewsWorkspace;
  context: MarkdownContext;
  canPost: boolean;
  now?: Date;
}) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const updates = [...props.document.state.global.updates].sort((a, b) =>
    a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
  );
  const run = async (action: InitiativeAction) => {
    try {
      await dispatchAsync(props.dispatch, action);
      return true;
    } catch (error) {
      toast.error(errorSentence(errorCodeOf(error as Error)));
      return false;
    }
  };
  const post = async () => {
    const body = draft.trim();
    if (!body) return;
    if (
      await run(
        InitiativeV1.actions.addInitiativeUpdate({
          id: newId(),
          body,
          at: at(),
        }),
      )
    )
      setDraft("");
  };
  const earlier = updates.slice(1);
  const show = (update: Update) => (
    <UpdateItem
      key={update.id}
      update={update}
      data={props.data}
      context={props.context}
      now={props.now}
      editing={editing === update.id}
      mine={
        !!props.data.viewer &&
        update.author.address?.toLowerCase() === props.data.viewer
      }
      onEdit={() => setEditing(update.id)}
      onCancel={() => setEditing(null)}
      onSave={async (body) => {
        const ok = await run(
          InitiativeV1.actions.editInitiativeUpdate({
            id: update.id,
            body,
            at: at(),
          }),
        );
        if (ok) setEditing(null);
      }}
      onDelete={() =>
        void run(
          InitiativeV1.actions.deleteInitiativeUpdate({
            id: update.id,
            at: at(),
          }),
        )
      }
    />
  );
  return (
    <section
      aria-label={t("initiatives.updates.title")}
      className="flex flex-col gap-4"
    >
      <h2 className="text-sm font-medium">{t("initiatives.updates.title")}</h2>
      {props.canPost && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void post();
          }}
        >
          <textarea
            aria-label={t("initiatives.updates.composer")}
            placeholder={t("initiatives.updates.placeholder")}
            value={draft}
            maxLength={BODY_MAX}
            className="field-sizing-content min-h-16 w-full resize-none rounded-md border bg-transparent p-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="flex justify-end">
            <Button
              type="submit"
              size="sm"
              disabled={draft.trim().length === 0}
            >
              {t("initiatives.updates.post")}
            </Button>
          </div>
        </form>
      )}
      {updates.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("initiatives.updates.empty")}
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-2" data-updates="latest">
            <h3 className="text-xs text-muted-foreground">
              {t("initiatives.updates.latest")}
            </h3>
            {show(updates[0])}
          </div>
          {earlier.length > 0 && (
            <div className="flex flex-col gap-2" data-updates="earlier">
              <h3 className="text-xs text-muted-foreground">
                {t("initiatives.updates.earlier")}
              </h3>
              {earlier.map(show)}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function UpdateItem(props: {
  update: Update;
  data: ViewsWorkspace;
  context: MarkdownContext;
  now?: Date;
  editing: boolean;
  mine: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onSave: (body: string) => Promise<void>;
  onDelete: () => void;
}) {
  const { update } = props;
  const [body, setBody] = useState(update.body);
  const address = update.author.address ?? "";
  const author = memberName(
    props.data.members.find((m) => m.address === address.toLowerCase()),
    address,
  );
  return (
    <article
      className="flex flex-col gap-1 rounded-md border p-3"
      data-update={update.id}
    >
      <header className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{author}</span>
        <time dateTime={update.createdAt}>
          {formatRelative(update.createdAt, props.now)}
        </time>
        {update.editedAt && <span>{t("initiatives.updates.edited")}</span>}
        <span className="flex-1" />
        {props.mine && !props.editing && (
          <>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t("initiatives.updates.edit")}
              onClick={props.onEdit}
            >
              <Pencil aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t("initiatives.updates.delete")}
              onClick={props.onDelete}
            >
              <Trash2 aria-hidden />
            </Button>
          </>
        )}
      </header>
      {props.editing ? (
        <div className="flex flex-col gap-2">
          <textarea
            aria-label={t("initiatives.updates.edit")}
            value={body}
            maxLength={BODY_MAX}
            className="field-sizing-content min-h-16 w-full resize-none rounded-md border bg-transparent p-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={props.onCancel}>
              {t("initiatives.updates.cancel")}
            </Button>
            <Button
              size="sm"
              disabled={body.trim().length === 0}
              onClick={() => void props.onSave(body.trim())}
            >
              {t("initiatives.updates.save")}
            </Button>
          </div>
        </div>
      ) : (
        <Markdown text={update.body} context={props.context} compact />
      )}
    </article>
  );
}
