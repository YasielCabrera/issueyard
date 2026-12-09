/**
 * The index subgraph with the seed's timeline as its id source and clock,
 * when a seeded run installed one. Everything else is the product's own.
 */
import type { AdminContext } from "../../../subgraphs/issueyard/admin.js";
import { IssueyardSubgraph as ProductSubgraph } from "../../../subgraphs/issueyard/index.js";
import { installedTimeline } from "./timeline.js";

export * from "../../../subgraphs/issueyard/index.js";

export class IssueyardSubgraph extends ProductSubgraph {
  override adminContext(request: unknown): AdminContext {
    const context = super.adminContext(request);
    const timeline = installedTimeline();
    if (!timeline) return context;
    return {
      ...context,
      ids: timeline,
      now: () => timeline.tick(),
      url: timeline.url,
    };
  }
}
