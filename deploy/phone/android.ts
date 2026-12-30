// Builds the Android app: generates its project once, and declares the camera
// the QR scanner uses. Needs the Android SDK and NDK (README.md).
//
//   node deploy/phone/android.ts build --apk --debug
//   node deploy/phone/android.ts dev
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const manifest = path.join(
  import.meta.dirname,
  "gen/android/app/src/main/AndroidManifest.xml",
);
const CAMERA = `    <uses-permission android:name="android.permission.CAMERA" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
`;

/** Tauri's manifest with the camera declared, once. */
export const withCamera = (xml: string) =>
  xml.includes("android.permission.CAMERA")
    ? xml
    : xml.replace(/^[ \t]*<application/m, (tag) => CAMERA + tag);

function tauri(...args: string[]) {
  const { status } = spawnSync("pnpm", ["exec", "tauri", "android", ...args], {
    cwd: import.meta.dirname,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (status !== 0) process.exit(status ?? 1);
}

if (import.meta.main) {
  if (!existsSync(manifest)) tauri("init", "--ci");
  writeFileSync(manifest, withCamera(readFileSync(manifest, "utf8")));
  tauri(...process.argv.slice(2));
}
