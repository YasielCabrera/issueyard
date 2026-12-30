import { encodeQR } from "qr";
import { useMemo } from "react";

/** A QR code, dark on white in both themes: many cameras can't read an inverted one. */
export function QrCode(props: { value: string; label: string }) {
  const { path, size } = useMemo(() => {
    const modules = encodeQR(props.value, "raw", { ecc: "medium", border: 4 });
    return {
      size: modules.length,
      path: modules
        .flatMap((row, y) =>
          row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : "")),
        )
        .join(""),
    };
  }, [props.value]);
  return (
    <svg
      role="img"
      aria-label={props.label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="aspect-square w-full max-w-56 rounded-lg border"
    >
      <path fill="#fff" d={`M0 0h${size}v${size}H0z`} />
      <path fill="#000" d={path} />
    </svg>
  );
}
