import { invalid } from "./errors.js";

export const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** `https` or loopback, the only URLs a home or an owner may have (04 "First run", 14 §2). */
export function requireSecureUrl(argument: string, value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid(argument, `${argument} isn't a URL.`);
  }
  if (
    url.username ||
    url.password ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && LOOPBACK.has(url.hostname)))
  )
    invalid(argument, `${argument} must be https or a loopback address.`);
  return url;
}

const originOf = (value: string): string | undefined => {
  try {
    const url = new URL(value);
    // Releases up to 1.0.17 stored a hosted server behind TLS as http://host.
    // Nothing is ever sent to that address: requireSecureUrl refuses it.
    if (url.protocol === "http:" && !url.port && !LOOPBACK.has(url.hostname))
      url.protocol = "https:";
    const host = LOOPBACK.has(url.hostname) ? "loopback" : url.hostname;
    return `${url.protocol}//${host}:${url.port || (url.protocol === "https:" ? "443" : "80")}`;
  } catch {
    return undefined;
  }
};

export const sameOrigin = (a: string, b: string): boolean =>
  originOf(a) !== undefined && originOf(a) === originOf(b);
