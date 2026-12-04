/**
 * 18 "Errors": every failed field carries a code of `errors.json` in
 * `extensions.code`, and nothing reveals what the caller can't read.
 */
import { GraphQLError } from "graphql";

export function fail(
  code: string,
  message: string,
  extensions: Record<string, unknown> = {},
): never {
  throw new GraphQLError(message, { extensions: { code, ...extensions } });
}

export const notFound = (kind: string): never =>
  fail("NOT_FOUND", `No ${kind} with this id, or you can't read it.`, { kind });

export const forbidden = (requiredRole: string): never =>
  fail("FORBIDDEN", `This needs the ${requiredRole} role.`, { requiredRole });

export const unauthenticated = (): never =>
  fail("UNAUTHENTICATED", "Sign in to call this field.");

export function limit(argument: string, value: number, max: number): void {
  if (value > max)
    fail("LIMIT_EXCEEDED", `${argument} is over its limit of ${max}.`, {
      argument,
      limit: max,
    });
}

export const invalid = (argument: string, message: string): never =>
  fail("INVALID_INPUT", message, { argument });

/**
 * M3 fields are in the schema so lanes can build against them. The GitHub
 * sync lane replaces the resolver; until then a call fails closed.
 */
export function unimplemented(field: string): never {
  fail("INVALID_INPUT", `${field} has no resolver yet.`, { argument: field });
}
