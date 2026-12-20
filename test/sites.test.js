// Run with: node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const { siteForUrl, siteById, migrateState, chooseShow, seasonNumber, netflixEpisodesFromMetadata, deepQueryAll, clean } = require("../sites.js");

test("siteForUrl finds each service and ignores others", () => {
  assert.equal(siteForUrl("https://www.disneyplus.com/browse/entity-123").id, "disney");
  assert.equal(siteForUrl("https://www.netflix.com/title/70153391").id, "netflix");
  assert.equal(siteForUrl("https://play.max.com/show/abc").id, "max");
  assert.equal(siteForUrl("https://play.hbomax.com/show/abc").id, "max");
  assert.equal(siteForUrl("https://www.hbomax.com/show/abc").id, "max");
  assert.equal(siteForUrl("https://www.primevideo.com/detail/0ABC").id, "prime");
  assert.equal(siteForUrl("https://www.amazon.de/gp/video/detail/B0ABC").id, "prime");
  assert.equal(siteForUrl("https://www.youtube.com/watch?v=x"), null);
  assert.equal(siteForUrl("not a url"), null);
});

test("Disney+ episode links keep the v1 format (the URL path)", () => {
  const d = siteById("disney");
  const page = "https://www.disneyplus.com/browse/entity-1";
  assert.equal(d.episodeLink("/play/abc-123", page), "/play/abc-123");
  assert.equal(d.episodeLink("https://www.disneyplus.com/video/xyz?foo=1", page), "/video/xyz");
  assert.equal(d.episodeLink("/browse/entity-2", page), null);
  assert.equal(d.episodeLink("https://evil.example/play/abc", page), null);
});

test("Netflix episode links", () => {
  const n = siteById("netflix");
  const page = "https://www.netflix.com/title/70153391";
  assert.equal(n.episodeLink("/watch/80117291?trackId=14170286&tctx=1", page), "/watch/80117291");
  assert.equal(n.episodeLink("/tr/watch/80117291", page), "/watch/80117291");
  assert.equal(n.episodeLink("/title/80117291", page), null);
  assert.ok(n.isPlayerUrl("https://www.netflix.com/watch/80117291?t=5"));
  assert.ok(!n.isPlayerUrl("https://www.netflix.com/browse"));
});

test("HBO Max episode links", () => {
  const m = siteById("max");
  const page = "https://play.max.com/show/aaa";
  assert.equal(m.episodeLink("/video/watch/aaa-111/bbb-222", page), "/video/watch/aaa-111/bbb-222");
  assert.equal(m.episodeLink("/show/aaa", page), null);
});

test("Prime Video episode links", () => {
  const p = siteById("prime");
  const page = "https://www.amazon.com/gp/video/detail/B0SEASON1/ref=atv_sr_def";
  assert.equal(
    p.episodeLink("/gp/video/detail/B0EP0001/ref=atv_dp_btf_el_prime_sd_tv_play_t1?autoplay=1&t=0", page),
    "/gp/video/detail/B0EP0001?autoplay=1");
  assert.equal(
    p.episodeLink("https://www.primevideo.com/-/tr/detail/0EPABC/ref=atv_dp?autoplay=1", "https://www.primevideo.com/-/tr/detail/0SEASON"),
    "/-/tr/detail/0EPABC?autoplay=1");
  // not a play link, a trailer, or the page's own Play button
  assert.equal(p.episodeLink("/gp/video/detail/B0EP0001/ref=x", page), null);
  assert.equal(p.episodeLink("/gp/video/detail/B0EP0001/ref=atv_dp_trailer?autoplay=1", page), null);
  assert.equal(p.episodeLink("/gp/video/detail/B0SEASON1/ref=atv_dp_play?autoplay=1", page), null);
  // but the page's own URL still counts as "playing" once the player opened it
  assert.equal(p.normalize("https://www.amazon.com/gp/video/detail/B0EP0001/ref=x?autoplay=1&t=0"), "/gp/video/detail/B0EP0001?autoplay=1");
});

