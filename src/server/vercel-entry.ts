/** Vercel function entry point (bundled into .vercel/output/functions/api.func). */
import type { IncomingMessage, ServerResponse } from "node:http";
import { buildDeps, ConfigError } from "./config.ts";
import { handle, type Deps } from "./http.ts";
import { log } from "./log.ts";
import { sendWebResponse, toWebRequest } from "./node-adapter.ts";

let deps: Deps | null = null;
let configError: string | null = null;
try {
  deps = buildDeps(process.env);
} catch (e) {
  configError = e instanceof ConfigError ? e.message : "configuration failed";
  log("error", "config_error", { error: configError });
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!deps) {
    await sendWebResponse(
      res,
      new Response(JSON.stringify({ error: "unavailable", message: "The game is being set up. Try again soon." }), {
        status: 503,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      }),
    );
    return;
  }
  const host = req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost";
  const request = await toWebRequest(req, `https://${Array.isArray(host) ? host[0] : host}`);
  await sendWebResponse(res, await handle(request, deps));
}
