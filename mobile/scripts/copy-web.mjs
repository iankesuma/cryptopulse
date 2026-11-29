/* Salin docs/ (web root) ke mobile/www, buang file yang sudah tidak ada di sumber.
   Dokumen riset & preview PNG besar tidak ikut ke dalam APK. */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, "../../docs");
const dst = resolve(here, "../www");
const SKIP = new Set(["research-next-features.md", "preview.png"]);

if (!existsSync(join(src, "index.html"))) {
  console.error(`web root tidak punya index.html: ${src}`);
  process.exit(1);
}

rmSync(dst, { recursive: true, force: true });
mkdirSync(dst, { recursive: true });

let copied = 0;
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

for (const file of walk(src)) {
  const rel = relative(src, file);
  if (SKIP.has(rel) || rel.endsWith(".md")) continue;
  const target = join(dst, rel);
  mkdirSync(dirname(target), { recursive: true });
  cpSync(file, target);
  copied++;
}

const check = join(dst, "index.html");
console.log(`copied ${copied} file → ${dst}`);
if (!existsSync(check)) {
  console.error("index.html hilang setelah copy");
  process.exit(1);
}
