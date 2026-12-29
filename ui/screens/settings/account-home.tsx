import { Laptop, LoaderCircle, Server } from "lucide-react";
import { useState, type FormEvent } from "react";
import { CopyIconButton } from "../../components/copy-button.js";
import { ShortValue } from "../../components/short-value.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import type { AccountMembership } from "../../lib/account.js";
import {
  changeHome,
  HomeTooNewError,
  type ChangeHomeResult,
} from "../../lib/change-home.js";
import { chooseHome, isHomeUrl, sameHome } from "../../lib/home-store.js";
import { errorSentence } from "../../lib/errors.js";
import { errorCode, type IndexApi } from "../../lib/index-api.js";
import { linkDomain } from "../../lib/short-names.js";
import { t } from "../../strings/index.js";
import { SettingsGroup } from "./layout.js";

/**
 * Devices & home → Home (04 "Changing home", 12 §5.9): where the account
 * lives, and **Change home**.
 */
export function HomeGroup(props: {
  homeUrl: string | null;
  preferences?: Record<string, unknown>;
  memberships?: readonly AccountMembership[];
  localOrigin?: string;
  apiFor?: (url: string) => IndexApi;
}) {
  const [dialog, setDialog] = useState(false);
  const [result, setResult] = useState<ChangeHomeResult>();
  const solo =
    props.homeUrl !== null &&
    props.localOrigin !== undefined &&
    sameHome(props.homeUrl, props.localOrigin);
  const home = solo ? null : props.homeUrl;
  const Icon = home ? Server : Laptop;
  return (
    <SettingsGroup title={t("home.title")} description={t("home.description")}>
      <div className="flex items-center gap-4 py-4">
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-1 items-center gap-1 text-sm font-medium">
          {home ? (
            <>
              <ShortValue short={linkDomain(home)} full={home} />
              <CopyIconButton value={home} label={t("home.copy")} />
            </>
          ) : (
            t("home.thisDeviceOnly")
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!props.homeUrl || !props.apiFor}
          onClick={() => setDialog(true)}
        >
          {t("home.change")}
        </Button>
      </div>
      {result && (
        <div role="status" className="flex flex-col gap-1 py-2 text-sm">
          <p>
            {t("home.change.done", {
              domain: linkDomain(result.account.homeUrl),
            })}
          </p>
          {!result.oldHomeNotified && (
            <p className="text-muted-foreground">
              {t("home.change.oldUnreachable")}
            </p>
          )}
          {result.unreachableOwners.length > 0 && (
            <p className="text-muted-foreground">
              {t("home.change.ownersUnreached", {
                hosts: result.unreachableOwners
                  .map((origin) => new URL(origin).host)
                  .join(", "),
              })}
            </p>
          )}
        </div>
      )}
      {dialog && props.homeUrl && props.apiFor && (
        <ChangeHomeDialog
          homeUrl={props.homeUrl}
          preferences={props.preferences ?? {}}
          memberships={props.memberships ?? []}
          localOrigin={props.localOrigin}
          apiFor={props.apiFor}
          onClose={() => setDialog(false)}
          onDone={setResult}
        />
      )}
    </SettingsGroup>
  );
}

/** A way to point this computer at a home by hand, when the old one can't tell it. */
export function PointHereGroup() {
  const [url, setUrl] = useState("");
  const [done, setDone] = useState<string>();
  const valid = isHomeUrl(url);
  return (
    <SettingsGroup
      title={t("home.pointHere.title")}
      description={t("home.pointHere.body")}
      scope="device"
    >
      <form
        className="flex gap-2 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid) return;
          const origin = new URL(url).origin;
          chooseHome(origin);
          setDone(origin);
        }}
      >
        <Input
          aria-label={t("home.change.url")}
          value={url}
          spellCheck={false}
          onChange={(event) => {
            setUrl(event.target.value);
            setDone(undefined);
          }}
        />
        <Button type="submit" variant="outline" size="sm" disabled={!valid}>
          {t("home.pointHere.submit")}
        </Button>
      </form>
      {done && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("home.pointHere.done", { domain: linkDomain(done) })}
        </p>
      )}
    </SettingsGroup>
  );
}

function ChangeHomeDialog(props: {
  homeUrl: string;
  preferences: Record<string, unknown>;
  memberships: readonly AccountMembership[];
  localOrigin: string | undefined;
  apiFor: (url: string, confirmed?: boolean) => IndexApi;
  onClose: () => void;
  onDone: (result: ChangeHomeResult) => void;
}) {
  const [url, setUrl] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string>();
  const valid = isHomeUrl(url);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || working) return;
    setWorking(true);
    setError(undefined);
    const nextOrigin = new URL(url).origin;
    try {
      const done = await changeHome({
        nextOrigin,
        next: props.apiFor(nextOrigin, true),
        old: props.apiFor(props.homeUrl),
        preferences: props.preferences,
        memberships: props.memberships,
        apiFor: props.apiFor,
        local: props.localOrigin ? props.apiFor(props.localOrigin) : undefined,
      });
      props.onDone(done);
      props.onClose();
    } catch (failure) {
      setError(
        failure instanceof HomeTooNewError
          ? t("home.change.tooOld", { minimum: failure.minimum })
          : errorCode(failure) === "ACCOUNT_NOT_ALLOWED"
            ? t("home.change.notAllowed")
            : errorSentence(errorCode(failure)),
      );
      setWorking(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
          <DialogHeader>
            <DialogTitle>{t("home.change.title")}</DialogTitle>
            <DialogDescription>{t("home.change.body")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="change-home-url">{t("home.change.url")}</Label>
            <Input
              id="change-home-url"
              autoFocus
              value={url}
              spellCheck={false}
              aria-invalid={(url !== "" && !valid) || undefined}
              onChange={(event) => setUrl(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {url !== "" && !valid
                ? t("home.change.invalidUrl")
                : t("home.change.urlHint")}
            </p>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive-text">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={props.onClose}
              disabled={working}
            >
              {t("home.change.cancel")}
            </Button>
            <Button type="submit" disabled={!valid || working}>
              {working ? (
                <>
                  <LoaderCircle aria-hidden className="animate-spin" />
                  {t("home.change.working")}
                </>
              ) : (
                t("home.change.submit")
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
