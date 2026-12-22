import { readFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const DIST = "dist";
const MAX_ENTRY_JS_RAW = 115 * 1024;
const MAX_ENTRY_JS_GZIP = 38 * 1024;
const MAX_ENTRY_CSS_GZIP = 42 * 1024;

const failures = [];
const indexPath = join(DIST, "index.html");
if (!existsSync(indexPath)) {
  console.error("Bundle budget check failed: dist/index.html not found. Run npm run build first.");
  process.exit(1);
}

const html = readFileSync(indexPath, "utf8");
const scriptMatch = html.match(/<script[^>]*type="module"[^>]*src="(\/assets\/[^"]+\.js)"/);
const cssMatches = [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="(\/assets\/[^"]+\.css)"/g)];

if (!scriptMatch) {
  failures.push("Could not find module entry script in dist/index.html.");
} else {
  const rel = scriptMatch[1].replace(/^\//, "");
  const full = join(DIST, rel);
  const content = readFileSync(full);
  const gz = gzipSync(content);
  console.log(`entry JS:  ${rel}  raw=${(content.length / 1024).toFixed(1)} kB  gzip=${(gz.length / 1024).toFixed(1)} kB`);
  if (content.length > MAX_ENTRY_JS_RAW) {
    failures.push(`Entry JS raw size ${content.length} exceeds budget ${MAX_ENTRY_JS_RAW} bytes.`);
  }
  if (gz.length > MAX_ENTRY_JS_GZIP) {
    failures.push(`Entry JS gzip size ${gz.length} exceeds budget ${MAX_ENTRY_JS_GZIP} bytes.`);
  }
  const text = content.toString("utf8");
  for (const forbidden of ["BrowserRouter", "react-router", "ReactDOM"]) {
    if (text.includes(forbidden)) {
      failures.push(`Entry JS statically includes "${forbidden}"; React Router must remain lazy-loaded off cold public paint.`);
    }
  }
  const modulePreloads = [...html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
  for (const preload of modulePreloads) {
    if (/\/(client|AppRouter)-/.test(preload)) {
      failures.push(`dist/index.html statically modulepreloads lazy chunk "${preload}".`);
    }
  }
}

let totalCssGzip = 0;
for (const m of cssMatches) {
  const rel = m[1].replace(/^\//, "");
  const full = join(DIST, rel);
  const content = readFileSync(full);
  const gz = gzipSync(content);
  totalCssGzip += gz.length;
  console.log(`entry CSS: ${rel}  raw=${(content.length / 1024).toFixed(1)} kB  gzip=${(gz.length / 1024).toFixed(1)} kB`);
}
if (totalCssGzip > MAX_ENTRY_CSS_GZIP) {
  failures.push(`Entry CSS total gzip size ${totalCssGzip} exceeds budget ${MAX_ENTRY_CSS_GZIP} bytes.`);
}

const headersPath = join(DIST, "_headers");
if (!existsSync(headersPath)) {
  failures.push("dist/_headers is missing.");
} else {
  const headers = readFileSync(headersPath, "utf8");
  if (!headers.includes("max-age=31536000, immutable")) {
    failures.push("dist/_headers is missing immutable caching for /assets/*.");
  }
  if (!headers.includes("/sw.js") || !headers.includes("no-cache")) {
    failures.push("dist/_headers is missing no-cache for /sw.js.");
  }
}

if (failures.length) {
  console.error("Bundle & asset budget check failed:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log("Bundle & asset budget check passed.");
