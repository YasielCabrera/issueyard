/** Version 1 of the View document model, a saved view (03 "View"). */
import { defineDocumentModel, ph } from "document-model";
import { Layout, Scope, jsonText } from "../../shared/types.js";

export const viewModel = defineDocumentModel({
  id: "ticket-landia/view",
  name: "View",
  description:
    "A saved view: name, scope, layout, filters and display options, private or shared.",
  extension: ".view",
  version: 1,
  author: {
    name: "ticket-landia",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("ViewState", {
        fields: {
          name: ph.String({ required: true }),
          icon: ph.String(),
          scope: ph.ref(Scope, { required: true }),
          layout: ph.ref(Layout, { required: true }),
          filters: jsonText({ required: true }),
          display: jsonText({ required: true }),
          private: ph.Boolean({ required: true }),
          ownerAddress: ph.EthereumAddress(),
          position: ph.Float({
            required: true,
            description: "Tab order across documents.",
          }),
        },
      }),
      initialValue: {
        name: "",
        icon: null,
        scope: { kind: "WORKSPACE", projectId: null },
        layout: "BOARD",
        filters: "{}",
        display: "{}",
        private: false,
        ownerAddress: null,
        position: 0,
      },
    },
  },
});
