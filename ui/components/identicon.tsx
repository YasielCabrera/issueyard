import { useMemo } from "react";
import { cn } from "../lib/utils.js";

const GRID = 8;

/**
 * The blockies pattern wallets show for an Ethereum address: an 8×8 grid,
 * mirrored left to right, in three colors drawn from a xorshift generator
 * seeded with the lowercase address. The same address always draws the same
 * picture, here and in MetaMask or Etherscan.
 */
export function blockies(seed: string) {
  const state = [0, 0, 0, 0];
  for (let i = 0; i < seed.length; i++)
    state[i % 4] = (state[i % 4] << 5) - state[i % 4] + seed.charCodeAt(i);
  const rand = () => {
    const t = state[0] ^ (state[0] << 11);
    state[0] = state[1];
    state[1] = state[2];
    state[2] = state[3];
    state[3] = state[3] ^ (state[3] >> 19) ^ t ^ (t >> 8);
    return (state[3] >>> 0) / ((1 << 31) >>> 0);
  };
  const color = () => {
    const h = Math.floor(rand() * 360);
    const s = rand() * 60 + 40;
    const l = (rand() + rand() + rand() + rand()) * 25;
    return `hsl(${h} ${s}% ${l}%)`;
  };
  const fill = color();
  const background = color();
  const spot = color();
  const half = GRID / 2;
  const cells: number[] = [];
  for (let y = 0; y < GRID; y++) {
    const row = Array.from({ length: half }, () => Math.floor(rand() * 2.3));
    cells.push(...row, ...row.slice().reverse());
  }
  return { fill, background, spot, cells };
}

/** A person's picture drawn from their address (or any stable id). */
export function Identicon(props: {
  seed: string;
  size?: number;
  className?: string;
  title?: string;
}) {
  const seed = props.seed.toLowerCase();
  const art = useMemo(() => blockies(seed), [seed]);
  const size = props.size ?? 24;
  return (
    <svg
      data-identicon={seed}
      role={props.title ? "img" : undefined}
      aria-hidden={props.title ? undefined : true}
      aria-label={props.title}
      viewBox={`0 0 ${GRID} ${GRID}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={cn("shrink-0 rounded-full", props.className)}
    >
      <rect width={GRID} height={GRID} fill={art.background} />
      {art.cells.map((cell, i) =>
        cell === 0 ? null : (
          <rect
            key={i}
            x={i % GRID}
            y={Math.floor(i / GRID)}
            width={1}
            height={1}
            fill={cell === 1 ? art.fill : art.spot}
          />
        ),
      )}
    </svg>
  );
}
