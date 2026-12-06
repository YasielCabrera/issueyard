import {
  ambientRenownTokenProvider,
  useUser,
} from "@powerhousedao/reactor-browser";
import { LoaderCircle, Laptop } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import {
  useAccount,
  type AccountDevice,
  type AccountMembership,
} from "../../lib/account.js";
import { errorCodeOf, errorSentence } from "../../lib/errors.js";
import { graphqlIndexApi, type IndexApi } from "../../lib/index-api.js";
import { signOutDevice } from "../../lib/sign-out-device.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { formatDate, t } from "../../strings/index.js";
import { SettingsGroup, SettingsPage } from "./layout.js";

export function AccountDevicesRoute() {
  const account = useAccount();
  const api = useIndexApi();
  const address = useUser()?.address?.toLowerCase();
  const [thisKey, setThisKey] = useState<string>();
  useEffect(() => {
    let current = true;
    void api?.serverInfo().then(
      (info) => current && setThisKey(info.appKey),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [api]);
  const apiFor = useCallback(
    (url: string) =>
      graphqlIndexApi({
        origin: new URL(url).origin,
        token: ambientRenownTokenProvider,
      }),
    [],
  );
  if (account.status !== "ready" || !account.homeUrl) {
    return <AccountDevices devices={[]} />;
  }
  return (
    <AccountDevices
      devices={account.devices}
      homeUrl={account.homeUrl}
      memberships={account.memberships}
      thisKey={thisKey}
      address={address}
      apiFor={apiFor}
    />
  );
}

/**
 * Account → Devices (04 "Devices", 12 §5.9): the account document's list of
 * devices, and Sign out device, which cuts one off from the home and every
 * owner at once. Whether the interval text is needed depends on Q36, which
 * passed, so the dialog states none.
 */
export function AccountDevices(props: {
  devices: readonly AccountDevice[];
  homeUrl?: string;
  memberships?: readonly AccountMembership[];
  /** This desktop's own Switchboard key, to label its row. */
  thisKey?: string;
  /** The signed-in address, whose cached inbox a sign-out of this device deletes. */
  address?: string;
  /** Reaches the Switchboard of a URL. */
  apiFor?: (url: string) => IndexApi;
}) {
  const [target, setTarget] = useState<AccountDevice>();
  const [notice, setNotice] = useState<string>();
  const devices = [...props.devices].sort((a, b) =>
    a.registeredAt < b.registeredAt ? 1 : -1,
  );
  return (
    <SettingsPage
      title={t("settings.devices")}
      description={t("devices.description")}
    >
      <SettingsGroup title={t("settings.devices")}>
        {devices.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            {t("devices.empty")}
          </p>
        ) : (
          <ul className="flex flex-col divide-y">
            {devices.map((device) => (
              <li key={device.id} className="flex items-center gap-4 py-4">
                <Laptop aria-hidden className="size-4 shrink-0" />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p className="text-sm">
                    {device.label}
                    {device.switchboardKey === props.thisKey && (
                      <span className="ml-2 text-xs text-muted-foreground">
                        {t("devices.thisDevice")}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {device.revokedAt
                      ? t("devices.revoked", {
                          date: formatDate(device.revokedAt),
                        })
                      : device.lastSeenAt
                        ? t("devices.lastSeen", {
                            date: formatDate(device.lastSeenAt),
                          })
                        : t("devices.neverSeen")}
                    {" · "}
                    {t("devices.registered", {
                      date: formatDate(device.registeredAt),
                    })}
                  </p>
                </div>
                {!device.revokedAt && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setNotice(undefined);
                      setTarget(device);
                    }}
                  >
                    {t("devices.signOut")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {notice && (
          <p role="status" className="py-2 text-sm text-muted-foreground">
            {notice}
          </p>
        )}
      </SettingsGroup>
      {target && props.homeUrl && (
        <SignOutDialog
          device={target}
          homeUrl={props.homeUrl}
          memberships={props.memberships ?? []}
          apiFor={props.apiFor}
          forgetAddress={
            target.switchboardKey === props.thisKey ? props.address : undefined
          }
          onClose={() => setTarget(undefined)}
          onDone={setNotice}
        />
      )}
    </SettingsPage>
  );
}

function SignOutDialog(props: {
  device: AccountDevice;
  homeUrl: string;
  memberships: readonly AccountMembership[];
  apiFor: ((url: string) => IndexApi) | undefined;
  forgetAddress: string | undefined;
  onClose: () => void;
  onDone: (notice: string) => void;
}) {
  const { device } = props;
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string>();

  async function confirm() {
    if (!props.apiFor) return;
    setWorking(true);
    setError(undefined);
    try {
      const { unreached } = await signOutDevice({
        switchboardKey: device.switchboardKey,
        homeUrl: props.homeUrl,
        memberships: props.memberships,
        apiFor: props.apiFor,
        forgetAddress: props.forgetAddress,
      });
      props.onDone(
        unreached.length > 0
          ? t("devices.signOut.unreached", {
              hosts: unreached.map((origin) => new URL(origin).host).join(", "),
            })
          : t("devices.signOut.done", { label: device.label }),
      );
      props.onClose();
    } catch (failure) {
      setError(errorCodeOf(failure as { message?: string; code?: string }));
      setWorking(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>
            {t("devices.signOut.title", { label: device.label })}
          </DialogTitle>
          <DialogDescription>
            {t("devices.signOut.body", { label: device.label })}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive-text">
            {errorSentence(error)}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose} disabled={working}>
            {t("devices.signOut.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => void confirm()}
            disabled={working}
          >
            {working ? (
              <>
                <LoaderCircle aria-hidden className="animate-spin" />
                {t("devices.signOut.working")}
              </>
            ) : (
              t("devices.signOut")
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
