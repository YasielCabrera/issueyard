// Strings of the members and roles screens (owner: lane L1a). A key lives in one area file only (areas.test.ts).
export const membersStrings = {
  "members.trustedBanner":
    "Roles are advisory in this workspace: any member can change anything with a raw client. Only add people you trust.",
  "members.roleOf": "Role of {name}",
  "members.remove": "Remove",
  "members.more": "More for {name}",
  "members.copyAddress": "Copy wallet address",
  "members.removeFromWorkspace": "Remove from workspace",
  "members.noName": "No name yet",
  "members.noName.title": "Hasn't added a name yet",
  "members.remove.title": "Remove {name}?",
  "members.remove.description":
    "{name} loses access to this workspace and the projects in it. Their issues and comments stay, shown as a former member. Their private views and agents are removed.",
  "members.remove.confirm": "Remove member",
  "members.remove.working": "Removing…",
  "members.ownerOnly": "Only an owner changes an owner.",

  "workspace.leave.title": "Leave workspace",
  "workspace.leave.description":
    "You lose access to {name}. An owner can add you again.",
  "workspace.leave.open": "Leave workspace",
  "workspace.leave.lastOwner":
    "You're the only owner of {name}. Make someone else an owner before you leave, or delete the workspace.",
  "members.lastOwner":
    "A workspace needs at least one owner. Make someone else an owner first.",
  "workspace.leave.confirm": "Leave",
  "workspace.leave.working": "Leaving…",
  "workspace.delete.title": "Delete workspace",
  "workspace.delete.description":
    "Deletes {name}, every project and issue, and removes every member. This can't be undone.",
  "workspace.delete.open": "Delete workspace",
  "workspace.delete.typeSlug": "Type {slug} to confirm",
  "workspace.delete.confirm": "Delete workspace",
  "workspace.delete.working": "Deleting…",

  "project.create.restricted": "Restricted",
  "project.create.restricted.description":
    "Only the people you add, plus owners and admins, can see this project. You can't change this later.",

  "members.status.removed": "You no longer have access to {name}",
  "members.status.deleted": "{name} was deleted",
} as const;
