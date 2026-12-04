/**
 * Bodies across the boundary (08 "Body rendering", "Comments inbound").
 *
 * Wrappers. `render()`, which the outbound lane builds, writes the parts
 * that only make sense in ticket-landia inside a wrapper that `parse()`
 * restores exactly:
 *
 *   <!-- ticket-landia:md=<base64url of the mention's Markdown> -->STAND-IN<!-- /ticket-landia -->
 *   <!-- ticket-landia:file=<opaque id> -->STAND-IN<!-- /ticket-landia -->
 *
 * A mention's Markdown is base64url-encoded because an HTML comment can't
 * hold `--`. An attachment's wrapper holds only the opaque id of its
 * `attachment_links` row, never the attachment ref.
 */
import { createHash } from "node:crypto";

const WRAPPER =
  /<!-- ticket-landia:(md|file)=([A-Za-z0-9_-]+) -->([\s\S]*?)<!-- \/ticket-landia -->/g;
const PUBLISH_MARKER =
  /\n*<!-- ticket-landia:ticket=([^/\s]+)\/([^\s]+) -->\s*$/;
const COMMENT_MARKER =
  /\n*<!-- ticket-landia:comment=([^/\s]+)\/([^\s]+) -->\s*$/;
const MENTION = /\[@([^\]\n]*)\]\(mention:(agent:)?([^)\s]+)\)/g;
const ATTACHMENT = /!?\[([^\]\n]*)\]\(attachment:\/\/[^)\s]+\)/g;

export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** What `parse()` and the hash form need to know about the workspace. */
export type BodyContext = {
  /** A member's handle and GitHub login, by lowercase address. */
  member(address: string):
    | {
        handle: string;
        githubLogin?: string | null;
        displayName?: string | null;
      }
    | undefined;
  /** An agent's label by id. */
  agentLabel(agentId: string): string | undefined;
  /** The Markdown fragment an attachment wrapper's opaque id stands for. */
  attachmentFragment(id: string): string | undefined;
};

export const emptyBodyContext: BodyContext = {
  member: () => undefined,
  agentLabel: () => undefined,
  attachmentFragment: () => undefined,
};

export function encodeWrapped(markdown: string): string {
  return Buffer.from(markdown, "utf8").toString("base64url");
}

function decodeWrapped(value: string): string {
  return Buffer.from(value, "base64url").toString("utf8");
}

/** The stand-ins `render()` writes for a mention's Markdown; any other text was edited. */
function mentionStandIns(markdown: string, context: BodyContext): string[] {
  const match = /^\[@([^\]\n]*)\]\(mention:(agent:)?([^)\s]+)\)$/.exec(
    markdown,
  );
  if (!match) return [];
  const [, name, agent, target] = match;
  if (agent) return [context.agentLabel(target) ?? name, name];
  const member = context.member(target.toLowerCase());
  return [
    ...(member?.githubLogin ? [`@${member.githubLogin}`] : []),
    member?.displayName ?? name,
    name,
  ];
}

/**
 * GitHub's body back to local Markdown: the publish marker goes, each
 * wrapper whose stand-in is untouched becomes the Markdown it holds, an
 * edited stand-in stays as the edited text, and an attachment id the
 * table doesn't know keeps its stand-in as plain text.
 */
export function parse(
  body: string | null | undefined,
  context: BodyContext,
): string {
  let text = normalizeNewlines(body ?? "").replace(PUBLISH_MARKER, "");
  text = text.replace(
    WRAPPER,
    (_whole, kind: string, value: string, visible: string) => {
      if (kind === "file") return context.attachmentFragment(value) ?? visible;
      const markdown = decodeWrapped(value);
      return mentionStandIns(markdown, context).includes(visible)
        ? markdown
        : visible;
    },
  );
  return text;
}

/** What `render()` needs beyond the body context. */
export type RenderContext = BodyContext & {
  /** The opaque id of the `attachment_links` row for this fragment, made when missing. */
  attachmentId(fragment: string): Promise<string>;
  /** `TICKET_LANDIA_CONNECT_URL`; null on a desktop, where stand-ins carry no link. */
  connectUrl: string | null;
};

const wrap = (kind: "md" | "file", value: string, visible: string) =>
  `<!-- ticket-landia:${kind}=${value} -->${visible}<!-- /ticket-landia -->`;

/**
 * Local Markdown to what GitHub gets (08 "Body rendering"). Mentions and
 * attachments go inside wrappers that `parse()` restores. An attachment's
 * wrapper and stand-in carry only the opaque id of its `attachment_links`
 * row, never the `attachment://` ref, because the ref holds the file's hash.
 */
