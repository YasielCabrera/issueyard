// The "Update required" banner of 15 "Upgrades and version skew", and the
// desktop app's own updates: the notice and About's "Check for updates".
export const updateStrings = {
  "update.required": "Update required",
  "update.explain":
    "This server needs version {minimum} or newer, and this app is {current}. Update the app to make changes.",
  "update.available.title": "{product} {version} is available",
  "update.available.text":
    "Update downloads it, installs it and restarts the app. Your data stays where it is.",
  "update.now": "Update now",
  "update.later": "Later",
  "update.pill": "Update to {version}",
  "update.pill.label": "Download {product} {version}, install it and restart",
  "update.downloading": "Downloading the update…",
  "update.downloading.percent": "Downloading {percent}%",
  "update.installing.title": "Installing {product} {version}",
  "update.installing.text":
    "The app restarts by itself in a moment. Your computer may ask for your password.",
  "update.failed.title": "The update didn't go in",
  "update.failed.text": "{error} {product} keeps running as it was.",
  "update.tryAgain": "Try again",
  "update.about": "Updates",
  "update.about.check": "Check for updates",
  "update.about.checking": "Checking…",
  "update.about.never": "Checked when the app starts, then every 4 hours.",
  "update.about.current": "You have the latest version.",
  "update.about.available": "{product} {version} is available.",
  "update.about.install": "Update and restart",
  "update.about.installing":
    "Installing {version}. The app restarts by itself.",
  "update.about.failed": "{version} didn't install: {error}",
  "update.about.unreachable": "Couldn't check for updates: {error}",
} as const;
