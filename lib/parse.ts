export interface UsageEvent {
	timestamp: string;
	agent: string;
	model: string;
	tokens: number;
}

/**
 * Parse a Claude Code project JSONL file. Assistant messages carry
 * `timestamp`, `message.model`, `message.usage`. Entries are deduplicated by
 * `message.id:requestId` (the same rule ccusage applies), so pass a shared
 * `seen` set when parsing multiple files.
 */
export function parseClaudeJsonl(content: string, seen: Set<string> = new Set()): UsageEvent[] {
	const events: UsageEvent[] = [];
	for (const line of content.split("\n")) {
		if (!line.trim()) continue;
		let entry: any;
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		const usage = entry?.message?.usage;
		const model = entry?.message?.model;
		if (!usage || !entry.timestamp || !model || model === "<synthetic>") continue;
		const id = entry.message.id ?? "";
		const requestId = entry.requestId ?? "";
		if (id || requestId) {
			const key = `${id}:${requestId}`;
			if (seen.has(key)) continue;
			seen.add(key);
		}
		const tokens =
			(usage.input_tokens ?? 0) +
			(usage.output_tokens ?? 0) +
			(usage.cache_creation_input_tokens ?? 0) +
			(usage.cache_read_input_tokens ?? 0);
		events.push({ timestamp: entry.timestamp, agent: "claude", model, tokens });
	}
	return events;
}

/**
 * Parse a Codex session rollout JSONL file. `token_count` events carry the
 * per-event delta in `payload.info.last_token_usage`; the active model comes
 * from the most recent `turn_context` entry.
 */
export function parseCodexJsonl(content: string): UsageEvent[] {
	const events: UsageEvent[] = [];
	let model = "codex";
	for (const line of content.split("\n")) {
		if (!line.trim()) continue;
		let entry: any;
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		if (entry?.type === "turn_context" && entry.payload?.model) {
			model = entry.payload.model;
			continue;
		}
		if (entry?.type !== "event_msg" || entry.payload?.type !== "token_count") continue;
		const usage = entry.payload.info?.last_token_usage;
		if (!usage || !entry.timestamp) continue;
		const tokens =
			usage.total_tokens ??
			(usage.input_tokens ?? 0) + (usage.cached_input_tokens ?? 0) + (usage.output_tokens ?? 0);
		if (tokens <= 0) continue;
		events.push({ timestamp: entry.timestamp, agent: "codex", model, tokens });
	}
	return events;
}

export interface HourlyBuckets {
	/** agent -> "weekday-hour" (local time) -> tokens */
	punchcard: Record<string, Record<string, number>>;
	/** "YYYY-MM-DD" (local) -> hour -> agent -> tokens */
	byDayHour: Record<string, Record<number, Record<string, number>>>;
}

/** Bucket usage events into local-time punchcard and per-day-hour maps. */
export function bucketEvents(events: UsageEvent[]): HourlyBuckets {
	const punchcard: HourlyBuckets["punchcard"] = {};
	const byDayHour: HourlyBuckets["byDayHour"] = {};
	for (const ev of events) {
		const d = new Date(ev.timestamp);
		if (Number.isNaN(d.getTime())) continue;
		const hour = d.getHours();
		const pcKey = `${d.getDay()}-${hour}`;
		(punchcard[ev.agent] ??= {})[pcKey] = (punchcard[ev.agent][pcKey] ?? 0) + ev.tokens;
		const dayKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
		const hourMap = (byDayHour[dayKey] ??= {});
		const agentMap = (hourMap[hour] ??= {});
		agentMap[ev.agent] = (agentMap[ev.agent] ?? 0) + ev.tokens;
	}
	return { punchcard, byDayHour };
}
