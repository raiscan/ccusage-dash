# ccusage-dash

A local web dashboard for [`ccusage`](https://github.com/ryoppippi/ccusage) — visualizes your coding-agent usage (Claude Code, Codex, Gemini, OpenClaw, and anything else ccusage detects) with cost and token hotspots by month, week, day, and hour.

![dashboard](docs/screenshot.png)

*Screenshot shows synthetic demo data.*

## Prerequisites

- **[Bun](https://bun.sh)** ≥ 1.2 — runs the server and fetches `ccusage` on demand (no separate install needed)
- **Local usage data** from at least one supported agent CLI, e.g.:
  - Claude Code — `~/.claude/projects/`
  - Codex CLI — `~/.codex/sessions/`
  - Gemini CLI, OpenClaw, and [others ccusage supports](https://github.com/ryoppippi/ccusage)

If `bunx ccusage daily` prints a table for you, this dashboard will work.

## Run

```sh
git clone https://github.com/raiscan/ccusage-dash
cd ccusage-dash
bun run dev
# → http://localhost:4666
```

There is no install or build step — the server is plain Bun, the frontend is vanilla JS + hand-rolled SVG.

The **first page load takes ~10–25 seconds** while `ccusage` runs and your session logs are parsed; after that, responses are served from a 5-minute in-memory cache. The **Refresh** button in the header forces a full re-read.

To use a different port:

```sh
PORT=5000 bun run dev
```

## Using the dashboard

- **Filter row** — date range presets (30 / 90 days / all time) and per-agent chips. Filters scope every chart, tile, and table below them.
- **Stat tiles** — total cost, total tokens, active days, average per active day, peak day, current streak of consecutive active days.
- **Daily cost by agent** — stacked bars over the selected range; hover any day for the per-agent breakdown.
- **Daily hotspots** — GitHub-style calendar heatmap of daily cost.
- **Hourly rhythm** — hour-of-day × weekday token heatmap, built from raw Claude/Codex session logs (ccusage itself only goes down to 5-hour billing blocks). Local time.
- **Cost by model** — leaderboard colored by agent, long tail folded into "Other".
- **Monthly cost by agent** — stacked bars with totals.

Every chart has a **"View as table"** twin for exact values, and light/dark mode follow your OS preference.

## How it works

- `server.ts` — Bun HTTP server. `GET /api/data` shells out to `bunx ccusage daily --json` (the source of truth for cost) and parses `~/.claude/projects/**/*.jsonl` + `~/.codex/sessions/**/*.jsonl` for hour-level token buckets.
- `lib/parse.ts` — pure JSONL parsing/bucketing functions.
- `public/` — static frontend, no framework, no build step.

## Privacy

Everything runs and stays on your machine: your usage data is read from local log files, served only on `localhost`, and never uploaded anywhere.

## Development

```sh
bun test
```

## License

See [LICENSE](LICENSE).
