import mark from "../assets/brand/mark-96.webp";
import { t } from "../strings/index.js";

/** The app icon over the product name, at the top of full pages (12 §5.10). */
export function BrandMark({ heading = false }: { heading?: boolean } = {}) {
  const Name = heading ? "h1" : "p";
  return (
    <div className="mb-6 flex flex-col items-center gap-2">
      <img
        src={mark}
        alt=""
        aria-hidden
        draggable={false}
        width={48}
        height={48}
        className="size-12"
      />
      <Name className="text-center text-sm font-semibold">{t("app.name")}</Name>
    </div>
  );
}
