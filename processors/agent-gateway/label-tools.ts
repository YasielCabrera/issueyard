/**
 * `iy_label_create` (10 "Labels"): an owner's or admin's agent adds a label
 * to a project, and a name the project already has returns that label
 * without a write.
 */
import { generateId } from "document-model";
import { Project } from "../../document-models/project/index.js";
import { sameName } from "../../document-models/project/v1/rules.js";
import { denied, invalid, toolError, type ToolError } from "./errors.js";
import { mayConfigureProjects } from "./roles.js";
import {
  fail,
  now,
  ok,
  onDocument,
  prepare,
  projectRequired,
  str,
  type Args,
  type Ctx,
  type Perform,
} from "./tools.js";
import type { BatchBody } from "./writes.js";
import { isToolError, loadProject, type ProjectRecord } from "./world.js";

/** The colors a label gets when the call names none. */
const LABEL_COLORS = [
  "#ef4444",
  "#f97316",
  "#f59e0b",
  "#84cc16",
  "#22c55e",
  "#14b8a6",
  "#06b6d4",
  "#3b82f6",
  "#6366f1",
  "#8b5cf6",
  "#d946ef",
  "#ec4899",
] as const;

/** One palette color per name, the same for every spelling of its case. */
export function defaultLabelColor(name: string): string {
  let hash = 0;
  for (const char of name.trim().toLowerCase())
    hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  return LABEL_COLORS[hash % LABEL_COLORS.length];
}

type Label = ProjectRecord["labels"][number];

function labelLine(project: ProjectRecord, label: Label) {
  const group = project.labelGroups.find((item) => item.id === label.groupId);
  return {
    id: label.id,
    name: label.name,
    color: label.color,
    ...(group ? { group: group.name } : {}),
  };
}

const ROLE_MESSAGE =
  "Ask a workspace admin to create the label, or create it in the project's settings.";

async function labelCreate(ctx: Ctx, args: Args): Promise<Perform> {
  const project = await projectRequired(ctx, str(args.project));
  if (isToolError(project)) return fail(project);
  if (!(await mayConfigureProjects(ctx)))
    return fail(denied("role", ROLE_MESSAGE));
  if (project.archivedAt)
    return fail(
      denied(
        "archived",
        "This project is archived. An admin can restore it in Connect.",
      ),
    );
  const name = str(args.name)!.trim();
  if (!name)
    return fail(
      invalid("name", "Give the label a name of 1 to 50 characters."),
    );
  const existing = project.labels.find((label) => sameName(label.name, name));
  if (existing)
    return ok({
      label: labelLine(project, existing),
      existing: true,
      applied: [],
      failed: [],
    });
  let groupId: string | null = null;
  const groupName = str(args.group);
  if (groupName !== undefined) {
    const group = project.labelGroups.find((item) =>
      sameName(item.name, groupName),
    );
    if (!group)
      return fail(
        invalid(
          "group",
          `There is no label group "${groupName}" in ${project.key}. Its groups are: ${project.labelGroups.map((item) => item.name).join(", ") || "none"}.`,
          { groups: project.labelGroups.map((item) => item.name) },
        ),
      );
    groupId = group.id;
  }
  const id = generateId();
  const action = Project.actions.createLabel({
    id,
    name,
    color: str(args.color)?.toLowerCase() ?? defaultLabelColor(name),
    groupId,
    description: str(args.description)?.trim() || null,
    at: now(),
  });
  return prepare(
    ctx,
    "iy_label_create",
    args,
    onDocument(project.id, [action]),
    {
      extra: { projectId: project.id, labelId: id },
    },
  );
}

export async function labelTool(
  ctx: Ctx,
  name: string,
  args: Args,
): Promise<Perform | undefined> {
  return name === "iy_label_create" ? labelCreate(ctx, args) : undefined;
}

/** The created label, as the project holds it after the commit. */
export async function labelResult(
  ctx: Ctx,
  body: BatchBody,
): Promise<Record<string, unknown> | ToolError | undefined> {
  if (body.tool !== "iy_label_create") return undefined;
  const labelId = str(body.extra?.labelId);
  const project = await loadProject(ctx.deps.read, str(body.extra?.projectId)!);
  const label = project?.labels.find((item) => item.id === labelId);
  if (!project || !label)
    return toolError("NOT_FOUND", { kind: "label", ref: str(body.args.name) });
  return { label: labelLine(project, label) };
}
