# Plans

A plan is a Markdown document attached to an issue that says how to do the work. Agents write plans, people review them, comment on passages and mark them Ready, and agents revise them. The `issueyard/plan` model, its fields and its operations are in [03-domain-model.md](03-domain-model.md#plan-issueyardplan). The agent tools are in [10-agent-api.md](10-agent-api.md#tools).

The plan rules come from Vetra Code's ticket plans. New in Issueyard: per-person attribution, revision history with restore, and defined behavior for an edit that loses a merge after offline work.

## Summary

- One Powerhouse document per plan, tied to its issue by `issueId`. An issue has any number of plans, numbered `P1`, `P2`, … within the issue. `IY-42/P1` names one.
- `revision` counts content versions. It bumps only when the title or body changes.
- Content changes are compare-and-set. `UPDATE_PLAN` carries `expectedRevision` and `expectedRevisionId`, and the reducer refuses a content change made against an older revision.
- Agents edit with find/replace `edits`. People edit in the editor, which autosaves.
- Review status is Draft or Ready. It is a manual marker: Ready survives edits and does not start work.
- Comments anchor to passages. When the body changes they relocate and show as current, moved or outdated.
- Every content revision stays in the operation history, so the plan page lists versions and restores any of them.

## Model behavior

| Field | Behavior |
|---|---|
| `issueId` | Set by `INIT_PLAN` and never changes. Moving the issue keeps its plans; their refs follow the issue's new key. |
| `number` | `null` until the allocator assigns it ([Numbering](#numbering-and-references)). |
| `title` | 1–500 characters, trimmed. |
| `body` | Markdown, at most 100,000 characters. May be empty. |
| `revision` | 1 at creation. +1 for each operation that changes the title or the body. |
| `reviewStatus` | `DRAFT` at creation. |
| `status` | `ACTIVE` at creation, or `ARCHIVED`. |
| `comments` | One flat list, oldest first. Threads are built when reading ([Thread order](#thread-order)). |
| `createdBy` | From the signer of `INIT_PLAN`. |
| `updatedBy`, `updatedAt` | Equal to `createdBy` and `at` at creation. Change on content, review status and archive changes. Comments, replies and resolves leave them. |

| Limit | Value |
|---|---|
| Comment or reply body | 20,000 characters |
| Quoted text in an anchor | 8,000 characters; prefix and suffix 32 each |
| Anchor `source` | 4,000 characters; `sourceContext` prefix and suffix 32 each |
| `edits` per operation | 50 |
| `resolveCommentIds` per operation | 100 |

## Numbering and references

Plan numbers use the same allocator as issue numbers ([architecture](02-architecture.md#identifiers-and-the-allocator)):

1. Creating a plan creates a plan document with `INIT_PLAN {issueId, title, body, revisionId, actorLabel?, at}` and `number: null`.
2. The allocator on the owning Switchboard sees the new plan, takes the issue's next plan number from its own table in one transaction (idempotent by plan id), and dispatches `ASSIGN_PLAN_NUMBER` to the plan and `REGISTER_PLAN {planId, number}` to the issue.
3. The plan reducer refuses a second `ASSIGN_PLAN_NUMBER`. The issue reducer refuses a number that `plans` already holds.
4. Numbers start at 1 per issue and are never reused, including after a plan is deleted.

Until the number arrives, the UI and the API show a provisional ref built from the plan's document id: `IY-42/P·a1b2`, or `IY-·k3f9/P·a1b2` when the issue has no number either. A provisional ref is accepted wherever a plan ref is. On the owner the number arrives within a second. A plan created on a device offline from the owner keeps its provisional ref until it reconnects.

A plan can be named by:

| Form | Example | Resolves through |
|---|---|---|
| Issue key and plan number | `IY-42/P1` | The issue, then `PlanEntry.number`. `P` is case-insensitive. |
| GitHub issue and plan number | `acme/api#123/P1` | The issue linked to that GitHub issue |
| Plan document id | `kM2…` | The document |
| Provisional ref | `IY-42/P·a1b2` | The document id fragment |

The ref is never stored. It is formatted from the issue's current key and the plan number, so it changes when the issue moves to another project. The issue's old key keeps resolving through its `MOVED_OUT` number, so an old `OLD-7/P2` still finds the plan.

## Lifecycle

| Action | Operation | Who | Rules |
|---|---|---|---|
| Create | `INIT_PLAN` | Members, agents | Starts `ACTIVE`, `DRAFT`, revision 1. The UI's **New plan** creates "Untitled plan" with an empty body and opens it in edit mode. |
| Edit title or body | `UPDATE_PLAN` | Members, agents | [Revisions](#revisions-and-concurrency). |
| Archive | `UPDATE_PLAN {status: ARCHIVED}` | Members, agents | Locks title and body. Review status and comments can still change. |
| Restore | `UPDATE_PLAN {status: ACTIVE}` | Members, agents | The same operation may also change content. |
| Delete | The `deleteWorkspaceDocument` mutation checks the caller (a member or admin, P18) and deletes the plan document; the allocator then dispatches `UNREGISTER_PLAN` to the issue ([02](02-architecture.md#allocator-protocol)). | Members and admins | Confirm dialog: "Delete IY-42/P1? Its comments are deleted too. Files it uses stay on the issue." Agents cannot delete plans. |

An archived plan refuses `title`, `body` and `edits` with `PlanArchived` unless the same operation sets `status: ACTIVE`. Comments can be added to an archived plan.

## Revisions and concurrency

### What bumps the revision

Only a change to the title or the body. Review status, archive and restore, comments, replies, resolves and reopens never change `revision`. An `UPDATE_PLAN` whose title and body equal the current ones is not a content change, even when it carries `body` or `edits`.

### UPDATE_PLAN is a compare-and-set

Input: `{expectedRevision, expectedRevisionId, revisionId?, title?, body? | edits?, reviewStatus?, status?, resolveCommentIds?, restoredFromRevision?, actorLabel?, at}`. `revisionId` is required when the title or body changes; a content change without it fails with `InvalidInput`.

The reducer runs these checks in order and changes nothing when one fails:

1. `body` and `edits` are both present → `InvalidInput` ("Send a new body or edits, not both.").
2. The plan is archived, the operation sets `title`, `body` or `edits`, and `status` is not `ACTIVE` → `PlanArchived`.
3. The operation is stale when `expectedRevision` differs from the plan's `revision` or `expectedRevisionId` from the plan's `revisionId` ([Revision identity](#revision-identity)).
4. Stale, and it moves `DRAFT` to `READY` → `StaleRevision`.
5. Stale, and `edits` is non-empty → `StaleRevision`.
6. Apply `edits` to the current body ([Find/replace edits](#findreplace-edits)) → `EditNotFound {index}` or `EditAmbiguous {index}`. A result over 100,000 characters → `BodyTooLong`. A title outside 1–500 characters after trimming → `TitleInvalid`.
7. Stale, and the new title or body differs from the current one → `StaleRevision`.
8. Each id in `resolveCommentIds` must be an undeleted top-level comment of this plan → `CommentNotFound` or `CommentIsReply`.

Then it applies, in this order: content (`revision + 1`, `revisionId` from the input, `updatedBy`, `updatedAt`), resolves, `status`, `reviewStatus`. The reducer never creates a revision id.

`expectedRevision` and `expectedRevisionId` are required on every `UPDATE_PLAN` but only enforced in checks 4, 5 and 7. A stale operation that only resolves comments, archives, restores or returns the plan to Draft applies.

### Revision identity

The counter alone cannot detect every conflict after a merge. An offline editor autosaves revision 3 → 4 → 5. Meanwhile someone else's edit with an earlier timestamp takes revision 4. After the merge the first offline save fails, and the second save, which expects revision 4, would apply on top of the other person's content and erase it.

So each content-changing operation carries a client-generated `revisionId` (an OID) that becomes `PlanState.revisionId`, and `UPDATE_PLAN` carries `expectedRevisionId` next to `expectedRevision`. A chain of saves fails together when its first save loses. Agents pass the `revisionId` they read as `expectedRevision`. The MCP route fills the operation's two fields from it: `expectedRevisionId` is that id, and `expectedRevision` is the plan's current `revision` when the id is the current one, else the number `plan_revisions` holds for that id, or 0 when it holds none. A stale id therefore fails checks 4, 5 and 7 and still lets a resolve-only update apply. The bridge generates the new `revisionId` ([10](10-agent-api.md#plans)). The fields are defined in [03](03-domain-model.md#plan-issueyardplan).

### Edits that lose after sync

Powerhouse orders concurrent operations by timestamp and re-runs the reducers ([architecture](02-architecture.md#concurrency)). When two content edits start from the same revision, the one with the earlier timestamp applies and the other fails with `StaleRevision`, whichever reached the Switchboard first. So an edit that applied and was shown, including an agent's online edit, can turn into a failed operation when an older offline edit syncs later. The same holds for Mark Ready: it fails if the content it was based on lost.

When an operation of yours fails after sync:

- The plan page shows a banner: "Your edit from 10:42 didn't apply because Alice changed the plan first." with **Compare** and **Apply mine again**.
- **Compare** shows a line diff between the failed version and the current body.
- **Apply mine again** sends `UPDATE_PLAN` with the failed version's title and body against the current revision. Comments the failed operation would have resolved are listed with checkboxes, checked by default.
- Nothing is lost. The failed operation stays in the history with its input: a `body`, or `edits` that are replayed on the revision they were based on.
- The issue activity shows "Bob's edit to P1 didn't apply". The author gets an inbox notification ([11](11-notifications-and-dashboards.md)). An agent sees its own failed writes of the last 24 hours in `iy_plan_get` (`failedWrites`).
- The activity entry, the notification and `failedWrites` need processors to receive operations stored with an error, which is open question [Q6](13-open-questions.md#powerhouse-behavior-to-verify). Q17 confirmed the ordering this section assumes: of two edits from the same revision, the one with the earlier timestamp applies and the other is stored with `StaleRevision`, whichever synced first ([02](02-architecture.md#concurrency)). An edit a peer can't apply at all goes to a dead letter instead and shows under [changes that didn't apply](05-issues.md#changes-that-didnt-apply). If they don't, a failed edit shows only to its writer, from the writing client's local list of its own failed writes: the banner in Connect ([issues](05-issues.md#changes-that-didnt-apply)), and `failedWrites` from the agent client.

### Editor autosave

- Saves 800 ms after typing stops. Saves are serialized. Each save sends the `revision` and `revisionId` its text was based on as the expected values, and a new `revisionId`.
- If the plan's content changes elsewhere while the editor holds unsaved text, a banner says "Someone else changed this plan while you were editing" with **Reload** (drop my text, load the latest) and **Keep mine** (send my text against the current revision, replacing theirs). The replaced version stays in [history](#revision-history-and-restore).
- Review status, comment and archive changes by others never interrupt typing.
- The page shows an unsaved-changes dot, warns before unload, and saves before navigating away.
- The title is edited inline in the breadcrumb. Enter commits, Escape cancels, and the same compare-and-set applies.

## Find/replace edits

Agents change plans with `edits` so they send less text and don't overwrite concurrent work:

- `edits` is a list of 1–50 `{find, replace}`. `find` is 1–100,000 characters; `replace` is 0–100,000 (empty deletes).
- The reducer applies them in order to the stored body.
- Each `find` must occur exactly once in the text the earlier edits left. Occurrences are counted at every start position, so overlapping matches count: `aa` occurs twice in `aaa`.
- Matching is exact: case- and whitespace-sensitive, on the Markdown source.
- Zero matches fail with `EditNotFound`: "Edit 2 matched nothing: its find text is not in the plan." More than one fails with `EditAmbiguous`: "Edit 2 matched more than once: add surrounding text to its find text so it matches once." Indexes are 1-based. A failure applies none of the edits.
- `edits` and `body` are mutually exclusive. `edits` need the current revision even when the result equals the current body.

## Review status

- `DRAFT` at creation. `READY` means someone reviewed this content and considers it ready to act on.
- `DRAFT` → `READY` needs `expectedRevision` (and `expectedRevisionId`) to match the current content exactly. A stale request fails with `StaleRevision` and changes nothing else in the same operation.
- `READY` → `DRAFT` accepts a stale revision unless the same operation changes content.
- Title and body edits keep `READY`. Only an explicit change returns the plan to `DRAFT`.
- `READY` doesn't select the plan, start any work or move the issue. Agents may implement or revise a plan in either state.
- Review status can change while the plan is archived.

**Mark Ready** in the UI commits a pending title, flushes the body save, checks that the saved revision equals the one shown, then sends `reviewStatus: READY` with that revision. On `StaleRevision` it shows "The plan changed. Review the latest version and mark it Ready again."

## Comments

### Operations

| Action | Operation | Rules |
|---|---|---|
| Comment | `ADD_PLAN_COMMENT {id, body, anchor?, actorLabel?, at}` | Body 1–20,000 characters (`CommentEmpty`, `CommentTooLong`). No `anchor` means the comment is about the whole plan. The reducer checks anchor sizes (`AnchorTooLong`), not positions. `actorLabel` (at most 80 characters) becomes `author.label`. |
| Reply | `ADD_PLAN_COMMENT {id, parentId, body, actorLabel?, at}` | A `parentId` naming a reply is stored as that reply's top-level comment, so replies stay one level deep. A reply with an anchor fails with `ReplyCannotAnchor`. Replying keeps a resolved thread resolved. |
| Resolve | `UPDATE_PLAN {expectedRevision, expectedRevisionId, resolveCommentIds}` | Top-level comments only. Already-resolved comments keep their `resolvedBy`. |
| Reopen | `REOPEN_PLAN_COMMENT {id}` | Top-level comments only. Reopening an open comment succeeds. |
| Delete | `DELETE_PLAN_COMMENT {id, at}` | Author only: the reducer compares the signer's address with `author.address` (`NotCommentAuthor`). Sets `deletedAt`. Deleting a top-level comment also deletes its replies. Deleted comments are hidden everywhere. |

Resolving is part of `UPDATE_PLAN` so that an agent's revision and the comments it addresses land in one operation: both apply or neither does. The UI's **Resolve** sends an `UPDATE_PLAN` with only `resolveCommentIds`, which a stale revision doesn't block.

**If reducers can't see the signer** ([Q18](13-open-questions.md#powerhouse-behavior-to-verify)), two things change, as they do for issues ([05](05-issues.md)):

- `createdBy`, `updatedBy`, comment `author` and `resolvedBy` come from an `actor` input on `INIT_PLAN`, `UPDATE_PLAN` and `ADD_PLAN_COMMENT`, and consumers check that input against the operation's signer.
- `DELETE_PLAN_COMMENT` becomes bot-only. Connect calls the `deletePlanComment` mutation ([18](18-index-api.md#administrative-mutations)), which compares the caller's address with `author.address` and dispatches the operation. A plan comment can then be deleted only while the owner is reachable.

### Anchors

A `PlanAnchor` holds two views of the passage. `quote` is the rendered text (with up to 32 characters of prefix and suffix) so the UI can find and highlight it; it is absent for a comment on a whole code block, diagram or image. `source` is the Markdown of the enclosing block or blocks, which is what agents read. `sourceContext` disambiguates a `source` that repeats in the body. `revision` is the plan revision the comment was written against.

The UI and the MCP route share one package, `@issueyard/plan-anchors`, ported from Vetra Code's `packages/shared/src/ticketPlanAnchors.ts` and `quoteMatch.ts` together with their tests. Sharing it keeps people and agents in agreement on which comments are outdated. Reducers never compute anchors: the client computes them against the body and revision it shows.

#### Block scanner

`planSourceBlocks(body)` splits the body on `\n` into top-level blocks as `[start, end)` offsets in UTF-16 code units. A line holding only whitespace ends a block. A fenced code block is one block: it opens on a line with three or more backticks or tildes indented at most three spaces, and closes on a line with the same character, at least as many of them, and nothing else but whitespace. An unclosed fence runs to the end of the body. This is a scanner, not a Markdown parser; it only has to find the passage around a quote.

#### Rendered text

To compare rendered text with Markdown source, the matcher builds a searchable text from the source:

- These characters are masked as formatting: every `*`, `` ` `` and `~`; in a link `[text](url)`, the `[` and the `](url)`; at the start of a line, blockquote `>`, list markers (`-`, `*`, `+`, `1.`, `1)`) and ATX heading `#`s followed by whitespace, including nested runs such as `> - `; runs of `_` unless a letter or digit sits on both sides (so `snake_case` stays).
- Every run of whitespace becomes one space.
- Each kept character remembers its source offset.

The matcher searches two texts: the whitespace-collapsed source, and the masked and collapsed source.

#### Quote matching

The quote's text, prefix and suffix get the same whitespace collapsing. The search is case-sensitive in both texts. Each occurrence maps to a source span from its first to its last matched character; occurrences that map to the same span count once. The match is the single span whose prefix and suffix fit around it. If no span fits, it is the only span when there is exactly one. Otherwise there is no match: an ambiguous quote never resolves to a guess.

#### Anchor from a selection (people)

`anchorFromRenderedSelection(body, span, quote, revision)`:

- `span` runs from the source start of the first top-level block the selection touches to the source end of the last one, read from the [renderer's attributes](#renderer-requirement).
- `quote` is the selected text, with blank-line runs replaced by one newline, plus up to 32 characters of rendered text on each side. It is absent for a margin comment on a whole block.
- The focus is the quote's match in the body if it lies inside `span`, else its match inside the text of `span`, else an empty range at `span.start`.
- `source` is the [source window](#source-window) of `span` around the focus.

A selection longer than 8,000 characters can't be quoted. The popover says "Select less text to comment on it."

#### Anchor from a source quote (agents)

`anchorFromSourceQuote(body, quote, revision)`:

- `quote` must contain a non-whitespace character and occur exactly once in the raw body, counting overlapping occurrences. Otherwise the call fails with the count: "The quote is not in IY-42/P1. Quote its Markdown source exactly, as iy_plan_get returns it." or "The quote matches 3 places in IY-42/P1. Quote more of the passage so it matches once."
- The span is the quote's range extended to the whole blocks it touches.
- The stored `quote.text` is the rendered text of the quote's range (masked, collapsed, trimmed) with empty prefix and suffix. It is omitted when the quote is only markup.
- `source` is the source window of the span around the quote's range.

#### Source window

When the span is at most 4,000 characters, `source` is the whole span. Otherwise it is a 4,000-character window centered on the focus (equal margins of `(4,000 − focus length) / 2`), moved inside the span if it would cross an edge. `sourceContext` holds the 32 characters before and after the window, and is set only when `source` occurs more than once in the body.

#### Relocation

`locatePlanAnchor(body, anchor)` runs on every read:

1. **current**: `source` occurs exactly once in the body, counting only occurrences whose surrounding text matches `sourceContext` when it is set. The passage is that occurrence.
2. **moved**: otherwise, the quote matches uniquely ([Quote matching](#quote-matching)). The passage is the matched source text.
3. **outdated**: otherwise. This includes a whole-block anchor whose block changed, and any ambiguous match.

Current means the passage's Markdown is unchanged, not that the plan's revision equals `anchor.revision`. An outdated comment shows its stored `source`, an **Outdated** label and "Written on revision 4".

#### Thread order

`orderPlanCommentThreads(body, comments)` drops deleted comments, groups replies under their top-level comment (oldest first), locates each top-level comment, and sorts threads by the start of their located passage. Outdated and whole-plan comments follow in creation order. The plan page and `iy_plan_get` use this one order.

### Renderer requirement

Selections become anchors only if the rendered plan knows where each block came from. The plan renderer stamps every top-level block element with `data-plan-source-start` and `data-plan-source-end`, as UTF-16 offsets into the exact stored body. Every top-level block is positioned, so text in paragraphs, headings and tables can be anchored too:

| Block | Source offsets | Margin comment (`data-plan-block`) |
|---|---|---|
| Paragraph; ATX and setext heading | yes | |
| Bullet, ordered and task list (the whole list is one block) | yes | |
| Blockquote | yes | |
| Table | yes | |
| Fenced or indented code block | yes | `code` |
| Mermaid code fence, rendered as a diagram | yes | `diagram` |
| Paragraph that holds only an image or video | yes | `image` |
| Math block, HTML block, footnote definition, thematic break | yes | |

Rules:

- Offsets come from the Markdown parser's positions on the original string. Nothing may rewrite the text before parsing; attachment URLs are resolved on the rendered tree.
- Nested blocks need no attributes.
- Plans render with the same GFM dialect the editor's Markdown mode writes ([issues](05-issues.md)).
- A test per block type selects text inside the rendered block and checks that `locatePlanAnchor` reports the resulting anchor as current on the same body.

## Revision history and restore

Issueyard lists every revision from the plan's operation history.

- A revision is an `INIT_PLAN` or a successful `UPDATE_PLAN` that changed the title or body. Failed operations are not revisions; they appear in the [lost-edit banner](#edits-that-lose-after-sync).
- The body at a revision is `INIT_PLAN`'s body, then each content operation's `body`, or its `edits` applied to the previous body.
- The `issue-index` processor (registered with `replayState: "exact"`, so a replay carries each operation's own state) stores each revision's title and body in a `plan_revisions` table, so the UI and `iy_plan_history` don't replay operations ([03](03-domain-model.md#index-tables)).
- The **History** tab lists revisions newest first: number, author ("Claude Code (for Alice)"), time, title if changed, characters added and removed, and "Restored from revision 3" where it applies.
- Opening a revision shows it rendered and read-only, with **Compare with current** (a line diff) and **Restore this version**.
- Restore sends `UPDATE_PLAN {expectedRevision, expectedRevisionId, revisionId, title, body, restoredFromRevision}`, with the current revision and its id as expected and a new `revisionId`, and creates a new revision. Nothing is deleted. Review status doesn't change. An archived plan must be restored before restoring a version.

## Plan page

The plan opens as a full page at the issue's route plus `/plans/<number>` ([design system](12-design-system.md)). A row in the issue's side panel opens a read-only preview with **Open**. The page reads the plan from the local reactor (`useDocumentById`), so agent edits and new comments appear as they sync.

Layout: the document on the left and the comment panel on the right at 1024 px and wider, stacked below otherwise. The panel is resizable (minimum 260 px) and its width is remembered per device, in local storage.

Header:

- Breadcrumb `Project › IY-42 Issue title › P1` followed by the inline-editable plan title. The title is read-only while archived and for guests.
- Byline: "Created by Claude Code (for Alice) · Updated 5 min ago by Bob · Revision 7".
- Review badge (Draft, or green Ready) and the button **Mark Ready** or **Return to Draft**.
- **Edit** / **Done**. Edit replaces the rendered plan with the editor (Tiptap with Write and Markdown modes, as for issue descriptions in [05](05-issues.md)). Done saves and returns to the rendered plan. Comments can't be added while editing.
- Menu: Copy ref (`IY-42/P1`), Copy link, Copy agent prompt (implement or revise), History, Archive or Restore, Delete.
- Archived banner: "This plan is archived. Restore it to edit." with **Restore**.
- The lost-edit banner, when one of the viewer's operations failed.

Document:

- Rendered Markdown with source offsets. Task-list checkboxes are clickable for members; each click is a content edit with the current revision.
- Selecting text shows a floating **Comment** button. It opens the composer in the panel with the quote above it. ⌘/Ctrl+Enter submits, Escape cancels.
- Each code block, diagram and image has a margin button, visible on hover and focus and always on touch screens, labeled "Comment on code block 2".
- Passages of open comments are highlighted with the CSS Custom Highlight API; the focused thread's passage is highlighted more strongly. Clicking a highlight focuses its thread; repeated clicks on overlapping passages cycle through them. Escape clears the focus. Moved passages highlight where they are now; outdated ones aren't highlighted.

Comment panel, with three tabs:

- **Open** (with count): the composer, for a selection or for the whole plan, then open threads in [thread order](#thread-order). Empty state: "No open comments. Select text in the plan to comment on it."
- **Resolved** (with count): resolved threads in the same order.
- **History**: revisions and plan events (created, review status changes, archived, restored, comments resolved), newest first.

A thread card shows the quote, or the source excerpt for a whole-block or quote-less anchor, the **Outdated** label when it applies, the author, time and Markdown body, then the replies and a reply box. Actions: **Resolve**, **Reopen**, **Delete** (a top-level delete removes the replies, after confirmation), and **Delete** on a reply. Clicking a card scrolls the document to its passage. Only a comment's author can delete it; the reducer enforces this. Admins deleting other people's comments is [Later](#later).

## Plans on the issue

The issue page's Plans section ([05](05-issues.md#issue-detail-layout)) comes right after the description and lists plans by number in one card: `P1`, the full title, then Draft or Ready badge, open comment count and last update. Archived plans sit behind "Show archived (2)". Buttons in the heading: **New plan** and **Ask agent to plan**, which copies an agent prompt that asks for a plan of this issue ([05](05-issues.md#copy-actions)). With no plans, members see "No plan yet" with both buttons in a dashed box; guests see no section. Issue cards and rows show `plan_count` and `open_plan_comment_count` from the index.

Creating or editing a plan never changes the issue's `descriptionRevision`, so an agent saving a plan can't interrupt someone's description autosave.

## Attachments

- A plan has no attachments of its own. Files a plan uses are issue attachments (`ADD_ATTACHMENT` on the issue), referenced from the plan body by their `AttachmentRef` in the same Markdown form as issue descriptions ([05](05-issues.md)). The attachment service serves bytes only for a document whose history holds the ref in an `AttachmentRef` field, which the issue does and a plan body string doesn't.
- The plan body renders attachments as descriptions do: `![name](…)` of an image shows the image, and of an HTML page the live embed of [05](05-issues.md#attachments), with its resize handle and viewer. A plan an agent creates with an `.html` file and `attachment-alias://` in its body shows the embed, because the bridge declares `.html` as `text/html` and rewrites the alias to the stored ref.
- In the body editor, `@` offers the issue's attachments and inserts each in the form of [05](05-issues.md#attachments), and a card dragged from the issue's Attachments section drops in the same way.
- Pasting or dropping a file in the plan editor uploads it, adds it to the issue and inserts an embed for images and videos or a link for other files.
- Agents pass `attachments` to `iy_plan_create` and `iy_plan_update`. Images and videos the body doesn't reference are appended as embeds and other files as links; that counts as a content change and needs the current revision.
- The `plan_attachments` index table ([03](03-domain-model.md#index-tables)) records which plans reference each attachment. The issue's file list shows "Used by IY-42/P1". Removing a file used by an active or archived plan is refused with that message. Deleting a plan leaves its files on the issue.

## Activity on the issue

The issue's activity timeline ([05](05-issues.md)) includes plan events. The `activity` index rows for them carry `plan_id`, and each entry links to the plan.

| Event | Source operation | Shown as |
|---|---|---|
| `plan_created` | `INIT_PLAN` | "Claude Code (for Alice) added plan P1 *Title*" |
| `plan_edited` | `UPDATE_PLAN` that changed content | "Alice edited P1". Edits by the same actor to the same plan within 5 minutes show as one entry. |
| `plan_review_status_changed` | `UPDATE_PLAN` with `reviewStatus` | "marked P1 Ready", "returned P1 to Draft" |
| `plan_archived`, `plan_restored` | `UPDATE_PLAN` with `status` | "archived P1", "restored P1" |
| `plan_revision_restored` | `UPDATE_PLAN` with `restoredFromRevision` | "restored P1 to revision 3" |
| `plan_comments_resolved` | `UPDATE_PLAN` with `resolveCommentIds` | "resolved 2 comments on P1" |
| `plan_edit_failed` | `UPDATE_PLAN` that failed after sync; needs [Q6](13-open-questions.md#powerhouse-behavior-to-verify) ([Edits that lose after sync](#edits-that-lose-after-sync)) | "Bob's edit to P1 didn't apply" |
| `plan_deleted` | `UNREGISTER_PLAN` | "deleted plan P1" |

New plan comments and replies add no issue activity; they update the plan's open comment count and create notifications ([11](11-notifications-and-dashboards.md)): a comment on a plan you wrote, a reply in a thread you commented in, a plan marked Ready on an issue you watch.

## Operation inputs and errors

Every plan operation with its input and the errors its reducer declares, in the form of the [operation catalog](03-domain-model.md#operation-catalog). Every input carries `at: DateTime!`; it is left out of the columns. Item ids are named `id`. The sentences and codes for the errors are in `errors.json` ([17](17-engineering-conventions.md#error-catalog)).

| Operation | Input | Errors |
|---|---|---|
| `INIT_PLAN` | `issueId, title (1–500), body (≤100,000), revisionId, actorLabel? (≤80)` | `AlreadyInitialized`, `TitleInvalid`, `BodyTooLong` |
| `UPDATE_PLAN` | `expectedRevision, expectedRevisionId, revisionId?, title? (1–500), body? \| edits? (1–50 of {find, replace}), reviewStatus?, status?, resolveCommentIds? (≤100), restoredFromRevision?, actorLabel? (≤80)` | `InvalidInput`, `PlanArchived`, `StaleRevision`, `EditNotFound {index}`, `EditAmbiguous {index}`, `TitleInvalid`, `BodyTooLong`, `CommentNotFound`, `CommentIsReply` |
| `ADD_PLAN_COMMENT` | `id, body (1–20,000), anchor?: PlanAnchor, parentId?, actorLabel? (≤80)` | `CommentEmpty`, `CommentTooLong`, `AnchorTooLong`, `ReplyCannotAnchor`, `CommentNotFound` (`parentId` names no undeleted comment) |
| `REOPEN_PLAN_COMMENT` | `id` | `CommentNotFound`, `CommentIsReply` |
| `DELETE_PLAN_COMMENT` | `id` | `CommentNotFound`, `NotCommentAuthor` |
| `ASSIGN_PLAN_NUMBER` (bot) | `number` | `NumberAlreadyAssigned` |

A `PlanAnchor` input mirrors the state type: `{quote?: {text, prefix, suffix}, source, sourceContext?: {prefix, suffix}, revision}`, with the sizes in [Model behavior](#model-behavior).

## Permissions

| Action | Owner, admin | Member | Guest | Agent |
|---|---|---|---|---|
| Read plans, comments, history | yes | yes | yes | yes, at any access level |
| Create, edit, archive, restore, change review status, restore a version | yes | yes | no | `issues` access |
| Comment and reply | yes | yes | yes | `issues` access |
| Resolve and reopen | yes | yes | no | `issues` access |
| Delete a comment | own | own | own | no |
| Delete a plan | yes | yes | no | no |

Agents act for a human and never exceed that human's role ([identity](04-identity-and-access.md#agent-identities)).

## Acceptance criteria

Each criterion carries the milestone that delivers it ([README](README.md#build-order)).

1. [M4] Creating a plan shows `IY-42/P·xxxx` at once and `IY-42/P<n>` within a second on the owner. Two plans created on two offline devices get different numbers after sync, and a deleted plan's number is never handed out again.
2. [M4] Changing review status, archiving, commenting or resolving leaves `revision` unchanged. Changing title or body raises it by exactly one.
3. [M4] An `UPDATE_PLAN` that changes content with an old `expectedRevision` fails with `StaleRevision` and changes nothing, including its `resolveCommentIds` and `reviewStatus`.
4. [M4] With a stale revision, Draft → Ready fails, while Ready → Draft, archive, restore and a resolve-only update succeed.
5. [M4] Edits apply in order; a `find` matching zero or two places (overlaps included) fails with the edit's 1-based index and leaves the body unchanged; `body` plus `edits` is refused.
6. [M4] Two devices edit the same revision offline; after sync the edit with the earlier timestamp applies, the other author sees the lost-edit banner, and **Apply mine again** produces a new revision with their text.
7. [M4] An offline chain of three autosaves whose first save lost applies none of the three ([Revision identity](#revision-identity)).
8. [M4] Selecting text in a paragraph, a heading, a list, a table and a code block each creates a comment whose anchor is current; the margin button on a code block, a diagram and an image creates a quote-less anchor.
9. [M4] After an edit that moves a passage, its comment shows as moved and is highlighted in its new place; after an edit that deletes it, the comment shows as outdated with its stored source.
10. [M4] The plan page and `iy_plan_get` list the same threads in the same order, with the same current, moved or outdated state, for every fixture in the ported anchor tests ([10](10-agent-api.md#m4-entry-tasks)).
11. [M4] An agent quote that occurs twice fails with "matches 2 places"; a reply with a quote is refused; a reply to a reply joins the top-level thread.
12. [M4] Resolving keeps the first resolver of an already-resolved comment; reopening an open comment succeeds; deleting a top-level comment hides its replies; `DELETE_PLAN_COMMENT` signed by someone other than the author fails with `NotCommentAuthor`.
13. [M4] The History tab lists every content revision; restoring revision 3 of a revision-7 plan creates revision 8 with revision 3's title and body and leaves the review status unchanged.
14. [M4] Archived plans refuse title and body changes unless the same update restores them, and accept review status changes and comments.
15. [M4] A file referenced by a plan can't be removed from the issue; deleting the plan leaves the file on the issue.
16. [M4] Plan events appear on the issue timeline with the actor shown as a member or as "Agent (for Member)".
17. [M4] `INIT_PLAN` has no input for `revision`, `reviewStatus`, `status`, `updatedBy` or `updatedAt` (D25 removed the import overrides): a new plan starts at revision 1, `DRAFT` and `ACTIVE`, whoever signs it, and the model's input schema rejects those fields.
18. [M4] An `ADD_PLAN_COMMENT` with `actorLabel` stores it as `author.label`, and the thread card shows it as secondary text beside the author.
19. [M8] A guest can comment, reply and delete their own comment on a plan, and can't edit the plan, change its review status, resolve or reopen.
20. [M4] A plan whose body holds `![report.html](attachment://v1:…)` of the issue's HTML attachment renders the embed's sandboxed frame. `iy_plan_create` with a `.html` file and `![report](attachment-alias://report)` stores the file as `text/html` and the body with its ref.

## Later

- Editing plan comments.
- Admins deleting other people's plan comments.
- Full-text search over plan bodies and comments.
- Suggested edits: a comment proposes a replacement the author accepts in one click.
- Comparing any two revisions (v1 compares a revision with the current one).
- Anchoring finer than a block for margin comments (table cells, list items).
- Plan templates.
- Reading a plan aloud.
