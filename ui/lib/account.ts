// The signed-in person's account document (03 "Account"), for preferences
// such as favorites and tab order. Undefined while it isn't in this Connect.
import { useReactorClient, useUser } from "@powerhousedao/reactor-browser";
import { useEffect, useState } from "react";

export type AccountRef = { id: string; preferences: string };

export function useAccount(): AccountRef | undefined {
  const client = useReactorClient();
  const address = useUser()?.address?.toLowerCase();
  const [account, setAccount] = useState<AccountRef>();
  useEffect(() => {
    if (!client || !address) return;
    let live = true;
    const load = async () => {
      try {
        const page = await client.find({ type: "ticket-landia/account" });
        const doc = page.results.find(
          (d) =>
            (
              d.state as { global?: { address?: string | null } }
            ).global?.address?.toLowerCase() === address,
        );
        if (!live) return;
        setAccount(
          doc
            ? {
                id: doc.header.id,
                preferences: (
                  doc.state as unknown as { global: { preferences: string } }
                ).global.preferences,
              }
            : undefined,
        );
      } catch {
        if (live) setAccount(undefined);
      }
    };
    void load();
    const stop = client.subscribe(
      { type: "ticket-landia/account" },
      () => void load(),
    );
    return () => {
      live = false;
      stop();
    };
  }, [client, address]);
  return account;
}