export async function render(
  markdown: string,
  context: RenderContext,
): Promise<string> {
  const text = normalizeNewlines(markdown);
  const parts: string[] = [];
  let last = 0;
  const tokens = [
    ...[...text.matchAll(MENTION)].map((match) => ({ match, kind: "md" })),
    ...[...text.matchAll(ATTACHMENT)].map((match) => ({
      match,
      kind: "file",
    })),
  ].sort((a, b) => a.match.index - b.match.index);
  for (const { match, kind } of tokens) {
    if (match.index < last) continue;
    parts.push(text.slice(last, match.index));
    last = match.index + match[0].length;
    if (kind === "file") {
      const id = await context.attachmentId(match[0]);
      const name = match[1] || "attachment";
      const visible = context.connectUrl
        ? `[${name}](${context.connectUrl.replace(/\/$/, "")}/file/${id})`
        : `${name} (attachment in ticket-landia)`;
      parts.push(wrap("file", id, visible));
      continue;
    }
    const [whole, name, agent, target] = match;
    const member = agent ? undefined : context.member(target.toLowerCase());
    const visible = agent
      ? (context.agentLabel(target) ?? name)
      : member?.githubLogin
        ? `@${member.githubLogin}`
        : (member?.displayName ?? name);
    parts.push(wrap("md", encodeWrapped(whole), visible));
  }
  parts.push(text.slice(last));
  return parts.join("");
}

/** `parseComment()`: the decorations of 08 "Comments outbound" go, then `parse()`. */
export function parseComment(body: string, context: BodyContext): string {
  let text = normalizeNewlines(body).replace(COMMENT_MARKER, "");
  text = text.replace(/^\*\*[^*\n]+\*\* wrote:\n\n?/, "");
  text = text.replace(/^> Replying to @[^\n]*\n\n?/, "");
  text = text.replace(/\n*\*Posted by [^*\n]+ for [^*\n]+\*\s*$/, "");
  return parse(text, context);
}

/**
 * The hash form of a description (08 "Body rendering"): member mentions
 * become `@<handle>`, agent mentions the agent's label, attachments their
 * file name, line endings `\n`. It depends on no GitHub login and no URL,
 * so linking a GitHub account changes no description's hash.
 */
export function hashForm(markdown: string, context: BodyContext): string {
  return normalizeNewlines(markdown)
    .replace(
      MENTION,
      (_whole, name: string, agent: string | undefined, target: string) => {
        if (agent) return context.agentLabel(target) ?? name;
        const member = context.member(target.toLowerCase());
        return member ? `@${member.handle}` : `@${name}`;
      },
    )
    .replace(ATTACHMENT, (_whole, name: string) => name);
}

/** `SyncBase.bodyHash` of a local description. */
export function descriptionHash(
  markdown: string,
  context: BodyContext,
): string {
  return sha256(hashForm(markdown, context));
}

/** `bodyHash(parse(remote body))`: the remote side of a comparison. */
export function remoteBodyHash(
  body: string | null | undefined,
  context: BodyContext,
): string {
  return descriptionHash(parse(body, context), context);
}

/** A comment's `syncedBodyHash`: its body exactly as GitHub holds it, `\n` line endings. */
export function commentBodyHash(body: string): string {
  return sha256(normalizeNewlines(body));
}

export function publishMarker(workspaceId: string, ticketId: string): string {
  return `<!-- ticket-landia:ticket=${workspaceId}/${ticketId} -->`;
}

export function publishMarkerOf(
  body: string | null | undefined,
): { workspaceId: string; ticketId: string } | null {
  const match = PUBLISH_MARKER.exec(normalizeNewlines(body ?? ""));
  return match ? { workspaceId: match[1], ticketId: match[2] } : null;
}

export function commentMarker(workspaceId: string, commentId: string): string {
  return `<!-- ticket-landia:comment=${workspaceId}/${commentId} -->`;
}

export function commentMarkerOf(
  body: string,
): { workspaceId: string; commentId: string } | null {
  const match = COMMENT_MARKER.exec(normalizeNewlines(body));
  return match ? { workspaceId: match[1], commentId: match[2] } : null;
}

/**
 * The id of an imported comment: a UUID v5 of `<githubRepoId>:<commentId>`,
 * so a repeated `IMPORT_REMOTE_COMMENT` names the same comment (08).
 */
export function remoteCommentId(
  githubRepoId: number,
  commentId: number,
): string {
  const namespace = Buffer.from("6ba7b8119dad11d180b400c04fd430c8", "hex");
  const hash = createHash("sha1")
    .update(namespace)
    .update(`${githubRepoId}:${commentId}`)
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
