---
status: accepted
---

# Manage production work, venue coordination and crew schedules in StageHarbour 360°

**15 December 2026** · Baseline [`2ec8bf2`](https://github.com/thiesmoeller/stageharbour/commit/2ec8bf2ac30659897b2f02db54c4255661aab4e5)

## Context

A touring group builds a set once, negotiates with each venue and staffs each
performance. A volunteer who can help on Saturday needs to know where to go,
what to bring and whether the work can start. The production manager needs to
know which missing delivery or unanswered question threatens the next rehearsal.

Today the [production checklist](../../src/shared/productionPlanning.ts) records
an artistic or construction task as a label and a completion flag. The
[team calendar](../../src/shared/schedule.ts) tracks dates, absences and regional
holidays. It groups multiple performances of a booking on the same day. The
browser demo keeps planning changes in the tab, while the private planning
service stores tasks alongside budgets. Neither arrangement gives the whole
crew a durable, shared account of the work.

## Decision

Add a **production management module to the existing planner**. Give each piece
of work one owner, one scope and one record. The production overview, task board,
timeline, personal task list and calendar use those same records. Keep private
finance in its existing service.

### Put work where it happens

| Scope | Owns | Example |
| --- | --- | --- |
| Workspace | People, skills, availability, workshops, reusable venues, contacts and templates | The venue's technical contact |
| Production | Work shared across the tour, milestones, design references and decisions | Build and paint two door walls |
| Booking (*Gastspiel*) | One engagement between a production and a venue, with one or more performances | Agree access, arrange transport and confirm local crew |
| Performance (*Vorstellung*) | One showing with its own start time, crew calls and running order | Confirm the evening front-of-house team |

A task belongs to exactly one production, booking or performance. Derive its
parent production through that relationship. A second booking reuses the set.
Create a separate booking task only for work specific to that stop, such as a
venue adaptation. Preserve independently editable designs under
[ADR 0001](0001-explicit-venue-adaptations.md).

### Distinguish the job from the time reserved for it

- **Task (*Aufgabe*)** records the intended result, department, accountable
  person, contributors, estimated effort, planned start, due date, prerequisites,
  notes, drawings, photos and completion criteria. Allow unassigned drafts.
  Flag missing owners and deadlines when planning the next work period.
- **Milestone (*Meilenstein*)** records a target date and the tasks or decisions
  required to reach it. Reject circular dependencies. Show the specific open
  prerequisites even if most other tasks are complete.
- **Work session** reserves a time and place for one or more tasks. A task may
  span several sessions. Record required skills and headcount, invitations,
  confirmations and declines. An available person counts towards staffing only
  after confirmation. A session ending does not complete its tasks.
- **Task state** is open, in progress, waiting, done or cancelled. Waiting
  requires a reason and a next review date. Derive overdue work, unmet
  prerequisites and staffing shortfalls from the records. Cancelling a
  prerequisite calls for review before dependent work can proceed.

Support timed and all-day entries in the calendar editor. Use the workspace
time zone, initially Europe/Berlin for existing schedules, and preserve the
exclusive end date of all-day spans. Check assigned people, workshop and vehicle
conflicts across productions. Regional holidays are warnings. Provide a separate
decision to confirm a proposed date or staffing change.

### Plan construction backwards from the first rehearsal that needs the set

Start with the earliest use of each element. Reserve time for a trial assembly
and corrections. Identify what the group can reuse, adapt, borrow, buy or build.
Link tasks to the relevant Bühnenbild, Bauteil or physical stock item and to the
issued drawing revision when available. If a newer drawing appears, flag the
affected work for review and retain the revision the crew used.

For example, a set needed on **18 February 2027** might have this plan.

| Target | Work | Ready when |
| --- | --- | --- |
| 9 Jan | Check stock and order missing hardware | Design agreed and existing parts checked |
| 16 and 23 Jan | Workshop sessions (*Bautage*) for two door walls | Drawings issued, hardware received, workshop and helpers confirmed |
| 30 Jan | Paint and finish | Both walls accepted for finishing |
| 6 Feb | Trial assembly (*Probeaufbau*) | Elements ready and assembly space reserved |
| 13 Feb | Resolve issues found at trial assembly | Corrections assigned and crew confirmed |
| 18 Feb | Dress rehearsal | Required elements accepted and delivered |

Keep workshop construction, trial assembly, venue load-in and dismantling
distinct. A *Bautag* shows the jobs, drawings, material status and confirmed
people for that shift. For four required helpers and three confirmations,
show one vacancy. If hardware is late, identify the affected tasks and suggest
other ready work for the same session.

Procurement follows a requirement through request, order, receipt and return
where applicable. Record quantities, supplier, expected delivery and responsible
person. Update Bestand through its existing stock workflow on receipt. An order
alone cannot satisfy a material requirement.

### Track venue conversations through to a decision

Store reusable contacts by role at the Spielstätte. Keep dates, agreements,
correspondence summaries and follow-ups on the particular booking. Allow an
enquiry before a measured venue or stage layout exists. Link the venue later
without losing the conversation history.

Track three questions independently.

| Question | What the booking records |
| --- | --- |
| Do we have the date? | Enquiry, option with expiry, confirmation, decline or cancellation |
| Can we perform there? | Technical contact, stage and access checks, equipment, local staffing, parking, load-in and load-out times, unresolved questions and confirmation |
| Have we finished the engagement? | Performances delivered, returns completed, settlement follow-up and lessons for the next visit |

Log each call, email or meeting with date, participants, outcome and any
decision. An unanswered question creates a linked task with an internal owner
and follow-up date. For example, “Can the truck unload at 14:00?” remains
open after sending the email. Record the reply, update the agreed access time
and flag any affected crew calls. Keep the booking confirmed while technical
questions are open. Make unresolved items visible at the weekly production meeting.

### Reuse plans and make changes explicit

Create separate templates for productions, bookings and performances. Each
template contains tasks, dependencies, suggested roles and date offsets from
named milestones. Examples include performance rights before rehearsals, venue
technical coordination six weeks before load-in and equipment returns the day
after the last performance. Groups can change these defaults.

Preview generated work before applying it. Retain the originating template
item and scope so a retry cannot duplicate tasks. When an anchor date changes,
show the proposed shifts, new conflicts and affected owners. Preserve completed
work, manually fixed dates and confirmed external commitments. Require explicit
approval for changes. A cancelled stop prompts review of its commitments,
including rental cancellations and returns, while shared construction remains
in place.

### Give each person a useful view

- **Production overview** shows the next milestone, overdue work, missing
  decisions, unanswered venue questions and uncovered shifts by department.
  Use the weekly meeting to record decisions and assign follow-ups.
- **Aufgaben** offers a list, a board by state and a timeline with dependencies.
  Include artistic preparation, rehearsal planning, costumes, props, construction,
  publicity, ticketing, transport and administration as filterable departments.
- **Meine Aufgaben** shows a member's next actions, invitations, reminders
  and confirmed calls across productions. A mobile crew view shows the day's
  itinerary, assigned jobs and current documents.
- **Termine** shows work sessions, rehearsals, travel, load-in, performances
  and strike. Offer a deadline overlay. Give each performance a stable calendar
  identity even when a day contains both a matinée and an evening show.

## Persistence, access and transition

Follow [ADR 0002](0002-typescript-postgresql-backend.md). Store workspace-scoped
relationships in PostgreSQL with Drizzle, shared TypeScript rules and validated
Fastify contracts. Use stable IDs and revision checks per editable record.
Save related changes atomically, such as a venue decision and its follow-up.
Reject stale edits and cross-workspace references. Two people updating different
tasks must be able to save independently of each other and of stage editing leases.

The planner owns operational bookings, performances, tasks and sessions.
Keep manual calendar entries, absences and imported holidays in the existing
schedule. Derive calendar and feed entries for managed work from their owners.
Editing a projected entry opens its source. Use stable source IDs for calendar
UIDs so moving a performance updates the same appointment.

Map a calendar person to a workspace account explicitly. Support volunteers
without logins and let a coordinator record their replies. Extend the existing
[capabilities](../../src/shared/permissions.ts) so administrators and editors
manage the plan. Keep viewers read-only. Allow members with an explicit
participation grant to answer their own invitations and update their assigned
work without granting access to edit stage layouts. Grant access to venue
contact details, correspondence and private notes separately to designated
coordinators. Check each action on the server and exclude those details from
calendar feeds and reminders.

Respect the [finance boundary](../security/finance-threat-model.md). The team can see that a
settlement needs attention. Estimated and actual task costs, negotiated terms,
budgets, receipts and journal entries stay private. Link by stable IDs across separately
authenticated views. Do not copy private plans or their free text into shared
workspaces. Provide an explicit, reviewed transfer of selected operational
fields for existing private plans. Retire the duplicate checklist editor once
the shared task workflow is available.

For the [browser demo](0008-browser-local-adapter.md), use the same domain rules
through the local transport. Persist operational records in IndexedDB and
versioned workspace files. Upgrade existing files without losing calendar data
or creating duplicate sample bookings. Keep fictional financial inputs in memory.
The demo sends no messages and performs no hosted synchronisation.

## Delivery order and acceptance

| Phase | Deliver | Demonstrate before moving on |
| --- | --- | --- |
| 1. Shared work | Operational bookings and performances, tasks, owners, dates, dependencies, venue contacts and follow-ups | A coordinator logs a call. Another editor can find the follow-up after reload. A stale edit cannot overwrite a reply. A crew viewer sees no private correspondence or financial data. |
| 2. Scheduling | Milestones, templates, timeline, Bautage, helper confirmations, personal tasks and in-app reminders | Move a performance and preview the impact. A fixed truck reservation stays put. Running the template twice creates no duplicates. A short-staffed build day remains flagged. |
| 3. Production operations | Procurement, stock and drawing links, meeting decisions, publicity, transport, performance calls and close-out | Run one production through two venues and two shows on one day. Build the common set once, track each venue separately, staff both shows and complete returns and a retrospective. |
| 4. Suggestions | Rank feasible dates and alternative assignments using availability, effort and resources | Explain why a date is suggested or blocked. No assignment, date or outgoing communication changes without confirmation. |

Cover dependency and date rules with unit tests, permissions and concurrent
writes with integration tests, and the touring scenario with hosted and
browser-local journeys including backup and restore.

## Alternatives and consequences

- **Extend the financial planning document.** Reuses the existing checklist,
  but ties crew work to treasury access and makes unrelated edits compete
  for one document revision.
- **Use calendar events for every task.** Simple for dated appointments, but
  cannot represent an unanswered enquiry, an unscheduled job or several
  workshop sessions contributing to one result without duplication.
- **Require an external project management tool.** Offers mature boards and
  timelines, but splits ownership of venue commitments, stock and crew dates
  between systems.

The chosen approach adds records, permissions and migration work. In return,
the team can trace a missed delivery through construction to the rehearsal it
affects, or a venue reply through to the people whose arrival time must change.
Mailbox synchronisation, automatic purchasing and autonomous scheduling are
outside this decision.
