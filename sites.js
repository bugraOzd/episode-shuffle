// Episode Shuffle — everything that differs between streaming sites.
// Loaded by the content script, the service worker (importScripts), the popup
// and the tests (require). Keep it free of DOM and chrome.* calls.

(function (root) {
  const SEASON_WORDS = "Season|Sezon|Staffel|Saison|Temporada|Stagione|Seizoen|Sæson|Säsong|Sesong|Kausi|Sezóna";

  // " - Season 2", ": Staffel 3", " 2. Sezon" at the end of a page title.
  const SEASON_SUFFIX_RE = new RegExp(
    "\\s*[-–—:,|]?\\s*(?:(?:" + SEASON_WORDS + ")\\s*\\d{1,3}|\\d{1,3}\\.\\s*Sezon)\\b.*$", "i");

  // Page titles that are not a show name.
  const GENERIC_RE = /^(home|browse|tv shows|shows|series|movies|start|search|my list|ana sayfa|netflix|disney\+?|max|hbo max|prime video|amazon(\.[a-z.]+)?)$/i;

  // also drops invisible text-direction marks (HBO Max puts them in titles)
  const clean = (s) => (s || "").replace(/[\u200e\u200f\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();

  // ---------- "next episode" UI detection ----------

  function shown(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }
  const anyShown = (els) => [...els].some(shown);

  // querySelectorAll that also looks inside shadow roots (Disney+'s player uses them)
  function deepQueryAll(root, sel, out = []) {
    out.push(...root.querySelectorAll(sel));
    for (const el of root.querySelectorAll("*")) if (el.shadowRoot) deepQueryAll(el.shadowRoot, sel, out);
    return out;
  }

  // "Season 3", "Staffel 3", "3. Sezon" -> 3; anything else -> null
  const SEASON_TEXT_RE = new RegExp("^(?:(?:" + SEASON_WORDS + ")\\s*(\\d{1,3})|(\\d{1,3})\\.\\s*Sezon)\\b", "i");
  function seasonNumber(text) {
    const m = clean(text).match(SEASON_TEXT_RE);
    return m ? +(m[1] || m[2]) : null;
  }

  function parse(href, base) {
    try { return new URL(href, base); } catch { return null; }
  }

  function makeCleaner(brandRe) {
    return (title) => {
      const t = clean(title)
        .replace(/^Amazon\.[a-z.]+\s*:\s*/i, "")
        .replace(/^Prime Video\s*:\s*/i, "")
        .replace(brandRe, "")
        .replace(/^(Watch|İzle)\s+/i, "")
        .replace(/\s+(İzle|izle|ansehen|regarder|ver|guarda)$/i, "")
        .replace(SEASON_SUFFIX_RE, "")
        .trim();
      return t && !GENERIC_RE.test(t) ? t : null;
    };
  }

  const AMAZON_TLDS = ["com", "co.uk", "de", "fr", "it", "es", "ca", "com.tr", "co.jp", "com.au", "com.br", "in"];

  const SITES = [
    {
      id: "disney",
      name: "Disney+",
      hosts: ["www.disneyplus.com"],
      defaultOrigin: "https://www.disneyplus.com",
      nameSelectors: [],
      cleanTitle: makeCleaner(/\s*[|\-–—•·]\s*Disney\+.*$/i),
      // the "Up next" countdown, inside the player's shadow DOM
      creditsVisible: (doc) => anyShown(deepQueryAll(doc, ".countdown-text")),
      // the URL path of an episode, or null
      normalize(url) {
        const u = parse(url);
        return u && /\/(?:play|video)\/[A-Za-z0-9_-]+/.test(u.pathname) ? u.pathname : null;
      }
    },
    {
      id: "netflix",
      name: "Netflix",
      hosts: ["www.netflix.com"],
      defaultOrigin: "https://www.netflix.com",
      nameSelectors: ["img.playerModel--player__storyArt[alt]"],
      // "Next episode" button shown during the credits (…-draining while it counts down)
      creditsVisible: (doc) => anyShown(doc.querySelectorAll("[data-uia^='next-episode-seamless-button']")),
      // the show's id from /title/<id> or /browse?jbv=<id>
      showId(url) {
        const u = parse(url);
        if (!u) return null;
        const id = u.searchParams.get("jbv") || (u.pathname.match(/\/title\/(\d+)/) || [])[1];
        return id && /^\d+$/.test(id) ? id : null;
      },
      metadataUrl: (id) => `/nq/website/memberapi/release/metadata?movieid=${id}`,
      cleanTitle: makeCleaner(/\s*[|\-–—•·]\s*Netflix.*$/i),
      normalize(url) {
        const u = parse(url);
        const m = u && u.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?watch\/(\d+)/i);
        return m ? `/watch/${m[1]}` : null;
      }
    },
    {
      id: "max",
      name: "HBO Max",
      hosts: ["www.hbomax.com", "play.hbomax.com", "www.max.com", "play.max.com"],
      defaultOrigin: "https://www.hbomax.com",
      creditsVisible: (doc) => anyShown(doc.querySelectorAll("[data-testid='player-ux-up-next-button']")),
      nameSelectors: ["[data-testid='title-detail-title']"],
      cleanTitle: makeCleaner(/\s*[|\-–—•·]\s*(?:HBO\s*)?Max\b.*$/i),
      normalize(url) {
        const u = parse(url);
        const m = u && u.pathname.match(/^\/video\/watch\/[^/]+(?:\/[^/]+)?/);
        return m ? m[0] : null;
      }
    },
    {
      id: "prime",
      name: "Prime Video",
      hosts: ["www.primevideo.com", ...AMAZON_TLDS.map(t => `www.amazon.${t}`)],
      defaultOrigin: "https://www.primevideo.com",
      nameSelectors: ["h1[data-automation-id='title']", "[data-testid='title-art'] img[alt]", "h1"],
      cleanTitle: makeCleaner(/\s*[|\-–—•·]\s*(?:Prime Video|Amazon\b).*$/i),
      // "Next Up" card, in the page all the time but only shown near the end
      creditsVisible: (doc) => anyShown(doc.querySelectorAll(".atvwebplayersdk-nextupcard-wrapper")),
      // the play link's own text is just "Play": use the episode's title
      episodeLabel(a) {
        const li = a.closest && a.closest("li[data-testid='episode-list-item']");
        const h3 = li && li.querySelector("h3");
        return h3 ? h3.textContent : null;
      },
      // The player opens over the detail page, so the next episode does not always
      // change the URL. Treat any finished video in the tab we opened as "episode ended".
      looseEnded: true,
      normalize(url) {
        const u = parse(url);
        if (!u || u.searchParams.get("autoplay") !== "1") return null;
        const m = u.pathname.match(/^(.*?\/(?:gp\/video\/)?detail\/[A-Za-z0-9]+)/);
        return m ? `${m[1]}?autoplay=1` : null;
      },
      skipLink(href, pageUrl) {
        if (/trailer/i.test(href)) return true;
        // the big Play/Resume button for the page itself is not an episode
        const asin = (p) => ((parse(p, pageUrl) || {}).pathname || "").match(/detail\/([A-Za-z0-9]+)/)?.[1];
        const a = asin(href), b = asin(pageUrl);
        return !!a && a === b;
      }
    }
  ];

  for (const s of SITES) {
    // The episode link to save for an <a href> on the page, or null.
    s.episodeLink = function (href, pageUrl) {
      if (!href) return null;
      const u = parse(href, pageUrl);
      if (!u || !this.hosts.includes(u.hostname)) return null;
      if (this.skipLink && this.skipLink(href, pageUrl)) return null;
      return this.normalize(u.href);
    };
    s.isPlayerUrl = function (url) { return this.normalize(url) != null; };
  }

  function siteForUrl(url) {
    const u = parse(url);
    return (u && SITES.find(s => s.hosts.includes(u.hostname))) || null;
  }
  const siteById = (id) => SITES.find(s => s.id === id) || null;

  // Lists saved before v2 were Disney+ only and had no site.
  const siteOf = (entry) => (entry && entry.site) || "disney";

  const showKey = (siteId, name) => `${siteId}:${name}`;

  // v1 -> v2: library keys "Family Guy" become "disney:Family Guy".
  // Returns only the storage keys that changed. Running it twice changes nothing.
  function migrateState(st) {
    const library = st.library || {};
    const renamed = {};
    const out = {};
    for (const [key, entry] of Object.entries(library)) {
      if (entry && entry.site) { out[key] = entry; continue; }
      const nk = showKey("disney", key);
      renamed[key] = nk;
      out[nk] = { ...entry, site: "disney", name: key, origin: siteById("disney").defaultOrigin };
    }
    if (!Object.keys(renamed).length) return {};
    const update = { library: out };
    if (st.queues) {
      update.queues = {};
      for (const [k, v] of Object.entries(st.queues)) update.queues[renamed[k] || k] = v;
    }
    if (st.activeShow && renamed[st.activeShow]) update.activeShow = renamed[st.activeShow];
    if (st.lastPlayed && renamed[st.lastPlayed.show]) update.lastPlayed = { ...st.lastPlayed, show: renamed[st.lastPlayed.show] };
    return update;
  }

  // Which show to play. From a tab on a site, prefer a show from that site.
  function chooseShow(library, activeShow, lastPlayed, siteId) {
    const has = (k) => k && library[k];
    if (has(activeShow) && (!siteId || siteOf(library[activeShow]) === siteId)) return activeShow;
    if (siteId) {
      if (lastPlayed && has(lastPlayed.show) && siteOf(library[lastPlayed.show]) === siteId) return lastPlayed.show;
      const same = Object.keys(library)
        .filter(k => siteOf(library[k]) === siteId)
        .sort((a, b) => (library[b].updatedAt || 0) - (library[a].updatedAt || 0));
      if (same.length) return same[0];
    }
    return has(activeShow) ? activeShow : (Object.keys(library)[0] || null);
  }

  // Netflix metadata endpoint response -> { name, episodes: [{ href, label, season }] }
  function netflixEpisodesFromMetadata(json) {
    const video = json && json.video;
    if (!video) return { name: null, episodes: [] };
    const episodes = [];
    for (const season of video.seasons || []) {
      const n = Number.isInteger(season.seq) ? season.seq : null;
      for (const ep of season.episodes || []) {
        const id = ep.episodeId ?? ep.id;
        if (id == null || !/^\d+$/.test(String(id))) continue;
        const prefix = (n != null ? `S${n}:` : "") + (Number.isInteger(ep.seq) ? `E${ep.seq}` : "");
        episodes.push({ href: `/watch/${id}`, label: clean(`${prefix} ${ep.title || ""}`), season: n });
      }
    }
    // a film has no seasons: nothing to shuffle
    return { name: clean(video.title) || null, episodes };
  }

  const api = { SITES, SEASON_WORDS, seasonNumber, deepQueryAll, clean, netflixEpisodesFromMetadata, siteForUrl, siteById, siteOf, showKey, migrateState, chooseShow };
  root.EpisodeShuffleSites = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
