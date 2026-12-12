/**
 * Version 3 of the Account document model (03 "Account"): adds displayName
 * and SET_DISPLAY_NAME.
 */
import { defineDocumentModel, ph } from "document-model";
import { EPOCH, jsonText } from "../../shared/types.js";
import { Device, Membership } from "../v1/definition.js";

export const accountModel = defineDocumentModel({
  id: "issueyard/account",
  name: "Account",
  description:
    "One per account, in its home drive: home, workspace memberships, devices and per-person preferences.",
  extension: ".account",
  version: 3,
  author: {
    name: "issueyard",
    website: null,
  },
  scopes: {
    global: {
      schema: ph.object("AccountState", {
        fields: {
          address: ph.EthereumAddress(),
          displayName: ph.String(),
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
        displayName: null,
        homeUrl: null,
        memberships: [],
        devices: [],
        preferences: "{}",
        createdAt: EPOCH,
      },
    },
  },
});
