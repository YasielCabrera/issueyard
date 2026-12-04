/**
 * Tool errors (10 "Errors"): `{code, message, details}`, with the message
 * and the MCP code from the error catalog (17 "Error catalog").
 */
import catalog from "../../packages/agent-client/src/errors.json" with { type: "json" };

type Entry = {
  code: string;
  sentence: { en: string };
  mcp?: { code: string; denied?: string };
};

const byCode = new Map(
  (catalog.errors as Entry[]).map((entry) => [entry.code, entry]),
);

/** The MCP codes of the error table, with the catalog entry for each. */
const MCP_CODES: Record<string, string> = {
  not_found: "NOT_FOUND",
  invalid_input: "INVALID_INPUT",
  stale_revision: "STALE_REVISION",
  denied: "FORBIDDEN",
  rate_limited: "RATE_LIMITED",
  unavailable: "QUERY_TIMEOUT",
  ambiguous_reference: "ambiguous_reference",
  project_required: "project_required",
  prepare_expired: "prepare_expired",
};

export type ToolError = {
  code: string;
  message: string;
  details: Record<string, unknown>;
};

export function sentence(code: string): string {
  return (
    byCode.get(code)?.sentence.en ??
    byCode.get(MCP_CODES[code] ?? "")?.sentence.en ??
    "The change was refused."
  );
}

/** A reducer or catalog code as the MCP error table names it. */
export function mcpCode(code: string): string {
  if (code in MCP_CODES) return code;
  return byCode.get(code)?.mcp?.code ?? "invalid_input";
}

/** An error from a catalog code or an MCP code, with its sentence. */
export function toolError(
  code: string,
  details: Record<string, unknown> = {},
  message = sentence(code),
): ToolError {
  const mapped = byCode.get(code)?.mcp;
  return {
    code: mcpCode(code),
    message,
    details: {
      ...(mapped?.denied ? { reason: mapped.denied } : {}),
      ...details,
    },
  };
}

export function denied(
  reason: string,
  message: string,
  details: Record<string, unknown> = {},
): ToolError {
  return { code: "denied", message, details: { reason, ...details } };
}

export function invalid(
  field: string,
  message: string,
  details: Record<string, unknown> = {},
): ToolError {
  return { code: "invalid_input", message, details: { field, ...details } };
}
