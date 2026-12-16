import {
  useEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Download, LoaderCircle, RefreshCw } from "lucide-react";
import packageJson from "../../../package.json" with { type: "json" };
import { Failure } from "../../components/failure.js";
import { Button } from "../../components/ui/button.js";
import { Progress } from "../../components/ui/progress.js";
import {
  type DesktopUpdates,
  type FailedCheck,
  checkDetails,
  desktopUpdates,
  downloadPercent,
  failedCheck,
  installFailure,
  useDesktopUpdate,
} from "../../lib/desktop-update.js";
import type { IndexApi, ServerInfo } from "../../lib/index-api.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { Scenery } from "../../shell/art.js";
import { t } from "../../strings/index.js";
import { SettingsGroup, SettingsPage, SettingsRow } from "./layout.js";

export function AccountAboutRoute() {
  const api = useIndexApi();
  const [updates] = useState(() => desktopUpdates());
  return <AccountAbout api={api} updates={updates} />;
}

/**
 * This computer → About (12 §5.9): the version, the home's minimum client
 * version, the desktop app's "Check for updates", and Export diagnostics,
 * which writes a file here and sends nothing (17 "Telemetry").
 */
export function AccountAbout(props: {
  api: IndexApi | undefined;
  /** The desktop shell's updater; absent in a browser. */
  updates?: DesktopUpdates | undefined;
}) {
  const [server, setServer] = useState<ServerInfo | "unreachable">();
  useEffect(() => {
    let current = true;
    props.api?.serverInfo().then(
      (info) => current && setServer(info),
      () => current && setServer("unreachable"),
    );
    return () => {
      current = false;
    };
  }, [props.api]);
  const info = typeof server === "object" ? server : undefined;
  return (
    <SettingsPage
      title={t("settings.about")}
      description={t("settings.account.about.description")}
      scope="device"
      banner={
        <Scenery
          sizes="(max-width: 768px) 100vw, 704px"
          className="mb-8 h-40 w-full rounded-xl object-[center_70%] [mask-image:linear-gradient(to_bottom,#000_55%,transparent)]"
        />
      }
    >
      <SettingsGroup title={t("settings.account.about.versions")}>
        <SettingsRow label={t("settings.account.about.version")}>
          <p className="text-sm tabular-nums">{packageJson.version}</p>
        </SettingsRow>
        {props.updates && <UpdatesRow updates={props.updates} />}
        <SettingsRow label={t("settings.account.about.server")}>
          <p className="text-sm text-muted-foreground tabular-nums">
            {server === "unreachable"
              ? t("settings.account.about.unreachable")
              : (info?.version ?? "…")}
          </p>
        </SettingsRow>
        <SettingsRow label={t("settings.account.about.minimum")}>
          <p className="text-sm text-muted-foreground tabular-nums">
            {info?.minimumClientVersion ?? "…"}
          </p>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={t("settings.account.about.diagnostics")}
        description={t("settings.account.about.diagnostics.description")}
      >
        <div className="py-4">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              exportDiagnostics({
                version: packageJson.version,
                server: info ?? null,
                userAgent: navigator.userAgent,
                exportedAt: new Date().toISOString(),
              })
            }
          >
            <Download aria-hidden />
            {t("settings.account.about.export")}
          </Button>
        </div>
      </SettingsGroup>
    </SettingsPage>
  );
}

type ManualCheck =
  | { kind: "idle" | "checking" | "current" }
  | { kind: "unreachable"; failed: FailedCheck };

/**
 * Check for updates: asks the shell's release feed now, and installs what it
 * finds. The notice at the top follows the same update.
 */
function UpdatesRow(props: { updates: DesktopUpdates }) {
  const { updates } = props;
  const view = useDesktopUpdate(updates);
  const [check, setCheck] = useState<ManualCheck>({ kind: "idle" });
  if (!view?.enabled) return null;
  const ask = async () => {
    setCheck({ kind: "checking" });
    try {
      const answer = await updates.check();
      setCheck({ kind: answer.state === "idle" ? "current" : "idle" });
    } catch (error) {
      setCheck({ kind: "unreachable", failed: failedCheck(error) });
    }
  };
  const install = () => void updates.install().catch(() => undefined);
  const percent = downloadPercent(view);

  let status = "";
  let failure: ComponentProps<typeof Failure> | null = null;
  let control: ReactNode = null;
  switch (view.state) {
    case "available":
      status = t("update.about.available", {
        product: view.product,
        version: view.version,
      });
      control = (
        <Button size="sm" className="w-full" onClick={install}>
          <Download aria-hidden />
          {t("update.about.install")}
        </Button>
      );
      break;
    case "downloading":
      status =
        percent === null
          ? t("update.downloading")
          : t("update.downloading.percent", { percent });
      control = (
        <Progress value={percent ?? 0} aria-label={status} className="h-1.5" />
      );
      break;
    case "installing":
      status = t("update.about.installing", { version: view.version });
      break;
    case "failed":
      failure = {
        title: t("update.about.failed", { version: view.version }),
        ...installFailure(view),
      };
      control = (
        <Button
          size="sm"
          variant="outline"
          className="w-full"
          onClick={install}
        >
          {t("update.tryAgain")}
        </Button>
      );
      break;
    case "idle":
      if (check.kind === "unreachable")
        failure = {
          title: t("update.about.unreachable"),
          text: t("update.about.unreachable.text"),
          details: checkDetails(check.failed),
        };
      else
        status =
          check.kind === "current" || view.latest
            ? t("update.about.current")
            : t("update.about.unknown");
      control = (
        <Button
          size="sm"
          variant="outline"
          className="w-full"
          disabled={check.kind === "checking"}
          onClick={() => void ask()}
        >
          {check.kind === "checking" ? (
            <LoaderCircle aria-hidden className="animate-spin" />
          ) : (
            <RefreshCw aria-hidden />
          )}
          {check.kind === "checking"
            ? t("update.about.checking")
            : t("update.about.check")}
        </Button>
      );
  }
  return (
    <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-start sm:gap-8">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-sm">{t("update.about")}</p>
        {failure ? (
          <Failure {...failure} size="row" />
        ) : (
          <p role="status" className="text-xs text-muted-foreground">
            {status}
          </p>
        )}
      </div>
      <div className="w-full sm:w-44 sm:shrink-0">{control}</div>
    </div>
  );
}

function exportDiagnostics(data: object) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "issueyard-diagnostics.json";
  link.click();
  URL.revokeObjectURL(url);
}
