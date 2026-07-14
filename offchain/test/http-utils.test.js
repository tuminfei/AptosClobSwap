import assert from "node:assert/strict";
import test from "node:test";
import { readJsonResponse } from "../../frontend/http-utils.mjs";

test("parses successful JSON responses", async () => {
  const result = await readJsonResponse(new Response('{"value":"7"}', { status: 200 }));
  assert.deepEqual(result, { value: "7" });
});

test("turns Aptos plain-text rate limits into an actionable error", async () => {
  const response = new Response("Per anonymous IP rate limit exceeded.", { status: 429 });
  await assert.rejects(readJsonResponse(response, "View failed"), /rate-limit window/);
});
