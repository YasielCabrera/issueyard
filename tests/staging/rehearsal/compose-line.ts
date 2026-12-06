// The compose command line of the rehearsal, from the repository root.
export const project = process.env.REHEARSAL_PROJECT ?? "tl6-l9";

export const PROFILES = ["minio", "backup", "restore", "monitoring"];

export const composeArgs = [
  "compose",
  "-p",
  project,
  "--env-file",
  "deploy/.env",
  ...["deploy/compose.yaml", "deploy/rehearsal/compose.yaml"].flatMap(
    (file) => ["-f", file],
  ),
  ...PROFILES.flatMap((profile) => ["--profile", profile]),
];
