import { organizationPath } from "../../lib/organization-route.js";
import { LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button.js";
import { showSavedNameUntilSynced } from "../../lib/account.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import type {
  AccountInfo,
  IndexApi,
  IndexRole,
  InvitePreview,
  OwnerMembership,
} from "../../lib/index-api.js";
import { forgetAccount } from "../../lib/last-account.js";
import { saveAccountName } from "../../lib/member-names.js";
import {
  forgetPendingOwner,
  rememberPendingOwner,
} from "../../lib/start/memberships.js";
import { Spot, spotForError } from "../../shell/art.js";
import { EmptyState } from "../../shell/empty-state.js";
import { t, type MessageKey } from "../../strings/index.js";
import { NameStep } from "../onboarding/name-step.js";
import { desktopLink, ownerOrigin } from "./owner-url.js";

const ROLE: Record<IndexRole, MessageKey> = {
  OWNER: "role.owner",
  ADMIN: "role.admin",
  MEMBER: "role.member",
  GUEST: "role.guest",
};

export type InviteAuth = {
  state: "resolving" | "unauthenticated" | "authenticated";
  login: () => void;
};

export type InvitePageProps = {
  token: string;
  /** `?owner=` of the desktop form: the owner the link names, not yet trusted. */
  ownerParam?: string;
  auth: InviteAuth;
  /** The Switchboard this Connect talks to, which owns the workspace in a browser. */
  switchboard: string | undefined;
  /** The index client of the Switchboard at `origin`. */
  apiFor: (origin: string) => IndexApi;
  /** The account's home. */
  home: IndexApi | undefined;
  /** The Renown username, the name an account without one starts from. */
  renownName?: string | null;
  attach: (origin: string, driveId: string) => Promise<void>;
  go: (href: string) => void;
};

type Step =
  | { kind: "loading" }
  | { kind: "ready"; preview: InvitePreview }
  | { kind: "failed"; code: string }
  | { kind: "noAccount" };

/**
 * `/invite/<token>` (04 "Invitations", 12 §5.10): the workspace, role and
 * inviter from the owner, and Accept after sign-in. The browser form asks
 * the Switchboard it is served by. The desktop form, `?owner=<URL>`, names
 * that owner and contacts it only after the user confirms.
 */
