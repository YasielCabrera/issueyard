import type { ReactNode } from "react";
import { workspaceStylesheet } from "../lib/package-files.js";
import { SceneryPage } from "../shell/art.js";
import { BrandMark } from "../shell/brand.js";

/** The same onboarding card inside Connect's content area or the desktop shell. */
export function OrganizationSetup({
  title,
  description,
  children,
}: {
  title?: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  const sheet = workspaceStylesheet();
  return (
    <section className="iy-embed h-full min-h-0 w-full min-w-0 overflow-y-auto">
      {sheet && <link rel="stylesheet" href={sheet} crossOrigin="anonymous" />}
      <SceneryPage contained>
        <BrandMark heading={!title} />
        <div className="flex min-w-0 flex-col gap-6">
          {(title || description) && (
            <div className="flex min-w-0 flex-col gap-1 text-center">
              {title && <h1 className="text-lg font-semibold">{title}</h1>}
              {description && (
                <div className="text-sm wrap-anywhere text-muted-foreground">
                  {description}
                </div>
              )}
            </div>
          )}
          {children}
        </div>
      </SceneryPage>
    </section>
  );
}
