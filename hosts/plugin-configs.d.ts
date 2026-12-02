// The configs of this project's own Switchboard plugins, so `tsc -p hosts`
// checks a host file's `runner.plugins` entry against the plugin's schema.
// types.d.ts is generated, so the augmentation lives here.
import type { ProtectDrivesConfig } from "./switchboard/plugins/protect-drives.js";

declare global {
  interface PHPluginConfigs {
    "./hosts/switchboard/plugins/protect-drives.js": ProtectDrivesConfig;
  }
}
