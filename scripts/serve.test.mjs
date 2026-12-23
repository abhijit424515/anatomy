import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import test from "node:test";

const execute = promisify(execFile);
const script = fileURLToPath(new URL("serve.mjs", import.meta.url));

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

async function withServer(use) {
  const root = await mkdtemp(join(tmpdir(), "anatomy-serve-"));
  const port = await freePort();
  const env = { ...process.env, ANATOMY_HOME: join(root, "home"), ANATOMY_PORT: String(port) };
  await mkdir(join(root, "home"));
  await mkdir(join(root, "figure"));
  const page = join(root, "figure", "pump.html");
  await writeFile(page, "<!doctype html><p>one</p>");
  const server = spawn(process.execPath, [script, "--listen"], { env, stdio: "ignore" });
  try {
    for (let tries = 0; tries < 50; tries++) {
      if (await fetch(`http://127.0.0.1:${port}/__anatomy`).then((reply) => reply.ok, () => false)) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await use({ root, page, base: `http://localhost:${port}`, port, serve: (...args) => execute(process.execPath, [script, ...args], { env }) });
  } finally {
    server.kill();
    await rm(root, { recursive: true, force: true });
  }
}

test("a page keeps its address across rebuilds and is never cached", async () => {
  await withServer(async ({ page, base, serve }) => {
    const first = await serve(page);
    assert.match(first.stdout, new RegExp(`${base}/pump/`));
    const before = await (await fetch(`${base}/pump/__version`)).text();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await writeFile(page, "<!doctype html><p>two</p>");
    const reply = await fetch(`${base}/pump/`);
    assert.equal(reply.headers.get("cache-control"), "no-store");
    assert.match(await reply.text(), /<p>two<\/p>/);
    assert.notEqual(await (await fetch(`${base}/pump/__version`)).text(), before);
    assert.equal((await serve(page)).stdout, first.stdout);
  });
});

test("only web files beside the page are served", async () => {
  await withServer(async ({ root, page, base, serve }) => {
    await writeFile(join(root, "figure", "pump.pdf"), "pdf");
    await writeFile(join(root, "figure", ".env"), "secret");
    await writeFile(join(root, "outside.json"), "secret");
    await symlink(join(root, "outside.json"), join(root, "figure", "link.json"));
    await serve(page, "--name", "water-pump");
    const status = async (path) => (await fetch(base + path)).status;
    assert.equal(await status("/water-pump/pump.pdf"), 200);
    for (const path of ["/water-pump/.env", "/water-pump/..%2foutside.json", "/water-pump/link.json", "/water-pump/%E0%A4%A", "/other/", "/constructor/"]) assert.equal(await status(path), 404, path);
  });
});

test("requests under another host name are refused", async () => {
  await withServer(async ({ port }) => {
    const [reply] = await once(get({ host: "127.0.0.1", port, path: "/", headers: { host: "evil.example" } }), "response");
    reply.resume();
    assert.equal(reply.statusCode, 403);
  });
});

test("bad names and missing pages fail", async () => {
  await withServer(async ({ page, serve }) => {
    await assert.rejects(serve(page, "--name", "../x"), /must be lowercase/);
    await assert.rejects(serve(`${page}.missing`), /ENOENT/);
    await assert.rejects(serve(), /usage/);
  });
});
