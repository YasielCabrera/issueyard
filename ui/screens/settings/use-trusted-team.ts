import { useEffect, useState } from "react";
import type { IndexApi } from "../../lib/index-api.js";

/** Whether the Switchboard reports trusted-team mode (04 "Trusted-team mode"); false until it answers. */
export function useTrustedTeam(api: IndexApi | undefined): boolean {
  const [trusted, setTrusted] = useState(false);
  useEffect(() => {
    let live = true;
    api?.serverInfo().then(
      (info) => {
        if (live) setTrusted(info.trustedTeamMode);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [api]);
  return trusted;
}
