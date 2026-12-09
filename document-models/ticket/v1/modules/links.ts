import { ph } from "document-model";
import { LinkKind, LinkSource, at } from "../../../shared/types.js";
import { actorOf } from "../../../shared/rules.js";
import { ticketModel } from "../definition.js";

const host = "[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?";
const owner = "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?";
const repo = "[a-z0-9._-]+";

/** The normal form of a link key per kind (05 "Links"). */
const KEY_FORMS = {
  PULL_REQUEST: new RegExp(`^${host}/${owner}/${repo}#[1-9][0-9]*$`),
  GITHUB_ISSUE: new RegExp(`^${host}/${owner}/${repo}#[1-9][0-9]*$`),
  BRANCH: new RegExp(`^${host}/${owner}/${repo}@[^\\s]+$`),
  URL: /^https?:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[0-9]+)?(?:[/?][^\s#]*)?$/,
} as const;

const isNormalKey = (kind: keyof typeof KEY_FORMS, key: string) =>
  KEY_FORMS[kind].test(key) && !(kind === "URL" && key.endsWith("/"));

export const ticketLinks = ticketModel.module("links", {
  operations: ({ global }) => ({
    addLink: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          kind: ph.ref(LinkKind, { required: true }),
          key: ph.String({ required: true }),
          url: ph.URL(),
          title: ph.String(),
          state: ph.String(),
          source: ph.ref(LinkSource, { required: true }),
          closing: ph.Boolean(),
          at: at(),
        },
      }),
      errors: {
        LinkTombstoned: { code: "LINK_TOMBSTONED" },
        InvalidInput: { code: "INVALID_INPUT" },
      },
      reduce(state, input, { errors, action }) {
        if (!isNormalKey(input.kind, input.key)) {
          throw new errors.InvalidInput();
        }
        const same = (l: { kind: string; key: string }) =>
          l.kind === input.kind && l.key === input.key;
        if (input.source === "AUTOMATION" && state.linkTombstones.some(same)) {
          throw new errors.LinkTombstoned();
        }
        state.linkTombstones = state.linkTombstones.filter((t) => !same(t));
        if (state.links.some(same)) return;
        state.links.push({
          id: input.id,
          kind: input.kind,
          key: input.key,
          url: input.url ?? null,
          title: input.title ?? null,
          state: input.state ?? null,
          closing:
            input.kind === "PULL_REQUEST" ? (input.closing ?? null) : null,
          source: input.source,
          addedBy: actorOf(action),
          createdAt: input.at,
          updatedAt: input.at,
        });
      },
    }),

    updateLinkSnapshot: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          url: ph.URL(),
          title: ph.String(),
          state: ph.String(),
          closing: ph.Boolean(),
          mergedIntoDefaultBranch: ph.Boolean({
            description: "Transient: read by PR automation, not stored.",
          }),
          at: at(),
        },
      }),
      reduce(state, input) {
        const link = state.links.find((l) => l.id === input.id);
        if (!link) return;
        if (input.url !== undefined) link.url = input.url;
        if (input.title !== undefined) link.title = input.title;
        const merged = link.kind === "PULL_REQUEST" && link.state === "merged";
        if (input.state !== undefined && !merged) link.state = input.state;
        if (input.closing !== undefined && link.kind === "PULL_REQUEST") {
          link.closing = input.closing;
        }
        link.updatedAt = input.at;
      },
    }),

    removeLink: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          source: ph.ref(LinkSource, {
            description:
              "Who removes the link. AUTOMATION leaves no tombstone; absent means a person.",
          }),
          at: at(),
        },
      }),
      reduce(state, input) {
        const link = state.links.find((l) => l.id === input.id);
        if (!link) return;
        state.links = state.links.filter((l) => l.id !== input.id);
        if (input.source === "AUTOMATION") return;
        state.linkTombstones.push({
          kind: link.kind,
          key: link.key,
          removedAt: input.at,
        });
      },
    }),
  }),
});
