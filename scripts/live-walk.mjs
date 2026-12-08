#!/usr/bin/env node
// scripts/live-walk.mjs
//
// A read-only walk through the live app, signed in, for every client type
// (Lital, 8 Dec 2026: "every week when i go over the app with the social team
// i find something else"). It opens every page and records what a person
// would trip over, without clicking anything:
//   * errors in the browser console and uncaught page errors
//   * requests that fail (4xx/5xx from Supabase or the functions)
//   * a page still loading after 25 seconds
//   * broken words on screen: undefined, NaN, null, [object Object], Invalid Date
//   * the functions a page calls only by being opened; a name that looks like
//     paid work is blocked before it leaves the browser, and reported
//   * at phone width, a page wider than the screen
// No model runs; a run costs nothing. Results go to qa-live/<time>/.
//
// First run:  node scripts/live-walk.mjs --login
//   A Chrome window opens on the app with its own profile (~/.socialytics-live-walk).
//   Sign in through the Moburst portal, then close the window. Nothing is read
//   from the session; later runs reuse the profile.
// Then:       node scripts/live-walk.mjs [--only <client name>] [--phone]
//   Client ids come from SOCIALYTICS_CLIENT_IDS (comma separated) or qa-live/clients.txt (one per line).
//   Each run writes qa-live/<time>/summary.md: every kind of finding once, with how many pages showed it.
// Summary of an earlier run: node scripts/live-walk.mjs --summarize qa-live/<time>

import { chromium } from "playwright";
import { mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const APP = process.env.SOCIALYTICS_APP ?? "https://socialytics.moburst.ai";
const PROFILE = join(homedir(), ".socialytics-live-walk");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

/**
 * What a page may send just by being opened. A POST to a function goes through only when the function is a read
 * (READ_FNS) or the body's action is one (READ_ACTIONS: the calendar's week_preview, for one, is an estimate). Anything
 * else is stopped before it leaves the browser and recorded as "blocked": the walk never starts paid work.
 */
const READ_FNS = new Set(["sprout-analytics", "sprout-profiles", "google-auth", "higgsfield-auth", "post-preview"]);
const READ_ACTIONS = /^(list|get|status|read|view|check|preview|week_preview|shot_brief|estimate|quote)(_|$)/;
/** Function and action pairs that spend nothing and are part of opening a page: the thought leadership pages requeue their own stuck work. */
const OPEN_ACTIONS = new Set(["thought-leadership:client.sweep"]);

const TOP = ["/", "/calendar", "/analytics", "/competitive", "/reports", "/strategy", "/thought-leadership", "/settings", "/api-access", "/api-access/reference", "/usage"];
const CLIENT_PAGES = ["setup", "analyze", "competitive", "competitive/feed", "competitive/reports", "strategy", "reports", "analytics", "calendar", "thought-leadership"];

async function login() {
  const ctx = await chromium.launchPersistentContext(PROFILE, { channel: "chrome", headless: false, viewport: null });
  const page = ctx.pages()[0] ?? await ctx.newPage();
  await page.goto(APP);
  console.log("Sign in through the Moburst portal in the window, then close it.");
  await new Promise((resolve) => ctx.on("close", resolve));
}

async function walk() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const out = join("qa-live", stamp);
  mkdirSync(join(out, "shots"), { recursive: true });
  const log = join(out, "findings.jsonl");
  const phone = flag("--phone");
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chrome", headless: !flag("--headed"),
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  });
  const page = ctx.pages()[0] ?? await ctx.newPage();

  let current = { path: "" };
  const record = (kind, detail) => appendFileSync(log, JSON.stringify({ path: current.path, kind, ...detail }) + "\n");
  // Resource errors are recorded with their address by the response and requestfailed handlers below.
  page.on("console", (m) => { if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) record("console", { text: m.text().slice(0, 400) }); });
  page.on("pageerror", (e) => record("pageerror", { text: String(e.message).slice(0, 400) }));
  page.on("response", (r) => {
    const url = r.url();
    if (r.status() >= 400) record("http", { status: r.status(), url: url.replace(/\?.*$/, "").slice(0, 200), method: r.request().method() });
  });
  await page.route(/\/functions\/v1\/[^/?]+/, (route) => {
    const req = route.request();
    const name = new URL(req.url()).pathname.split("/functions/v1/")[1]?.split("/")[0] ?? "";
    const method = req.method();
    let action = "";
    try { action = String(JSON.parse(req.postData() ?? "{}")?.action ?? ""); } catch { /* not JSON */ }
    record("calls", { fn: name, method, action });
    if (method === "GET" || method === "OPTIONS" || READ_FNS.has(name) || (action && (READ_ACTIONS.test(action) || OPEN_ACTIONS.has(`${name}:${action}`)))) return route.continue();
    record("blocked", { fn: action ? `${name}:${action}` : name });
    return route.abort("blockedbyclient");
  });
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    if (!/blockedbyclient/i.test(why)) record("failed", { url: r.url().replace(/\?.*$/, "").slice(0, 200), text: why });
  });
  await page.goto(APP, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(4000);
  if (/\/auth/.test(page.url())) { console.log("Not signed in. Run with --login first."); await ctx.close(); process.exit(2); }

  // Clients: the dashboard's links, plus archived ones from ?archived.
  const ids = new Map();
  const collect = async () => {
    for (const a of await page.$$eval("a[href^='/clients/']", (as) => as.map((x) => [x.getAttribute("href"), (x.textContent ?? "").trim()]))) {
      const m = /^\/clients\/([0-9a-f-]{36})/.exec(a[0] ?? "");
      if (m && !ids.has(m[1])) ids.set(m[1], a[1].slice(0, 60));
    }
  };
  await collect();
  const only = value("--only");
  const listed = existsSync("qa-live/clients.txt") ? readFileSync("qa-live/clients.txt", "utf8").split("\n") : [];
  const extra = [...(process.env.SOCIALYTICS_CLIENT_IDS ?? "").split(","), ...listed].map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/.test(x));
  for (const id of extra) if (!ids.has(id)) ids.set(id, id);

  const paths = [...TOP];
  for (const [id, name] of ids) {
    if (only && !name.toLowerCase().includes(only.toLowerCase())) continue;
    for (const p of CLIENT_PAGES) paths.push(`/clients/${id}/${p}`);
  }

  let n = 0;
  for (const path of paths) {
    current = { path };
    n++;
    const started = Date.now();
    try {
      await page.goto(APP + path, { waitUntil: "domcontentloaded", timeout: 30000 });
      // Settled: no busy marker and no "Loading" text, or 25 seconds.
      let settled = false;
      while (Date.now() - started < 25000) {
        await page.waitForTimeout(1000);
        const busy = await page.evaluate(() => !!document.querySelector("[aria-busy='true'], [data-loading='true'], .animate-spin") || /\bLoading\b/.test(document.body.innerText));
        if (!busy) { settled = true; break; }
      }
      if (!settled) record("stuck", { seconds: 25 });
      const text = await page.evaluate(() => document.body.innerText);
      const lines = text.split("\n").filter((l) => /\b(undefined|NaN|\[object Object\]|Invalid Date)\b|(^|\s)null(\s|$)/.test(l));
      for (const l of lines.slice(0, 5)) record("text", { line: l.slice(0, 200) });
      if (/Something went wrong|Unexpected error|Failed to fetch/i.test(text)) record("errortext", { line: (text.match(/.*(Something went wrong|Unexpected error|Failed to fetch).*/i)?.[0] ?? "").slice(0, 200) });
      if (phone) {
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (wide > 4) record("overflow", { px: wide });
      }
      if (/\/auth/.test(page.url())) record("signedout", {});
      record("seen", { ms: Date.now() - started, title: (await page.title()).slice(0, 80), url: page.url().replace(APP, "") });
      await page.screenshot({ path: join(out, "shots", `${String(n).padStart(3, "0")}.png`) });
    } catch (e) {
      record("navfail", { text: String(e).slice(0, 300) });
    }
    if (n % 20 === 0) console.log(`${n}/${paths.length}`);
  }
  writeFileSync(join(out, "paths.json"), JSON.stringify(paths.map((p, i) => ({ n: i + 1, path: p })), null, 1));
  await ctx.close();
  summarize(out);
  console.log(`Done: ${paths.length} pages. Summary in ${join(out, "summary.md")}`);
}

