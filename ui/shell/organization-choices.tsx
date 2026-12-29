import { useAccount } from "../lib/account.js";
import { drivePath } from "../lib/organization-route.js";
import { AppLink, paths } from "../lib/links.js";
import { t } from "../strings/index.js";

export function OrganizationChoices({ slug }: { slug: string }) {
  const account = useAccount();
  return (
    <section className="mx-auto max-w-lg space-y-4 p-6">
      <h1 className="text-lg font-semibold">{t("switcher.open")}</h1>
      {account.status === "ready" &&
        account.memberships
          .filter((m) => m.slug === slug || m.driveId === slug)
          .map((m) => (
            <AppLink
              key={m.driveId}
              className="block rounded-md border p-4 hover:bg-accent"
              href={paths.workspace(drivePath(m.driveId))}
            >
              {m.name}
              <small className="block break-all">
                {m.ownerUrl} · {m.driveId}
              </small>
            </AppLink>
          ))}
    </section>
  );
}
