
import { request as httpRequest, type IncomingMessage } from "http";
import { request as httpsRequest } from "https";
import { URL } from "url";

const getArg = (name: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? String(process.argv[index + 1] || "") : "";
};

const baseUrl = (getArg("url") || process.env.BANBAN_MCP_URL || "http://127.0.0.1:18888/mcp").trim();
const token = (getArg("token") || process.env.BANBAN_TOKEN || process.env.BANBAN_AGENT_TOKEN || "").trim();

if (!token) {
  process.stderr.write("banban-mcp-stdio: 缺少 BANBAN_TOKEN。\n");
  process.exit(1);
}

let sessionId = "";
let queue: Promise<void> = Promise.resolve();

const writeMessage = (payload: unknown) => {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
};

const writeText = (text: string) => {
  const trimmed = text.trim();
  if (!trimmed) return;
  try {
    JSON.parse(trimmed);
    process.stdout.write(`${trimmed}\n`);
  } catch {
    for (const line of trimmed.split(/\r?\n/)) {
      const data = line.startsWith("data:") ? line.slice(5).trim() : line.trim();
      if (!data || data === "[DONE]") continue;
      try {
        JSON.parse(data);
        process.stdout.write(`${data}\n`);
      } catch {}
    }
  }
};

const post = (body: string): Promise<void> => new Promise((resolve, reject) => {
  const target = new URL(baseUrl);
  const transport = target.protocol === "https:" ? httpsRequest : httpRequest;
  const req = transport({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port,
    path: `${target.pathname}${target.search}`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
      "Content-Length": Buffer.byteLength(body),
    },
  }, (res: IncomingMessage) => {
    const returnedSession = res.headers["mcp-session-id"];
    if (typeof returnedSession === "string" && returnedSession) {
      sessionId = returnedSession;
    }
    let raw = "";
    res.setEncoding("utf8");
    res.on("data", chunk => { raw += chunk; });
    res.on("end", () => {
      if (res.statusCode && res.statusCode >= 400 && !raw) {
        writeMessage({
          jsonrpc: "2.0",
          error: { code: -32000, message: `HTTP ${res.statusCode}` },
          id: null,
        });
        resolve();
        return;
      }
      writeText(raw);
      resolve();
    });
  });
  req.on("error", reject);
  req.write(body);
  req.end();
});

const enqueue = (body: string) => {
  queue = queue.then(() => post(body)).catch(error => {
    process.stderr.write(`banban-mcp-stdio: ${error instanceof Error ? error.message : String(error)}\n`);
    writeMessage({
      jsonrpc: "2.0",
      error: { code: -32000, message: `转发失败：${error instanceof Error ? error.message : String(error)}` },
      id: null,
    });
  });
};

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", chunk => {
  buffer += chunk;
  const lines = buffer.split(/\r?\n/);
  buffer = lines.pop() || "";
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) enqueue(trimmed);
  }
});
process.stdin.on("end", () => {
  const trimmed = buffer.trim();
  if (trimmed) enqueue(trimmed);
});
