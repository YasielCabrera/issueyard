# Planning

This spec covers cycles (time-boxed periods of work inside one project) and initiatives (workspace-level goals that group tickets from one or more projects). The ticket timeline and calendar layouts are in [views and navigation](06-views-and-navigation.md); this spec only says how cycles and initiatives appear in views. Names follow [the domain model](03-domain-model.md).

## Decisions

| # | Decision | Why |
|---|---|---|
| P1 | A cycle's state (upcoming, active, completed) is derived from its dates, `completedAt` and the current date. It is never stored. | Same as It's a Plan. A stored state would need a timer to flip it. |
| P2 | Cycle boundaries use UTC dates. | Reducers, the index subgraph and every Connect must agree on which cycle is active. A workspace time zone is Later. |
| P3 | Transferring unfinished tickets is a client bulk edit: one `SET_CYCLE` per ticket, signed by the person who asked. | See [Transfer unfinished tickets](#transfer-unfinished-tickets). |
| P4 | Deleting a cycle or an initiative leaves cleanup to the automation processor, which clears the reference on each ticket. | Same pattern as deleting a status: the change happens in another document and tickets must follow even when no client is open. |
| P5 | Cycle membership history is kept in a new index table, `ticket_cycles`. | `Ticket.cycleId` holds only the current cycle. Burn-up scope and carry-over need the past. |
| P6 | Initiatives are workspace-level and may link several projects. It's a Plan scopes them to one project; we don't. | Feature inventory. |
| P7 | Initiative progress and health are computed by the index subgraph at query time, for the viewer. | Health changes with the clock, with no operation to trigger re-indexing. Counts must exclude tickets the viewer can't read. |

## Cycles

A cycle belongs to one project and lives in `Project.cycles`. A ticket is in at most one cycle at a time (`Ticket.cycleId`). Cycles are available when `Project.features.cycles` is on.

### Fields

| Field | Type | Rules |
|---|---|---|
| `id` | OID | From the client |
| `name` | String | 1–80 characters, not unique |
| `goal` | String | Optional plain text, up to 500 characters |
| `startDate` | Date | First day, inclusive |
| `endDate` | Date | Last day, inclusive. `endDate ≥ startDate`. |
| `completedAt` | DateTime | Set when the cycle is finished before `endDate`. Never cleared. |

### Derived state

With `today` as the current UTC date:

| State | Condition |
|---|---|
| completed | `completedAt` is set, or `today > endDate` |
| upcoming | not completed and `today < startDate` |
| active | otherwise |

A cycle **occupies** the days from `startDate` to its **occupied end**: the day before the UTC date of `completedAt` when it was finished early, else `endDate`. Two cycles of one project may not occupy the same day. So at most one cycle per project is active, and "the current cycle" is never ambiguous. A cycle finished early shares its finish day with whatever starts that day.

Length shows in weeks when the span (`endDate − startDate + 1` days) is a multiple of 7 ("2 weeks"), else in days ("10 days").

### Operations

All on the project document. Members, admins and owners may run them; they are not project configuration operations. Reducers take `today` from the UTC date of the action's `at`.

| Operation | Input | Rules | Errors |
|---|---|---|---|
| `ADD_CYCLE` | `id, name, goal?, startDate, endDate, at` | Valid range, no overlap. Past dates are allowed. | `InvalidCycleRange`, `CycleOverlap` |
| `UPDATE_CYCLE` | `id, name?, goal?, startDate?, endDate?, at` | Name and goal are always editable. Dates follow the table below. No overlap. | `CycleNotFound`, `CycleDatesLocked`, `InvalidCycleRange`, `CycleOverlap` |
| `FINISH_CYCLE` | `id, at` | The cycle must be active. Sets `completedAt = at`. Final: there is no reopen. | `CycleNotFound`, `CycleNotActive` |
| `START_NEXT_CYCLE` | `id, nextId, at` | `id` must be active and `nextId` must be the project's earliest upcoming cycle. Sets `completedAt = at` on `id` and `startDate = today` on `nextId`. `nextId.endDate` doesn't change, so that cycle runs longer. | `CycleNotActive`, `NotNextCycle` |
| `DELETE_CYCLE` | `id` | Any state | `CycleNotFound` |

Date edits by state:

| State | Start date | End date |
|---|---|---|
| upcoming | Moves freely | Moves freely |
| active | Locked | Any date `≥ today`. To end it now, use Finish. |
| completed | Locked | Locked |

If two people add or move cycles offline and the merged result overlaps, the later operation fails and is listed in "changes that didn't apply" ([architecture](02-architecture.md#concurrency)).

After `DELETE_CYCLE`, automation dispatches `SET_CYCLE {cycleId: null}` to every ticket the index lists in that cycle. Until that lands, the index and the UI treat a `cycleId` that matches no cycle as "No cycle".

### Create and edit

The **New cycle** dialog has Name, Goal, Starts, Length (1, 2, 3 or 4 weeks, or Custom) and Ends. Choosing a length sets Ends to Starts + 7·n − 1. Editing Ends switches Length to Custom. Defaults let a cycle be created without typing:

| Field | Default |
|---|---|
| Name | The last cycle's name with its trailing number plus one ("Sprint 12" → "Sprint 13", "Q3 W4" → "Q3 W5"). If it has no trailing number, or there are no cycles: "Cycle n", where n is the number of cycles plus one. |
| Starts | The day after the last cycle's occupied end, if that end is today or later. Otherwise the next Monday after today. |
| Length | 2 weeks |

Edit uses the same dialog. Locked date fields are disabled with a hint ("A running cycle keeps its start date").

### Finish early and start next

"Unfinished" means status category `BACKLOG`, `UNSTARTED` or `STARTED`, and not archived. Completed and canceled tickets stay in their cycle so it keeps a record of what it delivered. Archived unfinished tickets are left alone.

| Action | Offered when | Result |
|---|---|---|
| Finish cycle | Active | Confirm dialog, then `FINISH_CYCLE`. If unfinished tickets remain, the Transfer dialog opens next. |
| Start next cycle today | Active, and an upcoming cycle exists | Confirm dialog names the next cycle and its new range. `START_NEXT_CYCLE`, then the client moves unfinished tickets into the next cycle without asking again. |
| Transfer N tickets | Active or completed cycle with unfinished tickets | Transfer dialog |
| Delete cycle | Always | Confirm dialog says how many tickets will have no cycle. |

### Transfer unfinished tickets

The Transfer dialog offers the project's active and upcoming cycles (the earliest upcoming one is preselected) and "No cycle". On confirm, the client:

1. Asks the index subgraph for the ids of the cycle's unfinished tickets (`unfinishedTicketIds`).
2. Dispatches `SET_CYCLE {cycleId: target, at}` to each of those ticket documents through the browser reactor, signed by the user.
3. Shows progress, then "Moved 12 tickets to Sprint 13". Tickets whose operation failed are listed with the error.

Why the client dispatches, not the automation processor:

- **Attribution.** Each ticket's activity reads "Alice moved TL-42 to Sprint 13", the same as a manual change. An automation write would show the bot.
- **One mechanism.** Transfer is a bulk edit of `cycleId` over a selection the index computes. Bulk edit in board and table already works this way ([views](06-views-and-navigation.md)), so there is no new job type.
- **Atomicity is impossible either way.** With one document per ticket, no dispatcher can move 30 tickets atomically. Each `SET_CYCLE` stands alone, so a partial transfer is a valid state: the cycle keeps offering "Transfer N tickets" for what is left, and running it again moves only the rest.
- **The trigger is a person.** Deleting a status or a cycle changes the project document, and tickets must follow even if no client is open; that stays with automation (P4). A transfer only happens while someone is looking at it.

Agents don't transfer cycles in v1: the MCP server has no cycle or initiative management tools. An agent can set one ticket's cycle with `tl_ticket_create` or `tl_ticket_update` ([agent API](10-agent-api-and-vetra-code.md#tickets)).

Limits: the selection comes from the index, so in a shared workspace Transfer needs a connection; offline it is disabled with a tooltip. A ticket added to the old cycle by someone who was offline during the transfer stays there and appears in the remaining count.

### Carry-over history

`Ticket.cycleId` holds only the current cycle, and the activity log can't answer "how often was this carried over" cheaply. So the `ticket-index` processor keeps `ticket_cycles` ([03](03-domain-model.md#index-tables)), like It's a Plan's `issue_cycle`:

| Column | Meaning |
|---|---|
| `ticket_id`, `cycle_id` | The stretch's ticket and cycle |
| `entered_at` | `at` of the operation that put the ticket in the cycle (`INIT_TICKET` or `SET_CYCLE`) |
| `left_at` | `at` of the operation that took it out (`SET_CYCLE`, `MOVE_TO_PROJECT`, document deletion). Null while it is in. |

Every stretch is kept, including a ticket planned in and taken out again. Uses:

| Use | Rule |
|---|---|
| Burn-up scope on day D | Tickets with a stretch that covers the end of D (UTC) |
| Added after start | Stretches that began after the cycle's start date |
| Removed | Stretches that ended before the cycle's occupied end while the ticket was unfinished |
| Carried over in | Tickets whose previous stretch was in an earlier cycle of the project and lasted until that cycle ended, with the ticket unfinished |
| Ticket's cycle list | Ticket detail shows "Cycles: Sprint 11 → Sprint 12 → Sprint 13" and a "Carried over 2×" pill. Stretches that ended before their cycle ended are left out (the ticket was planned out, not carried over), and a cycle appears once. |

### Cycles list

A project page with two layouts, **Table** and **Timeline**, as tabs. The last one used is remembered per project in `user_preferences` (`cycles.layout`). Routes are in the [design system](12-design-system.md).

Table:

- Groups in order: Active, Upcoming, Completed. Active and Upcoming list every cycle, oldest first. Completed is an archive, newest first, paged 20 at a time, with its total count in the group header.
- Columns: Name (goal on hover), Dates ("Nov 30 – Dec 13"), Length, Tickets, Progress (bar and %).
- A row opens the cycle detail. The row menu has Edit, Transfer N tickets, Finish, Start next, Delete, each shown only when allowed.
- The header has **New cycle**.

Timeline:

- Rows for active and upcoming cycles and the last 3 completed ones, on a day axis with a today marker, grouped as in the table.
- Each bar shows the name, range and `completed / (total − canceled)`, filled to the progress share.
- Drag an upcoming bar to move it, or its edges to resize it. An active bar's end edge can be dragged. Completed bars are fixed. A drop that would overlap snaps back with a toast. Each drag ends in one `UPDATE_CYCLE`.

Empty state: "No cycles yet" with New cycle. With `features.cycles` off, the page explains that cycles are off and links admins to project settings.

### Cycle detail

The header shows the name, a state badge, the range and length, then "6 days left" (active) or "Finished early on Dec 9" (when `completedAt` is set), and progress: "62% · 18 of 29 tickets", plus "34 of 55 pts" when estimates are on. The goal sits under the title in muted text. The actions menu matches the list row.

Progress is `completed / (total − canceled)`, rounded, and 0 when the denominator is 0. `total` counts the cycle's tickets except archived unfinished ones. Every place that shows cycle progress uses this figure.

Tabs:

- **Tickets**: the project work view ([views](06-views-and-navigation.md)) with a locked filter `cycle = this cycle`, Board and Table layouts, grouped by status by default. Tickets created here get this cycle.
- **Progress**:
  - Burn-up chart: the dashboard `burnup` widget with the cycle as its source ([dashboards](11-notifications-and-dashboards.md#widget-catalog)). It draws scope, started and completed per day from start to end, a dashed projection from today to the projected completion date with a range band, and a line at the end date. A caption compares the two: "Projected Dec 11, on pace" or "Projected Dec 18, 5 days after the cycle ends".
  - Measure toggle Count / Points. Points is offered only with estimates on. Unestimated tickets count 0 and the chart says how many there are.
  - Scope numbers: Scope, Started, Completed, Canceled, Added after start, Removed, Carried over in, and for completed cycles Left unfinished.
  - By assignee: one row per assignee and one for Unassigned, with total, completed and points. A ticket with two assignees counts in both rows.

Burn-up values for day D, taken at the end of D in UTC: **scope** is the tickets in the cycle (`ticket_cycles`) whose status category at that moment (`status_history`) isn't `CANCELED`; **started** is those in `STARTED` or `COMPLETED`; **completed** is those in `COMPLETED`. An archived unfinished ticket leaves the scope from the day it was archived. Points use each ticket's current estimate, because estimate history isn't tracked.

### Cycles on tickets and in views

| Place | Behavior |
|---|---|
| Ticket property "Cycle" | The picker lists the project's active and upcoming cycles. A completed cycle shows as the current value but isn't offered. Hidden when `features.cycles` is off. |
| New ticket dialog | A Cycle pill, prefilled when the ticket is created from a cycle detail or a view filtered to one cycle |
| Filters | Cycle `is` / `is not` with values: a specific cycle, **Active**, **Upcoming**, **No cycle**. Active and Upcoming resolve per ticket's project at query time, so they work in workspace-wide views. The filter UI is in [views](06-views-and-navigation.md). |
| Grouping, columns, card property | Group by Cycle: active, then upcoming, then completed newest first, then No cycle |
| Move to another project | `MOVE_TO_PROJECT` clears `cycleId`, because cycles belong to the source project ([03](03-domain-model.md#ticket-ticket-landiaticket)) |
| Sub-tickets | Setting a parent's cycle doesn't change its children |
| GitHub | Cycles don't sync. Milestone sync is Later. |

### Index queries

The `cycles` index table mirrors `Project.cycles`. The index subgraph adds:

| Query | Returns |
|---|---|
| `cycles(projectId, group: PLANNED \| COMPLETED, first, after)` | Cycles with derived state and progress (`total`, `completed`, `canceled`, `started`, the same in points) |
| `cycle(id)` | One cycle with progress and the scope numbers above |
| `unfinishedTicketIds(cycleId)` | Ticket ids for a transfer |
| `burnup(scope, source, measure, days, forecastWeeks)` with `source: {cycleId}` | The dashboard widget's query, defined in [dashboards](11-notifications-and-dashboards.md#widget-catalog) |

## Initiatives

An initiative is a goal with a time frame that groups tickets, possibly from several projects. Each is one `ticket-landia/initiative` document in the workspace drive. A ticket belongs to at most one initiative (`Ticket.initiativeId`).

### Fields

| Field | Type | Rules |
|---|---|---|
| `title` | String | 1–200 characters |
| `description` | String | Markdown, up to 100,000 characters, edited with the ticket editor |
| `descriptionRevision` | Int | Bumps on each description change; conflict detection uses `descriptionRevisionId`, as for tickets ([03](03-domain-model.md#initiative-ticket-landiainitiative)) |
| `status` | `InitiativeStatus` | `PROPOSED`, `PLANNED` (default), `ACTIVE`, `COMPLETED`, `CANCELED`. Only people change it. |
| `ownerAddress` | EthereumAddress | A member. Optional. |
| `priority` | `Priority` | Default `NONE` |
| `startDate`, `targetDate` | Date | Optional. `targetDate ≥ startDate` when both are set. |
| `projectIds` | [PHID] | Linked projects. May be empty. |
| `updates` | [InitiativeUpdate] | Status updates |
| `createdAt`, `createdBy` | | From `INIT_INITIATIVE` |

### Operations

| Operation | Input | Notes |
|---|---|---|
| `INIT_INITIATIVE` | `title, description?, revisionId, status?, ownerAddress?, priority?, startDate?, targetDate?, projectIds?, at` | `revisionId` is made by the client and becomes `descriptionRevisionId` |
| `SET_INITIATIVE_TITLE` | `title` | |
| `SET_INITIATIVE_DESCRIPTION` | `description, expectedRevisionId, revisionId` | `revisionId` is made by the client. Throws `StaleRevision`; the editor shows Reload / Keep mine |
| `SET_INITIATIVE_STATUS` | `status` | |
| `SET_INITIATIVE_OWNER` | `ownerAddress` or null | |
| `SET_INITIATIVE_PRIORITY` | `priority` | |
| `SET_INITIATIVE_DATES` | `startDate?, targetDate?` | `InvalidDateRange` |
| `ADD_INITIATIVE_PROJECT`, `REMOVE_INITIATIVE_PROJECT` | `projectId` | No-op when already in or out |
| `ADD_INITIATIVE_UPDATE` | `id, body, at` | Author copied from the signer |
| `EDIT_INITIATIVE_UPDATE` | `id, body, at` | Author only (`NotAuthor`). Sets `editedAt`. |
| `DELETE_INITIATIVE_UPDATE` | `id` | Author only |

Deleting an initiative deletes its document. Automation then dispatches `SET_INITIATIVE {initiativeId: null}` to its tickets (P4).

### Tickets and projects

- Members set a ticket's initiative from the ticket property, the New ticket dialog, bulk edit or the context menu.
- The picker lists initiatives that link the ticket's project first, then "Other initiatives". Picking one of the others also dispatches `ADD_INITIATIVE_PROJECT` for the ticket's project and shows a toast.
- Progress counts every ticket whose `initiativeId` is the initiative, whatever its project.
- Removing a project from an initiative doesn't unlink its tickets. The confirm dialog says how many tickets stay linked and offers "Also unlink N tickets", a client bulk `SET_INITIATIVE {initiativeId: null}`.
- Completed and canceled initiatives aren't offered in pickers; they stay as the current value.
- Filters: Initiative `is` / `is not` with values: an initiative, No initiative, and by status Active, Planned, Proposed ([views](06-views-and-navigation.md)). Group by Initiative exists in board and table.

### Progress and health

The index subgraph computes both whenever it returns an initiative, over the tickets the viewer can read:

- `total`: tickets with this `initiativeId`, except archived tickets that are neither completed nor canceled.
- `completed`, `canceled`: of those, by status category.
- Progress: `completed / (total − canceled)`, rounded, 0 when the denominator is 0.

Health ports It's a Plan's formula:

1. `active = total − canceled`. If `active ≤ 0`, there is no health.
2. `progress = completed / active`. If `progress = 1`, health is **On track**.
3. If there is no `targetDate`, there is no health.
4. If the target date has passed (UTC), health is **Off track**.
5. `start` is `startDate`, else the UTC date of `createdAt`. `elapsed` is the share of time from 00:00 UTC on `start` to 24:00 UTC on `targetDate` that has passed, clamped to 0..1; 1 when that span is zero or negative.
6. `gap = progress − elapsed`. `gap ≥ −0.10` is **On track**, `gap ≥ −0.25` is **At risk**, else **Off track**.

Health shows only for Proposed, Planned and Active initiatives. "No health" is a grey badge whose tooltip gives the reason (no target date, or no open work). Clicking a health badge opens a popover with the inputs: "62% done · 70% of time elapsed · 8 points behind".

Two viewers can see different progress for the same initiative when one of them can't read a linked restricted project. That is intended: counts must not reveal restricted tickets.

### Initiatives list

A workspace-level page with status tabs **All, Proposed, Planned, Active, Completed**, each with a count. Canceled initiatives appear only under All. Tabs can be reordered by drag; the order is saved in `user_preferences` (`initiatives.tabOrder`). The page opens on the last tab used, else the first non-empty one of Active, Planned, Proposed, All. Inside a project, the Initiatives item opens this page filtered to that project.

| Column | Content |
|---|---|
| Name | Title and a favorite star |
| Priority | Priority icon |
| Owner | Avatar and name |
| Projects | Project chips, up to 3 then "+n". Projects the viewer can't read are omitted. |
| Target | Target date; red when passed and not completed |
| Progress | Bar and % |
| Health | On track, At risk, Off track, or No health |

Clicking a column header sorts by it. The default order is priority, then target date. The list pages 50 at a time from the index. **New initiative** opens a dialog with title, description, status, priority, owner, dates and projects; projects default to the current project when the list is filtered to one.

### Initiative detail

The header has the title (edited inline) and pills for status, priority, owner, start → target, projects, health and the star. Its menu has Copy link and Delete. Tabs:

- **Overview**: the description editor, the latest status update with a **Post update** composer, and earlier updates newest first. Each update shows author, time, "edited" when `editedAt` is set, and the Markdown body. Authors can edit and delete their own. The initiative's change history comes from its document's operation history, as for tickets ([tickets](05-tickets.md)).
- **Progress**: a bar of ticket counts by status category; one row per linked project with counts and %; a timeline meter showing elapsed time against completed share, with the health result; the burn-up chart with the initiative as its source and a line at the target date; and the 20 latest activity rows from linked tickets (status changes and comments, from the `activity` index table).
- **Tickets**: the workspace work view ([views](06-views-and-navigation.md)) with a locked filter `initiative = this`, grouped by project by default, in any layout. Tickets created here get the initiative and default to its first linked project.

### Favorites

Starring an initiative adds `{kind: "initiative", id}` to the viewer's `favorites` list in `user_preferences`. Favorites appear in the sidebar ([design system](12-design-system.md)) in the order of that list, which saved views and dashboards share.

## Project feature toggles

Admins change these with `SET_FEATURES` in project settings. Turning a feature off hides it and keeps the data; turning it back on restores everything.

| Toggle | Default | When off |
|---|---|---|
| `features.cycles` | Off | The project hides the Cycles page, the Cycle property, filter, grouping and column. Cycles and `cycleId` values stay. |
| `features.initiatives` | On | The project's tickets hide the Initiative property, and the project isn't offered when linking projects to initiatives. Existing links still count toward progress. |
| `features.estimates` | Off | Estimates are hidden, and charts that cover this project use Count instead of Points. |

The workspace Initiatives page is shown while at least one unarchived project has `features.initiatives` on.

## Access

| Role | Cycles | Initiatives |
|---|---|---|
| Owner, admin, member | Create, edit, finish, start next, transfer, delete | Create, edit, post updates, link projects, delete |
| Guest | Read | Read |
| Agent | Read; set a ticket's cycle through the MCP server. No cycle management or transfer in v1. | Set a ticket's initiative through the MCP server. No initiative management in v1. |

A restricted project's cycles live in its project document, so they sync only through the restricted drive. An initiative document sits in the workspace drive and can hold a restricted project's PHID in `projectIds`; viewers without access see neither the project nor its tickets in names, chips or counts.

## Acceptance criteria

1. Creating a cycle with default values gives the next number in the name, starts the day after the previous cycle (or next Monday) and lasts 2 weeks.
2. Adding or moving a cycle so that it shares a day with another cycle of the project fails with `CycleOverlap`, including after an offline merge.
3. A cycle whose start date is today shows as Active in the list, the detail, the ticket picker and the Active filter, in every Connect and in the index, with no operation sent that day.
4. An active cycle's start date can't change; its end date can't be set before today. A completed cycle's dates can't change, but its name and goal can.
5. Finish cycle sets `completedAt`, moves the cycle to Completed, and opens the Transfer dialog when unfinished tickets remain.
6. Start next cycle today finishes the active cycle, sets the next upcoming cycle's start to today without changing its end, and moves every unfinished, unarchived ticket to it. Completed and canceled tickets stay.
7. Each transferred ticket's activity shows the user, not the bot. Interrupting a transfer and running it again moves only the remaining tickets.
8. Deleting a cycle clears `cycleId` on its tickets within one automation run; until then they show "No cycle".
9. A ticket carried over twice shows "Carried over 2×" and the three cycles in order; a ticket planned into a cycle and taken out before it ended doesn't list that cycle.
10. The cycle burn-up's scope line on a past day equals the number of non-canceled tickets in the cycle at the end of that day, including tickets later moved out.
11. Health matches the formula for these cases: no target date → none; all done → On track; target passed with work left → Off track; 50% done at 55% elapsed → On track; 50% at 70% → At risk; 50% at 80% → Off track.
12. A viewer without access to a restricted project linked to an initiative sees progress and health computed without that project's tickets, and no trace of the project.
13. Linking a ticket to an initiative that doesn't list the ticket's project adds the project to the initiative.
14. Two people editing an initiative description at once get the Reload / Keep mine banner, not a silent overwrite.
15. Turning `features.cycles` off and on again restores every cycle and every ticket's cycle.
16. Moving a ticket to another project clears its cycle and keeps its initiative.

## Later

- Automatic transfer of unfinished tickets when a cycle ends (automation daily timer).
- Auto-created cycles on a cadence, with cooldown weeks.
- A workspace overview of active cycles across projects.
- Workspace time zone for cycle boundaries.
- Estimate history, so points burn-up uses the estimate a ticket had on each day.
- Initiative labels, attachments and linked docs.
- Manual health on status updates, and notifications for new updates to the owner and to people who starred the initiative.
- Automatic initiative status changes (for example Active when the first ticket starts).
- Milestones, and GitHub milestone sync.
- Cycle reports (export, velocity across cycles).
