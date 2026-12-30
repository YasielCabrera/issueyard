# The phone app

The web client, with its own reactor, in a native window for Android and iOS. How it works is in [15 "The phone app"](../../docs/specs/15-deployment-and-operations.md#the-phone-app). This page is how to build it.

## Try it without a phone

```
pnpm phone:assets
pnpm phone:preview
```

The first command builds the web client and writes `deploy/phone/dist`. The second opens it in a phone-sized window on this computer, and needs Rust.

## Android

You need Rust, a JDK 17, and the Android SDK with its platform tools, build tools and NDK. Android Studio installs them, and asks you to accept Google's licences. Set `ANDROID_HOME`, `NDK_HOME` and `JAVA_HOME`, then add the Rust targets:

```
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
pnpm phone:assets
pnpm phone:android build --apk --debug
```

The first run generates `gen/android`, which git ignores. `android.ts` declares the camera in its manifest. To install the build on a phone with USB debugging on, run `adb install` with the path of the APK the build prints. `pnpm phone:android dev` builds and starts it in one step.

On Windows, turn Developer Mode on first: Tauri links the library into the Android project with a symbolic link.

## iOS

You need a Mac with Xcode and an Apple developer team.

```
rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
pnpm phone:assets
cd deploy/phone
pnpm exec tauri ios init
pnpm exec tauri ios dev
```

`Info.ios.plist` has the text iOS shows when the app asks for the camera.

## Connect it

- **To a desktop:** run Tailscale on both devices with the same account. On the desktop, open **Settings → Workspace → General → Sync on another device** and press **Share through Tailscale**. If your tailnet has no HTTPS certificates yet, the page links to where you turn them on.
- **To a hosted server or a drive app:** open the same page there. The code is ready.

On the phone, press **Scan QR code** and sign in with the same Renown account. The desktop has to be on for the two to sync. The phone works without it, and catches up later.

To stop sharing, run `tailscale serve reset`, which also removes anything else you share with Serve.
