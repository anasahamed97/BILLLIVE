import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { NextConfig } from "next";

const require = createRequire(import.meta.url);
const loadConfig = require("next/dist/server/config").default as (
  phase: string,
  dir: string
) => Promise<NextConfig>;

test("next.config.ts sets X-Frame-Options on all routes", async () => {
  const nextConfig = await loadConfig("phase-production-server", process.cwd());
  assert.equal(typeof nextConfig.headers, "function");
  const rules = await nextConfig.headers!();
  const catchAll = rules.find((r) => r.source === "/:path*");
  assert.ok(catchAll, "Expected a /:path* header rule");
  const xFrame = catchAll.headers.find(
    (h) => h.key.toLowerCase() === "x-frame-options"
  );
  assert.ok(xFrame, "Expected X-Frame-Options header");
  assert.match(xFrame.value, /^(DENY|SAMEORIGIN)$/i);
});
