"use strict";

// ---- constants ---------------------------------------------------------

const AGENTS = ["claude", "codex", "gemini", "openclaw"];
const AGENT_COLOR = {
	claude: "var(--series-claude)",
	codex: "var(--series-codex)",
	gemini: "var(--series-gemini)",
	openclaw: "var(--series-openclaw)",
};
const OTHER_COLOR = "var(--text-muted)";
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const state = { range: "all", agents: new Set(AGENTS), data: null };

function agentOfModel(name) {
	if (name.startsWith("[openclaw]")) return "openclaw";
	if (name.includes("claude")) return "claude";
	if (name.startsWith("gemini")) return "gemini";
	return "codex"; // gpt-*, *codex* — everything else observed is codex
}

// ---- formatting --------------------------------------------------------

function fmtUSD(v, { compact = false } = {}) {
	if (compact) {
		if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
		if (v >= 10e3) return `$${(v / 1e3).toFixed(1)}K`;
		if (v >= 1e3) return `$${(v / 1e3).toFixed(2)}K`;
	}
	return `$${v.toLocaleString("en-US", { maximumFractionDigits: v < 100 ? 2 : 0, minimumFractionDigits: v < 100 && v !== 0 ? 2 : 0 })}`;
}

function fmtTok(v) {
	if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
	if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
	if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
	return String(v);
}

function fmtDate(iso) {
	const [y, m, d] = iso.split("-").map(Number);
	return `${MONTHS[m - 1]} ${d}, ${y}`;
}

function niceTicks(max, count = 4) {
	if (max <= 0) return [0];
	const raw = max / count;
	const mag = 10 ** Math.floor(Math.log10(raw));
	const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
	const ticks = [];
	for (let v = 0; v < max + step - 1e-9; v += step) ticks.push(v); // last tick always >= max
	return ticks;
}

// ---- dom helpers -------------------------------------------------------

const $ = (id) => document.getElementById(id);
const SVGNS = "http://www.w3.org/2000/svg";

function el(tag, attrs = {}, text) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
	if (text !== undefined) node.textContent = text;
	return node;
}

function svgEl(tag, attrs = {}, text) {
	const node = document.createElementNS(SVGNS, tag);
	for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
	if (text !== undefined) node.textContent = text;
	return node;
}

// Rounded top corners, square baseline — the data-end spec.
function roundedTopRect(x, y, w, h, r) {
	r = Math.min(r, w / 2, h);
	return `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`;
}

// Sequential fill: one hue mixed toward the surface — recedes to the surface
// in both modes, magnitude monotone in the hue share.
function seqFill(t, hueVar) {
	if (t <= 0) return "color-mix(in oklab, var(--text-primary) 5%, transparent)";
	const pct = Math.round(15 + 85 * Math.min(1, t));
	return `color-mix(in oklab, var(${hueVar}) ${pct}%, var(--surface-1))`;
}

// ---- tooltip -----------------------------------------------------------

const tooltip = () => $("tooltip");

function showTooltip(evt, title, rows) {
	const tt = tooltip();
	tt.replaceChildren();
	tt.appendChild(el("div", { class: "tt-title" }, title));
	for (const r of rows) {
		const row = el("div", { class: "tt-row" });
		const key = el("span", { class: "tt-key" });
		key.style.background = r.color ?? "transparent";
		row.appendChild(key);
		row.appendChild(el("span", { class: "tt-val" }, r.value));
		row.appendChild(el("span", { class: "tt-name" }, r.name));
		tt.appendChild(row);
	}
	tt.hidden = false;
	moveTooltip(evt);
}

function moveTooltip(evt) {
	const tt = tooltip();
	if (tt.hidden) return;
	const pad = 14;
	const rect = tt.getBoundingClientRect();
	let x = evt.clientX + pad;
	let y = evt.clientY + pad;
	if (x + rect.width > window.innerWidth - 8) x = evt.clientX - rect.width - pad;
	if (y + rect.height > window.innerHeight - 8) y = evt.clientY - rect.height - pad;
	tt.style.left = `${x}px`;
	tt.style.top = `${y}px`;
}

function hideTooltip() {
	tooltip().hidden = true;
}

// ---- data shaping ------------------------------------------------------

