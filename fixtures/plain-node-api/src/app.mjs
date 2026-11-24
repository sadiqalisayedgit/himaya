// Request handling for a small files API, with no framework and no sockets, so it can be tested
// directly. Himaya fixture: two planted problems, marked HIMAYA-PLANTED. Never deploy this.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const FILES_DIR = fileURLToPath(new URL("../files/", import.meta.url));

function json(status, payload) {
  return { status, headers: { "content-type": "application/json" }, body: JSON.stringify(payload) };
}

function currentUser(store, headers) {
  const auth = headers["authorization"] ?? "";
  return auth.startsWith("Bearer ") ? store.users.get(auth.slice(7)) ?? null : null;
}

/** Handles one request: { method, url, headers, body } -> { status, headers, body }. */
export async function handle(store, req) {
  const url = new URL(req.url, "http://localhost");
  const user = currentUser(store, req.headers);

  if (req.method === "GET" && url.pathname === "/health") return json(200, { ok: true });

  if (req.method === "GET" && url.pathname === "/download") {
    if (!user) return json(401, { error: "sign in" });
    const name = url.searchParams.get("file") ?? "";
    // HIMAYA-PLANTED: path-traversal (the file name is joined to the folder without staying inside it)
    try {
      const data = await readFile(join(FILES_DIR, name), "utf8");
      return { status: 200, headers: { "content-type": "text/plain" }, body: data };
    } catch {
      return json(404, { error: "not found" });
    }
  }

  if (req.method === "GET" && url.pathname === "/me") {
    if (!user) return json(401, { error: "sign in" });
    return json(200, user);
  }

  if (req.method === "POST" && url.pathname === "/me") {
    if (!user) return json(401, { error: "sign in" });
    const changes = JSON.parse(req.body || "{}");
    // HIMAYA-PLANTED: role-from-body (every field in the body is copied, including role)
    Object.assign(user, changes);
    return json(200, user);
  }

  if (req.method === "GET" && url.pathname === "/admin/users") {
    if (!user || user.role !== "admin") return json(403, { error: "admins only" });
    return json(200, [...store.users.values()]);
  }

  return json(404, { error: "not found" });
}
