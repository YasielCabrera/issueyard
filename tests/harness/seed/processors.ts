/**
 * The processors entry of a seeded Switchboard's package: the product's
 * processors, whose dispatched actions take their id and time from the
 * operation that caused them. Each processor receives one operation at a
 * time, so a dispatch knows its cause however the reactor batched them.
 * Without an installed timeline it is the product's entry unchanged.
 */
import type {
  IProcessorHostModule,
  ProcessorRecord,
} from "@powerhousedao/reactor-browser";
import type {
  Action,
  OperationWithContext,
  PHDocumentHeader,
} from "document-model";
import { AsyncLocalStorage } from "node:async_hooks";
import { processorFactory as productFactory } from "../../../processors/index.js";
import { digest, installedTimeline, uuid7 } from "./timeline.js";

type Cause = { entry: OperationWithContext; label: string; count: number };

function timeOf(timestampUtcMs: string): number {
  return /^\d+$/.test(timestampUtcMs)
    ? Number(timestampUtcMs)
    : Date.parse(timestampUtcMs);
}

export const processorFactory = async (module: IProcessorHostModule) => {
  const timeline = installedTimeline();
  if (!timeline) return productFactory(module);
  const causes = new AsyncLocalStorage<Cause>();
  const stamp = (action: Action): Action => {
    const cause = causes.getStore();
    // A timer's dispatch has no cause; a seed run finishes before one fires.
    if (!cause) return action;
    cause.count += 1;
    const at = timeOf(cause.entry.operation.timestampUtcMs) + cause.count;
    const iso = new Date(at).toISOString();
    const input = action.input as Record<string, unknown> | undefined;
    return {
      ...action,
      id: uuid7(
        at,
        digest(
          `${timeline.seed}:${cause.label}:${cause.entry.operation.id}:${cause.count}`,
        ),
      ),
      timestampUtcMs: iso,
      input: input && "at" in input ? { ...input, at: iso } : action.input,
    };
  };
  const dispatch = module.dispatch;
  const stamped: IProcessorHostModule["dispatch"] = new Proxy(dispatch, {
    get(target, property) {
      if (property === "execute")
        return (
          documentId: string,
          branch: string,
          actions: Action[],
          ...rest: unknown[]
        ) =>
          (target.execute as (...args: unknown[]) => unknown).call(
            target,
            documentId,
            branch,
            actions.map(stamp),
            ...rest,
          );
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  const seededModule = new Proxy(module, {
    get(target, property) {
      if (property === "dispatch") return stamped;
      return Reflect.get(target, property, target) as unknown;
    },
  });
  const forDrive = await productFactory(seededModule);
  return async (driveHeader: PHDocumentHeader): Promise<ProcessorRecord[]> => {
    const records = await forDrive(driveHeader);
    for (const record of records) {
      const processor = record.processor;
      const onOperations = processor.onOperations.bind(processor);
      const label = record.id ?? "processor";
      processor.onOperations = async (entries: OperationWithContext[]) => {
        for (const entry of entries)
          await causes.run({ entry, label, count: 0 }, () =>
            onOperations([entry]),
          );
      };
    }
    return records;
  };
};
