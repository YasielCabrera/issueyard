// The artwork of 12 §4.6: spot illustrations for empty, failure and
// not-found states, and the wallpaper of the first-run, invite, 404 and About
// screens. Every image is decorative; the text beside it says what it means.
import { useSyncExternalStore, type ReactNode } from "react";
import { cn } from "../lib/utils.js";
import cyclesDark from "../assets/art/spot-cycles-dark.webp";
import cyclesLight from "../assets/art/spot-cycles-light.webp";
import doneDark from "../assets/art/spot-done-dark.webp";
import doneLight from "../assets/art/spot-done-light.webp";
import emptyDark from "../assets/art/spot-empty-dark.webp";
import emptyLight from "../assets/art/spot-empty-light.webp";
import errorDark from "../assets/art/spot-error-dark.webp";
import errorLight from "../assets/art/spot-error-light.webp";
import initiativesDark from "../assets/art/spot-initiatives-dark.webp";
import initiativesLight from "../assets/art/spot-initiatives-light.webp";
import lockedDark from "../assets/art/spot-locked-dark.webp";
import lockedLight from "../assets/art/spot-locked-light.webp";
import lostDark from "../assets/art/spot-lost-dark.webp";
import lostLight from "../assets/art/spot-lost-light.webp";
import mailDark from "../assets/art/spot-mail-dark.webp";
import mailLight from "../assets/art/spot-mail-light.webp";
import offlineDark from "../assets/art/spot-offline-dark.webp";
import offlineLight from "../assets/art/spot-offline-light.webp";
import restDark from "../assets/art/spot-rest-dark.webp";
import restLight from "../assets/art/spot-rest-light.webp";
import searchDark from "../assets/art/spot-search-dark.webp";
import searchLight from "../assets/art/spot-search-light.webp";
import startDark from "../assets/art/spot-start-dark.webp";
import startLight from "../assets/art/spot-start-light.webp";
import wallDark1280 from "../assets/art/wall-dark-1280.webp";
import wallDark2560 from "../assets/art/wall-dark-2560.webp";
import wallLight1280 from "../assets/art/wall-light-1280.webp";
import wallLight2560 from "../assets/art/wall-light-2560.webp";

type Themed = { light: string; dark: string };

const SPOTS = {
  start: { light: startLight, dark: startDark },
  done: { light: doneLight, dark: doneDark },
  cycles: { light: cyclesLight, dark: cyclesDark },
  initiatives: { light: initiativesLight, dark: initiativesDark },
  rest: { light: restLight, dark: restDark },
  search: { light: searchLight, dark: searchDark },
  lost: { light: lostLight, dark: lostDark },
  empty: { light: emptyLight, dark: emptyDark },
  offline: { light: offlineLight, dark: offlineDark },
  locked: { light: lockedLight, dark: lockedDark },
  error: { light: errorLight, dark: errorDark },
  mail: { light: mailLight, dark: mailDark },
} as const satisfies Record<string, Themed>;

export type SpotName = keyof typeof SPOTS;

/** lg 168 px: a screen's own state. md 120 px: a card, panel or pane, and not found. sm 80 px: a widget, settings list or the palette. */
export type SpotSize = "lg" | "md" | "sm";

const SPOT_SIZE: Record<SpotSize, string> = {
  lg: "size-42",
  md: "size-30",
  sm: "size-20",
};

/**
 * A spot illustration. Its images have a solid white or near-black ground,
 * which `multiply` (light) and `lighten` (dark) drop into whatever surface is
 * behind, so no ancestor between it and that surface may isolate it.
 */
export function Spot(props: {
  name: SpotName;
  size: SpotSize;
  className?: string;
}) {
  const { light, dark } = SPOTS[props.name];
  const image = cn("shrink-0 select-none", SPOT_SIZE[props.size]);
  return (
    <span
      data-art={`spot-${props.name}`}
      className={cn("flex", props.className)}
    >
      <img
        src={light}
        alt=""
        aria-hidden
        loading="lazy"
        decoding="async"
        draggable={false}
        className={cn(image, "mix-blend-multiply dark:hidden")}
      />
      <img
        src={dark}
        alt=""
        aria-hidden
        loading="lazy"
        decoding="async"
        draggable={false}
        className={cn(image, "hidden mix-blend-lighten dark:block")}
      />
    </span>
  );
}

const WALLS: Record<"light" | "dark", { small: string; large: string }> = {
  light: { small: wallLight1280, large: wallLight2560 },
  dark: { small: wallDark1280, large: wallDark2560 },
};

const isDark = () => document.documentElement.classList.contains("dark");

function onThemeClass(change: () => void) {
  const observer = new MutationObserver(change);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
}

/**
 * The courtyard wallpaper, one image for the current theme so the first run
 * fetches one file. `className` places, sizes and fades it.
 */
export function Scenery(props: {
  className?: string;
  /** The image's displayed width, for `srcset`. */
  sizes?: string;
  /** The page's first image: eager, fetched first. */
  priority?: boolean;
}) {
  const wall =
    WALLS[
      useSyncExternalStore(onThemeClass, isDark, () => false) ? "dark" : "light"
    ];
  return (
    <img
      data-art="wall"
      src={wall.small}
      srcSet={`${wall.small} 1280w, ${wall.large} 2560w`}
      sizes={props.sizes ?? "100vw"}
      alt=""
      aria-hidden
      loading={props.priority ? "eager" : "lazy"}
      fetchPriority={props.priority ? "high" : "auto"}
      decoding="async"
      draggable={false}
      className={cn(
        "pointer-events-none object-cover select-none",
        props.className,
      )}
    />
  );
}

/**
 * A full page without the shell (first run, invite) over the courtyard:
 * full-bleed from 700 px with the card left over the open sky from 900 px,
 * a band across the top below 700 px. The card's blur is a layer of its
 * own, so a spot inside it blends with the page rather than an isolated card.
 */
export function SceneryPage(props: {
  banner?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="relative flex min-h-svh flex-col bg-background text-foreground">
      <Scenery
        priority
        className="absolute inset-x-0 top-0 h-[42svh] w-full [mask-image:linear-gradient(to_bottom,#000_50%,transparent)] min-[700px]:h-full min-[700px]:[mask-image:none]"
      />
      {props.banner && <div className="relative">{props.banner}</div>}
      <div className="relative flex flex-1 items-center justify-center px-4 pt-[28svh] pb-8 min-[700px]:p-8 min-[900px]:justify-start min-[900px]:ps-[7%]">
        <div data-slot="scenery-card" className="relative w-full max-w-md p-6">
          <div
            aria-hidden
            className="absolute inset-0 rounded-xl border bg-background/80 shadow-lg backdrop-blur-md"
          />
          <div className="relative">{props.children}</div>
        </div>
      </div>
    </main>
  );
}

/** The spot for a failure's catalog code (17 "Error catalog"). */
export function spotForError(code: string): SpotName {
  if (code === "NETWORK") return "offline";
  if (
    code === "DENIED" ||
    code === "UNAUTHENTICATED" ||
    code === "FORBIDDEN" ||
    code.endsWith("_NOT_ALLOWED")
  )
    return "locked";
  if (code === "NOT_FOUND" || code.endsWith("_NOT_FOUND")) return "lost";
  return "error";
}
