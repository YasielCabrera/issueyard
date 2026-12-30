import { describe, expect, it } from "vitest";
import { withCamera } from "./android.js";
import { phoneConfig } from "./assets.js";

describe("the phone app's packaging", () => {
  it("runs the reactor in the page and keeps the rest of the web config", () => {
    const built = {
      connect: {
        app: { offline: true, basePath: "/" },
        instance: { namespace: null, reactorClient: "worker" },
        reactor: { featureFlags: { authEnforcement: true } },
      },
    };
    expect(phoneConfig(JSON.stringify(built))).toEqual({
      connect: {
        instance: { namespace: null, reactorClient: "in-process" },
        app: { offline: false, basePath: "/" },
        reactor: { featureFlags: { authEnforcement: true } },
      },
    });
  });

  it("declares the camera once in Android's manifest", () => {
    const xml = `<manifest>\n    <uses-permission android:name="android.permission.INTERNET" />\n    <application\n        android:label="x">\n    </application>\n</manifest>`;
    const once = withCamera(xml);
    expect(once.match(/permission\.CAMERA/g)).toHaveLength(1);
    expect(once.indexOf("CAMERA")).toBeLessThan(once.indexOf("<application"));
    expect(withCamera(once)).toBe(once);
  });
});
