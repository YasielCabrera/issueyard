import { addRemoteDrive } from "@powerhousedao/reactor-browser";
import { LoaderCircle, RotateCw } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { errorSentence } from "../../lib/errors.js";
import {
  errorCode,
  type AccountInfo,
  type IndexApi,
  type Membership,
} from "../../lib/index-api.js";
import { lastWorkspace, rememberWorkspace, useGo } from "../../lib/links.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import {
  attachOnSwitchboard,
  keepsLocalCopy,
} from "../../lib/window-reactor.js";
import { spotForError } from "../../shell/art.js";
import { EmptyState } from "../../shell/empty-state.js";
import { t } from "../../strings/index.js";
import { slugFromName, slugProblem } from "./slug.js";

/** Adds the remote for a drive the Switchboard at `origin` serves, once. */
export type AttachDrive = (origin: string, driveId: string) => Promise<void>;

export const attachRemoteDrive: AttachDrive = async (origin, driveId) => {
  if (!keepsLocalCopy()) return attachOnSwitchboard(origin, driveId);
  await addRemoteDrive(`${origin}/d/${driveId}`, driveId, {
    awaitInitialSync: true,
  });
};

const liveMemberships = (account: AccountInfo) =>
  account.memberships.filter((m) => m.leftAt === null);

/**
 * The workspace `/` should open: the last one on this device, else the first.
 * Undefined when the account has no membership, which is the create-workspace page.
 */
export function workspaceToOpen(
  memberships: readonly Membership[],
): Membership | undefined {
  if (memberships.length === 0) return undefined;
  const last = lastWorkspace();
  return memberships.find((m) => m.slug === last) ?? memberships[0];
}

/**
 * The page `?next=` names, when it is in the workspace that opens: after a
 * restore the window comes back through this step, which attaches the
 * workspace's drive again, and then opens About (15 "What the window shows").
 */
export function nextInWorkspace(
  search: string,
  slug: string,
): string | undefined {
  const next = new URLSearchParams(search).get("next");
  if (!next) return undefined;
  return next === `/${slug}` || next.startsWith(`/${slug}/`) ? next : undefined;
}

/**
 * The first run after sign-in (04 "First run", steps 4 and 7): the account
 * on the home Switchboard, then the first workspace for an account with no
 * membership. An account that has workspaces opens the last one.
 */
export function AccountStep(props: {
  /** The home Switchboard's origin; the local one on a desktop. */
  origin: string;
  api?: IndexApi;
  attach?: AttachDrive;
}) {
  const fromContext = useIndexApi();
  const api = props.api ?? fromContext;
  const attach = props.attach ?? attachRemoteDrive;
  const go = useGo();
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "failed"; code: string }
    | { kind: "ready"; account: AccountInfo }
  >({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  const open = useCallback(
    async (membership: { slug: string; driveId: string; ownerUrl: string }) => {
      await attach(membership.ownerUrl, membership.driveId);
      rememberWorkspace(membership.slug);
      go(
        nextInWorkspace(window.location.search, membership.slug) ??
          `/${membership.slug}`,
      );
    },
    [attach, go],
  );

  useEffect(() => {
    if (!api) return;
    const alive = { current: true };
    void (async () => {
      try {
        const account = (await api.account()) ?? (await api.createAccount());
        await attach(props.origin, account.driveId).catch(() => undefined);
        const memberships = liveMemberships(account);
        if (!alive.current) return;
        const target = workspaceToOpen(memberships);
        if (target) await open(target);
        else setState({ kind: "ready", account });
      } catch (error) {
        if (alive.current) setState({ kind: "failed", code: errorCode(error) });
      }
    })();
    return () => {
      alive.current = false;
    };
  }, [api, attach, open, props.origin, attempt]);

  if (state.kind === "failed") {
    return (
      <EmptyState
        art={spotForError(state.code)}
        size="md"
        title={
          state.code === "ACCOUNT_NOT_ALLOWED"
            ? t("onboarding.home.notAllowed.title")
            : t("onboarding.account.failed.title")
        }
        description={
          state.code === "ACCOUNT_NOT_ALLOWED"
            ? t("onboarding.home.notAllowed.body")
            : errorSentence(state.code)
        }
        action={
          <Button
            onClick={() => {
              setState({ kind: "loading" });
              setAttempt((n) => n + 1);
            }}
          >
            <RotateCw aria-hidden />
            {t("onboarding.retry")}
          </Button>
        }
      />
    );
  }
  if (state.kind === "loading" || !api) {
    return <Pending label={t("onboarding.account.loading")} />;
  }
  return (
    <CreateWorkspaceForm
      api={api}
      onCreated={(created) =>
        open({
          slug: created.slug,
          driveId: created.driveId,
          ownerUrl: props.origin,
        })
      }
    />
  );
}

function Pending(props: { label: string }) {
  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <LoaderCircle aria-hidden className="size-4 animate-spin" />
      {props.label}
    </p>
  );
}

