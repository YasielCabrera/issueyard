import { useTheme } from "@powerhousedao/reactor-browser";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { Monitor, Moon, Sun, type LucideIcon } from "lucide-react";
import { t, type MessageKey } from "../strings/index.js";

const choices: [Choice, LucideIcon, MessageKey][] = [
  ["system", Monitor, "header.theme.system"],
  ["light", Sun, "header.theme.light"],
  ["dark", Moon, "header.theme.dark"],
];
type Choice = "light" | "dark" | "system";

const isChoice = (value: string): value is Choice =>
  choices.some(([choice]) => choice === value);

/**
 * Light, dark or system, per device (12 §2.4): a row of the account menu
 * with the three as a segmented control. Picking one keeps the menu open.
 * Connect stores the choice.
 */
export function ThemeRow() {
  const { theme, isSystem, setTheme } = useTheme();
  const choice: Choice = isSystem ? "system" : theme;
  return (
    <div className="flex items-center justify-between gap-2 px-2 py-1 text-sm">
      {t("header.theme")}
      <DropdownMenuPrimitive.RadioGroup
        value={choice}
        onValueChange={(value) => {
          if (isChoice(value)) setTheme(value);
        }}
        aria-label={t("header.theme")}
        data-theme-choice={choice}
        className="flex items-center gap-0.5 rounded-full border p-0.5"
      >
        {choices.map(([value, Icon, label]) => (
          <DropdownMenuPrimitive.RadioItem
            key={value}
            value={value}
            aria-label={t(label)}
            title={t(label)}
            onSelect={(event) => event.preventDefault()}
            className="flex size-6 cursor-default items-center justify-center rounded-full text-muted-foreground outline-hidden select-none focus:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=checked]:bg-accent data-[state=checked]:text-foreground"
          >
            <Icon aria-hidden className="size-3.5" />
          </DropdownMenuPrimitive.RadioItem>
        ))}
      </DropdownMenuPrimitive.RadioGroup>
    </div>
  );
}
