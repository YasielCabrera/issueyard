import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import packageJson from "../../../package.json" with { type: "json" };
import { Button } from "../../components/ui/button.js";
import type { IndexApi, ServerInfo } from "../../lib/index-api.js";
import { useIndexApi } from "../../lib/use-index-api.js";
import { Scenery } from "../../shell/art.js";
import { t } from "../../strings/index.js";
import { SettingsGroup, SettingsPage, SettingsRow } from "./layout.js";

export function AccountAboutRoute() {
  return <AccountAbout api={useIndexApi()} />;
}

/**
 * Account → About (12 §5.9): the version, the home's minimum client version
 * and Export diagnostics, which writes a file here and sends nothing (17
 * "Telemetry").
 */
export function AccountAbout(props: { api: IndexApi | undefined }) {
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
