import { useDefaultDrivesUrl, useUser } from "@powerhousedao/reactor-browser";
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
import { localSwitchboardOrigin } from "../../lib/first-run.js";
import { graphqlIndexApi, type IndexApi } from "../../lib/index-api.js";
import { signOutDevice } from "../../lib/sign-out-device.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { formatDate, t } from "../../strings/index.js";
import { HomeGroup, PointHereGroup } from "./account-home.js";
import { SettingsGroup, SettingsPage } from "./layout.js";

import { ownerToken } from "../../lib/owner-authorization.js";
export function AccountDevicesRoute() {
  const account = useAccount();
  const api = useIndexApi();
  const address = useUser()?.address?.toLowerCase();
  const localOrigin = localSwitchboardOrigin(useDefaultDrivesUrl());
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
    (url: string, confirmed = false) =>
      graphqlIndexApi({
        origin: new URL(url).origin,
        token: ownerToken(url, { confirmed }),
      }),
    [],
  );
  if (account.status !== "ready" || !account.homeUrl) {
    return <AccountDevices devices={[]} homeUrl={null} />;
  }
  return (
    <AccountDevices
      devices={account.devices}
      homeUrl={account.homeUrl}
      preferences={account.preferences}
      memberships={account.memberships}
      localOrigin={localOrigin}
      thisKey={thisKey}
      address={address}
      apiFor={apiFor}
    />
  );
}

/**
 * Account → Devices & home (12 §5.9): where the account lives, its devices,
 * and pointing this computer at a home by hand.
 */
export function AccountDevices(props: {
  devices: readonly AccountDevice[];
  homeUrl: string | null;
  preferences?: Record<string, unknown>;
  memberships?: readonly AccountMembership[];
  localOrigin?: string;
  thisKey?: string;
  address?: string;
  apiFor?: (url: string) => IndexApi;
}) {
  return (
    <SettingsPage
      title={t("settings.devices")}
      description={t("devices.page.description")}
      scope="account"
    >
      <HomeGroup
        homeUrl={props.homeUrl}
        preferences={props.preferences}
        memberships={props.memberships}
        localOrigin={props.localOrigin}
        apiFor={props.apiFor}
      />
      <PointHereGroup />
      <DevicesGroup
        devices={props.devices}
        homeUrl={props.homeUrl ?? undefined}
        memberships={props.memberships}
        thisKey={props.thisKey}
        address={props.address}
        apiFor={props.apiFor}
      />
    </SettingsPage>
  );
}

/**
 * Devices & home → Devices (04 "Devices"): the account document's list of
 * devices, and Sign out device, which cuts one off from the home and every
 * owner at once. Whether the interval text is needed depends on Q36, which
 * passed, so the dialog states none.
 */
export function DevicesGroup(props: {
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
    <SettingsGroup
      title={t("devices.title")}
      description={t("devices.description")}
    >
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
    </SettingsGroup>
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
