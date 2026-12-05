/** The ticket counts and points behind cycle and initiative `Progress` (18; 09 "Progress and health"). */
export type Progress = {
  total: number;
  completed: number;
  canceled: number;
  started: number;
  totalPoints: number;
  completedPoints: number;
  canceledPoints: number;
  startedPoints: number;
  unestimated: number;
};

export type ProgressTicket = {
  status_category: string;
  estimate: number | null;
  archived_at: Date | string | null;
};

export const emptyProgress = (): Progress => ({
  total: 0,
  completed: 0,
  canceled: 0,
  started: 0,
  totalPoints: 0,
  completedPoints: 0,
  canceledPoints: 0,
  startedPoints: 0,
  unestimated: 0,
});

/** Archived tickets that are neither completed nor canceled don't count. */
export function addToProgress(progress: Progress, ticket: ProgressTicket) {
  const category = ticket.status_category;
  const finished = category === "COMPLETED" || category === "CANCELED";
  if (ticket.archived_at != null && !finished) return;
  const points = ticket.estimate ?? 0;
  progress.total += 1;
  progress.totalPoints += points;
  if (ticket.estimate == null) progress.unestimated += 1;
  if (category === "CANCELED") {
    progress.canceled += 1;
    progress.canceledPoints += points;
  }
  if (category === "COMPLETED") {
    progress.completed += 1;
    progress.completedPoints += points;
  }
  if (category === "STARTED" || category === "COMPLETED") {
    progress.started += 1;
    progress.startedPoints += points;
  }
}

export function progressOf(tickets: readonly ProgressTicket[]): Progress {
  const progress = emptyProgress();
  for (const ticket of tickets) addToProgress(progress, ticket);
  return progress;
}
