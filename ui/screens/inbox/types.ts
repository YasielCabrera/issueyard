import type { NotificationType } from "./api.js";

export const NOTIFICATION_TYPE_KEYS: NotificationType[] = [
  "ASSIGNED",
  "MENTIONED",
  "COMMENTED",
  "STATUS_CHANGED",
  "REACTED",
  "PLAN_READY",
  "PLAN_COMMENTED",
  "AGENT_STARTED",
  "GITHUB_CONFLICT",
  "SYNC_ERROR",
  "EDIT_NOT_APPLIED",
  "FORGED_OPERATION",
  "SYNC_STUCK",
];
