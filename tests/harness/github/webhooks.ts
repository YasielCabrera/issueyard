/**
 * Webhook deliveries for tests (08 "Webhooks"). The payloads are the
 * synthetic fixtures under `tests/fixtures/github/webhooks/`, built from
 * GitHub's documented shapes; the loader points one at the repository,
 * installation and GitHub issue a scenario uses.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const DIRECTORY = join(import.meta.dirname, "../../fixtures/github/webhooks");

export type WebhookFixture =
  | "issues-edited"
  | "issues-deleted"
  | "issues-transferred"
  | "issue_comment-deleted"
  | "pull_request-opened"
  | "repository-renamed";

export type WebhookTarget = {
  repoId: number;
  installationId?: number | null;
  issue?: number;
  commentId?: number;
  title?: string;
  owner?: string;
  name?: string;
};

type Payload = {
  issue?: { number: number; title: string };
  comment?: { id: number };
  repository: { id: number; name: string; owner: { login: string } };
  installation?: { id: number };
};

export function fixtureDelivery(
  fixture: WebhookFixture,
  target: WebhookTarget,
): { event: string; payload: unknown } {
  const file = JSON.parse(
    readFileSync(join(DIRECTORY, `${fixture}.json`), "utf8"),
  ) as { event: string; payload: Payload };
  const { payload } = file;
  payload.repository.id = target.repoId;
  if (target.owner) payload.repository.owner.login = target.owner;
  if (target.name) payload.repository.name = target.name;
  if (target.installationId === null) delete payload.installation;
  else if (target.installationId != null)
    payload.installation = { id: target.installationId };
  if (payload.issue && target.issue != null)
    payload.issue.number = target.issue;
  if (payload.issue && target.title) payload.issue.title = target.title;
  if (payload.comment && target.commentId != null)
    payload.comment.id = target.commentId;
  return { event: file.event, payload };
}
