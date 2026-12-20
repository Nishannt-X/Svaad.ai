/** Run from the repository root with bun instamart-local.ts. */
import { randomBytes } from "node:crypto";
import { join } from "node:path";

const web = "http://localhost:3010";
const api = "http://localhost:8790";
const node = Bun.which("node");
if (!node) throw new Error("Install Node.js 22 or newer for Next.js.");

for (const dir of ["packages/contracts", "services/realtime", "apps/web"]) {
  const result = Bun.spawnSync([process.execPath, "install", "--frozen-lockfile"], {
    cwd: join(import.meta.dir, dir), stdout: "inherit", stderr: "inherit",
  });
  if (!result.success) throw new Error("Dependency installation failed in " + dir);
}

console.log("Live Swiggy Instamart. Cart changes and purchases are real. Stop before adding items for a search-only test.");
const backend = Bun.spawn([process.execPath, "src/server.ts"], {
  cwd: join(import.meta.dir, "services/realtime"),
  stdout: "inherit", stderr: "inherit",
  env: {
    ...process.env, HOST: "127.0.0.1", PORT: "8790", STAGE: "local",
    PUBLIC_BASE_URL: api, WEB_ORIGINS: web, AUTH_MODE: "local",
    AUTH_SECRET: randomBytes(48).toString("hex"),
    INSTAMART_TOKEN_KEY: randomBytes(48).toString("hex"),
    INSTAMART_MODE: "live", INSTAMART_MCP_URL: "https://mcp.swiggy.com/im",
    INSTAMART_CLIENT_ID: "", STORE: "memory", MEMORY_STORE_FILE: "",
  },
});
const frontend = Bun.spawn([node, "node_modules/next/dist/bin/next", "dev", "-p", "3010", "--hostname", "127.0.0.1"], {
  cwd: join(import.meta.dir, "apps/web"),
  stdout: "inherit", stderr: "inherit",
  env: { ...process.env, NEXT_PUBLIC_SVAAD_API_URL: api },
});
function stop() {
  for (const child of [frontend, backend]) if (child.exitCode === null) child.kill();
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
console.log("Open " + web + "/auth?mode=signup&next=/fridge and create a temporary local account.");
const code = await Promise.race([backend.exited, frontend.exited]);
stop();
await Promise.allSettled([backend.exited, frontend.exited]);
process.exitCode = code;
