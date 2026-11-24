// Starts the files API on localhost. Himaya fixture: never deploy this.
import { createServer } from "node:http";
import { handle } from "./app.mjs";
import { createStore } from "./store.mjs";

const store = createStore();
const port = Number(process.env.PORT ?? 8766);

createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", async () => {
    const out = await handle(store, { method: req.method, url: req.url, headers: req.headers, body });
    res.writeHead(out.status, out.headers);
    res.end(out.body);
  });
}).listen(port, "127.0.0.1");
