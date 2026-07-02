import { Glob } from "bun";
import { homedir } from "node:os";
import { join } from "node:path";
import { bucketEvents, parseClaudeJsonl, parseCodexJsonl, type UsageEvent } from "./parse";

async function readMatching(dir: string, pattern: string): Promise<string[]> {
	const paths: string[] = [];
	try {
		for await (const p of new Glob(pattern).scan({ cwd: dir, absolute: true })) {
			paths.push(p);
		}
	} catch {
		// missing dir -> no files
	}
	return paths;
}

async function collectHourlyEvents(): Promise<UsageEvent[]> {
	const home = homedir();
	const events: UsageEvent[] = [];

	const claudeFiles = await readMatching(join(home, ".claude", "projects"), "**/*.jsonl");
	const seen = new Set<string>();
	for (const file of claudeFiles) {
		try {
			events.push(...parseClaudeJsonl(await Bun.file(file).text(), seen));
		} catch {
			// unreadable file -> skip
		}
	}

	const codexFiles = await readMatching(join(home, ".codex", "sessions"), "**/*.jsonl");
	for (const file of codexFiles) {
		try {
			events.push(...parseCodexJsonl(await Bun.file(file).text()));
		} catch {
			// unreadable file -> skip
		}
	}

	return events;
}

async function runCcusageDaily(): Promise<any> {
	const proc = Bun.spawn(["bunx", "ccusage", "daily", "--json"], {
		stdout: "pipe",
		stderr: "pipe",
	});
	const [out, err, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) throw new Error(`ccusage exited with code ${code}: ${err.slice(0, 500)}`);
	return JSON.parse(out);
}

export interface DashboardData {
	generatedAt: string;
	daily: any[];
	hourly: ReturnType<typeof bucketEvents>;
	errors: string[];
}

let cache: { data: DashboardData; at: number } | null = null;
const TTL_MS = 5 * 60 * 1000;

export async function getDashboardData(refresh = false): Promise<DashboardData> {
	if (!refresh && cache && Date.now() - cache.at < TTL_MS) return cache.data;

	const errors: string[] = [];
	const [dailyResult, eventsResult] = await Promise.allSettled([
		runCcusageDaily(),
		collectHourlyEvents(),
	]);

	let daily: any[] = [];
	if (dailyResult.status === "fulfilled") {
		daily = dailyResult.value.daily ?? [];
	} else {
		errors.push(`ccusage daily failed: ${dailyResult.reason?.message ?? dailyResult.reason}`);
	}

	const events = eventsResult.status === "fulfilled" ? eventsResult.value : [];
	if (eventsResult.status === "rejected") {
		errors.push(`hourly parse failed: ${eventsResult.reason?.message ?? eventsResult.reason}`);
	}

	const data: DashboardData = {
		generatedAt: new Date().toISOString(),
		daily,
		hourly: bucketEvents(events),
		errors,
	};
	if (daily.length > 0) cache = { data, at: Date.now() };
	return data;
}
