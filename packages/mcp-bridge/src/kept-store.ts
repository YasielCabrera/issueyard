/**
 * 10 "Agent sessions": the sessions a bridge keeps live, on disk. An agent's
 * app stops the bridge and starts another for the same conversation, for
 * example while the agent waits for a build, so the next bridge picks them
 * up here. One file per session, in `<config>/sessions`.
 */
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  configDir,
  type CallOrigin,
  type StoreOptions,
} from "../../agent-client/src/index.js";

/** A session the bridge keeps live. */
export type Kept = {
  workspace: string | null;
  issue: string;
  /** The issue's document id, when the server's answer gave it. */
  issueId: string | null;
  sessionId: string | null;
  /** `issue`, `workspace` and `session` as the agent sent them. */
  args: Record<string, unknown>;
  origin?: CallOrigin;
  /** When the agent last made a call that names this session's issue. */
  lastCall: number;
};

export type KeptStore = {
  /** The stored sessions of this conversation whose last call is after `since`. */
  load(since: number): Kept[];
  save(key: string, kept: Kept): void;
  remove(key: string): void;
};

/**
 * The ids a host gives the processes of one conversation. A resumed
 * conversation has the same ones, and an agent started inside another
 * agent's shell has its own tool's id.
 */
const HOST_IDS = [
  "VETRA_THREAD_ID",
  "CLAUDE_CODE_SESSION_ID",
  "CODEX_THREAD_ID",
] as const;

/**
 * What tells one conversation's bridge from every other: the host's ids, the
 * MCP client, and the server and workspace it works in. Null when the host
 * gives no id, so a later bridge couldn't tell whose sessions these are.
 */
export function conversationOf(input: {
  env: NodeJS.ProcessEnv;
  client: string | undefined;
  serverUrl: string;
  workspace: string;
}): string | null {
  const ids = HOST_IDS.map((name) => input.env[name]?.trim() || null);
  if (ids.every((id) => id === null)) return null;
  return JSON.stringify([
    input.serverUrl,
    input.workspace,
    input.client ?? null,
    ...ids,
  ]);
}

/** How long a file a killed bridge left half written stays. */
const TEMPORARY_MS = 60 * 60_000;

type Stored = { conversation: string; kept: Kept };

/** What a file holds, or null for one this version can't read. */
function parsed(text: string): Stored | null {
  let stored: Partial<Stored> | null;
  try {
    stored = JSON.parse(text) as Partial<Stored> | null;
  } catch {
    return null;
  }
  const kept = stored?.kept as Partial<Kept> | undefined;
  return typeof stored?.conversation === "string" &&
    typeof kept?.issue === "string" &&
    typeof kept.lastCall === "number" &&
    typeof kept.args === "object" &&
    kept.args !== null
    ? (stored as Stored)
    : null;
}

/**
 * The store of `conversation`. A folder it can't write leaves the bridge
 * with the sessions in its memory, so nothing here throws.
 */
export function keptStore(
  options: StoreOptions,
  conversation: string,
): KeptStore {
  const dir = join(configDir(options), "sessions");
  const fileOf = (key: string) =>
    join(
      dir,
      `${createHash("sha256")
        .update(JSON.stringify([conversation, key]))
        .digest("hex")
        .slice(0, 32)}.json`,
    );
  const attempt = (run: () => void) => {
    try {
      run();
    } catch {
      // The session stays in memory.
    }
  };
  return {
    load(since) {
      const found: Kept[] = [];
      let names: string[] = [];
      attempt(() => (names = readdirSync(dir)));
      for (const name of names) {
        const path = join(dir, name);
        attempt(() => {
          if (!name.endsWith(".json")) {
            if (Date.now() - statSync(path).mtimeMs > TEMPORARY_MS)
              rmSync(path, { force: true });
            return;
          }
          const stored = parsed(readFileSync(path, "utf8"));
          if (!stored || stored.kept.lastCall <= since)
            rmSync(path, { force: true });
          else if (stored.conversation === conversation)
            found.push(stored.kept);
        });
      }
      return found;
    },
    save(key, kept) {
      attempt(() => {
        const path = fileOf(key);
        const temporary = `${path}.${process.pid}.tmp`;
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(temporary, JSON.stringify({ conversation, kept }), {
          mode: 0o600,
        });
        // Another bridge reads the old file or the new one, never half of one.
        renameSync(temporary, path);
      });
    },
    remove(key) {
      attempt(() => rmSync(fileOf(key), { force: true }));
    },
  };
}
