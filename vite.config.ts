import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build, defineConfig, type Plugin, type Rollup } from "vite";

/** The three apps' pages: Self-Service and the staff workspace share index.html; the Catalog and Printing each have their own, so each installs as itself. */
const PAGES = ["index.html", "print.html", "staff/catalogue.html"];

/** Files the app needs offline that come from public/ rather than the bundle. */
const PUBLIC_SHELL = ["/manifest.webmanifest", "/print", "/print.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/touch-icon.png", "/brand/dol-mark.png", "/brand/hau-usc-crest.webp", "/brand/hau-campus-dusk.webp", "/theme-boot.js"];
/** The Catalog app's own page (staff/catalogue.html, served at /staff/catalogue), manifest and icons, saved with the Catalogue's screens. */
const CATALOGUE_SHELL = ["/staff/catalogue", "/catalogue.webmanifest", "/icons/catalog-192.png", "/icons/catalog-512.png", "/icons/catalog-maskable-512.png", "/icons/catalog-touch-icon.png"];

/** Lazy screens every installed device saves to open offline. The other staff tools always need a connection and are not saved. */
const OFFLINE_SCREENS = new Set(["SelfServiceRoute", "self-service-app", "print-app", "AppRouter", "OfflineRoute"]);
/** The Catalogue's screens: saved only on a device where staff turned offline cataloguing on (sw.ts). */
const CATALOGUE_SCREENS = new Set(["CatalogueRoute", "catalogue-workspace"]);

/** The scripts and styles of the chunks `wanted` picks, with everything they import. */
function filesOf(bundle: Rollup.OutputBundle, wanted: (chunk: Rollup.OutputChunk) => boolean): Set<string> {
  const files = new Set<string>();
  const visit = (name: string) => {
    const chunk = bundle[name];
    if (chunk?.type !== "chunk" || files.has(name)) return;
    files.add(name);
    chunk.viteMetadata?.importedCss.forEach((css) => files.add(css));
    chunk.imports.forEach(visit);
  };
  for (const [name, chunk] of Object.entries(bundle)) if (chunk.type === "chunk" && wanted(chunk)) visit(name);
  return files;
}

/**
 * The files of the public pages and the offline screens, then (apart) the Catalogue's own. Only WOFF2 fonts are listed: every
 * browser that runs service workers uses them.
 */
function offlineFiles(bundle: Rollup.OutputBundle): { files: string[]; catalogue: string[] } {
  const files = filesOf(bundle, (chunk) => chunk.isEntry || OFFLINE_SCREENS.has(chunk.name));
  for (const name of Object.keys(bundle)) if (name.endsWith(".woff2")) files.add(name);
  const catalogue = [...filesOf(bundle, (chunk) => CATALOGUE_SCREENS.has(chunk.name))].filter((name) => !files.has(name));
  const paths = (names: Iterable<string>) => [...names].map((name) => `/${name}`).sort();
  return { files: paths(files), catalogue: paths(catalogue) };
}

/**
 * Computes the 12-hex build fingerprint from client bundle keys, rendered HTML pages,
 * migration filenames, and the governed `product-release.json` contents so Worker-only
 * or release-metadata changes also invalidate `<meta name="build">` and `sw.js`.
 */
export function computeBuildVersion(input: {
  bundleKeys: string[];
  pageSources: string[];
  migrations: string[];
  productReleaseRaw: string;
}): string {
  const hash = createHash("sha256").update([...input.bundleKeys].sort().join("\n"));
  for (const source of input.pageSources) hash.update("\0").update(source);
  hash.update("\0").update([...input.migrations].sort().join("\n"));
  hash.update("\0").update(input.productReleaseRaw);
  return hash.digest("hex").slice(0, 12);
}

/**
 * Builds the service worker (src/sw.ts) as one classic script at /sw.js with this build's version
 * and file list baked in. Any change to the app changes sw.js, which is how installed phones learn
 * there is an update.
 */
function serviceWorker(): Plugin {
  return {
    name: "logistics-service-worker",
    apply: "build",
    enforce: "post",
    async generateBundle(_, bundle) {
      const offline = offlineFiles(bundle);
      const files = [...offline.files, ...PUBLIC_SHELL];
      const catalogue = [...offline.catalogue, ...CATALOGUE_SHELL];
      const migrations = readdirSync("migrations").filter((name) => name.endsWith(".sql")).sort();
      // Governed release identity travels only in this deploy's private build record, and hashes into the build version.
      let productReleaseRaw = "";
      try { productReleaseRaw = readFileSync("product-release.json", "utf8"); } catch { /* Unknown rather than a fabricated release. */ }
      let product: unknown = null;
      try { product = productReleaseRaw ? JSON.parse(productReleaseRaw) : null; } catch { /* Unknown rather than a fabricated release. */ }
      // Every file of the build, plus migrations and product release metadata, counts toward the version.
      const version = computeBuildVersion({
        bundleKeys: Object.keys(bundle),
        pageSources: PAGES.map((name) => {
          const page = bundle[name];
          return page?.type === "asset" ? String(page.source) : "";
        }),
        migrations,
        productReleaseRaw
      });
      // Each page names the build it belongs to, so a staff tab can tell when the Worker runs a newer one (V1.16.4 §4.8, src/ui.ts).
      for (const name of PAGES) {
        const page = bundle[name];
        if (page?.type === "asset") page.source = String(page.source).replace("</head>", `  <meta name="build" content="${version}" />\n  </head>`);
      }
      const output = await build({
        configFile: false,
        publicDir: false,
        logLevel: "warn",
        define: { __BUILD__: JSON.stringify({ version, files, catalogue }) },
        build: { write: false, minify: true, lib: { entry: "src/sw.ts", formats: ["iife"], name: "logisticsServiceWorker", fileName: () => "sw.js" } }
      }) as Rollup.RollupOutput[];
      this.emitFile({ type: "asset", fileName: "sw.js", source: output[0]!.output[0].code });
      // What this build is, for Administration > System (src/system-status.ts). It travels in the assets of the same deploy as the
      // Worker, so it can only describe the code that is answering. The commit is whatever the build environment states: Workers
      // Builds and GitHub Actions both set one; a local build states none and the page says so.
      const commit = [process.env.WORKERS_CI_COMMIT_SHA, process.env.GITHUB_SHA].find((value) => /^[0-9a-f]{40}$/.test(value ?? "")) ?? null;
      this.emitFile({ type: "asset", fileName: "build.json", source: JSON.stringify({ version, commit, builtAt: new Date().toISOString(), migrations, product }) });
    }
  };
}

export default defineConfig({
  build: { sourcemap: "hidden", rollupOptions: { input: PAGES } },
  plugins: [react(), tailwindcss(), serviceWorker()],
  server: { host: "127.0.0.1", port: 4173, strictPort: true }
});
