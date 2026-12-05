import { describe, expect, it } from "vitest";
import { readWidgetConfig, specsFor, writeWidgetConfig } from "./config.js";

describe("widget config", () => {
  // AC 11-30
  it("reads known keys, ignores an unknown one and keeps it when saved", () => {
    const stored = JSON.stringify({
      version: 1,
      measure: "POINTS",
      futureSetting: { a: 1 },
    });
    const read = readWidgetConfig("ticket_count", stored);
    expect(read.kind).toBe("ok");
    if (read.kind !== "ok") return;
    expect(read.values.measure).toBe("POINTS");
    expect(read.values).not.toHaveProperty("futureSetting");
    const saved = JSON.parse(
      writeWidgetConfig(read.raw, { measure: "COUNT" }),
    ) as Record<string, unknown>;
    expect(saved).toMatchObject({
      version: 1,
      measure: "COUNT",
      futureSetting: { a: 1 },
    });
  });

  // AC 11-30
  it("treats a higher version and an unknown type as unsupported", () => {
    expect(
      readWidgetConfig("ticket_count", JSON.stringify({ version: 2 })).kind,
    ).toBe("unsupported");
    expect(readWidgetConfig("sparkline", "{}").kind).toBe("unsupported");
  });

  it("reads a missing or invalid key as its default", () => {
    const read = readWidgetConfig(
      "throughput",
      JSON.stringify({ weeks: 99, filters: "nope" }),
    );
    expect(read.kind === "ok" && read.values.weeks).toBe(12);
    expect(
      read.kind === "ok" && (read.values.filters as { match: string }).match,
    ).toBe("all");
    const broken = readWidgetConfig("burnup", "not json");
    expect(broken.kind === "ok" && broken.values.cycleId).toBe("active");
  });

  it("defaults ticket_count to the open tickets", () => {
    const read = readWidgetConfig("ticket_count", "{}");
    expect(
      read.kind === "ok" &&
        JSON.stringify(
          (read.values.filters as { conditions: { values: unknown }[] })
            .conditions[0].values,
        ),
    ).toBe('["COMPLETED","CANCELED"]');
  });

  it("offers only what the server accepts for the dashboard's scope", () => {
    const options = (
      type: "breakdown" | "burnup",
      projectScoped: boolean,
      key: string,
    ) => {
      const spec = specsFor(type, projectScoped)[key];
      return spec.control === "choice" ? spec.options : [];
    };
    expect(options("breakdown", true, "by")).not.toContain("PROJECT");
    expect(options("breakdown", false, "by")).toContain("PROJECT");
    expect(options("burnup", false, "source")).not.toContain("CYCLE");
    expect(options("burnup", true, "source")).toContain("CYCLE");
  });

  it("keeps a workspace burn-up on CYCLE when it names its cycle, and reads `active` as ALL", () => {
    const source = (config: Record<string, unknown>) => {
      const read = readWidgetConfig("burnup", JSON.stringify(config), false);
      return read.kind === "ok"
        ? [read.values.source, read.values.cycleId]
        : [];
    };
    expect(source({ source: "CYCLE", cycleId: "c1" })).toEqual(["CYCLE", "c1"]);
    expect(source({ source: "CYCLE", cycleId: "active" })).toEqual([
      "ALL",
      "active",
    ]);
    expect(source({ source: "CYCLE" })).toEqual(["ALL", "active"]);
  });

  it("reads a value the scope doesn't offer as the scope's default", () => {
    const valueOf = (
      type: string,
      config: Record<string, unknown>,
      projectScoped: boolean,
      key: string,
    ) => {
      const read = readWidgetConfig(
        type,
        JSON.stringify(config),
        projectScoped,
      );
      return read.kind === "ok" ? read.values[key] : undefined;
    };
    expect(valueOf("breakdown", { by: "PROJECT" }, true, "by")).toBe("STATUS");
    expect(
      valueOf(
        "burnup",
        { source: "CYCLE", cycleId: "active" },
        false,
        "source",
      ),
    ).toBe("ALL");
    expect(valueOf("burnup", {}, false, "source")).toBe("ALL");
    expect(valueOf("burnup", {}, true, "source")).toBe("CYCLE");
  });
});
