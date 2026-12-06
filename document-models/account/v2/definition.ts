/**
 * Version 2 of the Account document model (03 "Account"). The state is
 * version 1's; the version adds the device operations (REGISTER_DEVICE,
 * TOUCH_DEVICE, REVOKE_DEVICE) that M8 needs, after v1 shipped.
 */
import { defineDocumentModel, ph } from "document-model";
import { EPOCH, jsonText } from "../../shared/types.js";
import { Device, Membership } from "../v1/definition.js";

export const accountModel = defineDocumentModel({
  id: "ticket-landia/account",
  name: "Account",
  description:
    "One per account, in its home drive: home, workspace memberships, devices and per-person preferences.",
  extension: ".account",
  version: 2,
  author: {
    name: "ticket-landia",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("AccountState", {
        fields: {
          address: ph.EthereumAddress(),
          homeUrl: ph.URL(),
          memberships: ph.list(ph.ref(Membership, { required: true }), {
            required: true,
          }),
          devices: ph.list(ph.ref(Device, { required: true }), {
            required: true,
          }),
          preferences: jsonText({ required: true }),
          createdAt: ph.DateTime({ required: true }),
        },
      }),
      initialValue: {
        address: null,
        homeUrl: null,
        memberships: [],
        devices: [],
        preferences: "{}",
        createdAt: EPOCH,
      },
    },
  },
});
