import { ChevronRight } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";
import { Label } from "../components/ui/label.js";
import { Textarea } from "../components/ui/textarea.js";
import { ScanConnection } from "../components/scan-connection.js";
import type { Owner } from "../lib/organization-owner.js";
import { shortAddress } from "../lib/short-address.js";
import { driveText } from "../strings/drive.js";
import { t } from "../strings/index.js";
import { OrganizationSetup } from "./organization-setup.js";

export function OwnerConnection({
  url,
  onUrl,
  suggested,
  busy,
  discover,
  children,
}: {
  url: string;
  onUrl: (url: string) => void;
  suggested: boolean;
  busy: boolean;
  discover: (expectedKey?: string) => void;
  children: ReactNode;
}) {
  const id = useId();
  const [key, setKey] = useState<string>();
  return (
    <OrganizationSetup
      title={driveText("drive.setup.connect")}
      description={
        suggested
          ? driveText("drive.setup.returning")
          : driveText("drive.setup.instructions")
      }
    >
      <form
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          discover(key);
        }}
      >
        <ScanConnection
          disabled={busy}
          onLink={(link) => {
            onUrl(link.address);
            setKey(link.appKey);
          }}
        />
        <div className="flex flex-col gap-2">
          <Label htmlFor={id + "-url"}>
            {driveText("drive.setup.address")}
          </Label>
          <Input
            id={id + "-url"}
            type="url"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            required
            placeholder={driveText("drive.setup.example")}
            value={url}
            disabled={busy}
            onChange={(event) => {
              onUrl(event.target.value);
              if (key !== undefined) setKey("");
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-2 h-7 self-start text-xs text-muted-foreground"
            aria-expanded={key !== undefined}
            disabled={busy}
            onClick={() => setKey(key === undefined ? "" : undefined)}
          >
            <ChevronRight
              aria-hidden
              className={key === undefined ? "size-3" : "size-3 rotate-90"}
            />
            {driveText("drive.setup.manual")}
          </Button>
          {key !== undefined && (
            <>
              <Label htmlFor={id + "-key"}>
                {driveText("drive.setup.key")}
              </Label>
              <Textarea
                id={id + "-key"}
                rows={2}
                className="max-h-32 min-h-14 resize-none font-mono text-sm break-all"
                required
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={key}
                disabled={busy}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing)
                    return;
                  event.preventDefault();
                  if (key.trim()) event.currentTarget.form?.requestSubmit();
                }}
                onChange={(event) => setKey(event.target.value)}
              />
            </>
          )}
        </div>
        <Button
          type="submit"
          size="lg"
          className="w-full"
          disabled={busy || !url.trim() || (key !== undefined && !key.trim())}
        >
          {driveText("drive.setup.find")}
        </Button>
      </form>
      {children}
    </OrganizationSetup>
  );
}

export function OwnerApproval({
  address,
  owner,
  approve,
  cancel,
  busy,
  description = driveText("drive.setup.confirm"),
  children,
}: {
  address: string;
  owner: Owner;
  approve: () => void;
  /** Absent for a drive that is already in Connect, where there is no form to return to. */
  cancel?: () => void;
  description?: string;
  busy: boolean;
  children: ReactNode;
}) {
  return (
    <OrganizationSetup
      title={driveText("drive.setup.approval")}
      description={description}
    >
      <div className="flex min-w-0 flex-col gap-2 rounded-lg border bg-background/80 p-4 text-sm">
        <bdi dir="ltr" className="font-semibold wrap-anywhere">
          {owner.origin}
        </bdi>
        <div className="flex flex-wrap justify-between gap-2 text-muted-foreground">
          {driveText("drive.setup.account")}
          <span className="font-mono" title={address}>
            {shortAddress(address)}
          </span>
        </div>
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {driveText("drive.setup.details")}
          </summary>
          <code className="mt-1 block break-all">{owner.appKey}</code>
        </details>
      </div>
      <div className="flex flex-col gap-2">
        <Button size="lg" disabled={busy} onClick={approve}>
          {driveText("drive.setup.approve")}
        </Button>
        {cancel && (
          <Button variant="ghost" disabled={busy} onClick={cancel}>
            {t("common.cancel")}
          </Button>
        )}
      </div>
      {children}
    </OrganizationSetup>
  );
}
