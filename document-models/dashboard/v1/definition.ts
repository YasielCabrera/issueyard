/**
 * Version 1 of the Dashboard document model (03 "View and Dashboard", 11
 * "Dashboards"). `SET_LAYOUT` replaces every widget and bumps
 * `layoutRevision`.
 */
import { defineDocumentModel, ph } from "document-model";
import { Scope, jsonText } from "../../shared/types.js";

export const Widget = ph.object("Widget", {
  description: "One tile on the 12-column grid.",
  fields: {
    id: ph.OID({ required: true }),
    type: ph.String({ required: true }),
    title: ph.String(),
    x: ph.Int({ required: true }),
    y: ph.Int({ required: true }),
    w: ph.Int({ required: true }),
    h: ph.Int({ required: true }),
    config: jsonText({ required: true }),
  },
});

export const WidgetInput = ph.input("WidgetInput", {
  fields: {
    id: ph.OID({ required: true }),
    type: ph.String({ required: true }),
    title: ph.String(),
    x: ph.Int({ required: true }),
    y: ph.Int({ required: true }),
    w: ph.Int({ required: true }),
    h: ph.Int({ required: true }),
    config: jsonText({ required: true }),
  },
});

export const dashboardModel = defineDocumentModel({
  id: "ticket-landia/dashboard",
  name: "Dashboard",
  description:
    "A dashboard of widgets on a 12-column grid, for the workspace or one project.",
  extension: ".dashboard",
  version: 1,
  author: {
    name: "ticket-landia",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("DashboardState", {
        fields: {
          name: ph.String({ required: true }),
          icon: ph.String(),
          scope: ph.ref(Scope, { required: true }),
          position: ph.Float({
            required: true,
            description: "Tab order across documents.",
          }),
          layoutRevision: ph.Int({ required: true }),
          widgets: ph.list(ph.ref(Widget, { required: true }), {
            required: true,
          }),
        },
      }),
      initialValue: {
        name: "",
        icon: null,
        scope: { kind: "WORKSPACE", projectId: null },
        position: 0,
        layoutRevision: 0,
        widgets: [],
      },
    },
  },
});
