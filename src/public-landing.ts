import { app, html, icon, navigate, onLeave } from "./ui";
import { publicPage } from "./public-shell";

export function landing(): void {
  document.title = "Department of Logistics · HAU University Student Council";
  publicPage(html`<main id="main-content">
    <section class="hero" aria-labelledby="hero-title">
      <div class="water-layer" aria-hidden="true"><canvas></canvas></div>
      <div class="landing-grain" aria-hidden="true"></div>
      <div class="container hero__inner">
        <p class="hero__eyebrow"><span>University Student Council</span><span class="hero__eyebrow-divider" aria-hidden="true">·</span><span>Holy Angel University</span></p>
        <h1 id="hero-title">Borrow equipment on campus</h1>
        <p class="hero__lede">Find equipment, check what’s available, and see how to borrow it from the Logistics office.</p>
        <form class="hero__find" action="/lending" method="get" role="search" aria-labelledby="find-title">
          <h2 id="find-title" class="visually-hidden">Find equipment</h2>
          <div class="hero__field">
            ${icon("search")}
            <label class="visually-hidden" for="find-q">Equipment name</label>
            <input id="find-q" name="q" type="search" placeholder="Find equipment" autocomplete="off" enterkeyhint="search" data-search />
            <button type="submit" aria-label="Search the Lending Hub">Search ${icon("arrow")}</button>
          </div>
          <div class="hero__actions">
            <a class="button hero__primary" href="/lending" data-route>Browse the Lending Hub ${icon("arrow")}</a>
            <a class="hero__available" href="/self-service" data-route>At the office? Use Self-Service ${icon("arrow")}</a>
          </div>
        </form>
      </div>
    </section>

    <div class="container hero__service-wrap">
      <aside class="hero__services" aria-label="Logistics services">
        <a href="/lending" data-route><span class="hero__service-icon">${icon("swap")}</span><strong>Lending Hub</strong><p>See what’s available to borrow.</p>${icon("next")}</a>
        <a href="/self-service" data-route><span class="hero__service-icon">${icon("phone")}</span><strong>Self-Service</strong><p>Record a take, borrow or return at the office.</p>${icon("next")}</a>
        <a href="/print" data-route><span class="hero__service-icon">${icon("document")}</span><strong>Office printing</strong><p>Submit documents to print at the office.</p>${icon("next")}</a>
      </aside>
    </div>

    <section class="section" aria-labelledby="steps-title">
      <div class="container how">
        <h2 id="steps-title" class="section__title">How borrowing works</h2>
        <ul class="steps" role="list">
          <li><span class="steps__icon">${icon("search")}</span><div><h3>Find what you need</h3><p>Open an item in the Lending Hub to check how many are available and how to borrow it.</p></div></li>
          <li><span class="steps__icon">${icon("pin")}</span><div><h3>Visit the Logistics office</h3><p>Borrow in person. When Self-Service is open, you can record it on your phone at the office. Online requests are currently closed.</p></div></li>
          <li><span class="steps__icon">${icon("giveBack")}</span><div><h3>Return it by the due date</h3><p>Confirm the return date when you borrow. Bring the equipment back to the Logistics office.</p></div></li>
        </ul>
        <figure class="campus"><img src="/brand/hau-campus-dusk.webp" alt="Front of Holy Angel University at dusk" width="1500" height="1000" loading="lazy" decoding="async" /><figcaption>Holy Angel University, Angeles City</figcaption></figure>
      </div>
    </section>
  </main>`, "home");

  // The water is decoration: the still image shows immediately at 0ms TBT, and the shader starts on the first user interaction.
  // Listen on `hero` for pointer movement (and `window` for scroll/keys) so no idle `pointermove` listener sits on `window` when
  // reduced motion, forced colors, or unavailable WebGL keep the water stopped.
  const canvas = app.querySelector<HTMLCanvasElement>(".water-layer canvas");
  const hero = app.querySelector<HTMLElement>(".hero");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const forcedColors = window.matchMedia("(forced-colors: active)");
  let left = false;
  let started = false;
  let stopWater: (() => void) | undefined;
  const cleanupTriggers = () => {
    hero?.removeEventListener("pointermove", start);
    hero?.removeEventListener("pointerdown", start);
    hero?.removeEventListener("touchstart", start);
    window.removeEventListener("keydown", start);
    window.removeEventListener("scroll", start);
  };
  const start = () => {
    if (left || started || !canvas || !hero) return;
    if (reducedMotion.matches || forcedColors.matches) return;
    started = true;
    cleanupTriggers();
    void import("./water").then(
      ({ startWater }) => { if (!left) stopWater = startWater(canvas, hero); },
      () => { /* offline or blocked: the still image stays */ }
    );
  };
  const onMediaChange = () => {
    if (!started && !reducedMotion.matches && !forcedColors.matches) start();
  };
  onLeave(() => {
    left = true;
    cleanupTriggers();
    reducedMotion.removeEventListener("change", onMediaChange);
    forcedColors.removeEventListener("change", onMediaChange);
    stopWater?.();
  });
  if (canvas && hero) {
    hero.addEventListener("pointermove", start, { passive: true, once: true });
    hero.addEventListener("pointerdown", start, { passive: true, once: true });
    hero.addEventListener("touchstart", start, { passive: true, once: true });
    window.addEventListener("keydown", start, { passive: true, once: true });
    window.addEventListener("scroll", start, { passive: true, once: true });
    reducedMotion.addEventListener("change", onMediaChange);
    forcedColors.addEventListener("change", onMediaChange);
  }

  const find = app.querySelector<HTMLFormElement>(".hero__find")!;
  find.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = String(new FormData(find).get("q") ?? "").trim();
    navigate(query ? `/lending?q=${encodeURIComponent(query)}` : "/lending");
  });
}
