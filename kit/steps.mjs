export const STEPS_CSS = `.iso-steps{display:flex;flex-wrap:wrap;align-items:center;gap:8px 18px;margin:12px 0;color:var(--anatomy-text);font-size:13px;line-height:1.4}
.iso-steps button{min-height:34px;padding:0 12px;border:1px solid var(--anatomy-mid);border-radius:6px;background:var(--anatomy-card);color:var(--anatomy-strong);font:inherit;cursor:pointer}
.iso-steps button[aria-pressed="true"]{border-color:var(--anatomy-strong);background:var(--anatomy-strong);color:var(--anatomy-card)}
.iso-steps button:focus-visible,.iso-steps input:focus-visible{outline:2px solid var(--anatomy-blue);outline-offset:2px}
.iso-steps label{display:inline-flex;align-items:center;gap:9px}
.iso-steps input{width:130px;margin:0;accent-color:var(--anatomy-strong)}
.iso-steps output{min-width:3.4em;color:var(--anatomy-strong);font-variant-numeric:tabular-nums}
.iso-steps-count{margin-left:auto;font-variant-numeric:tabular-nums}
.iso-plate[data-steps]{cursor:pointer;touch-action:manipulation}
.iso-plate[data-steps] svg *:not(.iso-halo){cursor:default}
.iso-plate[data-steps]:focus-visible{outline:2px solid var(--anatomy-blue);outline-offset:4px}`;

export function onBackground(target, plate) {
  const control = target.closest("a,button,input,select,textarea,label,summary,[role=button],[data-step-ignore]");
  if (control && control !== plate && plate.contains(control)) return false;
  const svg = target.closest("svg");
  return !svg || target === svg || Boolean(target.closest(".iso-halo"));
}

export function mountSteps({ plate, count, show, bar, label = (index) => `Step ${index + 1} of ${count}`, stopAt = () => false, start = 0, delay = 0.5, maxDelay = 5, auto = false }) {
  const page = plate.ownerDocument;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const events = new AbortController();
  const on = (element, name, listener) => element.addEventListener(name, listener, { signal: events.signal });
  const style = page.createElement("style");
  style.textContent = STEPS_CSS;
  const controls = page.createElement("div");
  controls.className = "iso-steps";
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Steps");
  controls.innerHTML = `<button type="button">Auto-play</button><label>Delay between steps <input type="range" min="0" max="${maxDelay}" step="0.1" value="${delay}"><output></output></label><span class="iso-steps-count" aria-live="polite"></span>`;
  const [toggle, slider, amount, counter] = ["button", "input", "output", ".iso-steps-count"].map((name) => controls.querySelector(name));
  if (bar) bar.append(style, controls);
  else (plate.closest(".iso-figure") ?? plate).after(style, controls);
  plate.toggleAttribute("data-steps", true);
  if (!plate.querySelector('[tabindex="0"]') && !plate.hasAttribute("tabindex")) plate.tabIndex = 0;

  let index = start, playing = auto && !calm, wait = delay, visible = true, settled = false, held = false, turn = 0, timer = 0, pressed = null;
  const opens = (at) => at === 0 || stopAt(at - 1);
  const final = () => index === count - 1 || stopAt(index);
  const opening = () => {
    let at = index;
    while (!opens(at)) at--;
    return at;
  };
  const paint = () => {
    toggle.setAttribute("aria-pressed", String(playing));
    amount.textContent = `${wait.toFixed(1)} s`;
    slider.setAttribute("aria-valuetext", `${wait.toFixed(1)} seconds`);
    if (counter.textContent !== label(index)) counter.textContent = label(index);
  };
  const arm = () => {
    clearTimeout(timer);
    if (!playing || !settled || !visible) return;
    if (final()) playing = false;
    else timer = setTimeout(() => go(index + 1), wait * 1000);
    paint();
  };
  async function go(next) {
    const mine = ++turn;
    clearTimeout(timer);
    index = Math.min(count - 1, Math.max(0, next));
    settled = held = false;
    paint();
    await show(index, { calm });
    if (mine !== turn) return;
    settled = true;
    arm();
  }
  const setAuto = (value) => {
    playing = value;
    paint();
    if (playing && held) go(index);
    else if (playing && settled && final()) go(opening());
    else arm();
  };
  const move = (by) => {
    setAuto(false);
    if (by > 0 ? !final() : !opens(index)) go(index + by);
  };
  const setDelay = (seconds) => {
    wait = Math.min(maxDelay, Math.max(0, seconds));
    slider.value = String(wait);
    paint();
    arm();
  };
  const keys = (event) => {
    if (event.defaultPrevented || event.target === slider || (event.key !== "ArrowRight" && event.key !== "ArrowLeft")) return;
    event.preventDefault();
    move(event.key === "ArrowRight" ? 1 : -1);
  };

  on(toggle, "click", () => setAuto(!playing));
  on(slider, "input", () => setDelay(Number(slider.value)));
  on(plate, "keydown", keys);
  on(controls, "keydown", keys);
  on(plate, "pointerdown", (event) => { pressed = [event.clientX, event.clientY]; });
  on(plate, "click", (event) => {
    const dragged = pressed && Math.hypot(event.clientX - pressed[0], event.clientY - pressed[1]) > 6;
    pressed = null;
    if (dragged || !onBackground(event.target, plate)) return;
    const box = plate.getBoundingClientRect();
    move(event.clientX >= box.left + box.width / 2 ? 1 : -1);
  });
  const watcher = new IntersectionObserver((entries) => { visible = entries[entries.length - 1].isIntersecting; arm(); });
  watcher.observe(plate);
  go(start);

  return {
    go, next: () => move(1), back: () => move(-1), setAuto, setDelay,
    hold: () => { turn++; held = true; settled = false; playing = false; clearTimeout(timer); paint(); },
    state: () => ({ index, auto: playing, delay: wait, settled }),
    destroy: () => { turn++; clearTimeout(timer); events.abort(); watcher.disconnect(); style.remove(); controls.remove(); plate.removeAttribute("data-steps"); },
  };
}
