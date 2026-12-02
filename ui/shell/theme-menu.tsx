import { useTheme } from "@powerhousedao/reactor-browser";
import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "../components/ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.js";
import { t } from "../strings/index.js";

const choices = ["light", "dark", "system"] as const;
type Choice = (typeof choices)[number];

const isChoice = (value: string): value is Choice =>
  (choices as readonly string[]).includes(value);

/** Light, dark or system, per device (12 §2.4). Connect stores the choice. */
export function ThemeMenu() {
  const { theme, isSystem, setTheme } = useTheme();
  const choice: Choice = isSystem ? "system" : theme;
  const Icon = isSystem ? Monitor : theme === "dark" ? Moon : Sun;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("header.theme")}
          data-theme-choice={choice}
        >
          <Icon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={choice}
          onValueChange={(value) => {
            if (isChoice(value)) {
              setTheme(value);
            }
          }}
        >
          <DropdownMenuRadioItem value="light">
            {t("header.theme.light")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            {t("header.theme.dark")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            {t("header.theme.system")}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
