import { vi } from "vitest";

/** The browser's `Notification`, granted, which records what it shows. */
export class FakeNotification {
  static permission: NotificationPermission = "granted";
  static requestPermission = vi.fn(async () => "granted" as const);
  static shown: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  constructor(
    public title: string,
    public options?: { body?: string; tag?: string },
  ) {
    FakeNotification.shown.push(this);
  }
  close() {}
}
