# Deep Work Tasks

A task manager for one person, built around focused cycles. It keeps the parts of Todoist that get used
daily and adds a picked daily plan, time on each task, and a weekly record of what was worked on.

## Run it on your computer

Needs Node 22.19 or later.

```sh
git clone https://github.com/zaryab2000/deep_work_tasks
cd deep_work_tasks
npm install
npm run local
```

- Open `http://localhost:8787` and paste the app key the terminal prints.
- Keys are generated on first run into `.dev.vars`, which git ignores.
- Local data lives in `.wrangler/`. Delete that folder for a fresh server database, then clear the
  site data in the browser too.

### Try it on an iPhone over Wi-Fi

```sh
npm run local -- --lan
```

- Open the `On your Wi-Fi` address in Safari on the same network.
- This is plain `http`, so offline mode does not work there. It does once deployed.
- Use it on a network you trust: the key travels unencrypted.

## What is in it

- **Today** is a plan you pick, sized in cycles, with dated tasks listed separately.
- **Projects** as list or board, sections, sub-tasks to five levels, drag to reorder.
- **Upcoming, Filters and labels, Search** (`Ctrl K`), recurring dates, deadlines, priorities.
  Filters accept names such as `#AI R&D`; quote a search that contains operators: `search: "a & b"`.
- **Time zone**: Settings has one zone for the app, the server and Claude. It is recorded from your first
  signed-in device. Before that the server uses UTC, so sign in once before using a shortcut or Claude.
- **Link titles**: to stop links that point at private addresses, the server first looks the host name up
  with Cloudflare DNS over HTTPS. If that lookup is unreachable, the task keeps the bare address.
- **Log**: deep-work hours and finished tasks against weekly targets.
- **Someday** and a **weekly sweep** for old tasks.
- **Capture**: right-click through Deep Cycle, a bookmarklet, or an iOS Shortcut.
- **Claude connector** at `/mcp`: read, add, edit, complete and plan tasks. No delete.
- **Offline first**: changes are stored on the device and synced later.

## Quick Add

```
Write intro tomorrow at 9am #Writing /Drafts @longform p1 {28 dec} ~3
```

| Type | Means |
| --- | --- |
| `today`, `fri`, `next week`, `in 3 days`, `28 dec`, `28/12` | date (day/month) |
| `every day`, `every mon, thu`, `every! 2 weeks` | repeat (`every!` counts from completion) |
| `{28 dec}` | deadline |
| `#Project`, `/Section` | where it goes |
| `@label`, `p1` to `p4` | label, priority |
| `~3` | size in cycles |

Paste several lines to add an outline; indented lines become sub-tasks. Press `?` for keyboard shortcuts.

## Focus timer (Deep Cycle)

The timer and site blocking come from the
[Deep Cycle](https://github.com/zaryab2000/deep_work_timer) Chrome extension, version 3 or later.

1. Install or update the extension.
2. In its settings, under **Deep Work Tasks**, enter the app's address and save.
3. Reload the app. **Focus** buttons now start a cycle.

Cycles are copied into the app while a Deep Work Tasks tab is open.

## Limits of v1

- No timer on iPhone: cycles run in desktop Chrome.
- No push reminders, calendar view, table layout, multi-select or collaboration.
- Completing a task completes its sub-tasks; reopening it does not reopen them.
- Turning off **Counts as done** on a section reopens the tasks in it.
- When two devices change the same field, the later change wins.

## Development

```sh
npm run test:unit                 # parsing, dates, merge, filters
npx playwright install chromium   # once
npm test                          # unit tests, build, end-to-end
```

| Folder | Holds |
| --- | --- |
| `src/` | React app |
| `shared/` | rules used by both app and server |
| `worker/` | Cloudflare Worker: sign-in, sync, capture, connector |
| `migrations/` | database schema |

Putting it online: [DEPLOY.md](DEPLOY.md).