function todayISO() {
	const now = new Date();
	return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function addDays(iso, n) {
	const [y, m, d] = iso.split("-").map(Number);
	const dt = new Date(y, m - 1, d + n);
	return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function rangeStart() {
	if (state.range === "all") return null;
	return addDays(todayISO(), -(Number(state.range) - 1));
}

/** Per-day rows within range: { date, byAgent, models: {name:{agent,cost,tokens...}}, total, totalTokens } */
function shapeDaily() {
	const start = rangeStart();
	const rows = [];
	for (const day of state.data.daily) {
		if (start && day.period < start) continue;
		const byAgent = {};
		const models = {};
		let total = 0;
		let totalTokens = 0;
		for (const mb of day.modelBreakdowns) {
			const agent = agentOfModel(mb.modelName);
			if (!state.agents.has(agent)) continue;
			const cost = mb.cost ?? 0;
			const tokens =
				(mb.inputTokens ?? 0) + (mb.outputTokens ?? 0) + (mb.cacheCreationTokens ?? 0) + (mb.cacheReadTokens ?? 0);
			byAgent[agent] = (byAgent[agent] ?? 0) + cost;
			total += cost;
			totalTokens += tokens;
			const m = (models[mb.modelName] ??= {
				agent,
				cost: 0,
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheCreate: 0,
			});
			m.cost += cost;
			m.input += mb.inputTokens ?? 0;
			m.output += mb.outputTokens ?? 0;
			m.cacheRead += mb.cacheReadTokens ?? 0;
			m.cacheCreate += mb.cacheCreationTokens ?? 0;
		}
		if (total > 0 || Object.keys(byAgent).length > 0) {
			rows.push({ date: day.period, byAgent, models, total, totalTokens });
		}
	}
	return rows;
}

function activeAgents() {
	return AGENTS.filter((a) => state.agents.has(a));
}

// ---- renders -----------------------------------------------------------

function renderLegend(container, entries) {
	container.replaceChildren();
	if (entries.length < 2) return; // single series: the title names it
	for (const e of entries) {
		const item = el("span", { class: "item" });
		const sw = el("span", { class: "swatch" });
		sw.style.background = e.color;
		item.appendChild(sw);
		item.appendChild(document.createTextNode(e.name));
		container.appendChild(item);
	}
}

function renderTable(container, headers, rows) {
	container.replaceChildren();
	const table = el("table");
	const thead = el("thead");
	const hr = el("tr");
	for (const h of headers) hr.appendChild(el("th", {}, h));
	thead.appendChild(hr);
	table.appendChild(thead);
	const tbody = el("tbody");
	for (const row of rows) {
		const tr = el("tr");
		for (const cell of row) tr.appendChild(el("td", {}, cell));
		tbody.appendChild(tr);
	}
	table.appendChild(tbody);
	container.appendChild(table);
}

function renderTiles(rows) {
	const totalCost = rows.reduce((s, r) => s + r.total, 0);
	const totalTokens = rows.reduce((s, r) => s + r.totalTokens, 0);
	const activeDays = rows.filter((r) => r.total > 0).length;
	const avg = activeDays ? totalCost / activeDays : 0;
	const peak = rows.reduce((best, r) => (r.total > (best?.total ?? 0) ? r : best), null);

	// streak: consecutive active days ending at the most recent active day
	const activeSet = new Set(rows.filter((r) => r.total > 0).map((r) => r.date));
	let streak = 0;
	let cursor = todayISO();
	if (!activeSet.has(cursor)) cursor = addDays(cursor, -1); // today may not have data yet
	while (activeSet.has(cursor)) {
		streak++;
		cursor = addDays(cursor, -1);
	}

	const tiles = [
		{ label: "Total cost", value: fmtUSD(totalCost, { compact: true }), sub: state.range === "all" ? "all time" : `last ${state.range} days` },
		{ label: "Total tokens", value: fmtTok(totalTokens), sub: "incl. cache reads" },
		{ label: "Active days", value: String(activeDays), sub: `${rows.length ? fmtDate(rows[0].date) : "—"} onward` },
		{ label: "Avg per active day", value: fmtUSD(avg, { compact: true }), sub: "cost" },
		{ label: "Peak day", value: peak ? fmtUSD(peak.total, { compact: true }) : "—", sub: peak ? fmtDate(peak.date) : "" },
		{ label: "Current streak", value: `${streak}d`, sub: "consecutive active days" },
	];
	const wrap = $("tiles");
	wrap.replaceChildren();
	for (const t of tiles) {
		const tile = el("div", { class: "tile" });
		tile.appendChild(el("div", { class: "label" }, t.label));
		tile.appendChild(el("div", { class: "value" }, t.value));
		if (t.sub) tile.appendChild(el("div", { class: "sub" }, t.sub));
		wrap.appendChild(tile);
	}
}

function renderDaily(rows) {
	const container = $("daily-chart");
	container.replaceChildren();
	if (!rows.length) return;

	// continuous date axis, missing days are honest zeros
	const first = rows[0].date;
	const last = rows[rows.length - 1].date;
	const byDate = new Map(rows.map((r) => [r.date, r]));
	const days = [];
	for (let d = first; d <= last; d = addDays(d, 1)) days.push(byDate.get(d) ?? { date: d, byAgent: {}, total: 0 });

	const W = 1160;
	const H = 260;
	const M = { top: 8, right: 12, bottom: 26, left: 52 };
	const plotW = W - M.left - M.right;
	const plotH = H - M.top - M.bottom;
	const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Daily cost by agent, stacked bars" });

	const maxTotal = Math.max(...days.map((d) => d.total), 1e-9);
	const ticks = niceTicks(maxTotal);
	const yMax = ticks[ticks.length - 1] || maxTotal;
	const y = (v) => M.top + plotH * (1 - v / yMax);

	for (const t of ticks) {
		svg.appendChild(svgEl("line", { x1: M.left, x2: W - M.right, y1: y(t), y2: y(t), stroke: t === 0 ? "var(--baseline)" : "var(--gridline)", "stroke-width": 1 }));
		svg.appendChild(svgEl("text", { x: M.left - 8, y: y(t) + 4, "text-anchor": "end", class: "axis-text" }, fmtUSD(t)));
	}

	const slot = plotW / days.length;
	const gap = Math.min(2, slot * 0.25);
	const barW = Math.min(24, slot - gap);
	const agents = activeAgents();

	days.forEach((d, i) => {
		const x = M.left + i * slot + (slot - barW) / 2;
		let acc = 0;
		const segs = agents.map((a) => ({ agent: a, v: d.byAgent[a] ?? 0 })).filter((s) => s.v > 0);
		segs.forEach((s, si) => {
			const y1 = y(acc + s.v);
			const h = Math.max(y(acc) - y1 - (si < segs.length - 1 ? 2 : 0), 0.5); // 2px surface gap between segments
			const isTop = si === segs.length - 1;
			const shape = isTop
				? svgEl("path", { d: roundedTopRect(x, y1, barW, h, 4) })
				: svgEl("rect", { x, y: y1, width: barW, height: h });
			shape.setAttribute("fill", AGENT_COLOR[s.agent]);
			svg.appendChild(shape);
			acc += s.v;
		});

		// hit target: the whole day column, not the painted pixels
		const hit = svgEl("rect", { x: M.left + i * slot, y: M.top, width: slot, height: plotH, fill: "transparent" });
		hit.addEventListener("pointerenter", (e) => {
			hit.setAttribute("fill", "color-mix(in oklab, var(--text-primary) 6%, transparent)");
			showTooltip(e, fmtDate(d.date), [
				...segs.slice().reverse().map((s) => ({ color: AGENT_COLOR[s.agent], value: fmtUSD(s.v), name: s.agent })),
				{ color: "transparent", value: fmtUSD(d.total), name: "total" },
			]);
		});
		hit.addEventListener("pointermove", moveTooltip);
		hit.addEventListener("pointerleave", () => {
			hit.setAttribute("fill", "transparent");
			hideTooltip();
		});
		svg.appendChild(hit);
	});

	// month boundaries on the x axis
	let lastLabelX = -Infinity;
	days.forEach((d, i) => {
		if (!d.date.endsWith("-01") && i !== 0) return;
		const x = M.left + i * slot;
		if (x - lastLabelX < 60) return;
		lastLabelX = x;
		const [yy, mm] = d.date.split("-").map(Number);
		svg.appendChild(svgEl("text", { x, y: H - 8, class: "axis-text" }, `${MONTHS[mm - 1]} ${String(yy).slice(2)}`));
	});

	container.appendChild(svg);
	renderLegend($("daily-legend"), agents.map((a) => ({ name: a, color: AGENT_COLOR[a] })));
	renderTable(
		$("daily-table"),
		["Date", ...agents.map((a) => `${a} ($)`), "Total ($)"],
		rows
			.slice()
			.reverse()
			.map((r) => [r.date, ...agents.map((a) => (r.byAgent[a] ?? 0).toFixed(2)), r.total.toFixed(2)]),
	);
}

function renderCalendar(rows) {
	const container = $("calendar");
	container.replaceChildren();
	if (!rows.length) return;

	const byDate = new Map(rows.map((r) => [r.date, r.total]));
	const first = rows[0].date;
	const last = rows[rows.length - 1].date;
	const max = Math.max(...rows.map((r) => r.total), 1e-9);

	// grid: columns are weeks (Sunday-start), rows are weekdays
	const firstDow = new Date(`${first}T00:00`).getDay();
	const gridStart = addDays(first, -firstDow);
	const cell = 13;
	const gapPx = 3;
	const step = cell + gapPx;
	const days = [];
	for (let d = gridStart; d <= last; d = addDays(d, 1)) days.push(d);
	const weeks = Math.ceil(days.length / 7);

	const M = { top: 18, left: 34 };
	const W = M.left + weeks * step;
	const H = M.top + 7 * step + 22;
	const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Calendar heatmap of daily cost" });
	svg.style.maxWidth = `${W}px`;

	for (const [ri, name] of [[1, "Mon"], [3, "Wed"], [5, "Fri"]]) {
		svg.appendChild(svgEl("text", { x: M.left - 6, y: M.top + ri * step + cell - 3, "text-anchor": "end", class: "axis-text" }, name));
	}

	let lastMonth = -1;
	days.forEach((d, i) => {
		const week = Math.floor(i / 7);
		const dow = i % 7;
		const x = M.left + week * step;
		const yPos = M.top + dow * step;
		const inRange = d >= first;
		const v = byDate.get(d) ?? 0;

		if (dow === 0) {
			const mm = Number(d.split("-")[1]);
			if (mm !== lastMonth) {
				lastMonth = mm;
				svg.appendChild(svgEl("text", { x, y: M.top - 6, class: "axis-text" }, MONTHS[mm - 1]));
			}
		}
		if (!inRange) return;

		const rect = svgEl("rect", { x, y: yPos, width: cell, height: cell, rx: 3, fill: seqFill(v / max, "--seq-hue") });
		rect.addEventListener("pointerenter", (e) => {
			rect.setAttribute("stroke", "var(--text-primary)");
			rect.setAttribute("stroke-width", "1");
			showTooltip(e, fmtDate(d), [{ color: "var(--seq-hue-css, #2a78d6)", value: fmtUSD(v), name: "cost" }]);
		});
		rect.addEventListener("pointermove", moveTooltip);
		rect.addEventListener("pointerleave", () => {
			rect.removeAttribute("stroke");
			hideTooltip();
		});
		svg.appendChild(rect);
	});

	// scale key: less -> more
	const keyY = M.top + 7 * step + 6;
	svg.appendChild(svgEl("text", { x: M.left, y: keyY + 10, class: "axis-text" }, "less"));
	[0.05, 0.25, 0.5, 0.75, 1].forEach((t, i) => {
		svg.appendChild(svgEl("rect", { x: M.left + 34 + i * step, y: keyY, width: cell, height: cell, rx: 3, fill: seqFill(t, "--seq-hue") }));
	});
	svg.appendChild(svgEl("text", { x: M.left + 34 + 5 * step + 4, y: keyY + 10, class: "axis-text" }, "more"));

	container.appendChild(svg);
	renderTable(
		$("calendar-table"),
		["Date", "Cost ($)"],
		rows.slice().reverse().map((r) => [r.date, r.total.toFixed(2)]),
	);
}

function renderPunchcard() {
	const container = $("punchcard");
	container.replaceChildren();
	const byDayHour = state.data.hourly?.byDayHour ?? {};
	const start = rangeStart();

	// hour x weekday token buckets from per-day data, honoring range + agent filters
	const grid = {}; // "dow-hour" -> { total, byAgent }
	for (const [day, hours] of Object.entries(byDayHour)) {
		if (start && day < start) continue;
		const dow = new Date(`${day}T00:00`).getDay();
		for (const [hour, agents] of Object.entries(hours)) {
			for (const [agent, tokens] of Object.entries(agents)) {
				if (!state.agents.has(agent)) continue;
				const key = `${dow}-${hour}`;
				const cellData = (grid[key] ??= { total: 0, byAgent: {} });
				cellData.total += tokens;
				cellData.byAgent[agent] = (cellData.byAgent[agent] ?? 0) + tokens;
			}
		}
	}

	const values = Object.values(grid).map((g) => g.total);
	if (!values.length) {
		container.appendChild(el("p", { class: "cardnote" }, "No hourly session data for this selection."));
		renderTable($("punchcard-table"), ["Hour"], []);
		return;
	}
	const max = Math.max(...values);

	const M = { top: 16, left: 34 };
	const cellW = 19;
	const cellH = 17;
	const gapPx = 3;
	const W = M.left + 24 * (cellW + gapPx);
	const H = M.top + 7 * (cellH + gapPx) + 18;
	const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Tokens by hour of day and weekday" });

	DOW.forEach((name, dow) => {
		svg.appendChild(svgEl("text", { x: M.left - 6, y: M.top + dow * (cellH + gapPx) + cellH - 4, "text-anchor": "end", class: "axis-text" }, name.slice(0, 2)));
	});
	for (let h = 0; h < 24; h += 3) {
		svg.appendChild(svgEl("text", { x: M.left + h * (cellW + gapPx), y: H - 4, class: "axis-text" }, `${h}h`));
	}

	for (let dow = 0; dow < 7; dow++) {
		for (let h = 0; h < 24; h++) {
			const cellData = grid[`${dow}-${h}`];
			const v = cellData?.total ?? 0;
			const x = M.left + h * (cellW + gapPx);
			const yPos = M.top + dow * (cellH + gapPx);
			const rect = svgEl("rect", { x, y: yPos, width: cellW, height: cellH, rx: 3, fill: seqFill(v / max, "--seq-hue-2") });
			rect.addEventListener("pointerenter", (e) => {
				rect.setAttribute("stroke", "var(--text-primary)");
				rect.setAttribute("stroke-width", "1");
				const rows = cellData
					? Object.entries(cellData.byAgent).map(([a, t]) => ({ color: AGENT_COLOR[a], value: fmtTok(t), name: a }))
					: [{ color: "transparent", value: "0", name: "tokens" }];
				showTooltip(e, `${DOW[dow]} ${h}:00–${h + 1}:00`, rows);
			});
			rect.addEventListener("pointermove", moveTooltip);
			rect.addEventListener("pointerleave", () => {
				rect.removeAttribute("stroke");
				hideTooltip();
			});
			svg.appendChild(rect);
		}
	}

	container.appendChild(svg);
	renderTable(
		$("punchcard-table"),
		["Hour", ...DOW.map((d) => `${d} (tokens)`)],
		Array.from({ length: 24 }, (_, h) => [
			`${h}:00`,
			...DOW.map((_, dow) => fmtTok(grid[`${dow}-${h}`]?.total ?? 0)),
		]),
	);
}

function renderModels(rows) {
	const container = $("models");
	container.replaceChildren();

	const totals = {};
	for (const r of rows) {
		for (const [name, m] of Object.entries(r.models)) {
			const t = (totals[name] ??= { agent: m.agent, cost: 0, input: 0, output: 0, cacheRead: 0, cacheCreate: 0 });
			t.cost += m.cost;
			t.input += m.input;
			t.output += m.output;
			t.cacheRead += m.cacheRead;
			t.cacheCreate += m.cacheCreate;
		}
	}
	let entries = Object.entries(totals).sort((a, b) => b[1].cost - a[1].cost);
	const TOP = 10;
	let other = null;
	if (entries.length > TOP + 1) {
		const tail = entries.slice(TOP);
		other = tail.reduce((acc, [, m]) => acc + m.cost, 0);
		entries = entries.slice(0, TOP);
	}
	if (!entries.length) return;

	const rowsData = entries.map(([name, m]) => ({ name, cost: m.cost, color: AGENT_COLOR[m.agent], agent: m.agent }));
	if (other !== null) rowsData.push({ name: `Other (${Object.keys(totals).length - TOP} models)`, cost: other, color: OTHER_COLOR, agent: "other" });

	const W = 540;
	const rowH = 30;
	const M = { top: 4, left: 190, right: 74 };
	const H = M.top + rowsData.length * rowH + 6;
	const plotW = W - M.left - M.right;
	const max = Math.max(...rowsData.map((r) => r.cost));
	const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Total cost by model, horizontal bars" });

	svg.appendChild(svgEl("line", { x1: M.left, x2: M.left, y1: M.top, y2: H - 6, stroke: "var(--baseline)", "stroke-width": 1 }));

	rowsData.forEach((r, i) => {
		const yPos = M.top + i * rowH + (rowH - 18) / 2;
		const w = Math.max((r.cost / max) * plotW, 1);
		const label = svgEl("text", { x: M.left - 8, y: yPos + 13, "text-anchor": "end", class: "axis-text" }, r.name.length > 26 ? `${r.name.slice(0, 25)}…` : r.name);
		svg.appendChild(label);
		// horizontal bar: rounded data-end on the right, square at the baseline
		const path = svgEl("path", { d: `M${M.left},${yPos} L${M.left + w - 4},${yPos} Q${M.left + w},${yPos} ${M.left + w},${yPos + 4} L${M.left + w},${yPos + 14} Q${M.left + w},${yPos + 18} ${M.left + w - 4},${yPos + 18} L${M.left},${yPos + 18} Z`, fill: r.color });
		svg.appendChild(path);
		svg.appendChild(svgEl("text", { x: M.left + w + 6, y: yPos + 13, class: "direct-label" }, fmtUSD(r.cost, { compact: true })));

		const hit = svgEl("rect", { x: 0, y: M.top + i * rowH, width: W, height: rowH, fill: "transparent" });
		hit.addEventListener("pointerenter", (e) => showTooltip(e, r.name, [{ color: r.color, value: fmtUSD(r.cost), name: r.agent }]));
		hit.addEventListener("pointermove", moveTooltip);
		hit.addEventListener("pointerleave", hideTooltip);
		svg.appendChild(hit);
	});

	container.appendChild(svg);
	const usedAgents = [...new Set(rowsData.map((r) => r.agent))].filter((a) => AGENTS.includes(a));
	renderLegend($("models-legend"), usedAgents.map((a) => ({ name: a, color: AGENT_COLOR[a] })));
	renderTable(
		$("models-table"),
		["Model", "Agent", "Input", "Output", "Cache read", "Cache create", "Cost ($)"],
		Object.entries(totals)
			.sort((a, b) => b[1].cost - a[1].cost)
			.map(([name, m]) => [name, m.agent, fmtTok(m.input), fmtTok(m.output), fmtTok(m.cacheRead), fmtTok(m.cacheCreate), m.cost.toFixed(2)]),
	);
}

function renderMonthly(rows) {
	const container = $("monthly");
	container.replaceChildren();
	if (!rows.length) return;

	const months = new Map();
	for (const r of rows) {
		const key = r.date.slice(0, 7);
		const m = months.get(key) ?? { byAgent: {}, total: 0 };
		for (const [a, v] of Object.entries(r.byAgent)) m.byAgent[a] = (m.byAgent[a] ?? 0) + v;
		m.total += r.total;
		months.set(key, m);
	}
	const keys = [...months.keys()].sort();
	const agents = activeAgents();

	const W = 1160;
	const H = 240;
	const M = { top: 24, right: 12, bottom: 24, left: 52 };
	const plotW = W - M.left - M.right;
	const plotH = H - M.top - M.bottom;
	const max = Math.max(...keys.map((k) => months.get(k).total), 1e-9);
	const ticks = niceTicks(max);
	const yMax = ticks[ticks.length - 1] || max;
	const y = (v) => M.top + plotH * (1 - v / yMax);
	const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Monthly cost by agent, stacked bars" });

	for (const t of ticks) {
		svg.appendChild(svgEl("line", { x1: M.left, x2: W - M.right, y1: y(t), y2: y(t), stroke: t === 0 ? "var(--baseline)" : "var(--gridline)", "stroke-width": 1 }));
		svg.appendChild(svgEl("text", { x: M.left - 8, y: y(t) + 4, "text-anchor": "end", class: "axis-text" }, fmtUSD(t)));
	}

	const slot = plotW / keys.length;
	const barW = Math.min(24, slot * 0.6);
	keys.forEach((k, i) => {
		const m = months.get(k);
		const x = M.left + i * slot + (slot - barW) / 2;
		let acc = 0;
		const segs = agents.map((a) => ({ agent: a, v: m.byAgent[a] ?? 0 })).filter((s) => s.v > 0);
		segs.forEach((s, si) => {
			const y1 = y(acc + s.v);
			const h = Math.max(y(acc) - y1 - (si < segs.length - 1 ? 2 : 0), 0.5);
			const isTop = si === segs.length - 1;
			const shape = isTop
				? svgEl("path", { d: roundedTopRect(x, y1, barW, h, 4) })
				: svgEl("rect", { x, y: y1, width: barW, height: h });
			shape.setAttribute("fill", AGENT_COLOR[s.agent]);
			svg.appendChild(shape);
			acc += s.v;
		});
		// value on the cap
		svg.appendChild(svgEl("text", { x: x + barW / 2, y: y(m.total) - 6, "text-anchor": "middle", class: "direct-label" }, fmtUSD(m.total, { compact: true })));
		const [yy, mm] = k.split("-").map(Number);
		svg.appendChild(svgEl("text", { x: x + barW / 2, y: H - 6, "text-anchor": "middle", class: "axis-text" }, `${MONTHS[mm - 1]} ${String(yy).slice(2)}`));

		const hit = svgEl("rect", { x: M.left + i * slot, y: M.top, width: slot, height: plotH, fill: "transparent" });
		hit.addEventListener("pointerenter", (e) =>
			showTooltip(e, `${MONTHS[mm - 1]} ${yy}`, [
				...segs.slice().reverse().map((s) => ({ color: AGENT_COLOR[s.agent], value: fmtUSD(s.v), name: s.agent })),
				{ color: "transparent", value: fmtUSD(m.total), name: "total" },
			]),
		);
		hit.addEventListener("pointermove", moveTooltip);
		hit.addEventListener("pointerleave", hideTooltip);
		svg.appendChild(hit);
	});

	container.appendChild(svg);
	renderLegend($("monthly-legend"), agents.map((a) => ({ name: a, color: AGENT_COLOR[a] })));
	renderTable(
		$("monthly-table"),
		["Month", ...agents.map((a) => `${a} ($)`), "Total ($)"],
		keys.map((k) => {
			const m = months.get(k);
			return [k, ...agents.map((a) => (m.byAgent[a] ?? 0).toFixed(2)), m.total.toFixed(2)];
		}),
	);
}

// ---- filters & boot ----------------------------------------------------

function renderAll() {
	if (!state.data) return;
	const rows = shapeDaily();
	renderTiles(rows);
	renderDaily(rows);
	renderCalendar(rows);
	renderPunchcard();
	renderModels(rows);
	renderMonthly(rows);
}

function setupFilters() {
	$("range-group").addEventListener("click", (e) => {
		const btn = e.target.closest("button[data-range]");
		if (!btn) return;
		state.range = btn.dataset.range;
		for (const b of $("range-group").children) b.classList.toggle("selected", b === btn);
		renderAll();
	});

	const chips = $("agent-chips");
	for (const agent of AGENTS) {
		const chip = el("button", { class: "chip", "aria-pressed": "true" });
		const sw = el("span", { class: "swatch" });
		sw.style.background = AGENT_COLOR[agent];
		chip.appendChild(sw);
		chip.appendChild(document.createTextNode(agent));
		chip.addEventListener("click", () => {
			const on = state.agents.has(agent);
			if (on && state.agents.size === 1) return; // keep at least one
			if (on) state.agents.delete(agent);
			else state.agents.add(agent);
			chip.setAttribute("aria-pressed", String(!on));
			renderAll();
		});
		chips.appendChild(chip);
	}
}

async function load(refresh = false) {
	const dash = $("dash");
	dash.classList.add("loading"); // hold previous render at reduced opacity
	$("refresh").disabled = true;
	$("error-banner").hidden = true;
	try {
		const res = await fetch(`/api/data${refresh ? "?refresh=1" : ""}`);
		const data = await res.json();
		if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
		state.data = data;
		if (data.errors?.length) {
			$("error-banner").textContent = data.errors.join(" · ");
			$("error-banner").hidden = false;
		}
		const n = data.daily.length;
		$("subtitle").textContent = `${n} days of agent usage · data as of ${new Date(data.generatedAt).toLocaleString()}`;
		renderAll();
	} catch (err) {
		$("error-banner").textContent = `Failed to load data: ${err.message}`;
		$("error-banner").hidden = false;
	} finally {
		dash.classList.remove("loading");
		$("refresh").disabled = false;
	}
}

setupFilters();
$("refresh").addEventListener("click", () => load(true));
load();
