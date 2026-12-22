export default {
  site: "http://127.0.0.1:4173",
  outputPath: "./unlighthouse-report",
  scanner: {
    include: ["/", "/lending", "/print"],
    exclude: ["/staff/*", "/api/*"],
    robotsTxt: false,
    sitemap: false
  },
  ci: {
    budget: {
      performance: 90,
      accessibility: 95,
      "best-practices": 85,
      seo: 90
    }
  }
};
