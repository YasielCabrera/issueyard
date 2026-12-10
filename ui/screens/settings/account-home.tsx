import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { LoaderCircle } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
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
import { useAccount, type AccountMembership } from "../../lib/account.js";
import {
  changeHome,
  HomeTooNewError,
  type ChangeHomeResult,
} from "../../lib/change-home.js";
import { localSwitchboardOrigin } from "../../lib/first-run.js";
import { chooseHome, isHomeUrl, sameHome } from "../../lib/home-store.js";
import { errorSentence } from "../../lib/errors.js";
import {
  errorCode,
  graphqlIndexApi,
  type IndexApi,
} from "../../lib/index-api.js";
import { t } from "../../strings/index.js";
import { SettingsGroup, SettingsPage, SettingsRow } from "./layout.js";

export function AccountHomeRoute() {
  const account = useAccount();
  const localOrigin = localSwitchboardOrigin(useDefaultDrivesUrl());
  const apiFor = useCallback(
    (url: string) =>
      graphqlIndexApi({
        origin: new URL(url).origin,
        token: ambientRenownTokenProvider,
      }),
    [],
  );
  if (account.status !== "ready" || !account.homeUrl) {
    return <AccountHome homeUrl={null} />;
  }
  return (
    <AccountHome
      homeUrl={account.homeUrl}
      preferences={account.preferences}
      memberships={account.memberships}
      localOrigin={localOrigin}
      apiFor={apiFor}
    />
  );
}

/**
 * Account → Home (04 "Changing home", 12 §5.9): where the account lives,
 * **Change home**, and a way to point this device at a home by hand when
 * the old one can't tell it.
 */
export function AccountHome(props: {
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
  return (
    <SettingsPage
      title={t("settings.home")}
      description={t("home.description")}
    >
      <SettingsGroup title={t("settings.home")}>
        <SettingsRow stacked label={t("home.current")}>
          <p className="text-sm wrap-anywhere">
            {solo || !props.homeUrl ? t("home.thisDeviceOnly") : props.homeUrl}
          </p>
        </SettingsRow>
        <div className="py-4">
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
            <p>{t("home.change.done", { url: result.account.homeUrl })}</p>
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
      </SettingsGroup>
      <PointHere />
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
    </SettingsPage>
  );
}

function PointHere() {
  const [url, setUrl] = useState("");
  const [done, setDone] = useState<string>();
  const valid = isHomeUrl(url);
  return (
    <SettingsGroup
      title={t("home.pointHere.title")}
      description={t("home.pointHere.body")}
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
          {t("home.pointHere.done", { url: done })}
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
  apiFor: (url: string) => IndexApi;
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
        next: props.apiFor(nextOrigin),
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