/**
 * Name and slug (12 §5.10). The slug follows the name until the user edits
 * it; its pattern is checked while typing and whether it is free on submit.
 */
export function CreateWorkspaceForm(props: {
  api: IndexApi;
  onCreated: (created: { slug: string; driveId: string }) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [phase, setPhase] = useState<"idle" | "creating" | "opening">("idle");
  // A workspace created before its drive failed to open: Retry opens it
  // again rather than creating it a second time, which SLUG_TAKEN refuses.
  const [created, setCreated] = useState<{ slug: string; driveId: string }>();
  const [error, setError] = useState<{
    field: "name" | "slug" | "form";
    code: string;
  }>();
  const shownSlug = slugEdited ? slug : slugFromName(name);
  const problem = shownSlug === "" ? null : slugProblem(shownSlug);
  const canSubmit =
    phase === "idle" &&
    (created !== undefined ||
      (name.trim().length > 0 && shownSlug !== "" && problem === null));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setError(undefined);
    let workspace = created;
    if (!workspace) {
      setPhase("creating");
      try {
        workspace = await props.api.createWorkspace({
          name: name.trim(),
          slug: shownSlug,
        });
        setCreated(workspace);
      } catch (failure) {
        const code = errorCode(failure);
        setError({
          field: code.startsWith("SLUG")
            ? "slug"
            : code === "NAME_INVALID"
              ? "name"
              : "form",
          code,
        });
        setPhase("idle");
        return;
      }
    }
    setPhase("opening");
    try {
      await props.onCreated(workspace);
    } catch (failure) {
      setError({ field: "form", code: errorCode(failure) });
      setPhase("idle");
    }
  }

  return (
    <form className="flex flex-col gap-6" onSubmit={(e) => void submit(e)}>
      <div className="flex flex-col gap-1 text-center">
        <h1 className="text-lg font-semibold">
          {t("onboarding.workspace.title")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t("onboarding.workspace.body")}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="workspace-name">{t("onboarding.workspace.name")}</Label>
        <Input
          id="workspace-name"
          autoFocus
          maxLength={80}
          disabled={created !== undefined}
          value={name}
          placeholder={t("onboarding.workspace.namePlaceholder")}
          aria-invalid={error?.field === "name" || undefined}
          onChange={(e) => setName(e.target.value)}
        />
        {error?.field === "name" && <FieldError code={error.code} />}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="workspace-slug">{t("onboarding.workspace.slug")}</Label>
        <Input
          id="workspace-slug"
          value={shownSlug}
          maxLength={40}
          disabled={created !== undefined}
          spellCheck={false}
          aria-invalid={
            problem !== null || error?.field === "slug" || undefined
          }
          aria-describedby="workspace-slug-hint"
          onChange={(e) => {
            setSlugEdited(true);
            setSlug(e.target.value.toLowerCase());
          }}
        />
        {problem === "reserved" ? (
          <p className="text-xs text-destructive-text" role="alert">
            {t("onboarding.workspace.slugReserved")}
          </p>
        ) : error?.field === "slug" ? (
          <FieldError code={error.code} />
        ) : (
          <p
            id="workspace-slug-hint"
            className={
              problem === "pattern"
                ? "text-xs text-destructive-text"
                : "text-xs text-muted-foreground"
            }
          >
            {t("onboarding.workspace.slugHint")}
          </p>
        )}
      </div>
      {error?.field === "form" && <FieldError code={error.code} />}
      <Button type="submit" size="lg" className="w-full" disabled={!canSubmit}>
        {phase === "idle"
          ? created
            ? t("onboarding.retry")
            : t("onboarding.workspace.create")
          : phase === "creating"
            ? t("onboarding.workspace.creating")
            : t("onboarding.workspace.opening")}
      </Button>
    </form>
  );
}

function FieldError(props: { code: string }) {
  return (
    <p className="text-xs text-destructive-text" role="alert">
      {errorSentence(props.code)}
    </p>
  );
}
