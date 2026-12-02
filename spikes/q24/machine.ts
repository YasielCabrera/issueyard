// The conditions a timing was taken under, recorded beside every number.
import { execFileSync } from "node:child_process";
import { cpus, freemem, loadavg, totalmem } from "node:os";

function meminfo() {
  const fields: Partial<Record<string, number>> = {};
  try {
    for (const line of execFileSync("cat", ["/proc/meminfo"], {
      encoding: "utf8",
    }).split("\n")) {
      const match = /^(\w+):\s+(\d+) kB/.exec(line);
      if (match?.[1] && match[2]) {
        fields[match[1]] = Number(match[2]) * 1024;
      }
    }
  } catch {
    // Not Linux: the os module's numbers stand alone.
  }
  return fields;
}

const mb = (bytes: number | undefined) =>
  bytes === undefined ? null : Math.round(bytes / 2 ** 20);

/** The busiest other processes, by CPU, so a reader can judge the noise. */
function busiest() {
  try {
    return execFileSync(
      "ps",
      ["-eo", "pcpu,rss,comm", "--sort=-pcpu", "--no-headers"],
      { encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean)
      .slice(0, 6)
      .map((line) => line.trim().replaceAll(/\s+/g, " "));
  } catch {
    return [];
  }
}

export function machineFacts() {
  const info = meminfo();
  return {
    cpu: cpus()[0]?.model ?? "unknown",
    logicalCores: cpus().length,
    ramMb: mb(totalmem()),
    availableMb: mb(info.MemAvailable ?? freemem()),
    swapUsedMb:
      info.SwapTotal === undefined
        ? null
        : mb(info.SwapTotal - (info.SwapFree ?? 0)),
    loadAverage: loadavg().map((n) => Number(n.toFixed(2))),
    node: process.version,
    store: "PGlite (in-process; Switchboard on disk, client peers in memory)",
    busiestProcesses: busiest(),
  };
}
