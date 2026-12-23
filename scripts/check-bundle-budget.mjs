import { readFileSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const DIST = "dist";
const MAX_ENTRY_JS_RAW = 115 * 1024;
const MAX_ENTRY_JS_GZIP = 38 * 1024;
const MAX_ENTRY_CSS_GZIP = 42 * 1024;
const MAX_LAZY_JS_GZIP = 75 * 1024;
const MAX_CSS_CHUNK_GZIP = 30 * 1024;
const MAX_FONT_RAW = 45 * 1024;

const failures = [];
const indexPath = join(DIST, "index.html");
if (!existsSync(indexPath)) {
  console.error("Bundle budget check failed: dist/index.html not found. Run npm run build first.");
  process.exit(1);
}

const html = readFileSync(indexPath, "utf8");
const scriptMatch = html.match(/<script[^>]*type="module"[^>]*src="(\/assets\/[^"]+\.js)"/);
const cssMatches = [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="(\/assets\/[^"]+\.css)"/g)];

const report = {
  entryJs: null,
  entryCss: [],
  entryCssGzipTotal: 0,
  largestLazyJs: null,
  largestCss: null,
  largestFont: null,
  assetCount: 0,
  failures: []
};

if (!scriptMatch) {
  failures.push("Could not find module entry script in dist/index.html.");
} else {
  const rel = scriptMatch[1].replace(/^\//, "");
  const full = join(DIST, rel);
  const content = readFileSync(full);
  const gz = gzipSync(content);
  report.entryJs = { file: rel, rawBytes: content.length, gzipBytes: gz.length };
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
  report.entryCss.push({ file: rel, rawBytes: content.length, gzipBytes: gz.length });
  console.log(`entry CSS: ${rel}  raw=${(content.length / 1024).toFixed(1)} kB  gzip=${(gz.length / 1024).toFixed(1)} kB`);
}
report.entryCssGzipTotal = totalCssGzip;
if (totalCssGzip > MAX_ENTRY_CSS_GZIP) {
  failures.push(`Entry CSS total gzip size ${totalCssGzip} exceeds budget ${MAX_ENTRY_CSS_GZIP} bytes.`);
}

/* Scan all built assets under dist/assets for lazy route JS, CSS, and font ceilings. */
const assetsDir = join(DIST, "assets");
if (existsSync(assetsDir)) {
  const entries = readdirSync(assetsDir);
  report.assetCount = entries.length;
  for (const name of entries) {
    if (name.endsWith(".map")) continue;
    const full = join(assetsDir, name);
    const content = readFileSync(full);
    if (name.endsWith(".js")) {
      const gz = gzipSync(content).length;
      if (!report.largestLazyJs || gz > report.largestLazyJs.gzipBytes) {
        report.largestLazyJs = { file: `assets/${name}`, rawBytes: content.length, gzipBytes: gz };
      }
      if (gz > MAX_LAZY_JS_GZIP) {
        failures.push(`JS chunk assets/${name} gzip size ${gz} exceeds budget ${MAX_LAZY_JS_GZIP} bytes.`);
      }
    } else if (name.endsWith(".css")) {
      const gz = gzipSync(content).length;
      if (!report.largestCss || gz > report.largestCss.gzipBytes) {
        report.largestCss = { file: `assets/${name}`, rawBytes: content.length, gzipBytes: gz };
      }
      if (gz > MAX_CSS_CHUNK_GZIP) {
        failures.push(`CSS chunk assets/${name} gzip size ${gz} exceeds budget ${MAX_CSS_CHUNK_GZIP} bytes.`);
      }
    } else if (/\.(woff2?|ttf|otf)$/i.test(name)) {
      if (!report.largestFont || content.length > report.largestFont.rawBytes) {
        report.largestFont = { file: `assets/${name}`, rawBytes: content.length };
      }
      if (content.length > MAX_FONT_RAW) {
        failures.push(`Font assets/${name} size ${content.length} exceeds budget ${MAX_FONT_RAW} bytes.`);
      }
    }
  }
  if (report.largestLazyJs) {
    console.log(`max JS:    ${report.largestLazyJs.file}  gzip=${(report.largestLazyJs.gzipBytes / 1024).toFixed(1)} kB`);
  }
  if (report.largestCss) {
    console.log(`max CSS:   ${report.largestCss.file}  gzip=${(report.largestCss.gzipBytes / 1024).toFixed(1)} kB`);
  }
  if (report.largestFont) {
    console.log(`max font:  ${report.largestFont.file}  raw=${(report.largestFont.rawBytes / 1024).toFixed(1)} kB`);
  }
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

report.failures = failures;
if (process.env.KAWING_EVIDENCE_DIR && existsSync(process.env.KAWING_EVIDENCE_DIR)) {
  writeFileSync(join(process.env.KAWING_EVIDENCE_DIR, "bundle-report.json"), JSON.stringify(report, null, 2));
}

if (failures.length) {
  console.error("Bundle & asset budget check failed:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log("Bundle & asset budget check passed.");
