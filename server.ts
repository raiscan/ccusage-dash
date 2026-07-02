import { join } from "node:path";
import { getDashboardData } from "./lib/data";

const PORT = Number(process.env.PORT ?? 4666);
const PUBLIC_DIR = join(import.meta.dir, "public");

const server = Bun.serve({
	port: PORT,
	idleTimeout: 120, // a forced refresh re-runs ccusage and re-parses all session logs (~10-15s)
	async fetch(req) {
		const url = new URL(req.url);

		if (url.pathname === "/api/data") {
			try {
				const data = await getDashboardData(url.searchParams.has("refresh"));
				return Response.json(data);
			} catch (err: any) {
				return Response.json({ error: err?.message ?? String(err) }, { status: 502 });
			}
		}

		const path = url.pathname === "/" ? "/index.html" : url.pathname;
		const file = Bun.file(join(PUBLIC_DIR, path));
		if (await file.exists()) return new Response(file);
		return new Response("Not found", { status: 404 });
	},
});

console.log(`ccusage-dash running at http://localhost:${server.port}`);