/**
 * The run in a few lines: each kind of finding once, with how many pages showed it and two of them. Client ids in
 * paths become ":id", so the same fault on every client is one line. Page loads and the calls a page makes are left
 * out; a call that was blocked is kept.
 */
/** Our own addresses keep their path; another site's is grouped by its host (one line for every expired Instagram image). */
function shortUrl(url) {
  if (!url) return "";
  try {
    const u = new URL(url);
    const ours = u.hostname.endsWith(".supabase.co") || /socialytics|lovable\.app$/.test(u.hostname);
    return ours ? `${u.hostname}${u.pathname}` : `${u.hostname.split(".").slice(-2).join(".")} (another site)`;
  } catch {
    return String(url).slice(0, 80);
  }
}

function summarize(out) {
  const file = join(out, "findings.jsonl");
  if (!existsSync(file)) return;
  const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const seen = rows.filter((r) => r.kind === "seen");
  const slow = seen.filter((r) => r.ms > 15000);
  const groups = new Map();
  for (const r of rows) {
    if (r.kind === "seen" || r.kind === "calls") continue;
    const page = (r.path ?? "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id");
    const what = [shortUrl(r.url), r.text ?? r.line ?? r.fn, r.px ? `${r.px}px too wide` : ""].filter(Boolean).join(" ").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id").slice(0, 160);
    const key = `${r.kind} | ${page} | ${r.status ?? ""} ${what}`;
    const g = groups.get(key) ?? { n: 0, paths: new Set() };
    g.n++; g.paths.add(r.path);
    groups.set(key, g);
  }
  const lines = [`# Live walk ${out.split("/").pop()}`, "", `${seen.length} pages opened, ${groups.size} kinds of finding, ${slow.length} pages slower than 15 s.`, ""];
  for (const [key, g] of [...groups].sort((a, b) => b[1].paths.size - a[1].paths.size)) {
    lines.push(`- ${key} (${g.paths.size} pages) e.g. ${[...g.paths].slice(0, 2).join(", ")}`);
  }
  if (slow.length) lines.push("", "Slow pages:", ...slow.sort((a, b) => b.ms - a.ms).slice(0, 10).map((r) => `- ${Math.round(r.ms / 1000)} s ${r.path}`));
  writeFileSync(join(out, "summary.md"), lines.join("\n") + "\n");
}

if (flag("--login")) await login();
else if (value("--summarize")) summarize(value("--summarize"));
else await walk();
