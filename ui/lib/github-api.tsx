import { useDriveSession } from "./drive-context.js";
import { ownerToken } from "./owner-authorization.js";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useServiceOrigin } from "./use-index-api.js";
import {
  httpGitHubApi,
  httpHostedGitHubApi,
  type GitHubApi,
  type HostedGitHubApi,
} from "./github-http.js";
export * from "./github-http.js";

const GitHubApiContext = createContext<GitHubApi | null>(null);

/** Puts `api` in place of the Switchboard's GitHub routes, for tests. */
export function GitHubApiProvider(props: {
  api: GitHubApi;
  children: ReactNode;
}) {
  return (
    <GitHubApiContext.Provider value={props.api}>
      {props.children}
    </GitHubApiContext.Provider>
  );
}

/** The GitHub client, or undefined while Connect has no Switchboard. */
export function useGitHubApi(): GitHubApi | undefined {
  const provided = useContext(GitHubApiContext);
  const origin = useServiceOrigin("owner");
  const primaryDriveId = useDriveSession()?.owner.driveId;
  return useMemo(
    () =>
      provided ??
      (origin
        ? httpGitHubApi({ origin, primaryDriveId, token: ownerToken(origin) })
        : undefined),
    [provided, origin, primaryDriveId],
  );
}

/** The hosted routes' client, or undefined while Connect has no Switchboard. */
export function useHostedGitHubApi(): HostedGitHubApi | undefined {
  const origin = useServiceOrigin("owner");
  return useMemo(
    () =>
      origin
        ? httpHostedGitHubApi({ origin, token: ownerToken(origin) })
        : undefined,
    [origin],
  );
}
