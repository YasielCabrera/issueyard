/**
 * Opening a ticket by key from the documents a device holds, without asking
 * the owner (05 "References"): a key names a project key and a number. The
 * ticket that carries the number now wins over one that carried it before a
 * move, as `resolveRef` ranks an ACTIVE number above a former one (02).
 */

export type LocalProject = { id: string; key: string };
export type LocalTicket = {
  id: string;
  projectId: string;
  number: number | null;
  formerNumbers: readonly {
    projectId: string;
    number: number;
    reason: string;
  }[];
};

export type LocalRef =
  | { kind: "TICKET"; ticketId: string }
  | { kind: "MOVED"; ticketId: string; projectId: string }
  | { kind: "NOT_FOUND" };

export function resolveKeyLocally(
  key: string,
  projects: readonly LocalProject[],
  tickets: readonly LocalTicket[],
): LocalRef {
  const match = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(key.trim());
  if (!match) return { kind: "NOT_FOUND" };
  const project = projects.find(
    (p) => p.key.toLowerCase() === match[1].toLowerCase(),
  );
  if (!project) return { kind: "NOT_FOUND" };
  const number = Number(match[2]);
  const current = tickets.find(
    (t) => t.projectId === project.id && t.number === number,
  );
  if (current) return { kind: "TICKET", ticketId: current.id };
  const former = tickets.find((t) =>
    t.formerNumbers.some(
      (f) => f.projectId === project.id && f.number === number,
    ),
  );
  return former
    ? { kind: "MOVED", ticketId: former.id, projectId: former.projectId }
    : { kind: "NOT_FOUND" };
}
