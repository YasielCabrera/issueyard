import { parseSync } from "rolldown/utils";

/** An ESTree node as oxc returns it, read field by field. */
export type AstNode = {
  type: string;
  start: number;
  end: number;
  [field: string]: unknown;
};

export type Parsed = {
  program: AstNode;
  comments: { type: "Line" | "Block"; value: string; start: number }[];
  errors: string[];
  lineAt: (offset: number) => number;
};

export function parse(path: string, source: string): Parsed {
  const result = parseSync(path, source);
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") {
      lineStarts.push(i + 1);
    }
  }
  return {
    program: result.program as unknown as AstNode,
    comments: result.comments,
    errors: result.errors.map((error) => error.message),
    lineAt: (offset) => {
      let low = 0;
      let high = lineStarts.length - 1;
      while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (lineStarts[middle] <= offset) {
          low = middle;
        } else {
          high = middle - 1;
        }
      }
      return low + 1;
    },
  };
}

export function isNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

export function child(node: AstNode, field: string): AstNode | null {
  const value = node[field];
  return isNode(value) ? value : null;
}

export function walk(
  node: AstNode,
  visit: (node: AstNode, parent: AstNode | null) => void,
  parent: AstNode | null = null,
): void {
  visit(node, parent);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) {
          walk(item, visit, node);
        }
      }
    } else if (isNode(value)) {
      walk(value, visit, node);
    }
  }
}

export function stringValue(node: AstNode | null): string | null {
  if (node?.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node?.type === "TemplateLiteral") {
    const quasis = node.quasis as AstNode[];
    if ((node.expressions as unknown[]).length === 0 && quasis.length === 1) {
      const value = quasis[0].value as { cooked: string | null };
      return value.cooked;
    }
  }
  return null;
}

export function identifierName(node: AstNode | null): string | null {
  return node?.type === "Identifier" ? (node.name as string) : null;
}

/** `process.env` */
export function isProcessEnv(node: AstNode | null): boolean {
  return (
    node?.type === "MemberExpression" &&
    identifierName(child(node, "object")) === "process" &&
    propertyName(node) === "env"
  );
}

/** `import.meta.env` */
export function isImportMetaEnv(node: AstNode | null): boolean {
  return (
    node?.type === "MemberExpression" &&
    child(node, "object")?.type === "MetaProperty" &&
    propertyName(node) === "env"
  );
}

/** The name a member expression reads, or null when it is computed from a non-literal. */
export function propertyName(member: AstNode): string | null {
  const property = child(member, "property");
  if (member.computed) {
    return stringValue(property);
  }
  return property?.type === "Identifier" ||
    property?.type === "PrivateIdentifier"
    ? (property.name as string)
    : null;
}
