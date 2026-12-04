/**
 * `tools.json`, the contract of the `tl_*` tools (10 "Tools"): what the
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

export type Access = "read-only" | "tickets";

export const tools = catalog.tools as ToolSpec[];

const byName = new Map(tools.map((tool) => [tool.name, tool]));

export function toolNamed(name: string): ToolSpec | undefined {
  return byName.get(name);
}

/** The protocol tools a bridge keeps from a model (10 criterion 4). */
export const BRIDGE_ONLY = new Set(["tl_commit", "tl_attachment_upload"]);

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

/** What the bridge shows a model: the server's list minus the protocol tools. */
export function modelTools(listed: readonly ToolSpec[]): ToolSpec[] {
  return listed.filter((tool) => !BRIDGE_ONLY.has(tool.name));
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

/** The field a schema error names, as `invalid_input` details carry it. */
function fieldOf(error: ErrorObject): string {
  const path = error.instancePath.replace(/^\//, "").split("/")[0];
  const missing = (error.params as { missingProperty?: string })
    .missingProperty;
  const extra = (error.params as { additionalProperty?: string })
    .additionalProperty;
  return path || missing || extra || "arguments";
}

/** Undefined when the arguments fit the tool's input schema. */
export function inputError(
  name: string,
  args: unknown,
): { field: string; message: string } | undefined {
  const tool = byName.get(name);
  if (!tool) return { field: "name", message: `There is no tool ${name}.` };
  const validate = validator(tool.inputSchema);
  if (validate(args)) return undefined;
  const error = validate.errors?.[0];
  if (!error)
    return { field: "arguments", message: "The arguments are invalid." };
  const field = fieldOf(error);
  return {
    field,
    message: `${field}: ${error.message ?? "is invalid"}. Check the tool's input schema and call it again.`,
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
