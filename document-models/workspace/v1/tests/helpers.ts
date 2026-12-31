import { ALICE, AT, BOT } from "../../../shared/testing.js";
import { WorkspaceV1 } from "../../index.js";

const { actions, reducer, utils } = WorkspaceV1;

export const rosters = {
  owners: "roster-owners",
  admins: "roster-admins",
  members: "roster-members",
  guests: "roster-guests",
  bots: "roster-bots",
};
export const switchboard = {
  address: BOT,
  appKey: "did:key:bot",
  url: "http://127.0.0.1:4001",
};
export const initInput = {
  name: "Acme",
  slug: "acme",
  switchboard,
  rosters,
  settings: { autoWatch: true },
  at: AT,
};
export const initialized = () =>
  reducer(utils.createDocument(), actions.initWorkspace(initInput));
export const profile = (address: string, handle: string, extra = {}) => ({
  id: `member-${handle}`,
  address,
  handle,
  joinedAt: AT,
  ...extra,
});
export const withAlice = () =>
  reducer(
    initialized(),
    actions.upsertMemberProfile({ profile: profile(ALICE, "alice"), at: AT }),
  );
