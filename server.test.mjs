import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createTriageServer } from "./server.mjs";

let server;
let baseUrl;

before(async () => {
  server = createTriageServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

function postTriage(body, { raw = false } = {}) {
  return fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: raw ? body : JSON.stringify(body),
  });
}

test("returns invalid_input for empty, missing, non-string or malformed input", async () => {
  const cases = [
    {},
    { text: "" },
    { text: "   \n\t " },
    { text: null },
    { text: 42 },
    { text: ["доставка"] },
    [],
    null,
  ];

  for (const payload of cases) {
    const response = await postTriage(payload);
    assert.equal(response.status, 400, `payload: ${JSON.stringify(payload)}`);
    assert.deepEqual(await response.json(), { status: "invalid_input" });
  }

  const malformed = await postTriage('{"text":', { raw: true });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { status: "invalid_input" });
});

test("returns a ready topic and draft for valid model responses", async () => {
  const cases = [
    ["Когда вы доставите заказ?", "delivery"],
    ["Какая стоимость доставки?", "pricing"],
    ["Здравствуйте, расскажите о компании", "other"],
  ];

  for (const [text, topic] of cases) {
    const response = await postTriage({ text });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.status, "ready");
    assert.equal(data.topic, topic);
    assert.equal(typeof data.draft, "string");
    assert.ok(data.draft.trim().length > 0);
  }
});

test("falls back to manual_review for every failure scenario", async () => {
  const tags = ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"];

  for (const tag of tags) {
    const startedAt = Date.now();
    const response = await postTriage({ text: `Проверка сбоя ${tag}` });
    const elapsed = Date.now() - startedAt;

    assert.equal(response.status, 200, tag);
    assert.deepEqual(await response.json(), {
      status: "manual_review",
      topic: null,
      draft: null,
    }, tag);

    if (tag === "[timeout]") {
      assert.ok(
        elapsed < 1000,
        `timeout response took ${elapsed} ms; expected it before the 1200 ms mock delay`,
      );
    }
  }
});

test("serves the page and returns not_found for unknown routes", async () => {
  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Входящие заявки/);

  const missing = await fetch(`${baseUrl}/unknown`);
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { status: "not_found" });
});
