import { ph } from "document-model";
import { Layout, ScopeInput, at, jsonText } from "../../../shared/types.js";
import {
  parseJsonObject,
  signerOf,
  trimmedLengthWithin,
} from "../../../shared/rules.js";
import { viewModel } from "../definition.js";

const NAME_MAX = 60;
const isViewName = (name: string) => trimmedLengthWithin(name, 1, NAME_MAX);

/** An icon name from the UI's fixed set: kebab case, at most 40 characters. */
const isIcon = (icon: string | null | undefined) =>
  icon == null ||
  (/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(icon) && icon.length <= 40);

/** 06 "Filter schema": a JSON object; unknown keys are dropped on read. */
const isJsonObject = (text: string | null | undefined) =>
  parseJsonObject(text) !== null;

const NameInvalid = { code: "NAME_INVALID" };
const IconInvalid = { code: "ICON_INVALID" };
const FiltersInvalid = { code: "FILTERS_INVALID" };
const DisplayInvalid = { code: "DISPLAY_INVALID" };

export const viewOperations = viewModel.module("view", {
  operations: ({ global }) => ({
    initView: global({
      input: ph.input({
        fields: {
          name: ph.String({ required: true }),
          icon: ph.String(),
          scope: ph.ref(ScopeInput, { required: true }),
          layout: ph.ref(Layout, { required: true }),
          filters: jsonText({ required: true }),
          display: jsonText({ required: true }),
          private: ph.Boolean({ required: true }),
          position: ph.Float({ required: true }),
          at: at(),
        },
      }),
      errors: {
        AlreadyInitialized: { code: "ALREADY_INITIALIZED" },
        NameInvalid,
        IconInvalid,
        FiltersInvalid,
        DisplayInvalid,
      },
      reduce(state, input, { errors, action }) {
        if (state.name !== "") throw new errors.AlreadyInitialized();
        if (!isViewName(input.name)) throw new errors.NameInvalid();
        if (!isIcon(input.icon)) throw new errors.IconInvalid();
        if (!isJsonObject(input.filters)) throw new errors.FiltersInvalid();
        if (!isJsonObject(input.display)) throw new errors.DisplayInvalid();
        state.name = input.name.trim();
        state.icon = input.icon ?? null;
        state.scope = {
          kind: input.scope.kind,
          projectId: input.scope.projectId ?? null,
        };
        state.layout = input.layout;
        state.filters = input.filters;
        state.display = input.display;
        state.private = input.private;
        state.ownerAddress = signerOf(action).address;
        state.position = input.position;
      },
    }),

    setViewName: global({
      input: ph.input({
        fields: { name: ph.String({ required: true }), at: at() },
      }),
      errors: { NameInvalid },
      reduce(state, input, { errors }) {
        if (!isViewName(input.name)) throw new errors.NameInvalid();
        state.name = input.name.trim();
      },
    }),

    setViewIcon: global({
      input: ph.input({ fields: { icon: ph.String(), at: at() } }),
      errors: { IconInvalid },
      reduce(state, input, { errors }) {
        if (!isIcon(input.icon)) throw new errors.IconInvalid();
        state.icon = input.icon ?? null;
      },
    }),

    setViewLayout: global({
      input: ph.input({
        fields: { layout: ph.ref(Layout, { required: true }), at: at() },
      }),
      reduce(state, input) {
        state.layout = input.layout;
      },
    }),

    setViewFilters: global({
      input: ph.input({
        fields: { filters: jsonText({ required: true }), at: at() },
      }),
      errors: { FiltersInvalid },
      reduce(state, input, { errors }) {
        if (!isJsonObject(input.filters)) throw new errors.FiltersInvalid();
        state.filters = input.filters;
      },
    }),

    setViewDisplay: global({
      input: ph.input({
        fields: { display: jsonText({ required: true }), at: at() },
      }),
      errors: { DisplayInvalid },
      reduce(state, input, { errors }) {
        if (!isJsonObject(input.display)) throw new errors.DisplayInvalid();
        state.display = input.display;
      },
    }),

    setViewPosition: global({
      input: ph.input({
        fields: { position: ph.Float({ required: true }), at: at() },
      }),
      reduce(state, input) {
        state.position = input.position;
      },
    }),

    shareView: global({
      input: ph.input({ fields: { at: at() } }),
      errors: { AlreadyShared: { code: "ALREADY_SHARED" } },
      reduce(state, _input, { errors }) {
        if (!state.private) throw new errors.AlreadyShared();
        state.private = false;
      },
    }),
  }),
});