export function InvitePage(props: InvitePageProps) {
  const desktopForm = props.ownerParam !== undefined;
  const owner = desktopForm ? ownerOrigin(props.ownerParam) : props.switchboard;
  const [confirmed, setConfirmed] = useState(!desktopForm);
  const [step, setStep] = useState<Step>({ kind: "loading" });
  const [accepting, setAccepting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [account, setAccount] = useState<AccountInfo | null>();
  const signedIn = props.auth.state === "authenticated";
  const { home } = props;
  const accountLoading =
    signedIn && home !== undefined && account === undefined;

  useEffect(() => {
    if (!signedIn || !home) return;
    const alive = { current: true };
    home.account().then(
      (found) => alive.current && setAccount(found),
      () => alive.current && setAccount(null),
    );
    return () => {
      alive.current = false;
    };
  }, [signedIn, home]);

  useEffect(() => {
    if (!owner || !confirmed) return;
    const alive = { current: true };
    setStep({ kind: "loading" });
    props
      .apiFor(owner)
      .invite({ token: props.token })
      .then(
        (preview) => alive.current && setStep({ kind: "ready", preview }),
        (error: unknown) =>
          alive.current &&
          setStep({ kind: "failed", code: errorCodeOf(error as Error) }),
      );
    return () => {
      alive.current = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the clients are rebuilt on every render.
  }, [owner, confirmed, props.token, attempt]);

  const accept = useCallback(async () => {
    if (!owner || !props.home) return;
    setAccepting(true);
    try {
      const account = await props.home.account();
      if (!account) {
        setStep({ kind: "noAccount" });
        return;
      }
      await rememberPendingOwner(owner);
      const membership: OwnerMembership = await props
        .apiFor(owner)
        .acceptInvite({
          token: props.token,
          displayName: account.displayName,
        });
      try {
        await props.home.addMembership({
          workspaceId: membership.workspaceId,
          driveId: membership.driveId,
          ownerUrl: owner,
          slug: membership.slug,
          name: membership.name,
        });
        await forgetPendingOwner(owner);
      } catch {
        // The owner stays pending; the next start adds the membership (04 "Invitations", step 6).
      }
      await props.attach(owner, membership.driveId).catch(() => undefined);
      // Whoever signed in here before, this account opens the app now.
      forgetAccount();
      props.go(
        `/${organizationPath(
          membership,
          account.memberships.filter((m) => !m.leftAt),
        )}`,
      );
    } catch (error) {
      setStep({ kind: "failed", code: errorCodeOf(error as Error) });
    } finally {
      setAccepting(false);
    }
  }, [owner, props]);

  if (desktopForm && !owner)
    return (
      <EmptyState
        art="locked"
        size="md"
        title={t("invites.owner.invalid.title")}
        description={t("invites.owner.invalid.body")}
      />
    );
  if (!owner)
    return (
      <EmptyState
        art="offline"
        size="md"
        title={t("invites.page.noSwitchboard.title")}
        description={t("invites.page.noSwitchboard.body")}
      />
    );
  if (!confirmed)
    return (
      <EmptyState
        art="mail"
        size="md"
        title={t("invites.owner.title")}
        description={t("invites.owner.body", { owner })}
        action={
          <Button onClick={() => setConfirmed(true)}>
            {t("invites.owner.continue")}
          </Button>
        }
      />
    );
  if (step.kind === "loading" || accountLoading)
    return (
      <p
        role="status"
        className="flex items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <LoaderCircle aria-hidden className="size-4 animate-spin" />
        {t("invites.page.loading")}
      </p>
    );
  if (step.kind === "noAccount")
    return (
      <EmptyState
        art="locked"
        size="md"
        title={t("invites.page.noAccount.title")}
        description={t("invites.page.noAccount.body")}
        action={
          <Button onClick={() => props.go("/onboarding")}>
            {t("invites.page.noAccount.action")}
          </Button>
        }
      />
    );
  if (step.kind === "failed")
    return (
      <EmptyState
        art={spotForError(step.code)}
        size="md"
        title={errorSentence(step.code)}
        description=""
        action={
          <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            {t("invites.page.retry")}
          </Button>
        }
      />
    );

  const { preview } = step;
  if (preview.state !== "VALID") {
    const key = preview.state.toLowerCase() as "expired" | "spent" | "revoked";
    return (
      <EmptyState
        art="mail"
        size="md"
        title={t(`invites.page.state.${key}.title`)}
        description={t(`invites.page.state.${key}.body`)}
      />
    );
  }
  const role = preview.role ? t(ROLE[preview.role]) : "";
  const workspace = preview.workspaceName ?? "";
  const invitedBy = preview.inviterName
    ? t("invites.page.invitedBy", { inviter: preview.inviterName, role })
    : t("invites.page.invitedAs", { role });
  if (signedIn && home && account && !account.displayName) {
    return (
      <NameStep
        context={{ kind: "invite", workspace }}
        address={account.address}
        renownName={props.renownName}
        header={
          <div className="flex flex-col gap-1 text-center">
            <h1 className="text-xl font-semibold">
              {t("invites.page.title", { workspace })}
            </h1>
            <p className="text-sm text-muted-foreground">{invitedBy}</p>
          </div>
        }
        onSubmit={async (name) => {
          const saved = await saveAccountName({
            home,
            displayName: name,
            memberships: account.memberships.filter((m) => !m.leftAt),
            apiFor: (url) => props.apiFor(new URL(url).origin),
          });
          showSavedNameUntilSynced(account.address, saved);
          setAccount({ ...account, displayName: saved });
          await accept();
        }}
      />
    );
  }
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <Spot name="mail" size="md" />
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">
          {t("invites.page.title", { workspace })}
        </h1>
        <p className="text-sm text-muted-foreground">{invitedBy}</p>
      </div>
      {signedIn ? (
        <Button
          disabled={accepting || !props.home}
          onClick={() => void accept()}
        >
          {accepting ? t("invites.page.accepting") : t("invites.page.accept")}
        </Button>
      ) : (
        <div className="flex flex-col items-center gap-2">
          <p className="text-xs text-muted-foreground">
            {t("invites.page.signInBody")}
          </p>
          <Button
            disabled={props.auth.state === "resolving"}
            onClick={props.auth.login}
          >
            {t("invites.page.signIn")}
          </Button>
        </div>
      )}
      {!desktopForm && (
        <a
          className="text-xs text-muted-foreground underline underline-offset-4"
          href={desktopLink(props.token, owner)}
        >
          {t("invites.page.desktop")}
        </a>
      )}
    </div>
  );
}
