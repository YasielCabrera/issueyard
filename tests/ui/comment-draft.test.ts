// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCommentDraft } from "../../ui/lib/comment-draft.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const key = "issueyard:comment-draft:one";
const open = (comments: { id: string }[] = [], plain = false) =>
  renderHook(() => useCommentDraft(key, comments, plain));

it("reads and writes desktop drafts literally, even text that looks like JSON", () => {
  const text = '{"body":"a literal example","internal":true}';
  localStorage.setItem(key, text);
  const { result } = open([], true);
  expect(result.current.body).toBe(text);
  expect(result.current.internal).toBe(false);
  act(() => result.current.setBody("Still here"));
  expect(localStorage.getItem(key)).toBe("Still here");
});

it("keeps a refused internal comment across a restart and retries the same ID only on request", async () => {
  const first = open();
  act(() => first.result.current.setBody("Team only"));
  act(() => first.result.current.setInternal(true));
  const post = vi.fn((_input: { id: string }) => Promise.resolve(false));
  await act(() => first.result.current.send(post));
  expect(post).toHaveBeenCalledTimes(1);
  const input = post.mock.calls[0][0];
  expect(input).toMatchObject({ body: "Team only", internal: true });
  first.unmount();
  const second = open([{ id: "another" }]);
  expect(second.result.current).toMatchObject({
    body: "Team only",
    internal: true,
  });
  expect(post).toHaveBeenCalledTimes(1);
  post.mockResolvedValue(true);
  await act(() => second.result.current.send(post));
  expect(post.mock.calls[1][0]).toEqual(input);
  expect(localStorage.getItem(key)).toBeNull();
});

it("recognizes the comment that landed just before the tab closed", async () => {
  const first = open();
  act(() => first.result.current.setBody("Saved but no callback"));
  const receipt = Promise.withResolvers<boolean>();
  const post = vi.fn((_input: { id: string }) => receipt.promise);
  let pending: Promise<void>;
  act(() => {
    pending = first.result.current.send(post);
    void first.result.current.send(post);
  });
  expect(post).toHaveBeenCalledTimes(1);
  first.unmount();
  const second = open([{ id: post.mock.calls[0][0].id }]);
  expect(second.result.current.body).toBe("");
  expect(localStorage.getItem(key)).toBeNull();
  act(() => second.result.current.setBody("New comment"));
  receipt.resolve(true);
  await pending!;
  expect(open().result.current.body).toBe("New comment");
});

it.each(["the same tab", "another tab"])(
  "keeps a newer draft in %s when a previous send completes",
  async (where) => {
    const first = open();
    act(() => first.result.current.setBody("Submitting now"));
    const receipt = Promise.withResolvers<boolean>();
    let pending: Promise<void>;
    act(() => {
      pending = first.result.current.send(() => receipt.promise);
    });
    const next = where === "the same tab" ? first : open();
    act(() => next.result.current.setBody("Keep my changes"));
    await act(async () => {
      receipt.resolve(true);
      await pending;
    });
    expect(next.result.current.body).toBe("Keep my changes");
    expect(open().result.current.body).toBe("Keep my changes");
  },
);

it("leaves an unreadable draft alone and warns before leaving new text behind", () => {
  localStorage.setItem(key, "incomplete");
  const { result } = open();
  act(() => result.current.setBody("My new text"));
  expect(result.current.temporary).toBe(true);
  expect(localStorage.getItem(key)).toBe("incomplete");
  const leave = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leave);
  expect(leave.defaultPrevented).toBe(true);
});
