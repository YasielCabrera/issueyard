/**
 * `tools.json`, the contract of the `iy_*` tools (10 "Tools"): what the
 * server lists for an access level, what the bridge shows a model, and the
 * schema checks of every call and result.
 */
import { Ajv, type ErrorObject, type ValidateFunction } from "ajv";
import catalog from "./tools.json" with { type: "json" };

export type ToolSpec = {
  name: string;
  description: string;
  annotations: {
    readOnlyHint: boolean;
    idempotentHint: boolean;
    destructiveHint: boolean;
  };
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
};

export type Access = "read-only" | "issues";

export const tools = catalog.tools as ToolSpec[];

const byName = new Map(tools.map((tool) => [tool.name, tool]));

export function toolNamed(name: string): ToolSpec | undefined {
  return byName.get(name);
}

/**
 * `tools.json` as a server at `milestone` lists it: a deep copy without the
 * properties marked `"x-milestone"` above it (10 "Tools", Milestones).
 */
export function toolsAt(milestone: number): ToolSpec[] {
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(strip);
    if (node === null || typeof node !== "object") return node;
    const copy: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === "properties" && value !== null && typeof value === "object") {
        copy[key] = Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .filter(([, schema]) => !isLater(schema, milestone))
            .map(([name, schema]) => [name, strip(schema)]),
        );
      } else {
        copy[key] = strip(value);
      }
    }
    return copy;
  };
  return tools.map((tool) => strip(tool) as ToolSpec);
}

function isLater(schema: unknown, milestone: number): boolean {
  if (schema === null || typeof schema !== "object") return false;
  const marker = (schema as Record<string, unknown>)["x-milestone"];
  return typeof marker === "number" && marker > milestone;
}

/** The protocol tools a bridge keeps from a model (10 criterion 4). */
export const BRIDGE_ONLY = new Set(["iy_commit", "iy_attachment_upload"]);

/** A write tool: counted in the writes bucket and refused to read-only sessions. */
export function isWriteTool(name: string): boolean {
  const tool = byName.get(name);
  return tool !== undefined && !tool.annotations.readOnlyHint;
}

/** What the server lists for a session: a read-only session lists no write tool. */
export function listedTools(access: Access): ToolSpec[] {
  return access === "read-only"
    ? tools.filter((tool) => tool.annotations.readOnlyHint)
    : tools;
}

/** The session's workspace and the other workspaces a bridge may call. */
export type BridgeWorkspaces = { session: string; others: string[] };

/**
 * The bridge's per-call `workspace` argument (10 "The bridge"). The server
 * never sees it: the bridge sends the workspace in `X-Issueyard-Workspace`.
 */
export function workspaceProperty({ session, others }: BridgeWorkspaces) {
  const also =
    others.length > 0
      ? ` This agent may also work in ${others.join(", ")}.`
      : "";
  return {
    type: "string",
    description: `The slug of the workspace to call. Pass it only when the user names that workspace; otherwise the session's workspace, ${session}, applies.${also}`,
  };
}

/**
 * What the bridge shows a model: the server's list minus the protocol tools,
 * each with the optional `workspace` argument unless the bridge is locked to
 * one workspace (`workspaces` undefined).
 */
export function modelTools(
  listed: readonly ToolSpec[],
  workspaces?: BridgeWorkspaces,
): ToolSpec[] {
  const shown = listed.filter((tool) => !BRIDGE_ONLY.has(tool.name));
  if (!workspaces) return shown;
  const workspace = workspaceProperty(workspaces);
  return shown.map((tool) => ({
    ...tool,
    inputSchema: {
      ...tool.inputSchema,
      properties: {
        ...(tool.inputSchema.properties as Record<string, unknown>),
        workspace,
      },
    },
  }));
}

const ajv = new Ajv({ strict: false, allErrors: false });
const compiled = new Map<object, ValidateFunction>();

function validator(schema: object): ValidateFunction {
  const known = compiled.get(schema);
  if (known) return known;
  const validate = ajv.compile(schema);
  compiled.set(schema, validate);
  return validate;
}

/** The item of an array field a schema error names, as `invalid_input`'s `index`. */
function indexOf(error: ErrorObject): number | undefined {
  const item = /^\/[^/]+\/(\d+)(?:\/|$)/.exec(error.instancePath);
  return item ? Number(item[1]) : undefined;
}

/** The field a schema error names, as `invalid_input` details carry it. */
function fieldOf(error: ErrorObject): string {
  const path = error.instancePath.replace(/^\//, "").split("/")[0];
  const missing = (error.params as { missingProperty?: string })
    .missingProperty;
  const extra = (error.params as { additionalProperty?: string })
    .additionalProperty;
  return path || missing || extra || "arguments";
}

/**
 * The tools whose `items` each take another tool's input. The call's check
 * covers only its shape; each item is checked on its own, so one bad item
 * fails alone (10 "Many issues in one call").
 */
export const ITEM_TOOL: Readonly<Record<string, string>> = {
  iy_issue_create_many: "iy_issue_create",
};

const shapes = new Map<string, object>();

/** The schema a call is checked against: for an items tool, its items as plain objects. */
function callSchema(tool: ToolSpec): object {
  if (!ITEM_TOOL[tool.name]) return tool.inputSchema;
  let shape = shapes.get(tool.name);
  if (!shape) {
    const properties = tool.inputSchema.properties as Record<string, object>;
    shape = {
      ...tool.inputSchema,
      properties: {
        ...properties,
        items: { ...properties.items, items: { type: "object" } },
      },
    };
    shapes.set(tool.name, shape);
  }
  return shape;
}

/** Undefined when the arguments fit the tool's input schema. */
export function inputError(
  name: string,
  args: unknown,
):
  | {
      field: string;
      message: string;
      index?: number;
      allowed?: readonly unknown[];
    }
  | undefined {
  const tool = byName.get(name);
  if (!tool) return { field: "name", message: `There is no tool ${name}.` };
  const validate = validator(callSchema(tool));
  if (validate(args)) return undefined;
  const error = validate.errors?.[0];
  if (!error)
    return { field: "arguments", message: "The arguments are invalid." };
  const field = fieldOf(error);
  const index = indexOf(error);
  const at = index === undefined ? {} : { index };
  if (error.keyword === "enum") {
    const allowed = (error.params as { allowedValues: readonly unknown[] })
      .allowedValues;
    return {
      field,
      message: `${field}${index === undefined ? "" : `[${index}]`} must be one of ${allowed.join(", ")}. Call the tool again with one of them.`,
      ...at,
      allowed,
    };
  }
  return {
    field,
    message: `${field}: ${error.message ?? "is invalid"}. Check the tool's input schema and call it again.`,
    ...at,
  };
}

/** Whether a result fits the tool's output schema (10 criterion 1). */
export function outputErrors(name: string, result: unknown): string[] {
  const tool = byName.get(name);
  if (!tool) return [`There is no tool ${name}.`];
  const validate = validator(tool.outputSchema);
  if (validate(result)) return [];
  return (validate.errors ?? []).map((error) =>
    `${error.instancePath || "/"} ${error.message ?? ""}`.trim(),
  );
}
