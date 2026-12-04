/** A refusal with a code from errors.json (14 criterion 14, 18 "Errors"). */
export class GitHubError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "GitHubError";
    this.code = code;
  }
}

export function isGitHubError(error: unknown): error is GitHubError {
  return error instanceof GitHubError;
}
