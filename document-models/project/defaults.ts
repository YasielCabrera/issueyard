/**
 * What a new project starts with (03 "Project"): the default statuses,
 * features and automation, as the input of `INIT_PROJECT`. Ids come from the
 * caller, because reducers never create them.
 */
export function projectDefaults(newId: (name: string) => string) {
  const status = (
    name: string,
    category: "BACKLOG" | "UNSTARTED" | "STARTED" | "COMPLETED" | "CANCELED",
    color: string,
    isDefault: boolean,
  ) => ({
    id: newId(name),
    name,
    category,
    color,
    isDefault,
    closeReason: category === "CANCELED" ? ("NOT_PLANNED" as const) : null,
    collapsedByDefault: category === "CANCELED",
  });
  const statuses = [
    status("Backlog", "BACKLOG", "#71717a", true),
    status("Todo", "UNSTARTED", "#6b7280", true),
    status("In Progress", "STARTED", "#eab308", true),
    status("In Review", "STARTED", "#8b5cf6", false),
    status("Done", "COMPLETED", "#22c55e", true),
    status("Canceled", "CANCELED", "#ef4444", true),
  ];
  const idOf = (name: string) => statuses.find((s) => s.name === name)!.id;
  return {
    statuses,
    features: {
      cycles: false,
      initiatives: true,
      estimates: false,
      subTickets: true,
    },
    automation: {
      agentStartedStatusId: idOf("In Progress"),
      prOpenedStatusId: idOf("In Review"),
      prMergedStatusId: idOf("Done"),
      autoArchive: { completedDays: 28, canceledDays: 7 },
      completeParentWhenChildrenDone: false,
      closeChildrenWhenParentCloses: false,
    },
  };
}
