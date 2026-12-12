import { ph } from "document-model";
import { at } from "../../../shared/types.js";
import { accountModel } from "../definition.js";

const DeviceNotFound = { code: "DEVICE_NOT_FOUND" };

type Devices = { id: string; switchboardKey: string }[];

const deviceOf = <D extends Devices[number]>(devices: D[], id: string) =>
  devices.find((device) => device.id === id);

export const accountDevices = accountModel.module("devices", {
  operations: ({ global }) => ({
    registerDevice: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          label: ph.String({ required: true }),
          switchboardKey: ph.String({ required: true }),
          at: at(),
        },
      }),
      errors: { DuplicateDevice: { code: "DUPLICATE_DEVICE" } },
      reduce(state, input, { errors }) {
        if (
          state.devices.some(
            (device) =>
              device.id === input.id ||
              device.switchboardKey === input.switchboardKey,
          )
        ) {
          throw new errors.DuplicateDevice();
        }
        state.devices.push({
          id: input.id,
          label: input.label,
          switchboardKey: input.switchboardKey,
          registeredAt: input.at,
          lastSeenAt: null,
          revokedAt: null,
        });
      },
    }),

    touchDevice: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { DeviceNotFound },
      reduce(state, input, { errors }) {
        const device = deviceOf(state.devices, input.id);
        if (!device) throw new errors.DeviceNotFound();
        if (device.revokedAt == null) device.lastSeenAt = input.at;
      },
    }),

    revokeDevice: global({
      input: ph.input({
        fields: { id: ph.OID({ required: true }), at: at() },
      }),
      errors: { DeviceNotFound },
      reduce(state, input, { errors }) {
        const device = deviceOf(state.devices, input.id);
        if (!device) throw new errors.DeviceNotFound();
        device.revokedAt ??= input.at;
      },
    }),
  }),
});
