const SCHEMES = /^(https?:|mailto:|attachment:|issue:|mention:)/i;

/**
 * Whether rendered Markdown may link to `url` (14 §8): an allowlisted
 * scheme or a relative URL. Browsers drop ASCII control characters and
 * whitespace from a URL, so `java<TAB>script:` is tested as `javascript:`.
 * The read view and Write mode share it.
 */
export function allowedUrl(url: string): boolean {
  // oxlint-disable-next-line no-control-regex -- control characters are what it strips.
  const bare = url.replace(/[\u0000- \u007f]/g, "");
  return SCHEMES.test(bare) || !/^[a-z][a-z0-9+.-]*:/i.test(bare);
}
