/**
 * Version 1 of the Account document model (03 "Account"). M1 declares the
 * full state, so later milestones add no state field.
 */
import { defineDocumentModel, ph } from "document-model";
import { EPOCH, jsonText } from "../../shared/types.js";

export const Membership = ph.object("Membership", {
  fields: {
    id: ph.OID({ required: true }),
    workspaceId: ph.PHID({ required: true }),
    driveId: ph.PHID({ required: true }),
    ownerUrl: ph.URL({ required: true }),
    slug: ph.String({ required: true }),
    name: ph.String({ required: true }),
    joinedAt: ph.DateTime({ required: true }),
    leftAt: ph.DateTime(),
  },
});

export const Device = ph.object("Device", {
  fields: {
    id: ph.OID({ required: true }),
    label: ph.String({ required: true }),
    switchboardKey: ph.String({ required: true }),
    registeredAt: ph.DateTime({ required: true }),
    lastSeenAt: ph.DateTime(),
    revokedAt: ph.DateTime(),
  },
});

export const accountModel = defineDocumentModel({
  id: "ticket-landia/account",
  name: "Account",
  description:
    "One per account, in its home drive: home, workspace memberships, devices and per-person preferences.",
  extension: ".account",
  version: 1,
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