test("cleanTitle strips site names, 'Watch' and season numbers", () => {
  assert.equal(siteById("disney").cleanTitle("Watch Family Guy | Disney+"), "Family Guy");
  assert.equal(siteById("disney").cleanTitle("Spider-Man - Disney+"), "Spider-Man");
  assert.equal(siteById("disney").cleanTitle("Disney+"), null);
  assert.equal(siteById("netflix").cleanTitle("Family Guy | Netflix"), "Family Guy");
  assert.equal(siteById("netflix").cleanTitle("Home - Netflix"), null);
  assert.equal(siteById("netflix").cleanTitle("Netflix"), null);
  assert.equal(siteById("max").cleanTitle("Watch The Last of Us | HBO Max"), "The Last of Us");
  assert.equal(siteById("max").cleanTitle("Mad Max | Max"), "Mad Max");
  assert.equal(siteById("prime").cleanTitle("Amazon.com: Watch Family Guy - Season 1 | Prime Video"), "Family Guy");
  assert.equal(siteById("prime").cleanTitle("Prime Video: Family Guy - Staffel 3"), "Family Guy");
  assert.equal(siteById("prime").cleanTitle("Family Guy 2. Sezon izle | Prime Video"), "Family Guy");
});

test("migrateState moves v1 Disney+ lists to disney: keys, once", () => {
  const v1 = {
    library: { "Family Guy": { episodes: [{ href: "/play/a" }], updatedAt: 1 } },
    queues: { "Family Guy": ["/play/a"] },
    activeShow: "Family Guy",
    lastPlayed: { show: "Family Guy", href: "/play/a" }
  };
  const up = migrateState(v1);
  assert.deepEqual(Object.keys(up.library), ["disney:Family Guy"]);
  const e = up.library["disney:Family Guy"];
  assert.equal(e.site, "disney");
  assert.equal(e.name, "Family Guy");
  assert.equal(e.origin, "https://www.disneyplus.com");
  assert.deepEqual(e.episodes, [{ href: "/play/a" }]);
  assert.deepEqual(up.queues, { "disney:Family Guy": ["/play/a"] });
  assert.equal(up.activeShow, "disney:Family Guy");
  assert.equal(up.lastPlayed.show, "disney:Family Guy");
  // already migrated: nothing to do
  assert.deepEqual(migrateState({ ...v1, ...up }), {});
  assert.deepEqual(migrateState({}), {});
});

test("chooseShow prefers a show from the tab's site", () => {
  const lib = {
    "disney:Family Guy": { site: "disney", updatedAt: 1 },
    "netflix:Friends": { site: "netflix", updatedAt: 1 },
    "netflix:Seinfeld": { site: "netflix", updatedAt: 5 }
  };
  assert.equal(chooseShow(lib, "disney:Family Guy", null, null), "disney:Family Guy");
  assert.equal(chooseShow(lib, "disney:Family Guy", null, "disney"), "disney:Family Guy");
  assert.equal(chooseShow(lib, "disney:Family Guy", null, "netflix"), "netflix:Seinfeld");
  assert.equal(chooseShow(lib, "disney:Family Guy", { show: "netflix:Friends" }, "netflix"), "netflix:Friends");
  assert.equal(chooseShow(lib, "disney:Family Guy", null, "max"), "disney:Family Guy");
  assert.equal(chooseShow({}, null, null, null), null);
});

test("seasonNumber reads season labels in several languages", () => {
  assert.equal(seasonNumber("Season 3"), 3);
  assert.equal(seasonNumber("  Staffel 12 "), 12);
  assert.equal(seasonNumber("2. Sezon"), 2);
  assert.equal(seasonNumber("Stranger Things 2"), null);
  assert.equal(seasonNumber("Seasonal"), null);
});

test("Netflix show id from the title page or the browse pop-up", () => {
  const n = siteById("netflix");
  assert.equal(n.showId("https://www.netflix.com/title/80057281"), "80057281");
  assert.equal(n.showId("https://www.netflix.com/browse?jbv=80057281"), "80057281");
  assert.equal(n.showId("https://www.netflix.com/browse"), null);
});

