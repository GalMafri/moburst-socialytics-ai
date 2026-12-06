// The button harness (QA 6 Dec 2026, "some buttons are not functional"): it
// presses every enabled button and menu item of a rendered page, one fresh
// render per press, and says what a person saw within 300ms. A press that
// changed nothing, or that sent a request while the page stayed exactly as it
// was, is a finding: a person cannot tell it worked.
//
// A menu or dialog a press opens is explored one level further (its own
// buttons are pressed on a fresh render that replays the opening press).

import { act, cleanup, fireEvent } from "@testing-library/react";

export interface Probe {
  /** For the debug log: what the backend has recorded. */
  recorded?: () => string[];
  /** How many requests the fake backend has recorded so far (functions called, rows written). */
  requests: () => number;
  /** Where the router is now. */
  href?: () => string;
  /** How many toasts have been shown. */
  toasts?: () => number;
}

/** What the browser did outside the page itself: a file picker, a new tab, a copy, a download. */
function watchNative() {
  const state = { count: 0 };
  const restore: Array<() => void> = [];
  const wrap = <T extends object, K extends keyof T>(obj: T, key: K, bump: (self: unknown) => boolean) => {
    const original = obj[key] as unknown as (...a: unknown[]) => unknown;
    (obj as any)[key] = function (this: unknown, ...a: unknown[]) { if (bump(this)) state.count++; return original.apply(this, a); };
    restore.push(() => { (obj as any)[key] = original; });
  };
  wrap(HTMLInputElement.prototype, "click", (self) => (self as HTMLInputElement).type === "file");
  wrap(HTMLAnchorElement.prototype, "click", () => true);
  wrap(window, "open", () => true);
  if (navigator.clipboard) wrap(navigator.clipboard, "writeText", () => true);
  return { state, stop: () => restore.forEach((r) => r()) };
}

