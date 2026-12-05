/** Mentions in Markdown (11 "Mentions"): parsing is pure, resolution needs the workspace's members. */
export type Mention =
  | { kind: "member"; address: string }
  | { kind: "agent"; agentId: string }
  | { kind: "handle"; handle: string }
  | { kind: "address"; address: string };

export type MentionMember = {
  address: string;
  handle: string;
  githubLogin?: string | null;
};

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

const TOKEN =
  /\[([^\]\n]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)|@(0x[0-9a-fA-F]{40}(?![0-9A-Za-z_])|[A-Za-z0-9_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*)/g;

/** Fenced code blocks and inline code spans hold no mentions. */
function withoutCode(markdown: string): string {
  const kept: string[] = [];
  let fence: string | undefined;
  for (const line of markdown.split("\n")) {
    const opener = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (
        opener &&
        opener[1].startsWith(fence[0]) &&
        opener[1].length >= fence.length
      )
        fence = undefined;
      kept.push("");
    } else if (opener) {
      fence = opener[1];
      kept.push("");
    } else kept.push(line);
  }
  return kept
    .join("\n")
    .replace(/(`+)[\s\S]*?\1/g, (span) => " ".repeat(span.length));
}

/** The mentions of `markdown`, each once, in order of appearance. */
export function parseMentions(markdown: string): Mention[] {
  const text = withoutCode(markdown);
  const found = new Map<string, Mention>();
  const add = (key: string, mention: Mention) => {
    if (!found.has(key)) found.set(key, mention);
  };
  for (const match of text.matchAll(TOKEN)) {
    const [, , url, plain] = match;
    if (url !== undefined) {
      const target = url.startsWith("mention:") ? url.slice(8) : undefined;
      if (target === undefined) continue;
      if (target.startsWith("agent:") && target.length > 6)
        add(`agent:${target.slice(6)}`, {
          kind: "agent",
          agentId: target.slice(6),
        });
      else if (ADDRESS.test(target))
        add(target.toLowerCase(), {
          kind: "member",
          address: target.toLowerCase(),
        });
      continue;
    }
    const before = text[match.index - 1];
    if (before !== undefined && /[A-Za-z0-9._-]/.test(before)) continue;
    if (ADDRESS.test(plain))
      add(plain.toLowerCase(), {
        kind: "address",
        address: plain.toLowerCase(),
      });
    else
      add(`handle:${plain.toLowerCase()}`, {
        kind: "handle",
        handle: plain.toLowerCase(),
      });
  }
  return [...found.values()];
}

/**
 * The members the mentions name: links and addresses by address, handles by
 * `handle` first and then `githubLogin`, ignoring case. Agents and text that
 * names no member resolve to nothing.
 */
export function resolveMentions(
  mentions: Mention[],
  members: MentionMember[],
): string[] {
  const addresses = new Set(members.map((m) => m.address.toLowerCase()));
  const resolved = new Set<string>();
  for (const mention of mentions) {
    if (mention.kind === "agent") continue;
    if (mention.kind === "handle") {
      const found =
        members.find((m) => m.handle.toLowerCase() === mention.handle) ??
        members.find((m) => m.githubLogin?.toLowerCase() === mention.handle);
      if (found) resolved.add(found.address.toLowerCase());
    } else if (addresses.has(mention.address)) resolved.add(mention.address);
  }
  return [...resolved];
}

/** The agent ids a text mentions: recorded for the agent API, never notified. */
export function agentMentions(markdown: string): string[] {
  return parseMentions(markdown).flatMap((m) =>
    m.kind === "agent" ? [m.agentId] : [],
  );
}
