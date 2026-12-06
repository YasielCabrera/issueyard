// Settings → GitHub on a hosted Switchboard (08 "Hosted Switchboards"):
// the installations of the team's app, an admin adds one as a connection,
// and the app's one webhook URL with Copy and Rotate. A Switchboard
// without the app answers none of these routes, and nothing shows.
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { newId } from "../../lib/dispatch.js";
import { errorSentence } from "../../lib/errors.js";
import {
  GitHubApiError,
  type AppInstallation,
  type GitHubApi,
  type HostedGitHubApi,
  type WebhookEndpoint,
} from "../../lib/github-api.js";
import { formatRelative, t } from "../../strings/index.js";
import { SettingsGroup } from "./layout.js";

const codeOf = (error: unknown) =>
  error instanceof GitHubApiError ? error.code : "NETWORK";

export function GitHubHosted(props: {
  workspaceId: string;
  api: GitHubApi;
  hosted: HostedGitHubApi;
  /** Logins that already have an app connection in this workspace. */
  connectedLogins: string[];
  onChanged: () => void;
  now?: Date;
}) {
  const { api, hosted, workspaceId } = props;
  const [installations, setInstallations] = useState<
    AppInstallation[] | null
  >();
  const [webhook, setWebhook] = useState<WebhookEndpoint>();
  const [copied, setCopied] = useState(false);
  const [rotated, setRotated] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    hosted
      .appInstallations(workspaceId)
      .then(setInstallations, () => setInstallations(null));
    hosted.webhooks(workspaceId).then(
      (rows) => setWebhook(rows.find((row) => row.key === "app")),
      () => undefined,
    );
  }, [hosted, workspaceId]);

  const add = useCallback(
    async (installationId: number) => {
      setError(undefined);
      try {
        const { grantId } = await hosted.grantInstallation(
          workspaceId,
          installationId,
        );
        await api.addConnection({ workspaceId, id: newId(), grantId });
        props.onChanged();
      } catch (failure) {
        setError(errorSentence(codeOf(failure)));
      }
    },
    [api, hosted, workspaceId, props],
  );
  const rotate = async () => {
    setError(undefined);
    try {
      setWebhook(await hosted.rotateWebhook(workspaceId, "app"));
      setRotated(true);
      setCopied(false);
    } catch (failure) {
      setError(errorSentence(codeOf(failure)));
    }
  };
  const copy = () => {
    if (!webhook) return;
    void navigator.clipboard.writeText(webhook.url).then(() => setCopied(true));
  };

  if (!installations) return null;
  return (
    <>
      <SettingsGroup
        title={t("github.installations.title")}
        description={t("github.installations.description")}
      >
        {installations.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            {t("github.installations.empty")}
          </p>
        ) : (
          <ul className="flex flex-col">
            {installations.map((item) => {
              const added = props.connectedLogins.includes(item.accountLogin);
              return (
                <li
                  key={item.installationId}
                  className="flex items-center gap-3 py-2.5"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">
                      {item.accountLogin}
                    </span>
                    {item.repositoryCount != null && (
                      <span className="text-xs text-muted-foreground">
                        {t("github.installations.repositories", {
                          count: item.repositoryCount,
                        })}
                      </span>
                    )}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={added}
                    onClick={() => void add(item.installationId)}
                  >
                    {added
                      ? t("github.installations.added")
                      : t("github.installations.add")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
      </SettingsGroup>
      {webhook && (
        <SettingsGroup
          title={t("github.webhook.title")}
          description={t("github.webhook.description")}
        >
          <div className="flex items-center gap-2 py-2">
            <Input
              readOnly
              aria-label={t("github.webhook.url")}
              value={webhook.url}
            />
            <Button size="sm" variant="outline" onClick={copy}>
              {copied ? t("github.webhook.copied") : t("github.webhook.copy")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void rotate()}>
              {t("github.webhook.rotate")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {rotated
              ? t("github.webhook.rotated")
              : webhook.lastDeliveryAt
                ? t("github.webhook.lastDelivery", {
                    time: formatRelative(
                      new Date(webhook.lastDeliveryAt),
                      props.now ?? new Date(),
                    ),
                  })
                : t("github.webhook.noDelivery")}
          </p>
        </SettingsGroup>
      )}
    </>
  );
}
