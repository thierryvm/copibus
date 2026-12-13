/**
 * Minimal stateless MCP server over Streamable HTTP: one JSON-RPC message per
 * POST, answered with plain JSON (no SSE, no session). Enough for Claude's
 * custom connectors: initialize, ping, tools/list, tools/call.
 */
import { checkAuth } from "./auth.ts";
import { clientAddress, type RateLimiter } from "./rateLimit.ts";
import { brusselsNow } from "./clock.ts";
import { dutySummary, nextStep, type EveData } from "./duty.ts";
import { weather, type Fetch } from "./weather.ts";

export const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
const MAX_BODY = 64 * 1024;

const INSTRUCTIONS =
  "Ève, copilote de Copibus pour un chauffeur de bus TEC (dépôt de Banneux). " +
  "Le chauffeur conduit : réponds en français, en une ou deux phrases courtes, sans liste. " +
  "Horaires et lieux viennent uniquement de ces outils : n'invente jamais un horaire, un arrêt ou un quai.";

const SERVICE_ARG = { type: "string", description: "Numéro de service (ex. 203). Facultatif si planifié." };

export const TOOLS = [
  {
    name: "prochaine_etape",
    description: "Étape en cours et suivante du service du chauffeur (heure Belgique).",
    inputSchema: { type: "object", properties: { service: SERVICE_ARG }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "service_du_jour",
    description: "Toutes les étapes d'un service à une date, une ligne par étape.",
    inputSchema: {
      type: "object",
      properties: {
        date: { type: "string", description: "AAAA-MM-JJ, défaut aujourd'hui." },
        service: SERVICE_ARG,
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "meteo",
    description: "Météo actuelle et 4 prochaines heures en Belgique, alerte verglas.",
    inputSchema: {
      type: "object",
      properties: { lieu: { type: "string", description: "Commune belge, défaut Banneux." } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
] as const;

export interface EveContext {
  readonly token: string | undefined;
  readonly loadData: () => Promise<EveData>;
  readonly fetch: Fetch;
  readonly now: () => Date;
  /** Receives one line per request, without personal data or secrets. */
  readonly log?: (line: string) => void;
  /** Throttles failed authentication per client address; see rateLimit.ts. */
  readonly rateLimit?: RateLimiter;
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
interface RpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };

function reply(id: RpcRequest["id"], result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, result }), { headers: JSON_HEADERS });
}

function rpcError(id: RpcRequest["id"], code: number, message: string, status = 200): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }), {
    status,
    headers: JSON_HEADERS,
  });
}

function text(s: string, isError = false): Json {
  return { content: [{ type: "text", text: s }], isError };
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function arg(args: Record<string, unknown>, key: string): string | undefined {
  const v = args[key];
  return typeof v === "string" && v.length <= 60 ? v : undefined;
}

async function callTool(ctx: EveContext, name: string, args: Record<string, unknown>): Promise<Json> {
  const now = brusselsNow(ctx.now());
  switch (name) {
    case "prochaine_etape":
      return text(nextStep(await ctx.loadData(), now, arg(args, "service")));
    case "service_du_jour": {
      const date = arg(args, "date");
      let ymd = now.ymd;
      if (date) {
        const m = ISO_DATE.exec(date);
        if (!m) return text("Date attendue au format AAAA-MM-JJ.", true);
        ymd = `${m[1]}${m[2]}${m[3]}`;
      }
      try {
        return text(dutySummary(await ctx.loadData(), ymd, arg(args, "service")));
      } catch (e) {
        if (e instanceof RangeError) return text("Date invalide.", true);
        throw e;
      }
    }
    case "meteo":
      try {
        return text(await weather(ctx.fetch, arg(args, "lieu")));
      } catch {
        return text("Météo indisponible pour le moment.", true);
      }
    default:
      return text(`Outil inconnu : ${name}`, true);
  }
}

function isRpc(v: unknown): v is RpcRequest {
  return typeof v === "object" && v !== null && !Array.isArray(v) && (v as RpcRequest).jsonrpc === "2.0" && typeof (v as RpcRequest).method === "string";
}

/** Handles one HTTP request to the MCP endpoint. */
export async function handleMcp(request: Request, ctx: EveContext): Promise<Response> {
  let rpcMethod = "-";
  const res = await route(request, ctx, (m) => (rpcMethod = m));
  ctx.log?.(
    JSON.stringify({
      http: request.method,
      status: res.status,
      rpc: rpcMethod,
      key: request.headers.has("x-api-key") ? "x-api-key" : request.headers.has("authorization") ? "authorization" : "none",
      accept: (request.headers.get("accept") ?? "").slice(0, 60),
      ua: (request.headers.get("user-agent") ?? "").slice(0, 40),
    }),
  );
  return res;
}

/** True when the declared body size is over the limit, so it is refused unread. */
function declaresTooBig(headers: Headers): boolean {
  const declared = headers.get("content-length");
  if (declared === null) return false;
  const size = Number(declared);
  return !Number.isFinite(size) || size < 0 || size > MAX_BODY;
}

/**
 * Reads the body as UTF-8, counting bytes as they arrive: a missing or false
 * Content-Length cannot make it buffer more than `max` bytes. Null when over.
 */
async function readBounded(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function route(request: Request, ctx: EveContext, seen: (method: string) => void): Promise<Response> {
  const auth = await checkAuth(request.headers, ctx.token);
  if (auth === "missing-config") return new Response("Connecteur non configuré.", { status: 503 });
  if (auth === "denied") {
    // Only failed attempts count: clients share egress addresses, so strangers
    // guessing tokens must not lock out the holder of the real one.
    const wait = ctx.rateLimit?.(clientAddress(request.headers), ctx.now().getTime()) ?? 0;
    if (wait > 0) return new Response("Trop de requêtes.", { status: 429, headers: { "retry-after": String(wait) } });
    return new Response("Jeton manquant ou invalide.", { status: 401, headers: { "www-authenticate": 'Bearer realm="copibus"' } });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });

  if (declaresTooBig(request.headers)) return rpcError(null, -32600, "Requête trop grosse", 413);
  const raw = await readBounded(request, MAX_BODY);
  if (raw === null) return rpcError(null, -32600, "Requête trop grosse", 413);
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return rpcError(null, -32700, "JSON invalide", 400);
  }
  if (!isRpc(msg)) return rpcError(null, -32600, "Requête JSON-RPC invalide", 400);
  // Notifications (no id) need no answer.
  seen(msg.method.slice(0, 40));
  if (msg.id === undefined) return new Response(null, { status: 202 });

  const params = msg.params ?? {};
  switch (msg.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const version = (SUPPORTED_VERSIONS as readonly string[]).includes(asked) ? asked : SUPPORTED_VERSIONS[0];
      return reply(msg.id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "copibus-eve", title: "Copibus (Ève)", version: "0.1.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return reply(msg.id, {});
    case "tools/list":
      return reply(msg.id, { tools: TOOLS });
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      const args = typeof params.arguments === "object" && params.arguments !== null ? (params.arguments as Record<string, unknown>) : {};
      try {
        return reply(msg.id, await callTool(ctx, name, args));
      } catch {
        // No details: logs and answers stay free of personal data.
        return reply(msg.id, text("Erreur interne de Copibus.", true));
      }
    }
    default:
      return rpcError(msg.id, -32601, "Méthode inconnue");
  }
}
