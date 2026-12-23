import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { pageHtml, plateHtml } from "../kit/iso-kit.mjs";
import { kitScript, stepsScript } from "./inline-kit.mjs";

const execute = promisify(execFile);
const drive = fileURLToPath(new URL("drive.mjs", import.meta.url));
const drawing = '<svg class="iso-svg" viewBox="0 0 600 300"><path class="iso-halo" d="M200 200h200v60h-200z"/><rect id="part" x="250" y="100" width="100" height="100" fill="gray"/></svg>';

async function run(options, actions, flags = []) {
  const directory = await mkdtemp(join(tmpdir(), "anatomy-steps-"));
  try {
    const page = join(directory, "figure.html");
    const file = join(directory, "actions.json");
    const live = `window.shown = []; window.deck = mountSteps({ plate: document.querySelector(".iso-plate"), count: 4, show: (index) => { shown.push([index, performance.now()]); }, ${options} });`;
    await writeFile(page, pageHtml({ title: "Steps", body: `${plateHtml({ fig: "Fig 1", body: drawing })}<p id="outside">Outside</p>`, script: kitScript() + stepsScript() + live }));
    await writeFile(file, JSON.stringify(actions));
    const { stdout } = await execute(process.execPath, [drive, page, "--actions", file, ...flags], { timeout: 30000 });
    assert.match(stdout, /console: clean/);
    return [...stdout.matchAll(/^eval: (.*)$/gm)].map((match) => JSON.parse(match[1]));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const index = ["eval", "deck.state().index"];

describe("steps", { concurrency: 4 }, () => {
  test("the right half of the background moves forward and the left half back", async () => {
    const seen = await run("auto: false", [["click", ".iso-plate", 0.9, 0.3], index, ["click", ".iso-plate", 0.6, 0.3], index, ["click", ".iso-plate", 0.1, 0.3], index]);
    assert.deepEqual(seen, [1, 2, 1]);
  });

  test("drawn parts and the page outside the box do nothing, and the halo counts as background", async () => {
    const seen = await run("auto: false, start: 1", [["click", "#part"], index, ["click", "#outside"], index, ["click", ".iso-halo", 0.9, 0.9], index]);
    assert.deepEqual(seen, [1, 1, 2]);
  });

  test("the ends hold and a drag is not a click", async () => {
    const seen = await run("auto: false", [["click", ".iso-plate", 0.1, 0.3], index, ["drag", ".iso-plate", 0.6, 0.3, 0.9, 0.3], index, ["eval", "deck.go(3).then(() => 3)"], ["click", ".iso-plate", 0.9, 0.3], index]);
    assert.deepEqual(seen, [0, 0, 3, 3]);
  });

  test("auto-play waits half a second by default and stops on the last step", async () => {
    const [gaps, state] = await run("auto: true", [["until", "deck.state().index === 3 && !deck.state().auto", 5000], ["eval", "shown.slice(1).map((entry, at) => entry[1] - shown[at][1])"], ["eval", "deck.state()"]]);
    assert.equal(gaps.length, 3);
    for (const gap of gaps) assert.ok(gap >= 495 && gap < 900, `gap ${gap}`);
    assert.equal(state.delay, 0.5);
  });

  test("the delay starts after a step has settled", async () => {
    const [gap] = await run("auto: true, show: (index) => new Promise((done) => { shown.push([index, performance.now()]); setTimeout(done, 400); })", [["until", "shown.length > 1", 5000], ["eval", "shown[1][1] - shown[0][1]"]]);
    assert.ok(gap >= 890, `gap ${gap}`);
  });

  test("the slider changes the delay and the button switches auto-play", async () => {
    const slide = 'const input = document.querySelector(".iso-steps input"); input.value = "2"; input.dispatchEvent(new Event("input")); [deck.state().delay, document.querySelector(".iso-steps output").textContent]';
    const pressed = 'document.querySelector(".iso-steps button").getAttribute("aria-pressed")';
    const seen = await run("auto: false", [["wait", 700], index, ["eval", slide], ["click", ".iso-steps button"], ["eval", pressed], ["wait", 1000], index, ["until", "deck.state().index === 1", 4000], index, ["click", ".iso-steps button"], ["eval", pressed]]);
    assert.deepEqual(seen, [0, [2, "2.0 s"], "true", 0, 1, "false"]);
  });

  test("moving by hand switches auto-play off", async () => {
    const seen = await run("auto: true, delay: 5", [["click", ".iso-plate", 0.9, 0.3], ["eval", "[deck.state().index, deck.state().auto]"]]);
    assert.deepEqual(seen, [[1, false]]);
  });

  test("arrow keys step, and reduced motion starts without auto-play", async () => {
    const seen = await run("auto: true", [["wait", 800], index, ["key", "ArrowRight"], index, ["key", "ArrowLeft"], index], ["--reduced"]);
    assert.deepEqual(seen, [0, 1, 0]);
  });

  test("auto-play is off by default", async () => {
    const seen = await run("", [["wait", 1200], ["eval", "[deck.state().index, deck.state().auto]"]]);
    assert.deepEqual(seen, [[0, false]]);
  });

  test("clicks stay inside a chapter at both ends", async () => {
    const seen = await run("stopAt: (index) => index === 1", [["click", ".iso-plate", 0.9, 0.3], index, ["click", ".iso-plate", 0.9, 0.3], index, ["eval", "deck.go(2); 2"], ["click", ".iso-plate", 0.1, 0.3], index, ["click", ".iso-plate", 0.9, 0.3], index]);
    assert.deepEqual(seen, [1, 1, 2, 2, 3]);
  });

  test("auto-play stops at the end of a chapter and the button replays that chapter", async () => {
    const seen = await run("stopAt: (index) => index === 1, start: 2, delay: 0.1, auto: true", [["until", "!deck.state().auto", 4000], index, ["click", ".iso-steps button"], ["until", "!deck.state().auto", 4000], ["eval", "shown.map((entry) => entry[0])"]]);
    assert.deepEqual(seen, [3, [2, 3, 2, 3]]);
  });

  test("auto-play picks the deck up again after a hold", async () => {
    const seen = await run("delay: 5", [["eval", "deck.hold(); deck.setDelay(0.1); deck.state().auto"], ["wait", 400], index, ["click", ".iso-steps button"], ["until", "deck.state().index === 3", 4000], index]);
    assert.deepEqual(seen, [false, 0, 3]);
  });
});
