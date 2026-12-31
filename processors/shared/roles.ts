export type Role = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
export const RANK: Record<Role, number> = {
  GUEST: 0,
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
};
