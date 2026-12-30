import { useDefaultDrivesUrl } from "@powerhousedao/reactor-browser";
import { LoaderCircle } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { CopyButton } from "../../components/copy-button.js";
import { QrCode } from "../../components/qr-code.js";
import { Button } from "../../components/ui/button.js";
import { connectionLink } from "../../lib/connection-link.js";
import { localSwitchboardOrigin } from "../../lib/loopback.js";
import { openPage } from "../../lib/open-page.js";
import { driveAddress } from "../../lib/organization-owner.js";
import {
  tailnetSharing,
  type TailnetSharing,
} from "../../lib/tailnet-sharing.js";
import { driveText } from "../../strings/drive.js";
import { namesList } from "./agents/grants.js";
import { SettingsGroup, SettingsRow } from "./layout.js";

type Target = { driveId: string; appKey: string };

/**
 * How another device reaches this workspace: the QR code a phone scans and
 * the address it stands for (04 "Another device"). A workspace this desktop
 * owns has no address of its own, so it is offered through Tailscale.
 */
export function SyncDevice({
  origin,
  ...target
}: Target & { origin: string | undefined }) {
  const local = localSwitchboardOrigin(useDefaultDrivesUrl());
  if (origin) return <Address origin={origin} {...target} />;
  return local ? <ThroughTailscale local={local} {...target} /> : null;
}

function Address(props: Target & { origin: string; note?: string }) {
  const address = driveAddress(props.origin, props.driveId);
  return (
    <Group description={driveText("drive.setup.scanAddress")}>
      <div className="flex flex-col gap-3 py-4">
        <QrCode
          value={connectionLink(props)}
          label={driveText("drive.setup.qr")}
        />
        {props.note && (
          <p className="text-xs text-muted-foreground">{props.note}</p>
        )}
      </div>
      <SettingsRow
        label={driveText("drive.setup.driveAddress")}
        description={address}
      >
        <CopyButton
          size="sm"
          value={address}
          label={driveText("drive.setup.copy")}
        />
      </SettingsRow>
      <p className="text-xs text-muted-foreground">
        {driveText("drive.setup.useAddress")}
      </p>
      <details className="mt-4 text-xs text-muted-foreground">
        <summary className="cursor-pointer">
          {driveText("drive.setup.details")}
        </summary>
        <dl className="mt-2 grid gap-1">
          <dt>{driveText("drive.setup.driveId")}</dt>
          <dd className="font-mono break-all">{props.driveId}</dd>
          <dt className="mt-1">{driveText("drive.setup.key")}</dt>
          <dd className="font-mono break-all">{props.appKey}</dd>
        </dl>
      </details>
    </Group>
  );
}

function ThroughTailscale({ local, ...target }: Target & { local: string }) {
  const [status, setStatus] = useState<TailnetSharing>();
  const [sharing, setSharing] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    tailnetSharing(local).then(
      (answer) => current && setStatus(answer),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [local]);
  if (!status) return null;
  if (status.state !== "running")
    return <Group description={driveText(`drive.tailnet.${status.state}`)} />;
  if (status.sync.url)
    return (
      <Address
        origin={status.sync.url}
        note={driveText("drive.tailnet.reach")}
        {...target}
      />
    );

  const share = async () => {
    setSharing(true);
    setFailed(false);
    try {
      const answer = await tailnetSharing(local, { share: true });
      setStatus(answer);
      setFailed(!answer.sync.url && !answer.enableUrl && !answer.conflicts);
    } catch {
      setFailed(true);
    } finally {
      setSharing(false);
    }
  };
  const { enableUrl, conflicts } = status;
  const problem = enableUrl
    ? driveText("drive.tailnet.enable")
    : conflicts
      ? driveText("drive.tailnet.conflict", { paths: namesList(conflicts) })
      : failed && driveText("drive.tailnet.failed");
  return (
    <Group description={driveText("drive.tailnet.share")}>
      <div className="flex flex-col items-start gap-3 py-4">
        {problem && (
          <p role="alert" className="text-xs text-destructive-text">
            {problem}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={sharing} onClick={() => void share()}>
            {sharing && <LoaderCircle aria-hidden className="animate-spin" />}
            {driveText(
              sharing ? "drive.tailnet.sharing" : "drive.tailnet.shareAction",
            )}
          </Button>
          {enableUrl && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => openPage(enableUrl)}
            >
              {driveText("drive.tailnet.enableAction")}
            </Button>
          )}
        </div>
      </div>
    </Group>
  );
}

function Group(props: { description: string; children?: ReactNode }) {
  return (
    <SettingsGroup
      title={driveText("drive.setup.sync")}
      description={props.description}
    >
      {props.children}
    </SettingsGroup>
  );
}
