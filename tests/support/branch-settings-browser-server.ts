import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { GET, POST } from "../../src/app/api/lanflow/admin/branch-settings-groups/route";
import { initialize, reset, rpc, sql, branches } from "./branch-settings-browser-database";
initialize();
const html = '<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Branch settings integration</title><link rel="stylesheet" href="/test.css"><body class="bg-sand text-ink"><main id="root" class="mx-auto max-w-7xl p-4"></main><script src="/test.js"></script></body></html>';
createServer(async (req, res) => {
  try {
    const url = new URL(req.url!, "http://127.0.0.1:3365");
    if (url.pathname === "/test.js" || url.pathname === "/test.css") {
      res.setHeader("Content-Type", url.pathname.endsWith("js") ? "application/javascript" : "text/css");
      res.end(readFileSync(`output/branch-settings-plan/browser${url.pathname.endsWith("js") ? ".js" : ".css"}`)); return;
    }
    if (url.pathname === "/__fixture/reset") { reset(); res.end("ok"); return; }
    if (url.pathname === "/__fixture/deactivate") {
      const id = url.searchParams.get("id"); if (!id || !branches.includes(id)) throw Error("Fixture branch required");
      sql(`update public.locations set is_active=false where id='${id}'`); res.end("ok"); return;
    }
    if (url.pathname === "/__fixture/state") { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(rpc("get_branch_settings_groups"))); return; }
    if (url.pathname === "/api/lanflow/admin/branch-settings-groups") {
      const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const request = new Request(url, { method: req.method, ...(req.method === "POST" ? { body: Buffer.concat(chunks) } : {}) });
      const response = await (req.method === "POST" ? POST(request) : GET(request));
      res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer())); return;
    }
    if (url.pathname !== "/") { res.writeHead(404); res.end(); return; }
    res.setHeader("Content-Type", "text/html;charset=utf-8"); res.end(html);
  } catch (error) { res.writeHead(500); res.end(String(error)); }
}).listen(3365, "127.0.0.1", () => console.log("Branch settings integration listening at 3365"));
