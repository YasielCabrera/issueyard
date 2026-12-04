/**
 * Random ids from Web Crypto, which Node and browsers share: the generated
 * processor factory bundles these modules into Connect too, unused there.
 */
export function randomHex(bytes = 16): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
