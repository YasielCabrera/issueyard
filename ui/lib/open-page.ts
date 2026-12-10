import { desktopShell } from "@powerhousedao/reactor-browser";

/**
 * Opens a web page in a new tab, or in the person's browser in the desktop
 * app, whose webview ignores `window.open`.
 */
export function openPage(url: string): void {
  const shell = desktopShell();
  if (shell) void shell.openExternal(url);
  else window.open(url, "_blank", "noopener");
}
