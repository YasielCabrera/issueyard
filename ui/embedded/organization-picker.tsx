import { driveText, isDriveText } from "../strings/drive.js";
import {
  ambientRenownTokenProvider,
  openRenown,
  useUser,
} from "@powerhousedao/reactor-browser";
import { ChevronRight, LoaderCircle, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Failure } from "../components/failure.js";
import { WorkspaceTile } from "../components/tile.js";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";
import { Label } from "../components/ui/label.js";
import { OwnerConnection, OwnerApproval } from "./owner-connection.js";
import { t } from "../strings/index.js";
import { explained } from "../lib/errors.js";
import type { IndexApi, OwnerMembership } from "../lib/index-api.js";
import {
  active,
  reviewOwner,
  rememberServer,
  pairOwner,
  pinOrganization,
  registerSelected,
  selectedMembership,
  type Organization,
  type Owner,
  type Session,
} from "../lib/organization-owner.js";
import { slugFromName, slugProblem } from "../screens/onboarding/slug.js";
import {
  OwnerPreview,
  type OpeningOrganization,
} from "../lib/owner-preview.js";
import { browserProfile } from "../lib/browser-profile.js";
import { OrganizationSetup } from "./organization-setup.js";

/** The setup's own sentence, or a plain one with the raw error to copy. */
export const setupFailure = (error: unknown) =>
  error instanceof Error && isDriveText(error.message)
    ? { text: error.message }
    : explained(error, driveText("drive.setup.unavailable"));

export function SetupStatus({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="flex items-center justify-center gap-2 text-sm wrap-anywhere text-muted-foreground"
    >
      <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" />
      {children}
    </p>
  );
}

type Connection = Awaited<ReturnType<typeof pairOwner>>;
type PickerProps = {
  home?: IndexApi;
  initial?: Partial<Owner>;
  attach: (organization: Organization, current: () => boolean) => Promise<void>;
  open: (organization: Organization) => void;
  allowCreation?: boolean;
};

export function savedOwner(address: string): Partial<Owner> {
  try {
    return JSON.parse(
      localStorage.getItem("issueyard:owner:" + address) ?? "{}",
    ) as Owner;
  } catch {
    return {};
  }
}

export function SignInSetup() {
  return (
    <OrganizationSetup description={driveText("drive.setup.signInHint")}>
      <Button size="lg" className="w-full" onClick={() => openRenown()}>
        {driveText("drive.setup.signIn")}
      </Button>
    </OrganizationSetup>
  );
}

export function OrganizationPicker(props: PickerProps) {
  const address = useUser()?.address.toLowerCase();
  if (!address) return <SignInSetup />;
  return <Picker key={address} {...props} address={address} />;
}

