// Upload sizes: what each edge function's deploy carries (all of _shared plus
// its own folder), and which _shared files only some functions reach.
//   node scripts/function-sizes.mjs            sizes, largest first
//   node scripts/function-sizes.mjs --owners   _shared files by the functions that reach them
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const functionsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "supabase", "functions");
const rel = (f) => relative(functionsDir, f).split(sep).join("/");
const bytesUnder = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((s, d) => {
  const p = join(dir, d.name);
  return s + (d.isDirectory() ? bytesUnder(p) : d.isFile() ? statSync(p).size : 0);
}, 0);
const filesUnder = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = join(dir, d.name);
  return d.isDirectory() ? filesUnder(p) : d.isFile() ? [p] : [];
});
function graph(fn) {
  const seen = new Set();
  const queue = [join(functionsDir, fn, "index.ts")];
  while (queue.length) {
    const f = queue.pop();
    if (seen.has(f) || !existsSync(f)) continue;
    seen.add(f);
    for (const { fileName } of ts.preProcessFile(readFileSync(f, "utf8"), true, true).importedFiles) {
      if (fileName.startsWith("./") || fileName.startsWith("../")) queue.push(resolve(dirname(f), fileName));
    }
  }
  return [...seen].map(rel);
}

const functions = readdirSync(functionsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "_shared" && existsSync(join(functionsDir, d.name, "index.ts"))).map((d) => d.name);
const shared = bytesUnder(join(functionsDir, "_shared"));

if (process.argv.includes("--owners")) {
  const owners = new Map();
  for (const fn of functions) for (const f of graph(fn)) if (f.startsWith("_shared/")) owners.set(f, [...(owners.get(f) ?? []), fn]);
  const rows = filesUnder(join(functionsDir, "_shared")).map((p) => ({ f: rel(p), bytes: statSync(p).size, by: owners.get(rel(p)) ?? [] }));
  for (const r of rows.sort((a, b) => a.by.length - b.by.length || b.bytes - a.bytes)) console.log(`${String(r.bytes).padStart(8)}  ${String(r.by.length).padStart(2)}  ${r.f}  ${r.by.length <= 3 ? r.by.join(",") : ""}`);
} else {
  console.log(`_shared ${shared}`);
  for (const r of functions.map((fn) => ({ fn, total: shared + bytesUnder(join(functionsDir, fn)) })).sort((a, b) => b.total - a.total)) {
    console.log(`${String(r.total).padStart(9)}  ${String(4_000_000 - r.total).padStart(8)} headroom  ${r.fn}`);
  }
}
