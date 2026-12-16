// The "Update required" banner of 15 "Upgrades and version skew", and the
// desktop app's own updates: the sidebar's update button and About's
// "Check for updates".
export const updateStrings = {
  "update.required": "Update required",
  "update.explain":
    "This server needs version {minimum} or newer, and this app is {current}. Update the app to make changes.",
  "update.available.title": "{product} {version} is available",
  "update.available.text":
    "Update downloads it, installs it and restarts the app. Your data stays where it is.",
  "update.downloading": "Downloading the update…",
  "update.downloading.percent": "Downloading {percent}%",
  "update.installing.title": "Installing {product} {version}",
  "update.installing.text":
    "The app restarts by itself in a moment. Your computer may ask for your password.",
  "update.failed.title": "The update didn't go in",
  "update.failed.text": "You're still on {current}. Try again in a moment.",
  "update.failed.moved":
    "The app couldn't be put back in its place. Install {product} again before you quit it. Your data stays where it is.",
  "update.failed.update": "Update",
  "update.failed.versions": "{current} to {version}",
  "update.tryAgain": "Try again",
  "update.button.check": "Check for updates",
  "update.button.checking": "Checking for updates",
  "update.button.available": "Update to {product} {version}",
  "update.button.installing":
    "Installing {version}, the app restarts by itself",
  "update.button.failed": "Update to {version} failed. Try again",
  "update.button.pending": "Update available",
  "update.button.current": "You're on {current}.",
  "update.button.unknown": "Click to check for a newer version.",
  "update.button.notes": "What's new",
  "update.button.downloadingTitle": "Downloading {product} {version}",
  "update.button.keepWorking":
    "Keep working. The app restarts by itself when it's ready.",
  "update.about": "Updates",
  "update.about.check": "Check for updates",
  "update.about.checking": "Checking…",
  "update.about.unknown": "Check for updates to see if a newer version is out.",
  "update.about.current": "You have the latest version.",
  "update.about.available": "{product} {version} is available.",
  "update.about.install": "Update and restart",
  "update.about.installing":
    "Installing {version}. The app restarts by itself.",
  "update.about.failed": "{version} didn't install.",
  "update.about.unreachable": "Couldn't check for updates.",
  "update.about.unreachable.text": "Check your connection and try again.",
} as const;