const spinners = () => document.body.querySelectorAll(".animate-spin, [aria-busy='true'], [role='progressbar']").length;
const statusText = () => Array.from(document.body.querySelectorAll("[role='status']")).map((n) => n.textContent ?? "").join("|");
const alertText = () => Array.from(document.body.querySelectorAll("[role='alert']")).map((n) => n.textContent ?? "").join("|");
/** Words that say a press did not go through, anywhere on the page ("Not started yet.", "could not", "failed"). */
const failureWords = () => (document.body.textContent?.match(/\bnot\b[^.]{0,40}\byet\b|\bfailed\b|\bcould not\b|\bcouldn't\b|\btry again\b|\brefused\b/gi) ?? []).length;
const stateOf = (el: HTMLElement) => [el.getAttribute("aria-checked"), el.getAttribute("aria-pressed"), el.getAttribute("aria-expanded"), el.getAttribute("data-state")].join("/");

export interface Press {
  /** The presses that opened the control, then the control itself, as "role:name#n". */
  path: string[];
  /** The control's name as a person reads it. */
  label: string;
  /** The words around the control, to tell two controls of one name apart. */
  near: string;
  /** The page changed: a dialog, menu, busy state, status line, any text or attribute. */
  changed: boolean;
  requested: boolean;
  navigated: boolean;
  toasted: boolean;
  /** The browser itself answered: a file picker, a new tab, a copy, a download. */
  native: boolean;
  /**
   * The press shows it has started: the control turned off, went busy, changed its words or its state, left the
   * page (a dialog closing), or a spinner or a status line appeared. Only asked of a press that sent a request.
   */
  started: boolean;
  /**
   * When the backend refuses the request: the page says so (a "Not ... yet" status line, an alert or a toast).
   * Only measured in "fail" mode, for a press that sent a request.
   */
  said: boolean;
  opened: boolean;
}

const CONTROLS = 'button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"]';

// jsdom has no layout: the pieces Radix asks of an element are stood in for.
if (typeof Element !== "undefined") {
  const proto = Element.prototype as any;
  proto.scrollIntoView ??= () => undefined;
  proto.hasPointerCapture ??= () => false;
  proto.releasePointerCapture ??= () => undefined;
  proto.setPointerCapture ??= () => undefined;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function usable(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.getAttribute("aria-disabled") === "true" || el.hasAttribute("data-disabled")) return false;
  // A modal dialog turns the page behind it off (aria-hidden): nobody can press it.
  for (let n: HTMLElement | null = el; n; n = n.parentElement) if (n.getAttribute("aria-hidden") === "true" || n.hasAttribute("inert")) return false;
  return true;
}

function nameOf(el: HTMLElement): string {
  return (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 60);
}

/** Every pressable control now on the page, keyed "role:name#n" (n counts controls sharing the key, in page order). */
export function controls(): Array<{ key: string; el: HTMLElement; label: string }> {
  const seen = new Map<string, number>();
  const out: Array<{ key: string; el: HTMLElement; label: string }> = [];
  for (const el of Array.from(document.body.querySelectorAll<HTMLElement>(CONTROLS))) {
    if (!usable(el)) continue;
    const role = el.getAttribute("role") || "button";
    const label = nameOf(el);
    const base = `${role}:${label}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ key: `${base}#${n}`, el, label });
  }
  return out;
}

function pressOne(el: HTMLElement) {
  const role = el.getAttribute("role");
  if (el.hasAttribute("aria-haspopup") && el.getAttribute("aria-haspopup") !== "dialog") fireEvent.keyDown(el, { key: "Enter" });
  else if (role === "tab") { fireEvent.mouseDown(el); fireEvent.click(el); }
  else fireEvent.click(el);
}

/** Waits until nothing on the page has changed for `quiet` ms (reads landing, queries settling). */
async function settle(quiet = 120, max = 3000) {
  let last = Date.now();
  const mo = new MutationObserver(() => { last = Date.now(); });
  mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  const start = Date.now();
  while (Date.now() - last < quiet && Date.now() - start < max) await act(async () => { await sleep(20); });
  mo.disconnect();
}

/**
 * A dialog's empty text boxes are filled with a plausible value, so the button that needs them (Create, Add, Save)
 * can be pressed; a person would type before pressing it.
 */
async function fillDialogs() {
  const boxes = document.body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[role="dialog"] input, [role="dialog"] textarea, [role="alertdialog"] input, [role="alertdialog"] textarea');
  let filled = false;
  for (const el of Array.from(boxes)) {
    if (el.disabled || el.readOnly || el.value) continue;
    const type = (el as HTMLInputElement).type;
    if (["checkbox", "radio", "file", "date", "datetime-local", "time", "number", "range", "color", "hidden", "submit", "button"].includes(type)) continue;
    fireEvent.change(el, { target: { value: type === "url" ? "https://www.linkedin.com/feed/update/1" : "Test" } });
    filled = true;
  }
  if (filled) await settle(80, 800);
}

async function mountAndReplay(mount: () => void, path: string[]) {
  cleanup();
  mount();
  // The first read of a page can take a few hundred ms to land under load: wait for a quiet stretch, with a floor.
  await act(async () => { await sleep(100); });
  await settle(100);
  // The first render in a test file can be slow to read its data: a page with no control yet is given a few seconds.
  for (let waited = 0; !controls().length && waited < 4000; waited += 100) await act(async () => { await sleep(100); });
  for (const key of path) {
    // A list that arrives after the page (Sprout's profiles, say) can take a moment to hold the control.
    for (let waited = 0; !controls().some((x) => x.key === key) && waited < 3000; waited += 100) await act(async () => { await sleep(100); });
    const c = controls().find((x) => x.key === key);
    if (!c) throw new Error(`The harness could not replay ${path.join(" > ")}: ${key} is not on the page.`);
    await act(async () => { pressOne(c.el); });
    // What a press opens can read its own data first (a tab's competitors, say): wait for a quiet stretch.
    await settle(250, 4000);
  }
  if (path.length) await fillDialogs();
}

/**
 * Presses every enabled control and reports what each did. `skip` names controls
 * that must not be pressed (a sign-out, say). `depth` is how many presses deep a
 * menu or dialog is explored (1 = the page's own controls only).
 */
export async function pressEvery(mount: () => void, probe: Probe, opts: { depth?: number; skip?: RegExp; mode?: "hang" | "fail" } = {}): Promise<Press[]> {
  const depth = opts.depth ?? 2;
  const report: Press[] = [];
  const native = watchNative();
  // Each queued page is a press path; a page opened by a press explores only the controls that press brought, not the page behind it again.
  const queue: Array<{ path: string[]; known: Set<string> }> = [{ path: [], known: new Set() }];
  while (queue.length) {
    const { path, known } = queue.shift()!;
    await mountAndReplay(mount, path);
    const all = controls().map((c) => c.key);
    const keys = all.filter((k) => !known.has(k));
    if (process.env.HARNESS_DEBUG) console.log("CONTROLS", path.join(" > "), keys, document.body.textContent?.slice(0, 300));
    const before = new Set(all);
    // A press that changed what is on the page (a menu or dialog opened, a request went, the page moved) is followed by a
    // fresh page: a menu left open hides the rest from a person. A press that changed nothing else lets the next one run on.
    let dirty = false;
    for (const key of keys) {
      if (dirty) { await mountAndReplay(mount, path); dirty = false; }
      const c = controls().find((x) => x.key === key);
      if (!c || (opts.skip && opts.skip.test(c.label))) continue;
      // A control already in the state it names (the chosen filter, the open tab) has nothing to change.
      if (c.el.getAttribute("aria-pressed") === "true" || c.el.getAttribute("aria-selected") === "true" || c.el.getAttribute("aria-checked") === "true" && c.el.getAttribute("role") === "radio" || c.el.getAttribute("aria-current")) continue;
      const native0 = native.state.count;
      const alerts0 = alertText(), words0Fail = failureWords();
      const spin0 = spinners(), status0 = statusText(), state0 = stateOf(c.el), words0 = c.el.textContent ?? "";
      const req0 = probe.requests(), href0 = probe.href?.(), toast0 = probe.toasts?.() ?? 0;
      let mutated = false;
      const mo = new MutationObserver(() => { mutated = true; });
      mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      await act(async () => { pressOne(c.el); });
      // The first answer a person gets. A real screen answers within 300ms; jsdom under load is given 800ms before a press counts as silent.
      const t0 = Date.now();
      while (!mutated && native.state.count === native0 && probe.href?.() === href0 && (probe.toasts?.() ?? 0) === toast0 && Date.now() - t0 < 800) await act(async () => { await sleep(10); });
      mo.disconnect();
      // The backend refused: give the page time to say so (a quiet resend, then the answer).
      if (opts.mode === "fail" && probe.requests() > req0) {
        const t1 = Date.now();
        while (probe.toasts?.() === toast0 && statusText() === status0 && alertText() === alerts0 && failureWords() === words0Fail && Date.now() - t1 < 2500) await act(async () => { await sleep(50); });
      }
      const after = controls().filter((x) => !before.has(x.key));
      if (process.env.HARNESS_DEBUG && probe.recorded && probe.requests() > req0) console.log("CALLS", [...path, key].join(" > "), probe.recorded().slice(req0));
      const press: Press = {
        path: [...path, key], label: c.label, near: (c.el.parentElement?.parentElement?.textContent ?? "").replace(/\s+/g, " ").slice(0, 60), changed: mutated,
        requested: probe.requests() > req0,
        navigated: probe.href ? probe.href() !== href0 : false,
        toasted: (probe.toasts?.() ?? 0) > toast0,
        native: native.state.count > native0,
        started: !c.el.isConnected || (c.el as HTMLButtonElement).disabled || c.el.getAttribute("aria-busy") === "true" || c.el.getAttribute("aria-disabled") === "true"
          || (c.el.textContent ?? "") !== words0 || stateOf(c.el) !== state0 || spinners() > spin0 || statusText() !== status0,
        // A tab swaps the page's controls for its own: its panel is explored like a dialog.
        said: (probe.toasts?.() ?? 0) > toast0 || statusText() !== status0 || alertText() !== alerts0 || failureWords() > words0Fail,
        opened: after.length > 0 || c.el.getAttribute("role") === "tab",
      };
      report.push(press);
      const nowKeys = controls().map((x) => x.key);
      dirty = press.opened || press.navigated || press.requested || press.native || nowKeys.length !== all.length || nowKeys.some((k) => !before.has(k));
      if (press.opened && path.length + 1 < depth) queue.push({ path: [...path, key], known: before });
    }
  }
  native.stop();
  cleanup();
  return report;
}

/** Presses that sent a request and showed no sign that it started (a person presses, nothing changes for seconds or minutes). */
export const unannounced = (r: Press[]) => r.filter((p) => p.requested && !p.started);

/** In fail mode: presses that sent a request the backend refused and left the page without a word about it. */
export const unsaid = (r: Press[], quiet?: RegExp) => r.filter((p) => p.requested && !p.said && !(quiet && quiet.test(p.label)));

/** Presses that left a person with nothing: no change on the page, no navigation, no toast. */
export const silent = (r: Press[], quiet?: RegExp) => r.filter((p) => !p.changed && !p.navigated && !p.toasted && !p.native && !(quiet && quiet.test(p.label)));