test("netflixEpisodesFromMetadata reads every season", () => {
  // shape of /nq/website/memberapi/release/metadata (ids made up)
  const json = { video: { type: "show", title: "Some Show", seasons: [
    { seq: 1, title: "Some Show", episodes: [{ episodeId: 1001, seq: 1, title: "Pilot" }, { episodeId: 1002, seq: 2, title: "Two" }] },
    { seq: 2, title: "Some Show 2", episodes: [{ episodeId: 2001, seq: 1, title: "Back" }, { id: "bad", seq: 2 }] }
  ] } };
  const res = netflixEpisodesFromMetadata(json);
  assert.equal(res.name, "Some Show");
  assert.deepEqual(res.episodes, [
    { href: "/watch/1001", label: "S1:E1 Pilot", season: 1 },
    { href: "/watch/1002", label: "S1:E2 Two", season: 1 },
    { href: "/watch/2001", label: "S2:E1 Back", season: 2 }
  ]);
  assert.deepEqual(netflixEpisodesFromMetadata({}), { name: null, episodes: [] });
  assert.deepEqual(netflixEpisodesFromMetadata({ video: { type: "movie", title: "A Film" } }), { name: "A Film", episodes: [] });
});

test("HBO Max: new www.hbomax.com links and invisible characters in titles", () => {
  const m = siteById("max");
  const page = "https://www.hbomax.com/show/4f6b";
  assert.equal(m.episodeLink("/video/watch/83eca32a-12d2", page), "/video/watch/83eca32a-12d2");
  assert.equal(m.cleanTitle("\u2068Game of Thrones\u2069 \u2022 HBO Max"), "Game of Thrones");
  assert.equal(clean("\u2066\u20681. Sezon, 1. B\u00f6l\u00fcm: \u2068Winter Is Coming\u2069\u2069"), "1. Sezon, 1. B\u00f6l\u00fcm: Winter Is Coming");
});

// Minimal stand-ins for DOM elements and documents.
const el = (cls, visible = true, attrs = {}) => ({
  cls, attrs, shadowRoot: null,
  getBoundingClientRect: () => visible ? { width: 100, height: 40 } : { width: 0, height: 0 }
});
function fakeDoc(els) {
  const matches = (e, sel) => {
    const m = sel.match(/^\.([\w-]+)$/);
    if (m) return e.cls === m[1];
    const a = sel.match(/^\[([\w-]+)(\^?)='([^']+)'\]$/);
    if (a) { const v = e.attrs[a[1]]; return v != null && (a[2] ? v.startsWith(a[3]) : v === a[3]); }
    return sel === "*";
  };
  return { querySelectorAll: (sel) => els.filter(e => matches(e, sel)) };
}

test("creditsVisible spots each site's 'next episode' UI only when it is on screen", () => {
  const nf = siteById("netflix"), pv = siteById("prime"), mx = siteById("max"), dp = siteById("disney");
  assert.ok(nf.creditsVisible(fakeDoc([el("", true, { "data-uia": "next-episode-seamless-button-draining" })])));
  assert.ok(!nf.creditsVisible(fakeDoc([el("", true, { "data-uia": "watch-credits-seamless-button" })])));
  assert.ok(pv.creditsVisible(fakeDoc([el("atvwebplayersdk-nextupcard-wrapper")])));
  assert.ok(!pv.creditsVisible(fakeDoc([el("atvwebplayersdk-nextupcard-wrapper", false)])));   // always in the page, hidden
  assert.ok(mx.creditsVisible(fakeDoc([el("", true, { "data-testid": "player-ux-up-next-button" })])));
  assert.ok(!mx.creditsVisible(fakeDoc([el("", true, { "data-testid": "up_next" })])));
  // Disney+: inside a shadow root
  const host = el("player");
  host.shadowRoot = fakeDoc([el("countdown-text")]);
  assert.ok(dp.creditsVisible(fakeDoc([host])));
  assert.ok(!dp.creditsVisible(fakeDoc([el("player")])));
});

test("deepQueryAll searches nested shadow roots", () => {
  const inner = el("x"); inner.shadowRoot = fakeDoc([el("target"), el("target")]);
  const outer = el("y"); outer.shadowRoot = fakeDoc([inner]);
  assert.equal(deepQueryAll(fakeDoc([outer, el("target")]), ".target").length, 3);
});
