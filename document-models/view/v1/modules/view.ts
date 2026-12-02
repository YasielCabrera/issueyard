import { ph } from "document-model";
import {
  Layout,
  ScopeInput,
  at,
  jsonText,
  notImplemented,
} from "../../../shared/types.js";
import { viewModel } from "../definition.js";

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
          ownerAddress: ph.EthereumAddress(),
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
      reduce: notImplemented,
    }),

    setViewName: global({
      input: ph.input({
        fields: { name: ph.String({ required: true }), at: at() },
      }),
      errors: { NameInvalid },
      reduce: notImplemented,
    }),

    setViewIcon: global({
      input: ph.input({ fields: { icon: ph.String(), at: at() } }),
      errors: { IconInvalid },
      reduce: notImplemented,
    }),

    setViewLayout: global({
      input: ph.input({
        fields: { layout: ph.ref(Layout, { required: true }), at: at() },
      }),
      reduce: notImplemented,
    }),

    setViewFilters: global({
      input: ph.input({
        fields: { filters: jsonText({ required: true }), at: at() },
      }),
      errors: { FiltersInvalid },
      reduce: notImplemented,
    }),

    setViewDisplay: global({
      input: ph.input({
        fields: { display: jsonText({ required: true }), at: at() },
      }),
      errors: { DisplayInvalid },
      reduce: notImplemented,
    }),

    setViewPosition: global({
      input: ph.input({
        fields: { position: ph.Float({ required: true }), at: at() },
      }),
      reduce: notImplemented,
    }),

    shareView: global({
      input: ph.input({ fields: { at: at() } }),
      errors: { AlreadyShared: { code: "ALREADY_SHARED" } },
      reduce: notImplemented,
    }),
  }),
});
