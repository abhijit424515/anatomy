import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { basename, dirname, extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HOME = process.env.ANATOMY_HOME ?? join(homedir(), ".anatomy");
const PORT = Number(process.env.ANATOMY_PORT ?? 4747);
const REGISTRY = join(HOME, "pages.json");
const TYPES = { ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".pdf": "application/pdf", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg" };
const RELOAD = `<script>(() => { let seen; setInterval(async () => { if (document.hidden) return; try { const reply = await fetch("__version", { cache: "no-store" }); if (!reply.ok) return; const now = await reply.text(); if (seen && now !== seen) location.reload(); seen = now; } catch {} }, 1000); })();</script>`;

const pages = () => {
  try {
    return JSON.parse(readFileSync(REGISTRY, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
};
const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

function answer(request, response) {
  const send = (status, type, body, extra = {}) => response.writeHead(status, { "content-type": type, "cache-control": "no-store", ...extra }).end(body);
  const missing = () => send(404, "text/plain", "Not found");
  if (!["localhost", "127.0.0.1"].includes((request.headers.host ?? "").split(":")[0])) return send(403, "text/plain", "Forbidden");
  try {
    const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (path === "/__anatomy") return send(200, "text/plain", HOME);
    const known = pages();
    if (path === "/") return send(200, TYPES[".html"], `<!doctype html><title>Anatomy figures</title><ul>${Object.keys(known).map((name) => `<li><a href="/${name}/">${escape(name)}</a></li>`).join("")}</ul>`);
    const [, name, ...rest] = path.split("/");
    if (!Object.hasOwn(known, name)) return missing();
    if (!rest.length) return send(302, "text/plain", "", { location: `/${name}/` });
    const page = realpathSync(known[name]);
    const file = rest.join("/");
    if (file === "__version") return send(200, "text/plain", String(statSync(page).mtimeMs));
    if (!file) return send(200, TYPES[".html"], readFileSync(page, "utf8") + RELOAD);
    const target = realpathSync(join(dirname(page), file));
    const type = TYPES[extname(target)];
    if (!type || !target.startsWith(dirname(page) + sep)) return missing();
    return send(200, type, readFileSync(target));
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "EISDIR"].includes(error.code) || error instanceof URIError) return missing();
    return send(500, "text/plain", error.message);
  }
}

const running = () => fetch(`http://127.0.0.1:${PORT}/__anatomy`, { signal: AbortSignal.timeout(2000) }).then((reply) => reply.text(), () => null);

async function publish(file, name) {
  const page = realpathSync(file);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`name ${name} must be lowercase letters, digits and dashes; pass --name`);
  if (extname(page) !== ".html") throw new Error(`${file} is not an .html page`);
  const known = pages();
  if (known[name] && known[name] !== page) console.log(`${name} now points to ${page} instead of ${known[name]}`);
  mkdirSync(HOME, { recursive: true });
  writeFileSync(`${REGISTRY}.${process.pid}`, JSON.stringify({ ...known, [name]: page }, null, 2));
  renameSync(`${REGISTRY}.${process.pid}`, REGISTRY);
  let owner = await running();
  if (owner === null) {
    spawn(process.execPath, [fileURLToPath(import.meta.url), "--listen"], { detached: true, stdio: "ignore", cwd: HOME }).unref();
    for (let tries = 0; tries < 50 && owner === null; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      owner = await running();
    }
  }
  if (owner !== HOME) throw new Error(`port ${PORT} is in use by something else; set ANATOMY_PORT to another port`);
  const url = `http://localhost:${PORT}/${name}/`;
  const reply = await fetch(url);
  if (!reply.ok || (await reply.text()) !== readFileSync(page, "utf8") + RELOAD) throw new Error(`${url} does not serve ${page}`);
  console.log(`serving ${page}\n${url}`);
}

const [file, flag, given] = process.argv.slice(2);
if (file === "--listen") createServer(answer).listen(PORT, "127.0.0.1");
else if (!file || (flag && (flag !== "--name" || !given))) {
  console.error("usage: node scripts/serve.mjs page.html [--name figure-name]");
  process.exitCode = 1;
} else {
  await publish(file, given ?? basename(file, ".html").toLowerCase()).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
