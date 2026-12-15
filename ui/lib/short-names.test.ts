import { describe, expect, it } from "vitest";
import {
  folderName,
  hostName,
  linkDomain,
  linkEnd,
  parentFolder,
  pathEnd,
} from "./short-names.js";

describe("short names", () => {
  it.each([
    ["alice-laptop.local", "alice-laptop"],
    ["alice-laptop", "alice-laptop"],
    ["192.168.1.20", "192.168.1.20"],
    ["fd7a:115c::1", "fd7a:115c::1"],
  ])("names the computer %s %s", (host, name) => {
    expect(hostName(host)).toBe(name);
  });

  it.each([
    ["/Users/alice/code/tracker", "tracker"],
    ["/Users/alice/code/tracker/", "tracker"],
    ["C:\\Users\\alice\\tracker", "tracker"],
    [
      "/Users/alice/.vetra-code/worktrees/tracker/fix-sync-7507c174ce3337fc",
      "tracker / fix-sync",
    ],
    ["/code/release-20261215", "release-20261215"],
    ["/", "/"],
  ])("names the folder %s %s", (path, name) => {
    expect(folderName(path)).toBe(name);
  });

  it("finds the folder that holds a path, and the path's end", () => {
    expect(parentFolder("/Volumes/Spare/backup-1/")).toBe("/Volumes/Spare");
    expect(parentFolder("/backup-1")).toBe("/");
    expect(pathEnd("/Users/alice/Library/Issueyard/data")).toBe(
      "…/Issueyard/data",
    );
    expect(pathEnd("/srv/data")).toBe("/srv/data");
  });

  it.each([
    ["https://www.example.com/a?b=c", "example.com"],
    ["http://127.0.0.1:7879/x", "127.0.0.1:7879"],
    // The part before the @ is a user name, not where the link goes.
    ["https://bank.example@evil.example/login", "evil.example"],
    ["not a link", "not a link"],
  ])("says where %s goes: %s", (url, domain) => {
    expect(linkDomain(url)).toBe(domain);
  });

  it.each([
    [
      "https://ci.example.com/runs/74b2ad936980787d16715bbf/jobs/8841",
      "jobs/8841",
    ],
    [
      "https://example.com/docs/how-to-remove-a-record-form-2",
      "docs/how-to-remove-a-record-form-2",
    ],
    ["https://example.com/s/4b8e2c1a-9d6f-4e3b-a2c7-5f1e8d3b6a90", "s"],
    ["https://example.com", ""],
    ["https://example.com/%zz", ""],
  ])("ends %s in %j", (url, end) => {
    expect(linkEnd(url)).toBe(end);
  });
});
