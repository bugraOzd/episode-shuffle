// Episode Shuffle — content script (Disney+, Netflix, Prime Video, HBO Max).
// 1) Scans a show's page for episode links (season by season).
// 2) Adds a floating dice button.
// 3) Keeps shuffling when an episode finishes.
// What differs between sites lives in sites.js.

(() => {
  if (window.__episodeShuffleLoaded) return;
  const SITES_API = self.EpisodeShuffleSites;
  const site = SITES_API && SITES_API.siteForUrl(location.href);
  if (!site) return;
  window.__episodeShuffleLoaded = true;

  const { SEASON_WORDS, siteOf, showKey, seasonNumber, netflixEpisodesFromMetadata } = SITES_API;
  const SEASON_START_RE = new RegExp("^(?:" + SEASON_WORDS + ")\\s*(\\d{1,3})\\b", "i");
  const SEASON_IN_LABEL_RE = [
    new RegExp("\\b(?:" + SEASON_WORDS + ")\\s*(\\d{1,3})", "i"),
    /\bS(\d{1,3})\s*[:.]?\s*E\d{1,4}\b/i,
    /(\d{1,3})\.\s*Sezon/i
  ];
  const EXCLUDE_LABEL_RE = /trailer|fragman|teaser|bande-annonce|tráiler/i;
  const SCAN_LISTEN_MS = 10 * 60 * 1000; // keep recording manual season clicks for 10 min

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const clean = SITES_API.clean;   // also drops invisible text-direction marks

  // ---------- helpers ----------

  function detectShowName() {
    const t = site.cleanTitle(document.title);
    if (t) return t;
    for (const sel of site.nameSelectors) {
      const el = document.querySelector(sel);
      const name = el && site.cleanTitle(el.getAttribute("alt") || el.textContent);
      if (name) return name;
    }
    const h1 = document.querySelector("h1");
    if (h1 && clean(h1.textContent)) return clean(h1.textContent);
    const logo = document.querySelector("main img[alt]:not([alt=''])");
    if (logo) return clean(logo.alt);
    return "Unknown show";
  }

  function isVisible(el) {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function seasonFromLabel(label) {
    for (const re of SEASON_IN_LABEL_RE) {
      const m = label.match(re);
      if (m) return +m[1];
    }
    return null;
  }

  function isToggleEl(el) {
    return el.matches("[aria-haspopup], [aria-expanded]");
  }

  // Clickable things whose text is "Season N" (innermost match wins).
  function seasonControls() {
    const els = document.querySelectorAll(
      "button, [role='button'], [role='option'], [role='tab'], [role='menuitem'], [role='menuitemradio'], [role='radio'], li, a"
    );
    const found = [];
    for (const el of els) {
      if (!isVisible(el)) continue;
      const t = clean(el.innerText || el.textContent);
      if (!t || t.length > 40) continue;
      const m = t.match(SEASON_START_RE);
      if (m) found.push({ el, n: +m[1] });
    }
    return found.filter(f => !found.some(o => o !== f && f.el.contains(o.el)));
  }

  function seasonSelect() {
    for (const sel of document.querySelectorAll("select")) {
      const opts = [...sel.options].filter(o => SEASON_START_RE.test(clean(o.textContent)));
      if (opts.length) return { sel, opts };
    }
    return null;
  }

  function currentSeason() {
    const s = seasonSelect();
    if (s) {
      const m = clean(s.sel.selectedOptions[0]?.textContent).match(SEASON_START_RE);
      if (m) return +m[1];
    }
    const ctrls = seasonControls();
    const sel = ctrls.find(c => c.el.matches(
      "[aria-selected='true'], [aria-current='true'], [aria-current='page'], [aria-pressed='true'], [aria-checked='true'], [aria-haspopup], [aria-expanded='false']"
    ));
    if (sel) return sel.n;
    const nums = [...new Set(ctrls.map(c => c.n))];
    return nums.length === 1 ? nums[0] : null;
  }

  // ---------- scanning ----------

  // scan = { key, name, seen: Map, pending: [], stopAt, stopped, auto,
  //          seasons, done: [], missed: [], current, total }
  // The parts needed to carry on after a page reload are kept in storage as
  // scanJob (on Prime Video, picking a season can load a whole new page).
  let scan = null;

  let myTabId = null;
  async function getTabId() {
    if (myTabId == null) {
      try { myTabId = (await chrome.runtime.sendMessage({ type: "whoami" })).tabId; } catch {}
    }
    return myTabId;
  }

  async function saveJob(phase) {
    if (!scan) return;
    scan.phase = phase || scan.phase;
    try {
      await chrome.storage.local.set({
        scanJob: {
          tabId: await getTabId(), site: site.id, key: scan.key, name: scan.name, stopAt: scan.stopAt,
          phase: scan.phase, seasons: scan.seasons || null, done: scan.done, missed: scan.missed, current: scan.current
        }
      });
    } catch {}
  }

  function remember(path, label, knownSeason, sure, hint) {
    if (EXCLUDE_LABEL_RE.test(label)) return;
    const fromLabel = knownSeason ?? seasonFromLabel(label);
    const prev = scan.seen.get(path);
    const season = fromLabel ?? (sure ? hint : (prev?.season ?? hint ?? null));
    if (!prev || label.length > prev.label.length || prev.season !== season) {
      const ep = { href: path, label: prev && prev.label.length > label.length ? prev.label : label, season };
      scan.seen.set(path, ep);
      scan.pending.push(ep);
    }
  }

  function collect(seasonHint) {
    if (!scan) return;
    const sure = seasonHint != null;               // auto-scan knows which season it opened
    const hint = sure ? seasonHint : currentSeason();
    for (const a of document.querySelectorAll("a[href]")) {
      const path = site.episodeLink(a.getAttribute("href"), location.href);
      if (!path) continue;
      const label = clean((site.episodeLabel && site.episodeLabel(a)) ||
        a.getAttribute("aria-label") || a.getAttribute("title") || a.innerText || a.textContent).slice(0, 200);
      remember(path, label, null, sure, hint);
    }
    if (site.id === "netflix") collectNetflixCards(sure, hint);
  }

  // Netflix episode cards are not links; the episode id is in their tracking data.
  function collectNetflixCards(sure, hint) {
    // only the episode list: "More like this" uses the same cards for other shows
    for (const card of document.querySelectorAll("[data-uia='episode-selector'] [data-uia='titleCard--container']")) {
      const tracked = card.querySelector("[data-ui-tracking-context]");
      let ctx = null;
      try { ctx = JSON.parse(decodeURIComponent(tracked.getAttribute("data-ui-tracking-context"))); } catch { continue; }
      if (!ctx || !/^\d+$/.test(String(ctx.video_id))) continue;
      const label = clean(card.getAttribute("aria-label") || card.innerText).slice(0, 200);
      remember(`/watch/${ctx.video_id}`, label, null, sure, hint);
    }
  }

  // ---------- reading whole shows from the site's data (no clicking) ----------

  async function fetchJson(url) {
    const r = await fetch(url, { credentials: "include" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  // Netflix: one request returns every season and episode.
  let netflixMeta = null;   // { name, episodes } for this scan
  async function loadNetflixMeta() {
    const id = site.showId(location.href);
    if (!id) return null;
    try { return netflixEpisodesFromMetadata(await fetchJson(site.metadataUrl(id))); }
    catch (e) { console.warn("[Episode Shuffle] Netflix metadata", e); return null; }
  }

  // Prime Video: every season is its own page; the season picker links to all of them.
  async function primeFetchScan() {
    const seasons = new Map();   // season number -> url
    for (const a of document.querySelectorAll("a[href*='season_select']")) {
      const n = seasonNumber(a.textContent);
      if (n != null && !seasons.has(n)) seasons.set(n, new URL(a.getAttribute("href"), location.href).href);
    }
    const nums = [...seasons.keys()].sort((x, y) => x - y);
    scan.seasons = nums;
    for (const n of nums) {
      if (scan.stopped) break;
      await setStatus("scanning", `Reading season ${n} of ${nums[nums.length - 1]}…`);
      let doc;
      try {
        const r = await fetch(seasons.get(n), { credentials: "include" });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        doc = new DOMParser().parseFromString(await r.text(), "text/html");
      } catch (e) {
        console.warn("[Episode Shuffle] Prime season", n, e);
        scan.missed.push(n);
        continue;
      }
      const pageUrl = seasons.get(n);
      let count = 0;
      for (const li of doc.querySelectorAll("li[data-testid='episode-list-item']")) {
        for (const a of li.querySelectorAll("a[href]")) {
          const href = site.episodeLink(a.getAttribute("href"), pageUrl);
          if (!href) continue;
          const title = clean(li.querySelector("h3")?.textContent || "");
          remember(href, `S${n} · ${title}`.slice(0, 200), n, true, n);
          count++;
          break;
        }
      }
      if (!count) scan.missed.push(n);
      await flush();
      await sleep(300);
    }
    return scan.seen.size > 0;
  }

  // Read the whole show from data when the site allows it. Returns true if that worked.
  async function fetchScan() {
    if (site.id === "netflix") {
      netflixMeta = netflixMeta || await loadNetflixMeta();
      if (!netflixMeta || !netflixMeta.episodes.length) return false;
      await setStatus("scanning", "Reading episodes…");
      for (const ep of netflixMeta.episodes) remember(ep.href, ep.label, ep.season, true, ep.season);
      scan.seasons = [...new Set(netflixMeta.episodes.map(e => e.season).filter(n => n != null))];
      await flush();
      return true;
    }
    if (site.id === "prime") return primeFetchScan();
    return false;
  }

  async function flush() {
    if (!scan || !scan.pending.length) return;
    const episodes = scan.pending.splice(0);
    try {
      const res = await chrome.runtime.sendMessage({
        type: "addEpisodes",
        show: { key: scan.key, name: scan.name, site: site.id, origin: location.origin },
        episodes
      });
      if (res && res.total != null) scan.total = res.total;
    } catch {}
  }

  const savedCount = () => scan ? (scan.total ?? scan.seen.size) : 0;

  async function setStatus(state, message) {
    try {
      await chrome.storage.local.set({
        scanStatus: { show: scan?.name, key: scan?.key, state, message, count: savedCount(), at: Date.now() }
      });
    } catch {}
  }

  // Scroll every scrollable container that holds episode links, plus the page,
  // so lazily-loaded episodes get rendered.
  function scrollStep() {
    const containers = new Set();
    for (const a of document.querySelectorAll("a[href]")) {
      if (!site.episodeLink(a.getAttribute("href"), location.href)) continue;
      let el = a.parentElement;
      for (let i = 0; el && i < 8; i++, el = el.parentElement) {
        const cs = getComputedStyle(el);
        const scrollX = /(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 4;
        const scrollY = /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 4;
        if (scrollX || scrollY) containers.add(el);
      }
    }
    for (const c of containers) c.scrollBy({ left: c.clientWidth, top: c.clientHeight, behavior: "instant" });
    window.scrollBy({ top: window.innerHeight * 0.9, behavior: "instant" });
  }

  async function harvest(seasonHint) {
    let still = 0;
    for (let pass = 0; pass < 40 && !scan.stopped; pass++) {
      const before = scan.seen.size;
      collect(seasonHint);
      scrollStep();
      await sleep(500);
      collect(seasonHint);
      still = scan.seen.size === before ? still + 1 : 0;
      if (still >= 3) break;
    }
    await flush();
    window.scrollTo({ top: 0, behavior: "instant" });
    await sleep(300);
  }

  function clickEpisodesTab() {
    const tab = [...document.querySelectorAll("button, [role='tab'], a")]
      .find(el => isVisible(el) && /^(episodes|bölümler|episoden|épisodes|episodios|episodi)$/i.test(clean(el.textContent)));
    if (tab && tab.getAttribute("aria-selected") !== "true") tab.click();
  }

  async function selectSeason(n, dropdown) {
    const s = seasonSelect();
    if (s) {
      const opt = s.opts.find(o => +clean(o.textContent).match(SEASON_START_RE)[1] === n);
      if (!opt) return false;
      s.sel.value = opt.value;
      s.sel.dispatchEvent(new Event("input", { bubbles: true }));
      s.sel.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(1800);
      return true;
    }
    let ctrls = seasonControls();
    let opt = ctrls.find(c => c.n === n && !(dropdown && (isToggleEl(c.el) || c.el === dropdown.el)));
    if (!opt && dropdown) {
      const tog = ctrls.find(c => isToggleEl(c.el)) || (dropdown.el.isConnected ? { el: dropdown.el } : ctrls[0]);
      if (!tog) return false;
      if (tog.n === n && tog.el.getAttribute("aria-expanded") !== "true") return true; // already showing season n
      tog.el.click();
      await sleep(800);
      ctrls = seasonControls();
      opt = ctrls.find(c => c.n === n && !isToggleEl(c.el) && c.el !== tog.el);
    }
    if (!opt) return false;
    opt.el.click();
    await sleep(1800);
    return true;
  }

  // Which seasons the page offers, and the "Season 1 ▾" dropdown if there is one.
  async function discoverSeasons() {
    clickEpisodesTab();
    await sleep(1000);

    let nums;
    let dropdown = null;
    const sel = seasonSelect();
    if (sel) {
      nums = sel.opts.map(o => +clean(o.textContent).match(SEASON_START_RE)[1]);
    } else {
      const ctrls = seasonControls();
      nums = [...new Set(ctrls.map(c => c.n))];
      if (nums.length <= 1 && ctrls.length) {
        // probably a "Season 1 ▾" dropdown — open it to see the rest
        const tog = ctrls.find(c => isToggleEl(c.el)) || ctrls[0];
        tog.el.click();
        await sleep(900);
        const opened = seasonControls();
        const more = [...new Set(opened.map(c => c.n))];
        if (more.length > nums.length) { dropdown = tog; nums = more; }
        else { tog.el.click(); await sleep(300); } // close it again
      }
    }
    return { nums: [...new Set(nums)].sort((a, b) => a - b), dropdown };
  }

  async function autoScan() {
    // The page was reloaded right after we picked a season: read that season first.
    if (scan.current != null && !scan.done.includes(scan.current)) {
      const n = scan.current;
      await setStatus("scanning", `Reading season ${n}…`);
      await harvest(n);
      scan.done.push(n);
      scan.current = null;
      await saveJob();
    }

    if (!scan.done.length && !scan.missed.length) {
      let ok = false;
      try { ok = await fetchScan(); } catch (e) { console.warn("[Episode Shuffle] fetch scan error", e); }
      if (ok) return;
      scan.seasons = null;
      scan.missed = [];
    }

    const found = await discoverSeasons();
    const dropdown = found.dropdown;
    const nums = [...new Set([...(scan.seasons || []), ...found.nums])].sort((a, b) => a - b);
    scan.seasons = nums;
    await saveJob();

    if (nums.length <= 1) {
      if (!scan.done.length) {
        await setStatus("scanning", "Reading episodes…");
        await harvest(nums[0] ?? null);
      }
      return;
    }

    for (const n of nums) {
      if (scan.stopped) break;
      if (scan.done.includes(n)) continue;
      await setStatus("scanning", `Reading season ${n} of ${nums[nums.length - 1]}…`);
      scan.current = n;
      await saveJob();
      const ok = await selectSeason(n, dropdown);   // may reload the page; the scan then resumes there
      if (ok) await harvest(n);
      else scan.missed.push(n);
      scan.done.push(n);
      scan.current = null;
      await saveJob();
    }
    // close a dropdown left open
    if (dropdown) {
      const tog = seasonControls().find(c => isToggleEl(c.el) && c.el.getAttribute("aria-expanded") === "true");
      if (tog) tog.el.click();
    }
  }

  let observer = null;

  // Passive recording: anything that appears on the page while scanning is saved too,
  // so if auto-scan misses a season you can just click it yourself.
  function startListening() {
    let t = null;
    observer = new MutationObserver(() => {
      if (t) return;
      t = setTimeout(async () => {
        t = null;
        if (!scan || scan.auto || scan.stopped) return;
        collect();
            flush();
      }, 700);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function finishMessage() {
    const n = savedCount();
    const missed = scan.missed || [];
    const seasons = scan.seasons || [];
    if (!n) return "No episodes found yet. Click a season on the page and the episodes will be saved as they appear.";
    if (missed.length) return `Saved ${n} episodes. Couldn't open season(s) ${missed.join(", ")} — click them on the page and they'll be added.`;
    return `Saved ${n} episodes${seasons.length > 1 ? ` from ${seasons.length} seasons` : ""}. If anything is missing, click that season on the page — still listening for a few minutes.`;
  }

  // job: a saved scanJob to carry on with after a page reload, or undefined for a new scan.
  async function startScan(job) {
    if (scan && !scan.stopped) return { ok: true, show: scan.key, name: scan.name, already: true };
    let name = job ? job.name : null;
    if (!name && site.id === "netflix") {
      netflixMeta = await loadNetflixMeta();
      name = netflixMeta && netflixMeta.name;
    }
    name = name || detectShowName();
    scan = {
      key: job ? job.key : showKey(site.id, name), name,
      seen: new Map(), pending: [], stopped: false,
      stopAt: job ? job.stopAt : Date.now() + SCAN_LISTEN_MS,
      phase: job ? job.phase : "scanning",
      seasons: job ? job.seasons : null,
      done: job ? (job.done || []) : [],
      missed: job ? (job.missed || []) : [],
      current: job ? job.current : null
    };
    if (!job) { await saveJob("scanning"); await setStatus("scanning", "Starting…"); }
    startListening();

    (async () => {
      if (scan.phase === "scanning") {
        scan.auto = true;
        try { await autoScan(); } catch (e) { console.warn("[Episode Shuffle] auto-scan error", e); }
        scan.auto = false;
      }
      collect();
        await flush();
      if (scan.stopped) return;
      if (scan.phase === "scanning") {
        await saveJob("listening");
        await setStatus("listening", finishMessage());
      }
      setTimeout(() => stopScan("done"), Math.max(0, scan.stopAt - Date.now()));
    })();

    return { ok: true, show: scan.key, name: scan.name };
  }

  async function stopScan(reason) {
    if (!scan || scan.stopped) return;
    scan.stopped = true;
    if (observer) { observer.disconnect(); observer = null; }
    collect();
    await flush();
    try { await chrome.storage.local.remove("scanJob"); } catch {}
    await setStatus("idle", `Saved ${savedCount()} episodes.`);
  }

  // Carry on with a scan that this tab started before the page reloaded.
  (async () => {
    try {
      const { scanJob: job } = await chrome.storage.local.get("scanJob");
      if (!job || job.site !== site.id || Date.now() > job.stopAt) return;
      if (job.tabId == null || job.tabId !== await getTabId()) return;
      await startScan(job);
    } catch {}
  })();

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "ping") { const name = detectShowName(); sendResponse({ ok: true, show: showKey(site.id, name), name }); return; }
    if (msg.type === "scan") { startScan().then(sendResponse); return true; }
    if (msg.type === "stopScan") { stopScan("user").then(() => sendResponse({ ok: true })); return true; }
  });

  // ---------- floating dice button ----------

  let btn = null;
  let btnHidden = false;
  function setButtonHidden(hidden) {
    btnHidden = hidden;
    if (btn) btn.style.display = hidden ? "none" : "";
  }
  function ensureButton(show) {
    if (!show) { if (btn) btn.remove(); btn = null; return; }
    if (btn && btn.isConnected) return;
    btn = document.createElement("button");
    btn.id = "episode-shuffle-btn";
    btn.type = "button";
    btn.title = "Play a random episode (Alt+Shift+R)";
    btn.textContent = "🎲";
    Object.assign(btn.style, {
      position: "fixed", right: "22px", bottom: "22px", zIndex: 2147483646,
      width: "52px", height: "52px", borderRadius: "50%", border: "1px solid rgba(255,255,255,.35)",
      background: "rgba(14,18,36,.85)", color: "#fff", fontSize: "26px", lineHeight: "50px",
      cursor: "pointer", boxShadow: "0 6px 20px rgba(0,0,0,.45)", padding: "0",
      transition: "transform .15s ease, opacity .3s ease", opacity: ".85"
    });
    btn.addEventListener("mouseenter", () => { btn.style.transform = "scale(1.08) rotate(-12deg)"; btn.style.opacity = "1"; });
    btn.addEventListener("mouseleave", () => { btn.style.transform = ""; btn.style.opacity = ".85"; });
    btn.addEventListener("click", async (e) => {
      e.preventDefault(); e.stopPropagation();
      const res = await chrome.runtime.sendMessage({ type: "playRandom" });
      if (res && res.error) toast(res.error);
    });
    if (btnHidden) btn.style.display = "none";
    document.documentElement.appendChild(btn);
  }

  function toast(text) {
    const d = document.createElement("div");
    d.textContent = text;
    Object.assign(d.style, {
      position: "fixed", right: "22px", bottom: "86px", zIndex: 2147483647, maxWidth: "320px",
      background: "rgba(14,18,36,.95)", color: "#fff", font: "14px/1.4 system-ui, sans-serif",
      padding: "10px 14px", borderRadius: "10px", boxShadow: "0 6px 20px rgba(0,0,0,.45)"
    });
    document.documentElement.appendChild(d);
    setTimeout(() => d.remove(), 5000);
  }

  async function refreshButton() {
    try {
      const st = await chrome.storage.local.get(["settings", "library"]);
      // only offer the button on a site you have scanned a show on
      const hasEpisodes = Object.values(st.library || {}).some(e => siteOf(e) === site.id);
      ensureButton(hasEpisodes && (!st.settings || st.settings.showButton !== false));
    } catch {}
  }
  refreshButton();
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings || changes.library) refreshButton();
  });

  // ---------- sleep timer ----------

  const allVideos = () => [...document.querySelectorAll("video")];
  const mainVideo = () => allVideos().sort((a, b) => (b.clientWidth * b.clientHeight) - (a.clientWidth * a.clientHeight))[0] || null;

  let fade = null;          // { v, vol } while the sound is fading out
  let handledTimerId = null; // so each timer only fires once in this tab
  let holdUntil = 0;        // keep videos paused until this time

  function restoreVolume() {
    if (fade) { try { fade.v.volume = fade.vol; } catch {} fade = null; }
  }

  function pauseAll() {
    for (const v of allVideos()) { try { if (!v.paused) v.pause(); } catch {} }
  }

  // Pause now, and keep pausing for a few seconds in case the site resumes
  // or loads the next episode's player.
  function sleepNow(reason) {
    holdUntil = Date.now() + 12000;
    pauseAll();
    setTimeout(restoreVolume, 800); // put the volume back once paused
    showSleepOverlay(reason);
  }

  function showSleepOverlay(reason) {
    document.getElementById("episode-shuffle-sleep")?.remove();
    const wrap = document.createElement("div");
    wrap.id = "episode-shuffle-sleep";
    Object.assign(wrap.style, {
      position: "fixed", inset: "0", zIndex: 2147483647, display: "flex", alignItems: "center", justifyContent: "center",
      background: "rgba(0,0,0,.82)", color: "#fff", font: "16px/1.5 system-ui, sans-serif", textAlign: "center"
    });
    const box = document.createElement("div");
    const icon = document.createElement("div");
    icon.textContent = "😴";
    icon.style.fontSize = "56px";
    const title = document.createElement("div");
    title.textContent = "Sleep timer";
    Object.assign(title.style, { fontSize: "24px", fontWeight: "600", margin: "6px 0" });
    const text = document.createElement("div");
    text.textContent = reason === "episode" ? "Paused at the end of the episode. Good night!" : "Time's up — paused. Good night!";
    text.style.opacity = ".8";
    const btn = document.createElement("button");
    btn.textContent = "Keep watching";
    Object.assign(btn.style, {
      marginTop: "18px", padding: "10px 20px", fontSize: "15px", borderRadius: "8px", border: "0",
      background: "#3ea6ff", color: "#fff", cursor: "pointer"
    });
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      holdUntil = 0;
      wrap.remove();
      const v = mainVideo();
      if (v) v.play().catch(() => {});
    });
    box.append(icon, title, text, btn);
    wrap.appendChild(box);
    (document.fullscreenElement || document.documentElement).appendChild(wrap);
  }

  async function getSleep() {
    try {
      const st = await chrome.storage.local.get(["sleepTimer", "settings"]);
      return { timer: st.sleepTimer || null, settings: st.settings || {} };
    } catch { return { timer: null, settings: {} }; }
  }

  setInterval(async () => {
    if (Date.now() < holdUntil) pauseAll();

    const v = mainVideo();

    const { timer, settings } = await getSleep();
    if (!timer || timer.mode !== "time") { restoreVolume(); return; }
    const left = timer.endsAt - Date.now();

    if (left <= 0) {
      if (handledTimerId !== timer.id) {
        handledTimerId = timer.id;
        if (allVideos().length) sleepNow("time");
      }
      return;
    }
    // fade the sound out over the last 30 seconds
    if (settings.sleepFade !== false && v && !v.paused && left <= 30000) {
      if (!fade || fade.v !== v) { restoreVolume(); fade = { v, vol: v.volume }; }
      v.volume = Math.max(0, fade.vol * (left / 30000));
    } else {
      restoreVolume();
    }
  }, 1000);

  async function sleepAfterEpisodeIfSet() {
    const { timer } = await getSleep();
    if (!timer || timer.mode !== "episode") return false;
    handledTimerId = timer.id;
    try { await chrome.storage.local.remove("sleepTimer"); } catch {}
    sleepNow("episode");
    return true;
  }

  // ---------- keep shuffling when an episode ends ----------
  //
  // Main signal: the site's own "next episode" UI, which appears when the credits
  // start (sites.js creditsVisible). We act then, before the site's autoplay.
  // Don't rely on video.duration: Netflix reports only the loaded part and
  // Disney+ reports Infinity. Never set video.currentTime: it breaks Prime and Netflix.

  // The episode the tab is playing, in the same form as saved episode links (null if none).
  const playerKey = () => site.normalize(location.href);

  // Prime plays the next episode in the same <video> without changing the URL,
  // so count reloads of the video ("emptied") as part of the episode's identity.
  let videoGen = 0;
  document.addEventListener("emptied", (e) => { if (e.target instanceof HTMLVideoElement) videoGen++; }, true);
  const episodeToken = () => (playerKey() || location.pathname) + "#" + videoGen;

  let lastKey = playerKey();
  let lastUrl = location.href;
  let firing = false;
  let endHandledFor = null;   // episodeToken we've already acted on
  let creditsKey = null;      // playerKey of the episode whose credits we saw

  async function shuffleNext(reason) {
    if (firing) return;
    firing = true;
    try {
      const st = await chrome.storage.local.get(["settings", "expected"]);
      if (st.settings && st.settings.autoShuffle === false) return;
      await chrome.runtime.sendMessage({ type: "playRandom", reason });
    } finally {
      setTimeout(() => { firing = false; }, 5000);
    }
  }

  // Was the episode playing in this tab opened by the extension?
  async function openedByUs(exp) {
    if (!exp) return false;
    const key = playerKey();
    if (key && exp.path === key) return true;
    return !!site.looseEnded && exp.tabId === await getTabId();
  }

  // The episode is ending: sleep if the timer says so, otherwise shuffle on.
  async function episodeEnding(reason) {
    const token = episodeToken();
    if (endHandledFor === token) return;
    endHandledFor = token;
    if (await sleepAfterEpisodeIfSet()) return;
    let st;
    try { st = await chrome.storage.local.get(["settings", "expected"]); } catch { return; }
    if (st.settings && st.settings.autoShuffle === false) return;
    if (await openedByUs(st.expected)) shuffleNext(reason);
  }

  const bigVideo = (v) => v && v.clientWidth > window.innerWidth * 0.5;

  setInterval(() => {
    const v = mainVideo();
    // keep the 🎲 button off the player's own controls
    setButtonHidden(bigVideo(v));
    if (!bigVideo(v) || v.paused) return;
    let credits = false;
    try { credits = site.creditsVisible(document); } catch {}
    if (!credits) return;
    creditsKey = playerKey();
    episodeEnding("credits");
  }, 1000);

  // Backup: the site moved on by itself (URL changed) without us noticing the credits.
  setInterval(async () => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    const key = playerKey();
    if (key === lastKey) return;   // only the query string or tracking bits changed
    const prev = lastKey;
    lastKey = key;
    if (!prev || !key) return;
    const sawCredits = creditsKey != null && creditsKey === prev;

    // "End of this episode" sleep timer: the site moved on to the next episode.
    if (sawCredits && await sleepAfterEpisodeIfSet()) return;

    let st;
    try { st = await chrome.storage.local.get(["settings", "expected"]); } catch { return; }
    const exp = st.expected;
    if (!exp || (st.settings && st.settings.autoShuffle === false)) return;
    const age = Date.now() - exp.at;

    if (prev === exp.path && age < 60 * 1000 && !sawCredits) {
      // The site rewrote the URL right after we opened the episode — follow it.
      await chrome.storage.local.set({ expected: { ...exp, path: key } });
      return;
    }
    if (prev === exp.path && (sawCredits || age > 3 * 60 * 1000)) {
      // The site auto-played the next episode in order — swap it for a random one.
      shuffleNext("autoplay");
    }
  }, 1000);

  // If the site's autoplay is off, the video simply ends.
  document.addEventListener("ended", (e) => {
    if (!(e.target instanceof HTMLVideoElement)) return;
    if (!playerKey() && !site.looseEnded) return;
    episodeEnding("ended");
  }, true);

  // After the extension opened an episode, make sure it plays: Chrome can block
  // autoplay on pages a script opened (seen on HBO Max).
  (async () => {
    let exp;
    try { exp = (await chrome.storage.local.get("expected")).expected; } catch { return; }
    if (!exp || Date.now() - exp.at > 60 * 1000 || exp.tabId !== await getTabId()) return;
    for (let i = 0; i < 20; i++) {
      await sleep(1000);
      const v = mainVideo();
      if (!v || v.readyState < 2) continue;
      if (!v.paused) return;
      if (i < 5 || Date.now() < holdUntil) continue;   // give the site a moment to start on its own
      try { await v.play(); } catch { toast("Press play to continue the shuffle."); }
      return;
    }
  })();
})();