function Picker({
  address,
  initial,
  attach,
  open,
  home,
  allowCreation,
}: PickerProps & { address: string }) {
  const id = useId();
  const [saved] = useState(() => savedOwner(address));
  const [url, setUrl] = useState(initial?.origin || saved.origin || "");
  const [approval, setApproval] = useState<Owner>();
  const [connection, setConnection] = useState<Connection>();
  const [choices, setChoices] = useState<OwnerMembership[]>([]);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState<string>();
  const [error, setError] = useState<ReturnType<typeof setupFailure>>();
  const [progress, setProgress] = useState("");
  const [opening, setOpening] = useState<OpeningOrganization>();
  const nonce = useRef(0);
  useEffect(
    () => () => {
      nonce.current++;
    },
    [],
  );
  const selectedSlug = slug ?? slugFromName(name);
  async function run(
    label: string,
    perform: (session: Session) => Promise<void>,
  ) {
    const op = ++nonce.current;
    const session = { address, current: () => nonce.current === op };
    setError(undefined);
    setProgress(label);
    try {
      await perform(session);
    } catch (e) {
      if (session.current()) setError(setupFailure(e));
    } finally {
      if (session.current()) {
        setProgress("");
        setOpening(undefined);
      }
    }
  }
  async function discover(session: Session, expectedKey?: string) {
    const review = await reviewOwner(session, {
      url,
      configured: initial,
      previous: saved,
      expectedKey,
    });
    active(session);
    if (review.kind === "approval") {
      setApproval(review.owner);
      return;
    }
    await connect(session, review.owner, review.identity);
  }
  async function connect(
    session: Session,
    owner: Owner,
    identity?: Connection["identity"],
  ) {
    // A person can leave the approval screen open. Recheck the exact server
    // they saw before making any signed request.
    const paired = await pairOwner(
      owner,
      session,
      ambientRenownTokenProvider,
      fetch,
      undefined,
      identity,
    );
    const list = await paired.api.myMemberships();
    active(session);
    rememberServer(address, paired.owner);
    localStorage.setItem(
      "issueyard:owner:" + address,
      JSON.stringify(paired.owner),
    );
    setApproval(undefined);
    setChoices(list);
    setConnection(paired);
  }
  async function link(
    session: Session,
    pair: { workspaceId: string; driveId: string },
  ) {
    if (!connection) return;
    const { owner } = connection;
    const { api, identity } = await pairOwner(
      owner,
      session,
      ambientRenownTokenProvider,
    );
    const { driveId, workspaceId, name, slug } = await selectedMembership(
      api,
      pair,
    );
    const organization = { ...owner, driveId, workspaceId, name, slug };
    pinOrganization(session, organization);
    if (home) await registerSelected(home, session, organization);
    active(session);
    if (browserProfile() && identity.primaryDriveScope)
      setOpening({ address, organization, identity });
    setProgress(driveText("drive.setup.syncing", { name }));
    await attach(organization, session.current);
    active(session);
    open(organization);
  }
  async function create(session: Session) {
    if (!connection || !allowCreation) return;
    const owner = connection.owner;
    const { api } = await pairOwner(owner, session, ambientRenownTokenProvider);
    const key =
      "issueyard:create:" +
      JSON.stringify([
        address,
        owner.origin,
        owner.appKey,
        selectedSlug,
        name.trim(),
      ]);
    const requestId = localStorage.getItem(key) ?? crypto.randomUUID();
    localStorage.setItem(key, requestId);
    const result = await api.createWorkspace({
      name: name.trim(),
      slug: selectedSlug,
      requestId,
    });
    active(session);
    setChoices(await api.myMemberships());
    active(session);
    await link(session, result);
    localStorage.removeItem(key);
  }
  const busy = !!progress;
  const slugError = selectedSlug ? slugProblem(selectedSlug) : null;
  const status = progress && <SetupStatus>{progress}</SetupStatus>;
  if (opening) {
    return (
      <OrganizationSetup>
        <OwnerPreview driveId={opening.organization.driveId} opening={opening}>
          {status}
        </OwnerPreview>
      </OrganizationSetup>
    );
  }
  const feedback = (
    <>
      {status}
      {error && <Failure title={error.text} details={error.details} />}
    </>
  );
  if (approval) {
    return (
      <OwnerApproval
        address={address}
        owner={approval}
        busy={busy}
        cancel={() => {
          setApproval(undefined);
          setError(undefined);
        }}
        approve={() =>
          void run(driveText("drive.setup.verifying"), (session) =>
            connect(session, approval),
          )
        }
      >
        {feedback}
      </OwnerApproval>
    );
  }
  if (!connection) {
    return (
      <OwnerConnection
        url={url}
        onUrl={(value) => {
          setUrl(value);
          setError(undefined);
        }}
        suggested={!!url && (url === initial?.origin || url === saved.origin)}
        busy={busy}
        discover={(key) =>
          void run(driveText("drive.setup.verifying"), (session) =>
            discover(session, key),
          )
        }
      >
        {feedback}
      </OwnerConnection>
    );
  }
  return (
    <OrganizationSetup
      title={driveText("drive.setup.open")}
      description={
        choices.length > 0
          ? driveText("drive.setup.match")
          : driveText("drive.setup.invite")
      }
    >
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="min-w-0 text-sm wrap-anywhere text-muted-foreground">
            {connection.owner.origin}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setConnection(undefined);
              setChoices([]);
              setError(undefined);
            }}
          >
            {driveText("drive.setup.change")}
          </Button>
        </div>
        {choices.map((item) => (
          <Button
            key={item.driveId}
            variant="outline"
            className="iy-choice h-auto w-full min-w-0 justify-start gap-3 px-3 py-3 text-left whitespace-normal"
            disabled={busy}
            onClick={() =>
              void run(driveText("drive.setup.checking"), (s) => link(s, item))
            }
          >
            <WorkspaceTile name={item.name} />
            <span className="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
              <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="font-semibold">{item.name}</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {item.role.toLowerCase()} · {item.slug}
                </span>
              </span>
              <small className="font-mono text-xs font-normal tracking-tight break-all text-muted-foreground">
                {item.driveId}
              </small>
            </span>
            <ChevronRight aria-hidden className="text-muted-foreground" />
          </Button>
        ))}
        {allowCreation && (
          <details open={!choices.length} className="group border-t pt-3">
            <Button asChild variant="ghost" className="w-full cursor-pointer">
              <summary className="list-none [&::-webkit-details-marker]:hidden">
                <Plus aria-hidden className="size-4 group-open:rotate-45" />
                {driveText("drive.setup.new")}
              </summary>
            </Button>
            <form
              className="flex flex-col gap-6 pt-4"
              onSubmit={(event) => {
                event.preventDefault();
                void run(driveText("drive.setup.creating"), create);
              }}
            >
              <div className="flex flex-col gap-2">
                <Label htmlFor={id + "-name"}>
                  {driveText("drive.setup.name")}
                </Label>
                <Input
                  id={id + "-name"}
                  required
                  disabled={busy}
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={id + "-slug"}>
                  {driveText("drive.setup.slug")}
                </Label>
                <Input
                  id={id + "-slug"}
                  required
                  disabled={busy}
                  maxLength={40}
                  spellCheck={false}
                  autoCapitalize="none"
                  value={selectedSlug}
                  aria-invalid={!!slugError || undefined}
                  aria-describedby={id + "-slug-hint"}
                  onChange={(e) => setSlug(e.target.value)}
                />
                <p
                  id={id + "-slug-hint"}
                  className={
                    slugError
                      ? "text-xs text-destructive-text"
                      : "text-xs text-muted-foreground"
                  }
                >
                  {slugError === "reserved"
                    ? t("onboarding.workspace.slugReserved")
                    : slugError
                      ? t("onboarding.workspace.slugHint")
                      : driveText("drive.setup.separate")}
                </p>
              </div>
              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={busy || !name.trim() || !selectedSlug || !!slugError}
              >
                {driveText("drive.setup.create")}
              </Button>
            </form>
          </details>
        )}
      </div>
      {feedback}
    </OrganizationSetup>
  );
}
