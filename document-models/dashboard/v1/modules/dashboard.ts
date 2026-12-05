import { ph } from "document-model";
import { ScopeInput, at } from "../../../shared/types.js";
import { trimmedLengthWithin } from "../../../shared/rules.js";
import { WidgetInput, dashboardModel } from "../definition.js";

const NAME_MAX = 60;
const WIDGETS_MAX = 50;
const COLUMNS = 12;
const CONFIG_MAX_BYTES = 16 * 1024;

/** An icon name from the UI's fixed set: kebab case, at most 40 characters. */
const isIcon = (icon: string | null | undefined) =>
  icon == null ||
  (/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(icon) && icon.length <= 40);

type WidgetShape = {
  id: string;
  type: string;
  title?: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  config?: string | null;
};

const hasValidGeometry = (widgets: readonly WidgetShape[]) =>
  new Set(widgets.map((widget) => widget.id)).size === widgets.length &&
  widgets.every(
    (widget) =>
      widget.x >= 0 &&
      widget.y >= 0 &&
      widget.x + widget.w <= COLUMNS &&
      widget.w >= 2 &&
      widget.h >= 2,
  );

const configsFit = (widgets: readonly WidgetShape[]) =>
  widgets.every(
    (widget) =>
      new TextEncoder().encode(widget.config ?? "").length <= CONFIG_MAX_BYTES,
  );

const storedWidgets = (widgets: readonly WidgetShape[]) =>
  widgets.map((widget) => ({
    ...widget,
    title: widget.title ?? null,
    config: widget.config ?? "{}",
  }));

const NameInvalid = { code: "NAME_INVALID" };
const IconInvalid = { code: "ICON_INVALID" };
const InvalidWidgetGeometry = { code: "INVALID_WIDGET_GEOMETRY" };
const TooManyWidgets = { code: "TOO_MANY_WIDGETS" };
const ConfigTooLarge = { code: "CONFIG_TOO_LARGE" };

export const dashboardOperations = dashboardModel.module("dashboard", {
  operations: ({ global }) => ({
    initDashboard: global({
      input: ph.input({
        fields: {
          name: ph.String({ required: true }),
          icon: ph.String(),
          scope: ph.ref(ScopeInput, { required: true }),
          position: ph.Float({ required: true }),
          widgets: ph.list(ph.ref(WidgetInput, { required: true })),
          at: at(),
        },
      }),
      errors: {
        AlreadyInitialized: { code: "ALREADY_INITIALIZED" },
        NameInvalid,
        IconInvalid,
        InvalidWidgetGeometry,
        TooManyWidgets,
        ConfigTooLarge,
      },
      reduce(state, input, { errors }) {
        if (state.name !== "") throw new errors.AlreadyInitialized();
        if (!trimmedLengthWithin(input.name, 1, NAME_MAX))
          throw new errors.NameInvalid();
        if (!isIcon(input.icon)) throw new errors.IconInvalid();
        const widgets = input.widgets ?? [];
        if (widgets.length > WIDGETS_MAX) throw new errors.TooManyWidgets();
        if (!hasValidGeometry(widgets))
          throw new errors.InvalidWidgetGeometry();
        if (!configsFit(widgets)) throw new errors.ConfigTooLarge();
        state.name = input.name.trim();
        state.icon = input.icon ?? null;
        state.scope = {
          kind: input.scope.kind,
          projectId: input.scope.projectId ?? null,
        };
        state.position = input.position;
        state.widgets = storedWidgets(widgets);
      },
    }),

    setDashboardDetails: global({
      input: ph.input({
        fields: { name: ph.String(), icon: ph.String(), at: at() },
      }),
      errors: { NameInvalid, IconInvalid },
      reduce(state, input, { errors }) {
        if (input.name != null && !trimmedLengthWithin(input.name, 1, NAME_MAX))
          throw new errors.NameInvalid();
        if (!isIcon(input.icon)) throw new errors.IconInvalid();
        if (input.name != null) state.name = input.name.trim();
        if (input.icon !== undefined) state.icon = input.icon;
      },
    }),

    setDashboardPosition: global({
      input: ph.input({
        fields: { position: ph.Float({ required: true }), at: at() },
      }),
      reduce(state, input) {
        state.position = input.position;
      },
    }),

    setLayout: global({
      input: ph.input({
        fields: {
          widgets: ph.list(ph.ref(WidgetInput, { required: true }), {
            required: true,
          }),
          expectedRevision: ph.Int({ required: true }),
          at: at(),
        },
      }),
      errors: {
        StaleRevision: { code: "STALE_REVISION" },
        InvalidWidgetGeometry,
        TooManyWidgets,
        ConfigTooLarge,
      },
      reduce(state, input, { errors }) {
        if (input.expectedRevision !== state.layoutRevision)
          throw new errors.StaleRevision();
        if (input.widgets.length > WIDGETS_MAX)
          throw new errors.TooManyWidgets();
        if (!hasValidGeometry(input.widgets))
          throw new errors.InvalidWidgetGeometry();
        if (!configsFit(input.widgets)) throw new errors.ConfigTooLarge();
        state.widgets = storedWidgets(input.widgets);
        state.layoutRevision += 1;
      },
    }),
  }),
});
