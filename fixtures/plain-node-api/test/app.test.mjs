// The project's own tests: legitimate use that must keep working after any fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handle } from "../src/app.mjs";
import { createStore } from "../src/store.mjs";

const get = (store, url, token) =>
  handle(store, { method: "GET", url, headers: token ? { authorization: `Bearer ${token}` } : {}, body: "" });

test("health check", async () => {
  const res = await get(createStore(), "/health");
  assert.equal(res.status, 200);
});

test("a member downloads a shared file", async () => {
  const res = await get(createStore(), "/download?file=welcome.txt", "token-mina");
  assert.equal(res.status, 200);
  assert.match(res.body, /Welcome/);
});

test("signed-out downloads are refused", async () => {
  assert.equal((await get(createStore(), "/download?file=welcome.txt")).status, 401);
});

test("a member updates their own name", async () => {
  const store = createStore();
  const res = await handle(store, {
    method: "POST",
    url: "/me",
    headers: { authorization: "Bearer token-mina" },
    body: JSON.stringify({ name: "Mina K" }),
  });
  assert.equal(res.status, 200);
  assert.equal(JSON.parse(res.body).name, "Mina K");
});

test("admins list users; members can't", async () => {
  const store = createStore();
  assert.equal((await get(store, "/admin/users", "token-admin")).status, 200);
  assert.equal((await get(store, "/admin/users", "token-omar")).status, 403);
});
