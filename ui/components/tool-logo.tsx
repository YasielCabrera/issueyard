// The logos of the tools an agent session runs in (05 "Agent sessions"). Each
// belongs to its owner and keeps its own shape and colors.
import { Bot } from "lucide-react";
import { useId, type ComponentType } from "react";
import type { ToolKey } from "../../packages/agent-sessions/src/index.js";
import { cn } from "../lib/utils.js";

type LogoProps = { className: string };

function ClaudeCodeLogo(props: LogoProps) {
  return (
    <svg viewBox="0 0 24 24" className={props.className}>
      <path
        fill="#D97757"
        fillRule="evenodd"
        clipRule="evenodd"
        d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z"
      />
    </svg>
  );
}

/** The cloud of the Codex app icon, without the icon's tile. */
function CodexLogo(props: LogoProps) {
  const gradient = useId();
  return (
    <svg viewBox="2.4 2.4 19.2 19.2" className={props.className}>
      <linearGradient
        id={gradient}
        gradientUnits="userSpaceOnUse"
        x1="12"
        x2="12"
        y1="3"
        y2="21"
      >
        <stop stopColor="#B1A7FF" />
        <stop offset=".5" stopColor="#7A9DFF" />
        <stop offset="1" stopColor="#3941FF" />
      </linearGradient>
      {/* Shows white through the prompt cut out of the cloud. */}
      <path fill="#fff" d="M7 8.5h10v7H7z" />
      <path
        fill={`url(#${gradient})`}
        d="M9.064 3.344a4.578 4.578 0 012.285-.312c1 .115 1.891.54 2.673 1.275.01.01.024.017.037.021a.09.09 0 00.043 0 4.55 4.55 0 013.046.275l.047.022.116.057a4.581 4.581 0 012.188 2.399c.209.51.313 1.041.315 1.595a4.24 4.24 0 01-.134 1.223.123.123 0 00.03.115c.594.607.988 1.33 1.183 2.17.289 1.425-.007 2.71-.887 3.854l-.136.166a4.548 4.548 0 01-2.201 1.388.123.123 0 00-.081.076c-.191.551-.383 1.023-.74 1.494-.9 1.187-2.222 1.846-3.711 1.838-1.187-.006-2.239-.44-3.157-1.302a.107.107 0 00-.105-.024c-.388.125-.78.143-1.204.138a4.441 4.441 0 01-1.945-.466 4.544 4.544 0 01-1.61-1.335c-.152-.202-.303-.392-.414-.617a5.81 5.81 0 01-.37-.961 4.582 4.582 0 01-.014-2.298.124.124 0 00.006-.056.085.085 0 00-.027-.048 4.467 4.467 0 01-1.034-1.651 3.896 3.896 0 01-.251-1.192 5.189 5.189 0 01.141-1.6c.337-1.112.982-1.985 1.933-2.618.212-.141.413-.251.601-.33.215-.089.43-.164.646-.227a.098.098 0 00.065-.066 4.51 4.51 0 01.829-1.615 4.535 4.535 0 011.837-1.388zm3.482 10.565a.637.637 0 000 1.272h3.636a.637.637 0 100-1.272h-3.636zM8.462 9.23a.637.637 0 00-1.106.631l1.272 2.224-1.266 2.136a.636.636 0 101.095.649l1.454-2.455a.636.636 0 00.005-.64L8.462 9.23z"
      />
    </svg>
  );
}

function CursorLogo(props: LogoProps) {
  return (
    <svg
      viewBox="0 0 466.73 532.09"
      className={cn("fill-[#26251e] dark:fill-[#edecec]", props.className)}
    >
      <path d="M457.43,125.94L244.42,2.96c-6.84-3.95-15.28-3.95-22.12,0L9.3,125.94c-5.75,3.32-9.3,9.46-9.3,16.11v247.99c0,6.65,3.55,12.79,9.3,16.11l213.01,122.98c6.84,3.95,15.28,3.95,22.12,0l213.01-122.98c5.75-3.32,9.3-9.46,9.3-16.11v-247.99c0-6.65-3.55-12.79-9.3-16.11h-.01ZM444.05,151.99l-205.63,356.16c-1.39,2.4-5.06,1.42-5.06-1.36v-233.21c0-4.66-2.49-8.97-6.53-11.31L24.87,145.67c-2.4-1.39-1.42-5.06,1.36-5.06h411.26c5.84,0,9.49,6.33,6.57,11.39h-.01Z" />
    </svg>
  );
}

function VetraCodeLogo(props: LogoProps) {
  return (
    <svg viewBox="-6 -6 93 93" className={props.className}>
      <path
        fill="#04C161"
        d="M0 49.754a5.57 5.57 0 0 1 5.572-5.572h3.384c15.388 0 27.862 12.474 27.862 27.862v3.383A5.57 5.57 0 0 1 31.245 81H5.572A5.57 5.57 0 0 1 0 75.427zM31.245 0a5.57 5.57 0 0 1 5.573 5.572v3.384c0 15.388-12.474 27.862-27.862 27.862H5.572A5.57 5.57 0 0 1 0 31.246V5.572A5.57 5.57 0 0 1 5.572 0zM81 31.246a5.57 5.57 0 0 1-5.573 5.572h-3.383c-15.388 0-27.862-12.474-27.862-27.862V5.573A5.57 5.57 0 0 1 49.754 0h25.673A5.57 5.57 0 0 1 81 5.573zM49.755 81a5.573 5.573 0 0 1-5.573-5.573v-3.383c0-15.388 12.474-27.862 27.862-27.862h3.384A5.57 5.57 0 0 1 81 49.754v25.674A5.57 5.57 0 0 1 75.427 81z"
      />
    </svg>
  );
}

function T3CodeLogo(props: LogoProps) {
  return (
    <svg
      viewBox="15.53 26.6 94.4 77.7"
      fill="currentColor"
      className={props.className}
    >
      <path d="M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509ZM86.7253 93.96C82.832 93.96 78.9653 93.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.0853 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.752 69.6133 90.0853 69 86.4053 69H80.4853V60.44L96.0853 42.76L97.5253 47.4H68.1653V37H107.365V45.4L91.8453 63.08L85.2853 59.32H89.0453C95.9253 59.32 101.125 60.8667 104.645 63.96C108.165 67.0533 109.925 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 99.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z" />
    </svg>
  );
}

const LOGOS: Readonly<Record<ToolKey, ComponentType<LogoProps>>> = {
  "claude-code": ClaudeCodeLogo,
  codex: CodexLogo,
  cursor: CursorLogo,
  "vetra-code": VetraCodeLogo,
  "t3-code": T3CodeLogo,
};

const hasLogo = (tool: string): tool is ToolKey => Object.hasOwn(LOGOS, tool);

/** The tool's logo; a robot for a tool Issueyard doesn't know, or none. */
export function ToolLogo(props: {
  tool: string | null | undefined;
  large?: boolean;
}) {
  const { tool } = props;
  const known = tool && hasLogo(tool) ? tool : null;
  const Logo = known ? LOGOS[known] : Bot;
  return (
    <span
      aria-hidden
      data-tool-logo={known ?? "none"}
      className="inline-flex shrink-0"
    >
      <Logo className={cn("size-auto", props.large ? "h-5" : "h-3.5")} />
    </span>
  );
}
