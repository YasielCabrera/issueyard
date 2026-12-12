import { memberLabel } from "../../../../document-models/shared/handles.js";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button.js";
import type { Role, WorkspaceDocument } from "../../../lib/workspace.js";
import { CompactEmpty } from "../../../shell/empty-state.js";
import { formatDate, formatRelative, t } from "../../../strings/index.js";
import { SettingsGroup, SettingsPage } from "../layout.js";
import { AgentRow } from "./agent-row.js";
import type { AgentsApi, AgentUse } from "./api.js";

export type AgentsSettingsProps = {
  workspace: WorkspaceDocument;
  me: string | undefined;
  role: Role | null;
  api: AgentsApi | undefined;
  now?: () => Date;
};

/**
 * Workspace → Agents (10 "Expiry and revocation"): every agent of the
 * workspace, which its member or an admin can revoke. Members pair agents
 * under Account → Your agents.
 */
export function AgentsSettings(props: AgentsSettingsProps) {
  const { workspace, api } = props;
  const global = workspace.state.global;
  const now = props.now ?? (() => new Date());
  const [usage, setUsage] = useState<Map<string, string | null>>(new Map());

  useEffect(() => {
    if (!api) return;
    let live = true;
    api
      .usage(workspace.header.id)
      .then((rows: AgentUse[]) => {
        if (live)
          setUsage(new Map(rows.map((row) => [row.id, row.lastUsedAt])));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, workspace.header.id, global.agents.length]);

  const memberName = (address: string) => {
    const member = global.members.find(
      (entry) => entry.address === address.toLowerCase(),
    );
    return member ? memberLabel(member) : address;
  };
  const admin = props.role === "owner" || props.role === "admin";

  return (
    <SettingsPage
      title={t("settings.agents")}
      description={t("settings.agents.description")}
    >
      <SettingsGroup title={t("settings.agents.list")}>
        {global.agents.length === 0 ? (
          <CompactEmpty art="empty">{t("settings.agents.empty")}</CompactEmpty>
        ) : (
          <ul className="flex flex-col">
            {global.agents.map((agent) => {
              const lastUsed = usage.get(agent.id);
              return (
                <li key={agent.id}>
                  <AgentRow
                    label={agent.label}
                    revoked={agent.revokedAt !== null}
                    facts={[
                      t("settings.agents.for", {
                        name: memberName(agent.onBehalfOf),
                      }),
                      agent.access === "READ_ONLY"
                        ? t("settings.agents.access.readOnly")
                        : t("settings.agents.access.issues"),
                      lastUsed
                        ? t("settings.agents.lastUsed", {
                            when: formatRelative(new Date(lastUsed), now()),
                          })
                        : t("settings.agents.neverUsed"),
                      ...(agent.expiresAt
                        ? [
                            t("settings.agents.expires", {
                              when: formatDate(agent.expiresAt, now()),
                            }),
                          ]
                        : []),
                    ]}
                  >
                    {!agent.revokedAt &&
                      (agent.onBehalfOf === props.me || admin) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void api?.revoke(workspace.header.id, agent.id)
                          }
                        >
                          {t("settings.agents.revoke")}
                        </Button>
                      )}
                  </AgentRow>
                </li>
              );
            })}
          </ul>
        )}
      </SettingsGroup>
    </SettingsPage>
  );
}
