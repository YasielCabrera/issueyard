import {
  desktopShell,
  useDefaultDrivesUrl,
} from "@powerhousedao/reactor-browser";
import { AppWindow } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../components/ui/button.js";
import { localSwitchboardOrigin } from "../lib/first-run.js";
import {
  desktopAppServes,
  isAppPath,
  openInAppLink,
  stayInBrowser,
  staysInBrowser,
} from "../lib/open-in-app.js";
import { t } from "../strings/index.js";
import { SceneryPage } from "./art.js";
import { BrandMark } from "./brand.js";
import { EmptyState } from "./empty-state.js";

/**
 * In a browser tab on the desktop app's own Connect, hands the page to the
 * app's window and covers the tab (15 "Links open in the app"). A headless
 * stack, a hosted Connect and the window itself never hand over.
 */
export function OpenInApp() {
  const origin = localSwitchboardOrigin(useDefaultDrivesUrl());
  // The page the tab opened on, before any redirect; none while prerendering.
  const [path] = useState(() =>
    typeof window === "undefined"
      ? ""
      : `${location.pathname}${location.search}${location.hash}`,
  );
  const [handedOver, setHandedOver] = useState(false);

  useEffect(() => {
    if (!origin || desktopShell() || staysInBrowser() || !isAppPath(path))
      return;
    let live = true;
    void desktopAppServes(origin).then((serves) => {
      if (!live || !serves) return;
      setHandedOver(true);
      location.assign(openInAppLink(path));
    });
    return () => {
      live = false;
    };
  }, [origin, path]);

  if (!handedOver) return null;
  return (
    <div data-testid="open-in-app" className="fixed inset-0 z-50 overflow-auto">
      <SceneryPage>
        <BrandMark />
        <EmptyState
          icon={AppWindow}
          title={t("openInApp.title")}
          description={t("openInApp.text")}
          action={
            <div className="flex flex-col items-center gap-2">
              <Button onClick={() => location.assign(openInAppLink(path))}>
                {t("openInApp.again")}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  stayInBrowser();
                  setHandedOver(false);
                }}
              >
                {t("openInApp.stay")}
              </Button>
            </div>
          }
        />
      </SceneryPage>
    </div>
  );
}
