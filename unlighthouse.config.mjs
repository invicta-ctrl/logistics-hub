export default {
  site: "http://127.0.0.1:4173",
  scanner: {
    include: ["/", "/lending", "/print"],
    exclude: ["/staff/*", "/api/*"],
    robotsTxt: false,
    sitemap: false
  },
  ci: {
    budget: {
      performance: 85,
      accessibility: 90,
      "best-practices": 85,
      seo: 85
    }
  }
};
