import { useState } from "react";
import { Button } from "../../components/ui/button.js";
import { useAccountPreferences } from "../../lib/account.js";
import { t } from "../../strings/index.js";
import {
  askPermission,
  deviceEnabled,
  nativeNotifications,
  permission,
  setDeviceEnabled,
} from "./desktop.js";

/** The one-time banner of 11 "Permission": never asks on load, only on Turn on. */
export function PromptBanner() {
  const { preferences, set } = useAccountPreferences();
  const [gone, setGone] = useState(false);
  if (
    gone ||
    preferences["notifications.desktopPrompt"] === "dismissed" ||
    deviceEnabled() ||
    (permission() !== "default" && !nativeNotifications())
  )
    return null;
  const dismiss = () => {
    setGone(true);
    void set("notifications.desktopPrompt", "dismissed");
  };
  return (
    <div
      role="region"
      aria-label={t("settings.desktop.device")}
      className="flex items-center gap-3 border-b bg-muted/50 px-4 py-2 text-sm"
    >
      <span className="flex-1">{t("inbox.prompt.text")}</span>
      <Button
        size="sm"
        onClick={() =>
          void askPermission().then((result) => {
            if (result === "granted") setDeviceEnabled(true);
            dismiss();
          })
        }
      >
        {t("inbox.prompt.turnOn")}
      </Button>
      <Button size="sm" variant="ghost" onClick={dismiss}>
        {t("inbox.prompt.notNow")}
      </Button>
    </div>
  );
}
