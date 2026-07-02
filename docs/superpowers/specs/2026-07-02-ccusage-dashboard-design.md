# ccusage-dash — Usage Analytics Dashboard

**Date:** 2026-07-02
**Status:** Implemented.

## Purpose

A simple local web dashboard that visualizes coding-agent usage (Claude, Codex, Gemini, OpenClaw) as reported by `ccusage`, showing cost/token hotspots by month, week, day, and hour, broken down by model and agent.

## Data sources

1. **`bunx ccusage daily --json`** — per-day totals with per-model breakdowns (tokens + cost). Covers all detected agents. This is the source of truth for cost.
2. **Raw session JSONL** (for hour-level granularity, which ccusage does not expose):
   - `~/.claude/projects/**/*.jsonl` — assistant messages with `timestamp`, `message.model`, `message.usage`. Deduplicated by `message.id:requestId` (same rule ccusage uses).
   - `~/.codex/sessions/YYYY/MM/DD/*.jsonl` — `event_msg`/`token_count` events; per-event delta in `payload.info.last_token_usage`.
   - Hourly buckets carry **tokens only** (no cost — pricing lives in ccusage; we don't duplicate it).

## Architecture

- **`server.ts`** — Bun HTTP server, zero npm dependencies.
  - `GET /` and static assets from `public/`.
  - `GET /api/data` → `{ generatedAt, daily, hourly }`. Runs ccusage as a subprocess and parses raw JSONL. In-memory cache, 5-minute TTL; `?refresh=1` forces re-fetch.
- **`public/`** — `index.html`, `app.js`, `style.css`. Vanilla JS, hand-rolled SVG charts (following the dataviz skill). No build step.

## Dashboard views

1. **Stat tiles** — total cost, total tokens, active days, avg cost per active day, peak day, current daily streak.
2. **Daily cost chart** — stacked bars by agent (toggleable to by-model), range selector: 30d / 90d / all.
3. **Calendar heatmap** — GitHub-contributions-style grid of daily cost across the full history (month/day hotspots).
4. **Hour punchcard** — hour-of-day × day-of-week heatmap of tokens from raw JSONL (hour hotspots), filterable by agent.
5. **Model leaderboard** — horizontal cost bars per model with token detail.
6. **Monthly totals** — bar chart per month.

## Error handling

- ccusage subprocess failure → 502 with error message surfaced in UI banner.
- Missing/unreadable JSONL dirs → hourly section renders "no data" note; rest of dashboard unaffected.
- Malformed JSONL lines skipped silently.

## Testing

- Unit-testable pure functions (JSONL parsing, bucketing, aggregation) in `lib/` with `bun test`.
- End-to-end: start server, verify `/api/data` shape, load in browser, visual check.

## Out of scope (YAGNI)

- Persistence/database, auth, hosting, live websocket refresh, per-project breakdowns, cost budgets/alerts.
