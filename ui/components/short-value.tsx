import { cn } from "../lib/utils.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./ui/tooltip.js";

/** A short name on one line, with the full value in a tooltip on hover and focus. */
export function ShortValue(props: {
  short: string;
  full: string;
  className?: string;
}) {
  return (
    <TooltipProvider delayDuration={300} disableHoverableContent>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            className={cn(
              "min-w-0 truncate rounded-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
              props.className,
            )}
          >
            {props.short}
          </span>
        </TooltipTrigger>
        <TooltipContent
          side="bottom"
          sideOffset={4}
          className="max-w-80 text-wrap wrap-anywhere whitespace-pre-line"
        >
          {props.full}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
