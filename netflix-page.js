// Episode Shuffle — runs inside the Netflix page itself ("world": "MAIN").
// Netflix's episode list often has no links, so content.js asks this script
// (through window.postMessage) for the episodes in Netflix's own page data.
// It only reads data and sends back episode ids, season numbers and titles.

(() => {
  if (window.__episodeShufflePage) return;
  window.__episodeShufflePage = true;

  // Netflix keeps its data in a "falcor" cache: values are wrapped as { value }
  // and links between objects are paths such as ["videos", "80117291"].
  const val = (x) => (x && typeof x === "object" && "value" in x) ? x.value : x;

  function follow(cache, ref) {
    const path = val(ref);
    if (!Array.isArray(path)) return null;
    let o = cache;
    for (const k of path) o = o && o[k];
    return o || null;
  }

  // falcor list { 0: ref, 1: ref, ... } -> objects, in order
  function list(cache, node) {
    node = val(node);
    if (!node || typeof node !== "object") return [];
    return Object.keys(node)
      .filter(k => /^\d+$/.test(k))
      .sort((a, b) => a - b)
      .map(k => follow(cache, node[k]))
      .filter(Boolean);
  }

  function showId() {
    const u = new URL(location.href);
    return u.searchParams.get("jbv") || (u.pathname.match(/\/title\/(\d+)/) || [])[1] || null;
  }

  function seasonNumber(season, index) {
    const s = val(season.summary) || {};
    if (Number.isInteger(s.seq)) return s.seq;
    const m = String(s.name || s.shortName || val(season.name) || "").match(/\d+/);
    return m ? +m[0] : index + 1;
  }

  function episodes() {
    const cache = window.netflix && window.netflix.falcorCache;
    const id = showId();
    if (!cache || !cache.videos || !id || !cache.videos[id]) return [];

    const out = [];
    const seen = new Set();
    const add = (ep, seasonNum) => {
      const s = val(ep.summary) || {};
      const epId = s.id ?? s.videoId;
      if (epId == null || seen.has(String(epId))) return;
      if (s.type && s.type !== "episode") return;
      seen.add(String(epId));
      const season = Number.isInteger(s.season) ? s.season : seasonNum;
      const num = Number.isInteger(s.episode) ? s.episode : null;
      const title = val(ep.title) || "";
      const prefix = (season != null ? `S${season}:` : "") + (num != null ? `E${num}` : "");
      out.push({ id: String(epId), season, label: `${prefix} ${title}`.trim() });
    };

    list(cache, cache.videos[id].seasonList).forEach((season, i) => {
      const n = seasonNumber(season, i);
      for (const key of ["episodes", "episodeList"]) {
        for (const ep of list(cache, season[key])) add(ep, n);
      }
    });
    return out;
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.source !== "episode-shuffle" || e.data.type !== "netflixEpisodes") return;
    let eps = [];
    try { eps = episodes(); } catch (err) { console.warn("[Episode Shuffle] couldn't read Netflix page data", err); }
    window.postMessage({ source: "episode-shuffle-page", id: e.data.id, episodes: eps }, location.origin);
  });
})();
