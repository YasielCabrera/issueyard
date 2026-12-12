import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import {
  isHexColor,
  isTileIcon,
  normalizeAddress,
  trimmedLengthWithin,
} from "../../../shared/rules.js";
import {
  RostersInput,
  SwitchboardIdentityInput,
  WorkspaceSettingsInput,
  workspaceModel,
} from "../definition.js";

const NAME_MAX = 80;

/** Static route segments a slug can't take (12 §6.1). */
const RESERVED_SLUGS = new Set([
  "d",
  "settings",
  "invite",
  "onboarding",
  "file",
  "w",
  "api",
  "graphql",
  "mcp",
  "assets",
  "static",
  "fonts",
  "icons",
  "health",
  "login",
  "logout",
  "new",
  "admin",
]);

const isWorkspaceName = (name: string) =>
  trimmedLengthWithin(name, 1, NAME_MAX);

const isWorkspaceSlug = (slug: string) =>
  /^[a-z][a-z0-9-]{1,39}$/.test(slug) && !RESERVED_SLUGS.has(slug);

const identityOf = (input: {
  address?: string | null;
  appKey: string;
  url?: string | null;
}) => ({
  address: input.address == null ? null : normalizeAddress(input.address),
  appKey: input.appKey,
  url: input.url ?? null,
});

export const workspaceDetails = workspaceModel.module("details", {
  operations: ({ global }) => ({
    initWorkspace: global({
      input: ph.input({
        fields: {
          name: ph.String({ required: true }),
          slug: ph.String({ required: true }),
          switchboard: ph.ref(SwitchboardIdentityInput, { required: true }),
          rosters: ph.ref(RostersInput, { required: true }),
          settings: ph.ref(WorkspaceSettingsInput, { required: true }),
          at: at(),
        },
      }),
      errors: {
        AlreadyInitialized: { code: "ALREADY_INITIALIZED" },
        NameInvalid: { code: "NAME_INVALID" },
        SlugInvalid: { code: "SLUG_INVALID" },
      },
      reduce(state, input, { errors }) {
        if (state.name !== "") throw new errors.AlreadyInitialized();
        if (!isWorkspaceName(input.name)) throw new errors.NameInvalid();
        if (!isWorkspaceSlug(input.slug)) throw new errors.SlugInvalid();
        state.name = input.name.trim();
        state.slug = input.slug;
        state.switchboard = identityOf(input.switchboard);
        state.rosters = input.rosters;
        state.settings = {
          defaultProjectId: input.settings.defaultProjectId ?? null,
          autoWatch: input.settings.autoWatch,
        };
      },
    }),

    setWorkspaceName: global({
      input: ph.input({
        fields: { name: ph.String({ required: true }), at: at() },
      }),
      errors: { NameInvalid: { code: "NAME_INVALID" } },
      reduce(state, input, { errors }) {
        if (!isWorkspaceName(input.name)) throw new errors.NameInvalid();
        state.name = input.name.trim();
      },
    }),

    setWorkspaceSlug: global({
      input: ph.input({
        fields: { slug: ph.String({ required: true }), at: at() },
      }),
      errors: { SlugInvalid: { code: "SLUG_INVALID" } },
      reduce(state, input, { errors }) {
        if (!isWorkspaceSlug(input.slug)) throw new errors.SlugInvalid();
        state.slug = input.slug;
      },
    }),

    setWorkspaceAppearance: global({
      input: ph.input({
        fields: { icon: ph.String(), color: ph.String(), at: at() },
      }),
      errors: {
        ColorInvalid: { code: "COLOR_INVALID" },
        IconInvalid: { code: "ICON_INVALID" },
      },
      reduce(state, input, { errors }) {
        if (input.color != null && !isHexColor(input.color)) {
          throw new errors.ColorInvalid();
        }
        if (input.icon != null && !isTileIcon(input.icon)) {
          throw new errors.IconInvalid();
        }
        if (input.icon !== undefined) state.icon = input.icon;
        if (input.color !== undefined) state.color = input.color;
      },
    }),

    setWorkspaceSettings: global({
      input: ph.input({
        fields: {
          defaultProjectId: ph.PHID(),
          autoWatch: ph.Boolean(),
          at: at(),
        },
      }),
      reduce(state, input) {
        if (input.defaultProjectId !== undefined) {
          state.settings.defaultProjectId = input.defaultProjectId;
        }
        if (input.autoWatch != null) state.settings.autoWatch = input.autoWatch;
      },
    }),

    setSwitchboard: global({
      input: ph.input({
        fields: {
          switchboard: ph.ref(SwitchboardIdentityInput, { required: true }),
          at: at(),
        },
      }),
      errors: { SwitchboardUnchanged: { code: "SWITCHBOARD_UNCHANGED" } },
      reduce(state, input, { errors }) {
        const next = identityOf(input.switchboard);
        const current = identityOf(state.switchboard);
        if (
          next.appKey === current.appKey &&
          next.address === current.address &&
          next.url === current.url
        ) {
          throw new errors.SwitchboardUnchanged();
        }
        if (next.appKey !== current.appKey) {
          state.formerSwitchboards.push({ ...current, replacedAt: input.at });
        }
        state.switchboard = next;
      },
    }),
  }),
});
