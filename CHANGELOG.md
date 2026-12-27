# Changelog

## 1.1.0 — 2026-12-27

Fixes from the production readiness review. No database migration.

Sync and server
- A device with a wrong clock no longer loses edits. The server moves its stamps into server time, returns its own copy of anything it changed, and the device stamps later edits by server time. Impossible stamps already stored can be overwritten.
- Items the server cannot store are reported instead of dropped silently, stay on the device, and are sent again once edited. Field types are checked.
- Request bodies are read with a hard size limit. Large upload queues are split.
- Link titles: every hop is looked up over DNS-over-HTTPS and refused unless all its addresses are public. Looked-up host names go to Cloudflare DNS.
- `null` or non-object bodies return 400. `/mcp/` works like `/mcp`. A correct sign-in clears earlier failed tries. Captured text no longer creates labels or picks projects.

App and connector
- Escape cancels an edit without closing the task. Tab stays inside the open dialog or menu, and focus returns afterwards. Property buttons have names.
- Filters handle names and search words containing `& | ( ) !`; quote a search to include them.
- Dragging a section heading in list view reorders sections.
- Adding an open task under a finished one reopens it.
- The day planner offers up to 20 cycles. Repeating tasks count cycles per occurrence.
- Archived projects are hidden everywhere, sub-projects included.
- One time zone, chosen in Settings, decides "today" for the app, server and Claude.
- Length limits on text; an overlong pasted title keeps its full text in the description.
- Backup restore leaves out fields of the wrong type. A broken repeat rule can no longer freeze the app.
- Smaller fixes: past-date buttons and notices include deadlines, tasks planned together keep their order, weekly goals can be 0, CSV export guards more formulas, finished tasks have no Focus action.

## 1.0.0 — 2026-12-27

First version.

- Tasks, projects, sections, sub-tasks, labels, priorities, dates, repeats, deadlines, comments.
- Today as a picked plan sized in cycles; Upcoming, filters, search, Log, Someday, weekly sweep.
- List and board layouts, drag to reorder, sections that count as done, project templates.
- Offline-first storage with sync through a Cloudflare Worker and D1.
- Quick capture, Claude connector, link to the Deep Cycle extension (3.0.0).
- Backup, restore and per-project CSV export.
