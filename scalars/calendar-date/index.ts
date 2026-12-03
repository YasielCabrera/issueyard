import { defineScalar } from "document-model/scalars";
import { z } from "zod";

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function isCalendarDay(value: string): boolean {
  const match = DAY.exec(value);
  if (!match) return false;
  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * A calendar day, `YYYY-MM-DD`, with no time or zone. Powerhouse's `Date`
 * scalar accepts a date-time, so every day-only field uses this (03 "Shared types").
 */
export const CalendarDate = defineScalar({
  name: "CalendarDate",
  description: "A calendar day as YYYY-MM-DD with no time or zone.",
  schema: z.string().refine(isCalendarDay, "Expected a day as YYYY-MM-DD"),
  example: "2026-12-02",
});
