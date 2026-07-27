import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const project = fileURLToPath(new URL("../..", import.meta.url));
const prepareLocal = readFileSync(`${project}/offchain/bot/prepare-local.js`, "utf8");
const localDev = readFileSync(`${project}/scripts/local-dev.sh`, "utf8");
const compose = readFileSync(`${project}/compose.devnet.yaml`, "utf8");

test("enables both workers with independent state in Localnet automation", () => {
  assert.match(prepareLocal, /BOT_CLOB_ENABLED:[\s\S]*BOT_MEME_ENABLED:/);
  assert.match(prepareLocal, /BOT_MEME_TEMPLATE_ID: deployment\.meme\?\.templateId/);
  assert.match(localDev, /--meme-state "\$MEME_BOT_STATE_FILE"/);
  assert.match(localDev, /rm -f "\$BOT_STATE_FILE" "\$MEME_BOT_STATE_FILE"/);
});

test("persists CLOB and Meme Bot state in the Docker Bot volume", () => {
  assert.match(compose, /BOT_STATE_FILE: \/app\/offchain\/state\/bot-state\.json/);
  assert.match(
    compose,
    /BOT_MEME_STATE_FILE: \/app\/offchain\/state\/meme-bot-state\.json/,
  );
  assert.match(compose, /bot_state:\/app\/offchain\/state/);
});
