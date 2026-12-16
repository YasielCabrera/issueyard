// Which attachments preview as text, and how (05 "Attachments").
import { describe, expect, it } from "vitest";
import {
  codeBlocks,
  decodeText,
  isPreviewableText,
  TEXT_PREVIEW_MAX,
  textPreview,
} from "./text-preview.js";

const OCTETS = "application/octet-stream";
const kindOf = (name: string, mimeType = OCTETS) => {
  const preview = textPreview({ name, mimeType });
  return preview?.kind === "code" ? (preview.lang ?? "code") : preview?.kind;
};

describe("textPreview", () => {
  // AC 05-41
  it.each([
    ["win-notes.md", "markdown"],
    ["README.MARKDOWN", "markdown"],
    ["notes.txt", "plain"],
    ["server.log", "plain"],
    ["rows.csv", "plain"],
    ["LICENSE", "plain"],
    ["main.rs", "rust"],
    ["Widget.TSX", "tsx"],
    ["fix.patch", "diff"],
    ["config.yaml", "yaml"],
    ["vector.hh", "cpp"],
    ["Dockerfile", "docker"],
    ["Dockerfile.dev", "docker"],
    ["Makefile", "makefile"],
    [".env", "ini"],
    [".env.local", "ini"],
    [".gitignore", "code"],
    ["App.vue", "code"],
  ])("reads %s by its name when the type says nothing", (name, kind) => {
    expect(kindOf(name)).toBe(kind);
  });

  it("believes the name over a browser's wrong type", () => {
    expect(kindOf("client.ts", "video/mp2t")).toBe("typescript");
    expect(kindOf("rows.csv", "application/vnd.ms-excel")).toBe("plain");
  });

  it("falls back to the declared type for a name it doesn't know", () => {
    expect(kindOf("output", "text/plain; charset=utf-8")).toBe("plain");
    expect(kindOf("notes.x1", "text/markdown")).toBe("markdown");
    expect(kindOf("run.x1", "text/x-python")).toBe("python");
    expect(kindOf("data.x1", "application/ld+json")).toBe("json");
  });

  it.each([
    ["earlier-comparison.zip", "application/zip"],
    ["report.pdf", "application/pdf"],
    ["clip.mp4", "video/mp4"],
    ["letter.docx", OCTETS],
    ["letter.rtf", "text/rtf"],
    ["blob.bin", OCTETS],
    ["logo.svg", "image/svg+xml"],
    ["page.html", OCTETS],
  ])("leaves %s to the other previews or the file card", (name, mimeType) => {
    expect(textPreview({ name, mimeType })).toBeUndefined();
  });
});

describe("isPreviewableText", () => {
  // AC 05-42
  it("stops at the cap", () => {
    const log = { name: "a.log", mimeType: "text/plain" };
    expect(isPreviewableText({ ...log, sizeBytes: TEXT_PREVIEW_MAX })).toBe(
      true,
    );
    expect(isPreviewableText({ ...log, sizeBytes: TEXT_PREVIEW_MAX + 1 })).toBe(
      false,
    );
  });
});

describe("decodeText", () => {
  const bytes = (...values: number[]) => new Uint8Array(values).buffer;

  it("reads UTF-8, with or without its mark, and UTF-16 by its mark", () => {
    expect(decodeText(new TextEncoder().encode("niño").buffer)).toBe("niño");
    expect(decodeText(bytes(0xef, 0xbb, 0xbf, 0x68, 0x69))).toBe("hi");
    expect(decodeText(bytes(0xff, 0xfe, 0x68, 0, 0x69, 0))).toBe("hi");
    expect(decodeText(bytes(0xfe, 0xff, 0, 0x68, 0, 0x69))).toBe("hi");
    expect(decodeText(bytes())).toBe("");
  });
});

describe("codeBlocks", () => {
  it("splits between lines and loses none of them", () => {
    const text = Array.from({ length: 900 }, (_, i) =>
      i % 7 ? `line ${i}` : "",
    ).join("\n");
    const blocks = codeBlocks(text);
    expect(blocks.length).toBeGreaterThan(1);
    expect(blocks.join("\n")).toBe(text);
  });
});
