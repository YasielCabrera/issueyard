import type {
  GrammarState,
  HighlighterCore,
  LanguageRegistration,
  TokensResult,
} from "shiki/core";

type GrammarModule = Promise<{ default: LanguageRegistration[] }>;

/**
 * The languages a code fence highlights in. Each grammar is its own chunk,
 * loaded the first time a fence names it.
 */
const GRAMMARS = {
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  dart: () => import("shiki/langs/dart.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  docker: () => import("shiki/langs/docker.mjs"),
  elixir: () => import("shiki/langs/elixir.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  ini: () => import("shiki/langs/ini.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  makefile: () => import("shiki/langs/makefile.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  powershell: () => import("shiki/langs/powershell.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  shellscript: () => import("shiki/langs/shellscript.mjs"),
  shellsession: () => import("shiki/langs/shellsession.mjs"),
  solidity: () => import("shiki/langs/solidity.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
} satisfies Record<string, () => GrammarModule>;

type Grammar = keyof typeof GRAMMARS;

const ALIASES = new Map<string, Grammar>(
  Object.entries({
    bash: "shellscript",
    "c++": "cpp",
    cjs: "javascript",
    console: "shellsession",
    cs: "csharp",
    dockerfile: "docker",
    ex: "elixir",
    exs: "elixir",
    gql: "graphql",
    golang: "go",
    h: "c",
    hpp: "cpp",
    js: "javascript",
    json5: "jsonc",
    kt: "kotlin",
    make: "makefile",
    md: "markdown",
    mjs: "javascript",
    mts: "typescript",
    cts: "typescript",
    patch: "diff",
    ps1: "powershell",
    py: "python",
    rb: "ruby",
    rs: "rust",
    sh: "shellscript",
    shell: "shellscript",
    sol: "solidity",
    svg: "xml",
    ts: "typescript",
    yml: "yaml",
    zsh: "shellscript",
  } satisfies Record<string, Grammar>),
);

/** The grammar a fence's language names, by name or alias, any case. */
export function grammarOf(
  lang: string | null | undefined,
): Grammar | undefined {
  const name = lang?.trim().toLowerCase();
  if (!name) return undefined;
  return Object.hasOwn(GRAMMARS, name) ? (name as Grammar) : ALIASES.get(name);
}

/** A run of text and its CSS: `--shiki-light` and `--shiki-dark`, and font style when the theme sets one. */
export type CodeToken = { content: string; style: Record<string, string> };

const THEMES = { light: "github-light", dark: "github-dark" } as const;

let highlighter: Promise<HighlighterCore> | undefined;
let ready: HighlighterCore | undefined;
const loads = new Map<Grammar, Promise<void>>();
const loaded = new Set<Grammar>();
const listeners = new Set<() => void>();
let generation = 0;

function core(): Promise<HighlighterCore> {
  highlighter ??= Promise.all([
    import("shiki/core"),
    import("shiki/engine/javascript"),
    import("shiki/themes/github-light.mjs"),
    import("shiki/themes/github-dark.mjs"),
  ]).then(([shiki, engine, light, dark]) =>
    shiki.createHighlighterCore({
      themes: [light.default, dark.default],
      engine: engine.createJavaScriptRegexEngine(),
    }),
  );
  return highlighter;
}

/** Loads `grammar` once; a grammar that fails to load leaves its code plain. */
function load(grammar: Grammar): Promise<void> {
  let pending = loads.get(grammar);
  if (!pending) {
    pending = core()
      .then(async (shiki) => {
        await shiki.loadLanguage((await GRAMMARS[grammar]()).default);
        ready = shiki;
        loaded.add(grammar);
        generation += 1;
        for (const listener of listeners) listener();
      })
      .catch(() => undefined);
    loads.set(grammar, pending);
  }
  return pending;
}

/** Resolves once the grammar `lang` names has loaded, or at once when it names none. */
export function loadLanguage(lang: string | null | undefined): Promise<void> {
  const grammar = grammarOf(lang);
  return grammar ? load(grammar) : Promise.resolve();
}

/** Calls `listener` each time a grammar loads; returns the unsubscribe. */
export function onGrammarLoaded(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Counts the grammars loaded so far, for `useSyncExternalStore`. */
export function grammarGeneration(): number {
  return generation;
}

const tokenOptions = (lang: Grammar) =>
  ({ lang, themes: THEMES, defaultColor: false }) as const;

const codeTokens = (result: TokensResult): CodeToken[][] =>
  result.tokens.map((line) =>
    line.map((token) => ({
      content: token.content,
      style: token.htmlStyle ?? {},
    })),
  );

const CACHE_SIZE = 200;
const cache = new Map<string, CodeToken[][]>();

/**
 * The tokens of each line of `code`, or undefined when `lang` names no
 * grammar or its grammar hasn't loaded yet, in which case the load starts.
 */
export function highlight(
  code: string,
  lang: string | null | undefined,
): CodeToken[][] | undefined {
  const grammar = grammarOf(lang);
  if (!grammar) return undefined;
  if (!ready || !loaded.has(grammar)) {
    void load(grammar);
    return undefined;
  }
  const key = `${grammar}\n${code}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const lines = codeTokens(ready.codeToTokens(code, tokenOptions(grammar)));
  cache.set(key, lines);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return lines;
}

/** A longer line stays plain: one minified line would hold the main thread for a second. */
const MAX_LINE = 5000;

/**
 * Highlights a file given as `blocks` of whole lines, one block per task, so
 * a long file never holds the main thread. Each block starts in the grammar
 * state the one before ended in. Nothing is reported when `lang` names no
 * grammar or its grammar fails to load.
 */
export async function highlightBlocks(
  blocks: readonly string[],
  lang: string | null | undefined,
  onBlock: (index: number, lines: CodeToken[][]) => void,
  signal: AbortSignal,
): Promise<void> {
  const grammar = grammarOf(lang);
  if (!grammar) return;
  await load(grammar);
  if (!ready || !loaded.has(grammar)) return;
  let grammarState: GrammarState | undefined;
  for (const [index, block] of blocks.entries()) {
    if (signal.aborted) return;
    const result = ready.codeToTokens(block, {
      ...tokenOptions(grammar),
      grammarState,
      tokenizeMaxLineLength: MAX_LINE,
    });
    grammarState = result.grammarState;
    onBlock(index, codeTokens(result));
    await new Promise((resolve) => setTimeout(resolve));
  }
}

/** `style` as a declaration list, for an element's `style` attribute. */
export function styleText(style: Record<string, string>): string {
  return Object.entries(style)
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
}
