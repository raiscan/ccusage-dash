import { describe, expect, test } from "bun:test";
import { bucketEvents, parseClaudeJsonl, parseCodexJsonl } from "./parse";

describe("parseClaudeJsonl", () => {
	test("extracts usage events from assistant messages", () => {
		const lines = [
			JSON.stringify({ type: "user", timestamp: "2026-06-01T10:00:00Z" }),
			JSON.stringify({
				type: "assistant",
				timestamp: "2026-06-01T10:05:30.123Z",
				requestId: "req_1",
				message: {
					id: "msg_1",
					model: "claude-opus-4-8",
					usage: {
						input_tokens: 100,
						output_tokens: 50,
						cache_creation_input_tokens: 10,
						cache_read_input_tokens: 1000,
					},
				},
			}),
		].join("\n");
		const events = parseClaudeJsonl(lines);
		expect(events).toEqual([
			{
				timestamp: "2026-06-01T10:05:30.123Z",
				agent: "claude",
				model: "claude-opus-4-8",
				tokens: 1160,
			},
		]);
	});

	test("dedupes by message id + request id", () => {
		const entry = {
			type: "assistant",
			timestamp: "2026-06-01T10:05:30Z",
			requestId: "req_1",
			message: {
				id: "msg_1",
				model: "claude-opus-4-8",
				usage: { input_tokens: 100, output_tokens: 50 },
			},
		};
		const seen = new Set<string>();
		const events = [
			...parseClaudeJsonl(JSON.stringify(entry), seen),
			...parseClaudeJsonl(JSON.stringify(entry), seen),
		];
		expect(events).toHaveLength(1);
	});

	test("skips malformed lines and synthetic models", () => {
		const lines = [
			"not json at all {{{",
			JSON.stringify({
				type: "assistant",
				timestamp: "2026-06-01T10:05:30Z",
				message: { id: "m", model: "<synthetic>", usage: { input_tokens: 1, output_tokens: 1 } },
			}),
		].join("\n");
		expect(parseClaudeJsonl(lines)).toEqual([]);
	});
});

describe("parseCodexJsonl", () => {
	test("extracts per-event deltas from token_count events", () => {
		const lines = [
			JSON.stringify({
				timestamp: "2026-07-02T12:16:30.207Z",
				type: "event_msg",
				payload: {
					type: "token_count",
					info: {
						last_token_usage: {
							input_tokens: 25685,
							cached_input_tokens: 4992,
							output_tokens: 495,
							total_tokens: 26180,
						},
					},
				},
			}),
			JSON.stringify({ timestamp: "x", type: "event_msg", payload: { type: "agent_message" } }),
		].join("\n");
		const events = parseCodexJsonl(lines);
		expect(events).toEqual([
			{
				timestamp: "2026-07-02T12:16:30.207Z",
				agent: "codex",
				model: "codex",
				tokens: 26180,
			},
		]);
	});

	test("picks up model from turn_context", () => {
		const lines = [
			JSON.stringify({
				timestamp: "2026-07-02T12:00:00Z",
				type: "turn_context",
				payload: { model: "gpt-5.1-codex-max" },
			}),
			JSON.stringify({
				timestamp: "2026-07-02T12:16:30Z",
				type: "event_msg",
				payload: {
					type: "token_count",
					info: { last_token_usage: { total_tokens: 10 } },
				},
			}),
		].join("\n");
		expect(parseCodexJsonl(lines)[0].model).toBe("gpt-5.1-codex-max");
	});

	test("skips events with null info", () => {
		const lines = JSON.stringify({
			timestamp: "2026-07-02T12:16:30Z",
			type: "event_msg",
			payload: { type: "token_count", info: null },
		});
		expect(parseCodexJsonl(lines)).toEqual([]);
	});
});

describe("bucketEvents", () => {
	test("groups tokens into local hour-of-day x weekday and per-day-hour buckets", () => {
		const events = [
			// Use a fixed zone-less local interpretation via explicit offset handling in impl.
			{ timestamp: "2026-06-01T10:05:30Z", agent: "claude", model: "m", tokens: 100 },
			{ timestamp: "2026-06-01T10:45:00Z", agent: "claude", model: "m", tokens: 50 },
			{ timestamp: "2026-06-02T23:00:00Z", agent: "codex", model: "m", tokens: 7 },
		];
		const { punchcard, byDayHour } = bucketEvents(events);
		const d1 = new Date("2026-06-01T10:05:30Z");
		const key = `${d1.getDay()}-${d1.getHours()}`;
		expect(punchcard.claude[key]).toBe(150);
		const dayKey = `${d1.getFullYear()}-${String(d1.getMonth() + 1).padStart(2, "0")}-${String(d1.getDate()).padStart(2, "0")}`;
		expect(byDayHour[dayKey][d1.getHours()].claude).toBe(150);
		expect(Object.values(punchcard.codex).reduce((a, b) => a + b, 0)).toBe(7);
	});
});
