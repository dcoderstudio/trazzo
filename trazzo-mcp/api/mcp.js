import { authenticate } from "../lib/auth.js";
import { availableTools, callTool } from "../lib/tools.js";
import { sandboxMode } from "../lib/sandbox-config.js";
import { realMode } from "../lib/real-config.js";
import { TaskInputError } from "../lib/sandbox-tasks.js";

const mcpVersion = "2025-06-18";
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers } });
}
function error(id, code, message) { return { jsonrpc: "2.0", id, error: { code, message } }; }
function validOrigin(request) {
  const o = request.headers.get("origin");
  const allow = (process.env.TRAZZO_ALLOWED_ORIGINS || "https://chatgpt.com").split(",").map(x => x.trim());
  return !o || allow.includes(o);
}
export function createHandler({authRequest=authenticate, call=callTool}={}) {
return async function handler(request) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Allow": "POST, OPTIONS, GET" } });
  if (!validOrigin(request)) {
    if (sandboxMode()) console.info("TRAZZO_SANDBOX_REQUEST", "origin_denied");
    return json({ error: "Origin not allowed" }, 403);
  }
  if (request.method === "GET") return json({ error: "SSE not supported; use Streamable HTTP POST" }, 405);
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const auth = await authRequest(request);
  if (auth.error) return auth.error;
  let data;
  try { data = await request.json(); } catch { return json(error(null, -32700, "Invalid JSON"), 400); }
  if (!data || data.jsonrpc !== "2.0" || typeof data.method !== "string" || Array.isArray(data)) return json(error(data?.id ?? null, -32600, "Invalid Request"), 400);
  if (data.id === undefined) return new Response(null, { status: 202 });
  const { id, method, params = {} } = data;
  if (sandboxMode()) console.info("TRAZZO_SANDBOX_REQUEST", ["initialize","ping","tools/list","tools/call"].includes(method) ? method : "other");
  try {
    if (method === "initialize") return json({ jsonrpc: "2.0", id, result: { protocolVersion: mcpVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: sandboxMode() ? "trazzo-sandbox" : realMode() ? "trazzo-task-writer" : "trazzo-readonly", version: sandboxMode() ? "0.2.0" : realMode() ? "0.3.0" : "0.1.0" } } });
    if (method === "ping") return json({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return json({ jsonrpc: "2.0", id, result: { tools: availableTools() } });
    if (method === "tools/call") {
      if (typeof params.name !== "string" || (params.arguments != null && (typeof params.arguments !== "object" || Array.isArray(params.arguments)))) return json(error(id, -32602, "Invalid tool arguments"));
      return json({ jsonrpc: "2.0", id, result: await call(params.name, params.arguments || {}) });
    }
    return json(error(id, -32601, "Method not found"));
  } catch (e) {
    // Do not leak Firestore errors, service credentials, or stack traces into the MCP client.
    if(e instanceof TaskInputError) return json({jsonrpc:"2.0",id,result:{isError:true,content:[{type:"text",text:e.message}]}});
    if (sandboxMode()||realMode()) console.error("TRAZZO_MCP_TOOL_ERROR", typeof e?.code === "number" || (typeof e?.code === "string" && /^[A-Z0-9_]+$/.test(e.code)) ? e.code : "unknown");
    else console.error("Trazo MCP request failed:", e?.message);
    return json({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: "La consulta no pudo completarse. Revisa la configuración del servidor." }] } });
  }
}

}

// Vercel Functions support the Web Standard fetch interface.
export default { fetch: createHandler() };
