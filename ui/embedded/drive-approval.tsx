import { ambientRenownTokenProvider } from "@powerhousedao/reactor-browser";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Failure } from "../components/failure.js";
import { Button } from "../components/ui/button.js";
import {
  attachBrowserDrive,
  driveSource,
  type DriveSource,
} from "../lib/browser-drive.js";
import { useHostedHome } from "../lib/hosted-home.js";
import {
  active,
  pairOwner,
  pinOrganization,
  reviewOwner,
  type Owner,
  type Session,
} from "../lib/organization-owner.js";
import { untilListed } from "../lib/window-reactor.js";
import { driveText } from "../strings/drive.js";
import {
  OrganizationPicker,
  savedOwner,
  setupFailure,
  SetupStatus,
} from "./organization-picker.js";
import { OrganizationSetup } from "./organization-setup.js";
import { OwnerApproval } from "./owner-connection.js";

type Props = { address: string; driveId: string; approved: () => void };

/** The first open of a drive that has no approved server for this account. */
export function DriveApproval(props: Props) {
  const { configured, loading } = useHostedHome(true);
  const [source, setSource] = useState<DriveSource>();
  const { driveId } = props;
  useEffect(() => {
    let live = true;
    void driveSource(driveId)
      .catch((): DriveSource => ({ kind: "detached" }))
      .then((found) => live && setSource(found));
    return () => {
      live = false;
    };
  }, [driveId]);
  if (loading || !source)
    return (
      <OrganizationSetup>
        <SetupStatus>{driveText("drive.loading")}</SetupStatus>
      </OrganizationSetup>
    );
  const home = { origin: configured?.homeUrl, appKey: configured?.appKey };
  if (source.kind === "server")
    return (
      <ServerApproval {...props} origin={source.origin} configured={home} />
    );
  if (source.kind === "local") return <LocalDrive home={home} />;
  return (
    <OrganizationSetup>
      <Failure
        title={driveText("drive.setup.detached")}
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() => window.location.reload()}
          >
            {driveText("drive.setup.retry")}
          </Button>
        }
      />
    </OrganizationSetup>
  );
}

/** A drive made in this Connect holds no organization. It can create one, or
 * open one, on a server. Either has a drive of its own. */
function LocalDrive({ home }: { home: Partial<Owner> }) {
  const router = useRouter();
  return (
    <OrganizationPicker
      initial={home}
      allowCreation
      attach={async (organization, current) => {
        await attachBrowserDrive(organization, organization.driveId, current);
        // A new member can read the root before Connect lists it. The drive
        // route needs the listing to mount the editor on first navigation.
        await untilListed(organization.driveId, { current });
      }}
      open={({ driveId }) =>
        void router.navigate({ href: "/d/" + encodeURIComponent(driveId) })
      }
    />
  );
}

function ServerApproval({
  address,
  driveId,
  approved,
  origin,
  configured,
}: Props & { origin: string; configured: Partial<Owner> }) {
  const [owner, setOwner] = useState<Owner>();
  const [error, setError] = useState<ReturnType<typeof setupFailure>>();
  const [busy, setBusy] = useState(true);
  const run = useRef(0);

  async function perform(work: (session: Session) => Promise<void>) {
    const op = ++run.current;
    const session = { address, current: () => run.current === op };
    setError(undefined);
    setBusy(true);
    try {
      await work(session);
    } catch (e) {
      if (session.current()) setError(setupFailure(e));
    } finally {
      if (session.current()) setBusy(false);
    }
  }

  async function open(session: Session, server: Owner) {
    const paired = await pairOwner(server, session, ambientRenownTokenProvider);
    const membership = (await paired.api.myMemberships()).find(
      (item) => item.driveId === driveId,
    );
    if (!membership) throw new Error(driveText("drive.pairing.membership"));
    const { workspaceId, slug, name } = membership;
    const organization = { ...paired.owner, driveId, workspaceId, slug, name };
    pinOrganization(session, organization);
    await attachBrowserDrive(organization, driveId, session.current);
    active(session);
    approved();
  }

  const review = () =>
    perform(async (session) => {
      const result = await reviewOwner(session, {
        url: origin,
        configured,
        previous: savedOwner(address),
      });
      active(session);
      if (result.kind === "approval") setOwner(result.owner);
      else await open(session, result.owner);
    });

  const start = useRef(review);
  useEffect(() => {
    const attempts = run;
    void start.current();
    return () => {
      attempts.current++;
    };
  }, []);

  const feedback = (
    <>
      {busy && <SetupStatus>{driveText("drive.setup.verifying")}</SetupStatus>}
      {error && (
        <Failure
          title={error.text}
          details={error.details}
          action={
            !owner && (
              <Button size="sm" variant="outline" onClick={() => void review()}>
                {driveText("drive.setup.retry")}
              </Button>
            )
          }
        />
      )}
    </>
  );
  if (!owner) return <OrganizationSetup>{feedback}</OrganizationSetup>;
  return (
    <OwnerApproval
      address={address}
      owner={owner}
      busy={busy}
      description={driveText("drive.setup.confirmDrive")}
      approve={() => void perform((session) => open(session, owner))}
    >
      {feedback}
    </OwnerApproval>
  );
}
