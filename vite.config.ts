import { defineConfig, type Plugin } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

function loadDotEnv(): void {
  for (const file of [".env", ".env.local"]) {
    const full = resolve(process.cwd(), file);
    if (!existsSync(full)) continue;
    const content = readFileSync(full, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

function localNetlifyApiPlugin(): Plugin {
  const routeMap: Record<string, string> = {
    "/api/session": "/netlify/functions/session.ts",
    "/api/submit": "/netlify/functions/submit.ts",
    "/api/leaderboard": "/netlify/functions/leaderboard.ts",
    "/api/replay": "/netlify/functions/replay.ts",
    "/api/admin-runs": "/netlify/functions/admin-runs.ts",
  };

  return {
    name: "local-netlify-api",
    configureServer(server) {
      loadDotEnv();
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        const urlStr = req.url ?? "/";
        const parsed = new URL(urlStr, "http://localhost:5173");
        const modulePath = routeMap[parsed.pathname];
        if (!modulePath) {
          next();
          return;
        }

        try {
          const mod = await server.ssrLoadModule(modulePath);
          const handler = mod.default as (request: Request, context: { ip?: string }) => Promise<Response>;
          const method = (req.method ?? "GET").toUpperCase();
          const bodyBuf = method === "GET" || method === "HEAD" ? undefined : await readBody(req);

          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) headers.append(k, item);
            } else if (v !== undefined) {
              headers.set(k, v);
            }
          }

          const webReq = new Request(parsed.toString(), {
            method,
            headers,
            body: bodyBuf && bodyBuf.length > 0 ? new Uint8Array(bodyBuf) : undefined,
          });

          const ip = req.socket.remoteAddress ?? "127.0.0.1";
          const webRes = await handler(webReq, { ip });

          res.statusCode = webRes.status;
          webRes.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });
          const outBuf = Buffer.from(await webRes.arrayBuffer());
          res.end(outBuf);
        } catch (err) {
          console.error("[local-netlify-api]", err);
          res.statusCode = 500;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: "Local API error" }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [localNetlifyApiPlugin()],
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
