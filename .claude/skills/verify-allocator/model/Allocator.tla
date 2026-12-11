----------------------------- MODULE Allocator -----------------------------
(***************************************************************************)
(* Issueyard's issue-number allocator, single owner.                       *)
(*                                                                         *)
(* Spec: docs/specs/02-architecture.md "Allocator protocol".               *)
(* Code: processors/allocator/{service,store,recovery,factory}.ts and the  *)
(* reducers in document-models/issue/v1/modules/{system,core}.ts and       *)
(* document-models/project/v1/modules/system.ts.                           *)
(*                                                                         *)
(* Every action below is one indivisible step of the code: one SQL         *)
(* transaction (or one autocommit statement), one reducer application, or  *)
(* one dispatch (`dispatcher.execute`, which applies the reducer and       *)
(* stores the operation). The comment above each action names the file     *)
(* and the function. SKILL.md has the same list as a table.                *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
  Issues,       \* issue document ids
  Projects,     \* project document ids
  Instances,    \* allocator processor instances (one per drive, one service and one database)
  NoIssue, NoProject,
  MaxNum,       \* exploration bound: no counter goes above MaxNum + 1
  MaxLog,       \* exploration bound: stored operations per issue
  MaxMoves, MaxDeletes, MaxCrashes, MaxRestores, MaxReplays,
  MaxSweeps,    \* exploration bound: how many times the sweep reads the numbers it owes (not counted when PoliteSweep)
  \* Environment.
  QuietLoss,       \* TRUE: the tables are lost only while the allocator owes nothing, and no issue is deleted before the rebuild ends
  PoliteSweep,     \* TRUE: the sweep starts only when every stored operation has been handled (its 60 s grace)
  \* The code's guards. TRUE is the code as written. A mutant sets one to FALSE.
  TakeLooksUpActiveRow,       \* store.ts takeIn: `activeRow` lookup
  ActiveRowIndexIsUnique,     \* migrations.ts: `issue_numbers_active_idx`
  TakeClaimsOperation,        \* store.ts takeNumber: `claimIn`
  DeleteRaisesFloor,          \* store.ts markDeleted: `raiseFloorIn`
  RebuildReadsFormerNumbers,  \* store.ts rebuild / recovery.ts readSnapshot: `formerNumbers`
  RebuildReadsNumberFloor,    \* store.ts rebuild: `raise(project.id, project.numberFloor)`
  AssignChecksProject,        \* issue system.ts assignNumber: `ProjectMismatch`
  MoveKeepsFormerNumber,      \* issue core.ts moveToProject: `formerNumbers.push`
  MoveMarksMovedOut,          \* service.ts onCreateOrMove: `markMovedOut`
  SweepRepeatsNumbers         \* service.ts sweep: `pendingNumbers` loop

VARIABLES
  \* Documents, in the reactor store. A crash and a table loss leave them alone.
  issue,     \* issue[i] = [st, proj, num, former]: IssueState.projectId, .number (0 is null), .formerNumbers
  floorDoc,  \* floorDoc[p] = ProjectState.numberFloor
  log,       \* log[i] = the issue's stored operations, in order
  \* The processor host.
  cur,       \* cur[k][i] = how many of log[i] instance k has handled and acknowledged
  replayTo,  \* operations of log[i] up to replayTo[k][i] reach instance k as a replay, with the latest state
  floorQ,    \* floorQ[k][p] = numberFloor values of project operations not yet delivered to instance k
  \* The allocator's tables (processors/allocator/schema.ts).
  ctr,       \* project_counters: ctr[p] = [next, floor, shown]; a missing row reads as [1, 0, 0]
  rows,      \* issue_numbers: records [p, n, i, st, disp]; disp is `dispatched_at IS NOT NULL`
  claims,    \* allocator_claims: operation ids, here <<issue, index in log>>
  \* In-process work. A crash loses it.
  h,         \* h[k] = the `handle` call instance k is in
  sw,        \* the numbers the sweep read and has not dispatched yet: <<p, n, i>>
  phase,     \* "running", or "lost" and "read" while recovery rebuilds lost tables
  snap,      \* the RecoverySnapshot between readSnapshot and rebuild
  \* Bookkeeping for the properties. The code has none of these.
  carried,   \* <<p, n, i>>: issue i has at some time shown number n in project p
  regiven,   \* <<p, n>>: stored a second time on an issue that had already carried it
  dupSeen,   \* the duplicate-repair branch, which this model leaves out, was reached
  used       \* how many moves, deletions, crashes, table losses, replays and sweeps have happened

docs == <<issue, floorDoc, log>>
tables == <<ctr, rows, claims>>
ghosts == <<carried, regiven, dupSeen>>
vars == <<issue, floorDoc, log, cur, replayTo, floorQ, ctr, rows, claims,
          h, sw, phase, snap, carried, regiven, dupSeen, used>>

Max(a, b) == IF a >= b THEN a ELSE b
MaxOf(S) == CHOOSE x \in S : \A y \in S : y <= x
MinOf(S) == CHOOSE x \in S : \A y \in S : x <= y

Op(t, p, n, sp, sn) == [t |-> t, p |-> p, n |-> n, sp |-> sp, sn |-> sn]
Idle == [pc |-> "idle", i |-> NoIssue, p |-> NoProject, n |-> 0, fl |-> {}]
NewCounter == [next |-> 1, floor |-> 0, shown |-> 0]

Init ==
  /\ issue = [i \in Issues |-> [st |-> "none", proj |-> NoProject, num |-> 0, former |-> {}]]
  /\ floorDoc = [p \in Projects |-> 0]
  /\ log = [i \in Issues |-> <<>>]
  /\ cur = [k \in Instances |-> [i \in Issues |-> 0]]
  /\ replayTo = [k \in Instances |-> [i \in Issues |-> 0]]
  /\ floorQ = [k \in Instances |-> [p \in Projects |-> {}]]
  /\ ctr = [p \in Projects |-> NewCounter]
  /\ rows = {}
  /\ claims = {}
  /\ h = [k \in Instances |-> Idle]
  /\ sw = {}
  /\ phase = "running"
  /\ snap = {}
  /\ carried = {}
  /\ regiven = {}
  /\ dupSeen = FALSE
  /\ used = [moves |-> 0, deletes |-> 0, crashes |-> 0, restores |-> 0, replays |-> 0, sweeps |-> 0]

-----------------------------------------------------------------------------
(* People. Each is one reducer application, stored as one operation.       *)

\* INIT_ISSUE (document-models/issue/v1/modules/core.ts, initIssue).
Create(i, p) ==
  /\ issue[i].st = "none"
  /\ issue' = [issue EXCEPT ![i] = [st |-> "live", proj |-> p, num |-> 0, former |-> {}]]
  /\ log' = [log EXCEPT ![i] = <<Op("INIT", p, 0, p, 0)>>]
  /\ UNCHANGED <<floorDoc, cur, replayTo, floorQ, tables, h, sw, phase, snap, ghosts, used>>

\* MOVE_TO_PROJECT (document-models/issue/v1/modules/core.ts, moveToProject):
\* the number goes to formerNumbers with reason MOVED and is cleared.
Move(i, p) ==
  /\ issue[i].st = "live"
  /\ issue[i].proj # p
  /\ used.moves < MaxMoves
  /\ issue' = [issue EXCEPT ![i] =
       [st |-> "live", proj |-> p, num |-> 0,
        former |-> IF issue[i].num # 0 /\ MoveKeepsFormerNumber
                   THEN issue[i].former \cup {<<issue[i].proj, issue[i].num>>}
                   ELSE issue[i].former]]
  /\ log' = [log EXCEPT ![i] = Append(@, Op("MOVE", p, 0, p, 0))]
  /\ used' = [used EXCEPT !.moves = @ + 1]
  /\ UNCHANGED <<floorDoc, cur, replayTo, floorQ, tables, h, sw, phase, snap, ghosts>>

\* DELETE_DOCUMENT or PURGE_DOCUMENT of an issue (the deleteWorkspaceDocument mutation).
Delete(i) ==
  /\ issue[i].st = "live"
  /\ used.deletes < MaxDeletes
  /\ QuietLoss => phase = "running"
  /\ issue' = [issue EXCEPT ![i].st = "deleted"]
  /\ log' = [log EXCEPT ![i] = Append(@, Op("DEL", issue[i].proj, 0, issue[i].proj, issue[i].num))]
  /\ used' = [used EXCEPT !.deletes = @ + 1]
  /\ UNCHANGED <<floorDoc, cur, replayTo, floorQ, tables, h, sw, phase, snap, ghosts>>

-----------------------------------------------------------------------------
(* The allocator's dispatches. Each is one `dispatcher.execute`: the       *)
(* reducer runs and the operation is stored, with its error if it threw.   *)

\* service.ts dispatchNumber -> issue system.ts assignNumber. A deleted
\* document refuses the write (DocumentDeletedError) and stores nothing.
AssignNumber(i, p, n) ==
  LET d == issue[i] IN
  IF d.st # "live"
  THEN UNCHANGED <<issue, log, carried, regiven>>
  ELSE IF (AssignChecksProject /\ p # d.proj) \/ d.num # 0
  THEN \* ProjectMismatch or NumberAlreadyAssigned: stored with the error, state unchanged.
       /\ log' = [log EXCEPT ![i] = Append(@, Op("NUMERR", p, n, d.proj, d.num))]
       /\ UNCHANGED <<issue, carried, regiven>>
  ELSE /\ issue' = [issue EXCEPT ![i].num = n]
       /\ log' = [log EXCEPT ![i] = Append(@, Op("NUM", p, n, d.proj, n))]
       /\ carried' = carried \cup {<<d.proj, n, i>>}
       /\ regiven' = IF <<d.proj, n, i>> \in carried THEN regiven \cup {<<d.proj, n>>} ELSE regiven

\* service.ts dispatchFloor -> project system.ts raiseNumberFloor.
RaiseNumberFloor(p, f) ==
  LET shown == Max(floorDoc[p], f) IN
  /\ floorDoc' = [floorDoc EXCEPT ![p] = shown]
  /\ floorQ' = [k \in Instances |-> [floorQ[k] EXCEPT ![p] = @ \cup {shown}]]

-----------------------------------------------------------------------------
(* One `handle` call of service.ts, step by step. Instance k handles the   *)
(* next operation of one issue. The host runs one onOperations at a time   *)
(* per instance, and moves the instance's cursor when the call returns.    *)

\* store.ts raiseFloorIn, on a counter row.
FloorAfter(c, n) == Max(c.next - 1, n)
Raised(c, n) == [next |-> Max(c.next, FloorAfter(c, n) + 1), floor |-> FloorAfter(c, n), shown |-> c.shown]

NextOp(k, i) == log[i][cur[k][i] + 1]
\* A live delivery carries the state after the operation. A replay (the
\* catch-up after a restart, a rerun) carries the document's latest state.
Live(k, i) == cur[k][i] + 1 > replayTo[k][i]

\* A replay only: the host reads the document's latest state for the
\* delivery, before any SQL of the call runs. For a deleted document the
\* delivery may carry no state.
Deliver(k, i) ==
  /\ phase = "running"
  /\ h[k].pc = "idle"
  /\ cur[k][i] < Len(log[i])
  /\ ~Live(k, i)
  /\ \E s \in {<<issue[i].proj, issue[i].num>>}
              \cup (IF issue[i].st = "deleted" THEN {<<NoProject, 0>>} ELSE {}) :
       h' = [h EXCEPT ![k] = [pc |-> "got", i |-> i, p |-> s[1], n |-> s[2], fl |-> {}]]
  /\ UNCHANGED <<docs, cur, replayTo, floorQ, tables, sw, phase, snap, ghosts, used>>

\* Instance k is at the first SQL of `handle` for issue i's next operation.
Ready(k, i) ==
  /\ phase = "running"
  /\ cur[k][i] < Len(log[i])
  /\ \/ h[k].pc = "idle" /\ Live(k, i)
     \/ h[k].pc = "got" /\ h[k].i = i

\* <<projectId, number>> of the state that delivery carries.
Seen(k, i) ==
  IF h[k].pc = "got" THEN <<h[k].p, h[k].n>> ELSE <<NextOp(k, i).sp, NextOp(k, i).sn>>

\* onOperations returns and the host moves the instance's cursor.
Finish(k, i) ==
  /\ cur' = [cur EXCEPT ![k][i] = @ + 1]
  /\ h' = [h EXCEPT ![k] = Idle]

Goto(k, i, pc, p, n, fl) ==
  /\ h' = [h EXCEPT ![k] = [pc |-> pc, i |-> i, p |-> p, n |-> n, fl |-> fl]]
  /\ UNCHANGED cur

\* service.ts handle returns before any SQL: onCreateOrMove on `!state?.projectId`
\* or on `state.number !== null` for INIT_ISSUE, onNumber on `!state`.
Ignore(k, i) ==
  /\ Ready(k, i)
  /\ LET s == Seen(k, i)
     IN \/ NextOp(k, i).t = "INIT" /\ (s[1] = NoProject \/ s[2] # 0)
        \/ NextOp(k, i).t \in {"MOVE", "NUMERR"} /\ s[1] = NoProject
  /\ Finish(k, i)
  /\ UNCHANGED <<docs, replayTo, floorQ, tables, sw, phase, snap, ghosts, used>>

\* store.ts markMovedOut, from service.ts onCreateOrMove: one UPDATE.
MoveOut(k, i) ==
  /\ Ready(k, i)
  /\ NextOp(k, i).t = "MOVE"
  /\ LET s == Seen(k, i)
     IN /\ s[1] # NoProject
        /\ rows' = IF MoveMarksMovedOut
                   THEN {IF r.i = i /\ r.p # s[1] /\ r.st = "ACTIVE"
                         THEN [r EXCEPT !.st = "MOVED_OUT"] ELSE r : r \in rows}
                   ELSE rows
        \* `if (state.number !== null) return`
        /\ IF s[2] # 0 THEN Finish(k, i) ELSE Goto(k, i, "take", s[1], 0, {})
  /\ UNCHANGED <<docs, replayTo, floorQ, ctr, claims, sw, phase, snap, ghosts, used>>

\* store.ts takeNumber: one transaction (claimIn, then takeIn).
TakeTx(k, i, p) ==
  LET claim == <<i, cur[k][i] + 1>>
      claimed == IF TakeClaimsOperation THEN claims \cup {claim} ELSE claims
      active == \E r \in rows : r.i = i /\ r.p = p /\ r.st = "ACTIVE"
      n == ctr[p].next
  IN IF TakeClaimsOperation /\ claim \in claims
     THEN \* another delivery answered this trigger
          /\ Finish(k, i)
          /\ UNCHANGED <<ctr, rows, claims>>
     ELSE IF TakeLooksUpActiveRow /\ active
     THEN \* the ACTIVE row is the idempotency key: `fresh: false`, nothing to dispatch
          /\ claims' = claimed
          /\ Finish(k, i)
          /\ UNCHANGED <<ctr, rows>>
     ELSE IF (\E r \in rows : r.p = p /\ r.n = n) \/ (ActiveRowIndexIsUnique /\ active)
     THEN \* a unique constraint refuses the insert: the transaction rolls back, the error is recorded
          /\ Finish(k, i)
          /\ UNCHANGED <<ctr, rows, claims>>
     ELSE /\ claims' = claimed
          /\ ctr' = [ctr EXCEPT ![p] = [next |-> n + 1, floor |-> Max(@.floor, 1), shown |-> @.shown]]
          /\ rows' = rows \cup {[p |-> p, n |-> n, i |-> i, st |-> "ACTIVE", disp |-> FALSE]}
          /\ Goto(k, i, "sendNum", p, n, {})

\* service.ts onCreateOrMove -> takeNumber, for INIT_ISSUE.
TakeOnCreate(k, i) ==
  /\ Ready(k, i)
  /\ NextOp(k, i).t = "INIT"
  /\ Seen(k, i)[1] # NoProject
  /\ Seen(k, i)[2] = 0
  /\ TakeTx(k, i, Seen(k, i)[1])
  /\ UNCHANGED <<docs, replayTo, floorQ, sw, phase, snap, ghosts, used>>

\* service.ts onCreateOrMove -> takeNumber, for MOVE_TO_PROJECT, after markMovedOut.
TakeOnMove(k) ==
  /\ h[k].pc = "take"
  /\ TakeTx(k, h[k].i, h[k].p)
  /\ UNCHANGED <<docs, replayTo, floorQ, sw, phase, snap, ghosts, used>>

\* service.ts dispatchNumber, after the commit: ASSIGN_NUMBER {number, projectId}.
\* The project's first number is followed by RAISE_NUMBER_FLOOR {1}.
SendNum(k) ==
  /\ h[k].pc = "sendNum"
  /\ AssignNumber(h[k].i, h[k].p, h[k].n)
  /\ IF h[k].n = 1
     THEN Goto(k, h[k].i, "sendFloors", h[k].p, h[k].n, {<<h[k].p, 1>>})
     ELSE Finish(k, h[k].i)
  /\ UNCHANGED <<floorDoc, replayTo, floorQ, tables, sw, phase, snap, dupSeen, used>>

\* service.ts dispatchFloor: RAISE_NUMBER_FLOOR, one dispatch per project.
SendFloors(k) ==
  /\ h[k].pc = "sendFloors"
  /\ \E f \in h[k].fl :
       /\ RaiseNumberFloor(f[1], f[2])
       /\ IF h[k].fl = {f}
          THEN Finish(k, h[k].i)
          ELSE Goto(k, h[k].i, "sendFloors", h[k].p, h[k].n, h[k].fl \ {f})
  /\ UNCHANGED <<issue, log, replayTo, tables, sw, phase, snap, ghosts, used>>

\* store.ts recordStoredNumber, first statement: the UPDATE that confirms
\* this allocator's own dispatch. It commits by itself. Reached from
\* service.ts onNumber for a stored ASSIGN_NUMBER, and for a refused one
\* when the state shows the same project and number.
Record1(k, i) ==
  /\ Ready(k, i)
  /\ LET e == NextOp(k, i)
         hit == \E r \in rows : r.p = e.p /\ r.n = e.n /\ r.i = i /\ ~r.disp
     IN /\ e.t = "NUM" \/ (e.t = "NUMERR" /\ Seen(k, i) = <<e.p, e.n>>)
        /\ rows' = IF hit
                   THEN {IF r.p = e.p /\ r.n = e.n THEN [r EXCEPT !.disp = TRUE] ELSE r : r \in rows}
                   ELSE rows
        /\ IF hit THEN Finish(k, i) ELSE Goto(k, i, "record2", e.p, e.n, {})
  /\ UNCHANGED <<docs, replayTo, floorQ, ctr, claims, sw, phase, snap, ghosts, used>>

\* store.ts recordStoredNumber, the transaction: raise the counter above the
\* number, then confirm or insert the issue's row. A row for (project,
\* number) that names another issue starts the duplicate repair, which this
\* model does not follow: it sets dupSeen, and NoDuplicateToRepair says the
\* branch is never reached with one owner.
Record2(k) ==
  /\ h[k].pc = "record2"
  /\ LET i == h[k].i
         p == h[k].p
         n == h[k].n
         taken == \E r \in rows : r.p = p /\ r.n = n
         mine == \E r \in rows : r.p = p /\ r.n = n /\ r.i = i
     IN /\ ctr' = [ctr EXCEPT ![p].next = Max(@, n + 1)]
        /\ rows' = IF mine
                   THEN {IF r.p = p /\ r.n = n THEN [r EXCEPT !.disp = TRUE] ELSE r : r \in rows}
                   ELSE IF taken THEN rows
                   ELSE {IF r.i = i /\ r.p = p /\ r.st = "ACTIVE"
                         THEN [r EXCEPT !.st = "MOVED_OUT", !.disp = TRUE] ELSE r : r \in rows}
                        \cup {[p |-> p, n |-> n, i |-> i, st |-> "ACTIVE", disp |-> TRUE]}
        /\ dupSeen' = (dupSeen \/ (taken /\ ~mine))
        /\ Finish(k, i)
  /\ UNCHANGED <<docs, replayTo, floorQ, claims, sw, phase, snap, carried, regiven, used>>

\* store.ts markSuperseded, from service.ts onNumber for a refused dispatch
\* whose number the state does not show: one UPDATE, keyed by (project,
\* number) and `dispatched_at IS NULL`. A ProjectMismatch goes on to raiseFloorFor.
Supersede(k, i) ==
  /\ Ready(k, i)
  /\ LET e == NextOp(k, i)
         s == Seen(k, i)
     IN /\ e.t = "NUMERR"
        /\ s[1] # NoProject
        /\ s # <<e.p, e.n>>
        /\ rows' = {IF r.p = e.p /\ r.n = e.n /\ ~r.disp
                    THEN [r EXCEPT !.st = "DELETED", !.disp = TRUE] ELSE r : r \in rows}
        /\ IF s[1] # e.p THEN Goto(k, i, "raiseFloor", e.p, e.n, {}) ELSE Finish(k, i)
  /\ UNCHANGED <<docs, replayTo, floorQ, ctr, claims, sw, phase, snap, ghosts, used>>

\* store.ts raiseFloorFor: one transaction, after a ProjectMismatch.
RaiseFloor(k) ==
  /\ h[k].pc = "raiseFloor"
  /\ LET i == h[k].i
         p == h[k].p
         n == h[k].n
     IN IF ctr[p].floor >= n
        THEN /\ Finish(k, i)
             /\ UNCHANGED ctr
        ELSE /\ ctr' = [ctr EXCEPT ![p] = Raised(@, n)]
             /\ Goto(k, i, "sendFloors", p, n, {<<p, FloorAfter(ctr[p], n)>>})
  /\ UNCHANGED <<docs, replayTo, floorQ, rows, claims, sw, phase, snap, ghosts, used>>

\* store.ts markDeleted, from service.ts handle for DELETE_DOCUMENT and
\* PURGE_DOCUMENT: one transaction (claimIn, every row of the issue to
\* DELETED, raiseFloorIn for each project).
MarkDeleted(k, i) ==
  /\ Ready(k, i)
  /\ NextOp(k, i).t = "DEL"
  /\ LET claim == <<i, cur[k][i] + 1>>
         mine(p) == {r \in rows : r.i = i /\ r.p = p}
         high(p) == MaxOf({r.n : r \in mine(p)})
         owed == {p \in Projects : DeleteRaisesFloor /\ mine(p) # {} /\ ctr[p].floor < high(p)}
     IN IF claim \in claims
        THEN /\ Finish(k, i)
             /\ UNCHANGED <<ctr, rows, claims>>
        ELSE /\ claims' = claims \cup {claim}
             /\ rows' = {IF r.i = i THEN [r EXCEPT !.st = "DELETED"] ELSE r : r \in rows}
             /\ ctr' = [p \in Projects |-> IF p \in owed THEN Raised(ctr[p], high(p)) ELSE ctr[p]]
             /\ IF owed = {}
                THEN Finish(k, i)
                ELSE Goto(k, i, "sendFloors", NoProject, 0,
                          {<<p, FloorAfter(ctr[p], high(p))>> : p \in owed})
  /\ UNCHANGED <<docs, replayTo, floorQ, sw, phase, snap, ghosts, used>>

\* A project operation reaches service.ts handle: store.ts observeFloor,
\* one transaction.
ObserveFloor(k, p) ==
  /\ phase = "running"
  /\ h[k].pc = "idle"
  /\ floorQ[k][p] # {}
  /\ LET v == MinOf(floorQ[k][p])
     IN /\ ctr' = [ctr EXCEPT ![p] = [next |-> Max(@.next, v + 1),
                                      floor |-> Max(@.floor, v),
                                      shown |-> Max(@.shown, v)]]
        /\ floorQ' = [floorQ EXCEPT ![k][p] = @ \ {v}]
  /\ UNCHANGED <<docs, cur, replayTo, rows, claims, h, sw, phase, snap, ghosts, used>>

-----------------------------------------------------------------------------
(* service.ts sweep: the 60-second timer, and Retry on a project's banner. *)

PendingNumbers == {<<r.p, r.n, r.i>> : r \in {q \in rows : q.st = "ACTIVE" /\ ~q.disp}}

\* Every stored operation has been handled and nothing is mid-call.
Settled ==
  /\ \A k \in Instances : h[k].pc = "idle"
  /\ \A k \in Instances, i \in Issues : cur[k][i] = Len(log[i])
  /\ \A k \in Instances, p \in Projects : floorQ[k][p] = {}

\* store.ts pendingNumbers: one SELECT. The dispatches that follow use this
\* list, however old it has become.
SweepRead ==
  /\ phase = "running"
  /\ sw = {}
  /\ SweepRepeatsNumbers
  /\ PoliteSweep => Settled
  /\ PoliteSweep \/ used.sweeps < MaxSweeps
  /\ PendingNumbers # {}
  /\ sw' = PendingNumbers
  /\ used' = [used EXCEPT !.sweeps = IF PoliteSweep THEN @ ELSE @ + 1]
  /\ UNCHANGED <<docs, cur, replayTo, floorQ, tables, h, phase, snap, ghosts>>

\* service.ts sweep -> dispatchNumber, for one row of the list.
SweepSendNumber ==
  /\ \E x \in sw :
       /\ AssignNumber(x[3], x[1], x[2])
       /\ sw' = sw \ {x}
  /\ UNCHANGED <<floorDoc, cur, replayTo, floorQ, tables, h, phase, snap, dupSeen, used>>

\* store.ts pendingFloors and service.ts dispatchFloor, for one project:
\* RAISE_NUMBER_FLOOR {floor} while the document is not known to show it.
\* The SELECT and the dispatch are one step here: the reducer keeps the
\* larger floor, so an old value changes nothing.
SweepFloor(p) ==
  /\ phase = "running"
  /\ PoliteSweep => Settled
  /\ ctr[p].floor > ctr[p].shown
  /\ RaiseNumberFloor(p, ctr[p].floor)
  /\ UNCHANGED <<issue, log, cur, replayTo, tables, h, sw, phase, snap, ghosts, used>>

-----------------------------------------------------------------------------
(* Faults.                                                                 *)

Caught == [k \in Instances |-> [i \in Issues |-> Len(log[i])]]

\* The process stops and starts again. Work in memory is gone; the tables,
\* the documents and the cursors stay. What was stored and not acknowledged
\* arrives as a catch-up, with the latest state. One call that had finished
\* may not have had its cursor saved, and its operation arrives again.
\* factory.ts runs recoverIfLost at start, and tablesLost says no.
Crash ==
  /\ phase = "running"
  /\ used.crashes < MaxCrashes
  /\ \/ UNCHANGED cur
     \/ \E k \in Instances, i \in Issues :
          /\ cur[k][i] > 0
          /\ h[k].pc = "idle"
          /\ cur' = [cur EXCEPT ![k][i] = @ - 1]
  /\ h' = [k \in Instances |-> Idle]
  /\ sw' = {}
  /\ replayTo' = Caught
  /\ used' = [used EXCEPT !.crashes = @ + 1]
  /\ UNCHANGED <<docs, floorQ, tables, phase, snap, ghosts>>

\* The allocator owes nothing: no call in progress, every operation handled,
\* no number and no floor waiting for its dispatch.
Quiet ==
  /\ Settled
  /\ sw = {}
  /\ PendingNumbers = {}
  /\ \A p \in Projects : ctr[p].floor <= ctr[p].shown

\* The allocator's tables are lost (a restore of the read-model store),
\* with the process down. The documents and the host's cursors stay.
LoseTables ==
  /\ phase = "running"
  /\ used.restores < MaxRestores
  /\ QuietLoss => Quiet
  /\ ctr' = [p \in Projects |-> NewCounter]
  /\ rows' = {}
  /\ claims' = {}
  /\ h' = [k \in Instances |-> Idle]
  /\ sw' = {}
  /\ replayTo' = Caught
  /\ phase' = "lost"
  /\ used' = [used EXCEPT !.restores = @ + 1]
  /\ UNCHANGED <<docs, cur, floorQ, snap, ghosts>>

\* recovery.ts readSnapshot, at start (factory.ts allocatorFactoryBuilder ->
\* recoverIfLost): the documents of the owned workspaces. Deleted issues are
\* not among them, and `issue_keys` rows of deleted issues are taken as lost too.
RecoverRead ==
  /\ phase = "lost"
  /\ snap' = {[iss |-> issue, fl |-> floorDoc]}
  /\ phase' = "read"
  /\ UNCHANGED <<docs, cur, replayTo, floorQ, tables, h, sw, ghosts, used>>

\* store.ts rebuild: one transaction. Counters from numberFloor, numbers and
\* former numbers; an ACTIVE row per number, a MOVED_OUT row per former number.
RecoverRebuild ==
  /\ phase = "read"
  /\ \E s \in snap :
       LET live == {i \in Issues : s.iss[i].st = "live"}
           holders(p, n) == {i \in live : s.iss[i].proj = p /\ s.iss[i].num = n}
           formers(p, n) == {i \in live : <<p, n>> \in s.iss[i].former}
           known(p) == {IF RebuildReadsNumberFloor THEN s.fl[p] ELSE 0}
                       \cup {s.iss[i].num : i \in {j \in live : s.iss[j].proj = p}}
                       \cup (IF RebuildReadsFormerNumbers
                             THEN {f[2] : f \in {g \in UNION {s.iss[i].former : i \in live} : g[1] = p}}
                             ELSE {})
           floorOf(p) == IF RebuildReadsNumberFloor THEN s.fl[p] ELSE 0
           numbers == 1..(MaxNum + 1)
       IN /\ ctr' = [p \in Projects |-> [next |-> MaxOf(known(p)) + 1, floor |-> floorOf(p), shown |-> floorOf(p)]]
          /\ rows' = {[p |-> x[1], n |-> x[2], i |-> CHOOSE i \in holders(x[1], x[2]) : TRUE,
                       st |-> "ACTIVE", disp |-> TRUE]
                        : x \in {y \in Projects \X numbers : holders(y[1], y[2]) # {}}}
                     \cup
                     (IF RebuildReadsFormerNumbers
                      THEN {[p |-> x[1], n |-> x[2], i |-> CHOOSE i \in formers(x[1], x[2]) : TRUE,
                             st |-> "MOVED_OUT", disp |-> TRUE]
                             : x \in {y \in Projects \X numbers :
                                        holders(y[1], y[2]) = {} /\ formers(y[1], y[2]) # {}}}
                      ELSE {})
          /\ dupSeen' = (dupSeen \/ \E p \in Projects, n \in numbers : Cardinality(holders(p, n)) > 1)
  /\ snap' = {}
  /\ phase' = "running"
  /\ UNCHANGED <<docs, cur, replayTo, floorQ, claims, h, sw, carried, regiven, used>>

\* The host drops the cursors and delivers every operation again, with the
\* latest state (a code change under Vetra, a rerun). The tables stay.
Replay ==
  /\ phase = "running"
  /\ used.replays < MaxReplays
  /\ cur' = [k \in Instances |-> [i \in Issues |-> 0]]
  /\ replayTo' = Caught
  /\ floorQ' = [k \in Instances |-> [p \in Projects |-> IF floorDoc[p] > 0 THEN {floorDoc[p]} ELSE {}]]
  /\ h' = [k \in Instances |-> Idle]
  /\ sw' = {}
  /\ used' = [used EXCEPT !.replays = @ + 1]
  /\ UNCHANGED <<docs, tables, phase, snap, ghosts>>

-----------------------------------------------------------------------------

People ==
  \/ \E i \in Issues, p \in Projects : Create(i, p)
  \/ \E i \in Issues, p \in Projects : Move(i, p)
  \/ \E i \in Issues : Delete(i)

System ==
  \/ \E k \in Instances, i \in Issues : Deliver(k, i)
  \/ \E k \in Instances, i \in Issues : Ignore(k, i)
  \/ \E k \in Instances, i \in Issues : MoveOut(k, i)
  \/ \E k \in Instances, i \in Issues : TakeOnCreate(k, i)
  \/ \E k \in Instances : TakeOnMove(k)
  \/ \E k \in Instances : SendNum(k)
  \/ \E k \in Instances : SendFloors(k)
  \/ \E k \in Instances, i \in Issues : Record1(k, i)
  \/ \E k \in Instances : Record2(k)
  \/ \E k \in Instances, i \in Issues : Supersede(k, i)
  \/ \E k \in Instances : RaiseFloor(k)
  \/ \E k \in Instances, i \in Issues : MarkDeleted(k, i)
  \/ \E k \in Instances, p \in Projects : ObserveFloor(k, p)
  \/ SweepRead
  \/ SweepSendNumber
  \/ \E p \in Projects : SweepFloor(p)
  \/ RecoverRead
  \/ RecoverRebuild

Faults == Crash \/ LoseTables \/ Replay

Next == People \/ System \/ Faults

Spec == Init /\ [][Next]_vars
\* The allocator keeps working: no step of it stays possible forever untaken.
FairSpec == Spec /\ WF_vars(System)

\* What TLC explores. The promises below are checked on every state it reaches.
Bounded ==
  /\ \A i \in Issues : Len(log[i]) <= MaxLog
  /\ \A p \in Projects : ctr[p].next <= MaxNum + 1

Symmetric == Permutations(Issues) \cup Permutations(Projects)

-----------------------------------------------------------------------------
(* The promises.                                                           *)

\* Two issues of a project never show the same number at once.
NoTwoIssuesShareANumber ==
  \A i, j \in Issues :
    (i # j /\ issue[i].st = "live" /\ issue[j].st = "live"
       /\ issue[i].num # 0 /\ issue[i].proj = issue[j].proj)
    => issue[i].num # issue[j].num

\* A number an issue ever showed in a project, deleted issues included, is
\* never given to another issue.
NumberNeverGivenToAnotherIssue ==
  \A a, b \in carried : (a[1] = b[1] /\ a[2] = b[2]) => a[3] = b[3]

\* An issue that leaves a project and comes back gets a number it has not
\* shown there before.
ReturningIssueGetsANewNumber == regiven = {}

\* With one owner nothing ever needs the duplicate repair (RENUMBER), which
\* this model leaves out.
NoDuplicateToRepair == ~dupSeen

\* The constraints 02 "Tables" lists for issue_numbers: unique (project_id,
\* number), and at most one ACTIVE row per (issue_id, project_id).
TableConstraints ==
  /\ \A a, b \in rows : (a.p = b.p /\ a.n = b.n) => a = b
  /\ \A a, b \in rows : (a.i = b.i /\ a.p = b.p /\ a.st = "ACTIVE" /\ b.st = "ACTIVE") => a = b

\* Every created, undeleted issue ends up with a number in its project.
Numbered == \A i \in Issues : issue[i].st = "live" => issue[i].num # 0
EveryIssueGetsItsNumber == <>[]Numbered

=============================================================================
