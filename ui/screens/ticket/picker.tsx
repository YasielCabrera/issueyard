import { Check } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../components/ui/command.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { cn } from "../../lib/utils.js";
import type { TicketDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";

export type PickerItem = {
  value: string;
  label: string;
  icon?: ReactNode;
  group?: string;
  /** Extra words the search matches, such as a key. */
  keywords?: string[];
  disabled?: boolean;
};

/**
 * A searchable list in a popover (05 "Editing"): opens on click, closes on
 * Escape. Single-select pickers close on a pick; multi-select ones stay open
 * and toggle.
 */
export function Picker(props: {
  label: string;
  trigger: ReactNode;
  items: PickerItem[];
  selected: readonly string[];
  multiple?: boolean;
  disabled?: boolean;
  onPick: (value: string) => void;
  /** Shown when the search matches nothing, with the search text. */
  onEmpty?: (search: string) => ReactNode;
  footer?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const groups = [...new Set(props.items.map((i) => i.group ?? ""))];
  if (props.disabled) return <>{props.trigger}</>;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
    >
      <PopoverTrigger asChild>{props.trigger}</PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command label={props.label}>
          <CommandInput
            placeholder={t("ticket.picker.search")}
            aria-label={props.label}
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>
              {props.onEmpty?.(search) ?? t("ticket.picker.empty")}
            </CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group} heading={group || undefined}>
                {props.items
                  .filter((i) => (i.group ?? "") === group)
                  .map((item) => {
                    const on = props.selected.includes(item.value);
                    return (
                      <CommandItem
                        key={item.value}
                        value={`${item.label} ${item.value}`}
                        keywords={item.keywords}
                        disabled={item.disabled}
                        aria-selected={undefined}
                        data-checked={on || undefined}
                        onSelect={() => {
                          props.onPick(item.value);
                          if (!props.multiple) setOpen(false);
                        }}
                      >
                        {item.icon}
                        <span className="flex-1 truncate">{item.label}</span>
                        <Check
                          aria-hidden
                          className={cn(
                            "size-3.5",
                            on ? "opacity-100" : "opacity-0",
                          )}
                        />
                      </CommandItem>
                    );
                  })}
              </CommandGroup>
            ))}
          </CommandList>
          {props.footer}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Items for a ticket picker: key and title, searchable by both. */
export function ticketItems(
  tickets: readonly TicketDocument[],
  keyOf: (t: TicketDocument) => string,
): PickerItem[] {
  return tickets.map((ticket) => {
    const key = keyOf(ticket);
    return {
      value: ticket.header.id,
      label: `${key} ${ticket.state.global.title}`,
      keywords: [key, key.toLowerCase()],
    };
  });
}
