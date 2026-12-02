/**
 * Roster operations reach the automation processor, while the permission
 * tables the roster sync job writes belong to the index subgraph in the same
 * process. The processor announces each roster document it saw here.
 */
const listeners = new Set<(rosterId: string) => void>();

export function onRosterOperation(
  listener: (rosterId: string) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function rosterOperated(rosterId: string): void {
  for (const listener of listeners) listener(rosterId);
}

export const ROSTER_TYPE = "powerhouse/reactor-group";
