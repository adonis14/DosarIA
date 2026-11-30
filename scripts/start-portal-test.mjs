#!/usr/bin/env node
/**
 * Starts the built app in LOCAL PUBLIC-DATA TEST MODE on http://127.0.0.1:3200
 * (see src/server/monitoring/public-test.ts). Run `npm run build` first.
 *
 *   npm run portal:test
 *
 * The court portal is called over plain HTTP, so this only ever listens on
 * this computer, with automatic checks and AI off. The app itself refuses
 * every case that is not listed in PORTAL_PUBLIC_TEST_CASES (.env.local), and
 * it validates these settings again (src/lib/env.ts).
 *
 * It uses 127.0.0.1 and not "localhost" so that its sign-in is separate from
 * the simulated demo's (browsers share cookies between ports of one host).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const HOST = "127.0.0.1";
const PORT = "3200";

if (!existsSync(".next/BUILD_ID")) {
  console.error("No build found. Run: npm run build");
  process.exit(1);
}
if (!process.env.PORTAL_PUBLIC_TEST_CASES) {
  console.error('Add PORTAL_PUBLIC_TEST_CASES="number@court;number@court" to .env.local (public cases only, at most 10).');
  process.exit(1);
}

const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", HOST, "--port", PORT], {
  stdio: "inherit",
  env: {
    ...process.env,
    APP_URL: `http://${HOST}:${PORT}`,
    COURT_DATA_PROVIDER: "portaljust_http_test",
    // The shortest wait the app allows between two checks of the same case.
    PORTAL_JUST_MIN_INTERVAL_MINUTES: "15",
    PORTAL_JUST_INTEGRATION_APPROVED: "false",
    SCHEDULED_CHECKS_ENABLED: "false",
    AI_PROVIDER_ENABLED: "false",
  },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
console.log(`TEST MODE: real PUBLIC court data over an unsecured connection. Open http://${HOST}:${PORT}`);
