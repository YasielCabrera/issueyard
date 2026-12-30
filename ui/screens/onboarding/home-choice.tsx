import { Check, Laptop, Server } from "lucide-react";
import { Input } from "../../components/ui/input.js";
import { ScanConnection } from "../../components/scan-connection.js";
import type { ConnectionLink } from "../../lib/connection-link.js";
import { isHomeUrl } from "../../lib/home-store.js";
import { t } from "../../strings/index.js";

/** Where the account lives: this desktop's own Switchboard, or a home the user types. */
export type HomeSelection =
  | { kind: "device" }
  | {
      kind: "home";
      url: string;
      /** The scanned code the address came from. */
      link?: ConnectionLink;
    };

export const homeSelectionReady = (selection: HomeSelection) =>
  selection.kind === "device" || isHomeUrl(selection.url);

/**
 * The first run's "where the account lives" tiles (04 "First run", 12 §5.10).
 * The home tile's URL field starts empty in every build: no build ships a
 * home URL (P34). A browser-only Connect has no Switchboard of its own, so it
 * offers only the home tile.
 */
export function HomeChoice(props: {
  /** Whether this Connect has a Switchboard of its own to be the home. */
  hasLocal: boolean;
  value: HomeSelection;
  onChange: (value: HomeSelection) => void;
}) {
  const { value } = props;
  const home = value.kind === "home";
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-xs text-muted-foreground">
        {t("onboarding.where.label")}
      </legend>
      {props.hasLocal && (
        <Tile
          icon={<Laptop aria-hidden className="mt-0.5 size-4 shrink-0" />}
          title={t("onboarding.where.thisDevice")}
          body={t("onboarding.where.thisDevice.body")}
          checked={!home}
          onSelect={() => props.onChange({ kind: "device" })}
        />
      )}
      <Tile
        icon={<Server aria-hidden className="mt-0.5 size-4 shrink-0" />}
        title={t("onboarding.home.title")}
        body={t("onboarding.home.body")}
        checked={home || !props.hasLocal}
        onSelect={() =>
          props.onChange(home ? value : { kind: "home", url: "" })
        }
      >
        {(home || !props.hasLocal) && (
          <>
            <ScanConnection
              onLink={(link) =>
                props.onChange({ kind: "home", url: link.origin, link })
              }
            />
            <Input
              aria-label={t("onboarding.home.url")}
              value={home ? value.url : ""}
              spellCheck={false}
              inputMode="url"
              aria-invalid={
                (home && value.url !== "" && !isHomeUrl(value.url)) || undefined
              }
              onChange={(event) =>
                props.onChange({ kind: "home", url: event.target.value })
              }
            />
            {home && value.url !== "" && !isHomeUrl(value.url) && (
              <p className="text-xs text-destructive-text" role="alert">
                {t("onboarding.home.invalid")}
              </p>
            )}
          </>
        )}
      </Tile>
    </fieldset>
  );
}

function Tile(props: {
  icon: React.ReactNode;
  title: string;
  body: string;
  checked: boolean;
  onSelect: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex gap-3 rounded-xl bg-card p-4 elevation-tile">
      <input
        type="radio"
        name="home"
        aria-label={props.title}
        checked={props.checked}
        onChange={props.onSelect}
        className="sr-only"
      />
      {props.icon}
      <div className="flex flex-1 flex-col gap-2">
        <button
          type="button"
          className="flex flex-col gap-1 text-left"
          onClick={props.onSelect}
        >
          <span className="text-sm font-medium">{props.title}</span>
          <span className="text-xs text-muted-foreground">{props.body}</span>
        </button>
        {props.children}
      </div>
      {props.checked && (
        <Check aria-hidden className="size-4 shrink-0 text-primary" />
      )}
    </div>
  );
}
