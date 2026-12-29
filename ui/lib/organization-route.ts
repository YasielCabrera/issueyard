type Organization = { driveId: string; slug: string };
type ListedDrive = { header: { id: string; slug?: string | null } };

/** A leading ~ is outside the workspace slug alphabet. */
export const drivePath = (driveId: string) => `~${driveId}`;
export function organizationPath(
  selected: Organization,
  registry: readonly Organization[],
  drives: readonly ListedDrive[] = [],
) {
  const conflicts = (id: string, slug?: string | null) =>
    id !== selected.driveId && (slug === selected.slug || id === selected.slug);
  return registry.some((m) => conflicts(m.driveId, m.slug)) ||
    drives.some((d) => conflicts(d.header.id, d.header.slug))
    ? drivePath(selected.driveId)
    : selected.slug;
}

/** Preserve desktop URLs when Connect resolves a /d/ link to a drive ID. */
export function loadedDrivePath(
  driveId: string,
  registry: readonly Organization[],
  drives: readonly ListedDrive[],
) {
  const slug = drives.find((d) => d.header.id === driveId)?.header.slug;
  // A stale membership must never redirect a drive link to another drive.
  if (!slug || slug.startsWith("~")) return drivePath(driveId);
  return organizationPath({ driveId, slug }, registry, drives);
}

/** A legacy slug can safely resolve only to one distinct drive. */
export function driveCandidates(value: string, drives: readonly ListedDrive[]) {
  const exact = value.startsWith("~");
  return [
    ...new Set(
      drives
        .filter(({ header }) =>
          exact
            ? header.id === value.slice(1)
            : header.slug === value || header.id === value,
        )
        .map((d) => d.header.id),
    ),
  ];
}
