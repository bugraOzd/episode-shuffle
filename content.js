// Episode Shuffle for Disney+ — content script.
// 1) Scans a show's page for episode links (season by season).
// 2) Adds a floating dice button.
// 3) Keeps shuffling when an episode finishes.

(() => {
  if (window.__episodeShuffleLoaded) return;
  window.__episodeShuffleLoaded = true;

  const PLAY_RE = /\/(?:play|video)\/[A-Za-z0-9_-]+/;
  const SEASON_WORDS = "Season|Sezon|Staffel|Saison|Temporada|Stagione|Seizoen|Sæson|Säsong|Sesong|Kausi|Sezóna";
  const SEASON_START_RE = new RegExp("^(?:" + SEASON_WORDS + ")\\s*(\\d{1,3})\\b", "i");
  const SEASON_IN_LABEL_RE = [
    new RegExp("\\b(?:" + SEASON_WORDS + ")\\s*(\\d{1,3})", "i"),
    /\bS(\d{1,3})\s*[:.]?\s*E\d{1,4}\b/i,
    /(\d{1,3})\.\s*Sezon/i
  ];
  const EXCLUDE_LABEL_RE = /trailer|fragman|teaser|bande-annonce|tráiler/i;
  const SCAN_LISTEN_MS = 10 * 60 * 1000; // keep recording manual season clicks for 10 min

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

  // ---------- helpers ----------

  function detectShowName() {
    let t = clean(document.title)
      .replace(/\s*[|\-–—]\s*Disney\+.*$/i, "")
      .replace(/^(Watch|İzle)\s+/i, "")
      .replace(/\s+(İzle|izle|ansehen|regarder|ver)$/i, "")
      .trim();
    if (t && !/^disney\+?$/i.test(t)) return t;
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

  let scan = null; // { show, seen: Map, pending: [], stopAt, stopped }

  function collect(seasonHint) {
    if (!scan) return;
    const sure = seasonHint != null;               // auto-scan knows which season it opened
    const hint = sure ? seasonHint : currentSeason();
    for (const a of document.querySelectorAll("a[href]")) {
      const raw = a.getAttribute("href");
      if (!PLAY_RE.test(raw)) continue;
      let path;
      try { path = new URL(raw, location.origin).pathname; } catch { continue; }
      const label = clean(a.getAttribute("aria-label") || a.getAttribute("title") || a.innerText || a.textContent).slice(0, 200);
      if (EXCLUDE_LABEL_RE.test(label)) continue;
      const fromLabel = seasonFromLabel(label);
      const prev = scan.seen.get(path);
      const season = fromLabel ?? (sure ? hint : (prev?.season ?? hint ?? null));
      if (!prev || label.length > prev.label.length || prev.season !== season) {
        const ep = { href: path, label: prev && prev.label.length > label.length ? prev.label : label, season };
        scan.seen.set(path, ep);
        scan.pending.push(ep);
      }
    }
  }

  async function flush() {
    if (!scan || !scan.pending.length) return;
    const episodes = scan.pending.splice(0);
    try { await chrome.runtime.sendMessage({ type: "addEpisodes", show: scan.show, episodes }); } catch {}
  }

  async function setStatus(state, message) {
    try {
      await chrome.storage.local.set({
        scanStatus: { show: scan?.show, state, message, count: scan ? scan.seen.size : 0, at: Date.now() }
      });
    } catch {}
  }

  // Scroll every scrollable container that holds episode links, plus the page,
  // so lazily-loaded episodes get rendered.
  function scrollStep() {
    const containers = new Set();
    for (const a of document.querySelectorAll("a[href]")) {
      if (!PLAY_RE.test(a.getAttribute("href"))) continue;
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

  async function autoScan() {
    clickEpisodesTab();
    await sleep(1000);

    let nums;
    let dropdown = null;
    const sel = seasonSelect();
    if (sel) {
      nums = sel.opts.map(o => +clean(o.textContent).match(SEASON_START_RE)[1]);
    } else {
      let ctrls = seasonControls();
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
    nums = [...new Set(nums)].sort((a, b) => a - b);

    if (nums.length <= 1) {
      await setStatus("scanning", "Reading episodes…");
      await harvest(nums[0] ?? null);
      return { seasons: nums, missed: [] };
    }

    const missed = [];
    for (const n of nums) {
      if (scan.stopped) break;
      await setStatus("scanning", `Reading season ${n} of ${nums[nums.length - 1]}…`);
      const ok = await selectSeason(n, dropdown);
      if (!ok) { missed.push(n); continue; }
      await harvest(n);
    }
    // close a dropdown left open
    if (dropdown) {
      const tog = seasonControls().find(c => isToggleEl(c.el) && c.el.getAttribute("aria-expanded") === "true");
      if (tog) tog.el.click();
    }
    return { seasons: nums, missed };
  }

  let observer = null;
  async function startScan() {
    if (scan && !scan.stopped) return { ok: true, show: scan.show, already: true };
    scan = { show: detectShowName(), seen: new Map(), pending: [], stopAt: Date.now() + SCAN_LISTEN_MS, stopped: false };
    await setStatus("scanning", "Starting…");

    // Passive recording: anything that appears on the page while scanning is saved too,
    // so if auto-scan misses a season you can just click it yourself.
    let t = null;
    observer = new MutationObserver(() => {
      if (t) return;
      t = setTimeout(() => { t = null; if (!scan || scan.auto) return; collect(); flush(); }, 700);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    (async () => {
      let result = { seasons: [], missed: [] };
      scan.auto = true;
      try { result = await autoScan(); } catch (e) { console.warn("[Episode Shuffle] auto-scan error", e); }
      scan.auto = false;
      collect();
      await flush();
      if (scan.stopped) return;
      const n = scan.seen.size;
      let msg;
      if (!n) msg = "No episodes found yet. Click a season on the page and the episodes will be saved as they appear.";
      else if (result.missed.length) msg = `Saved ${n} episodes. Couldn't open season(s) ${result.missed.join(", ")} — click them on the page and they'll be added.`;
      else msg = `Saved ${n} episodes${result.seasons.length > 1 ? ` from ${result.seasons.length} seasons` : ""}. If anything is missing, click that season on the page — still listening for a few minutes.`;
      await setStatus("listening", msg);
      setTimeout(() => stopScan("done"), Math.max(0, scan.stopAt - Date.now()));
    })();

    return { ok: true, show: scan.show };
  }

  async function stopScan(reason) {
    if (!scan || scan.stopped) return;
    scan.stopped = true;
    if (observer) { observer.disconnect(); observer = null; }
    collect();
    await flush();
    await setStatus("idle", `Saved ${scan.seen.size} episodes from this page.`);
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "ping") { sendResponse({ ok: true, show: detectShowName() }); return; }
    if (msg.type === "scan") { startScan().then(sendResponse); return true; }
    if (msg.type === "stopScan") { stopScan("user").then(() => sendResponse({ ok: true })); return true; }
  });

  // ---------- floating dice button ----------

  let btn = null;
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
      const hasEpisodes = st.library && Object.keys(st.library).length > 0;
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

  // Pause now, and keep pausing for a few seconds in case Disney+ resumes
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

  // Track how far into the episode we are, to tell "Disney+ moved on to the next
  // episode" apart from "you picked another episode yourself".
  // If Disney+ doesn't report a length, we treat any switch as "next episode".
  let lastProgress = 0;

  setInterval(async () => {
    if (Date.now() < holdUntil) pauseAll();

    const v = mainVideo();
    if (v) lastProgress = (v.duration > 0 && isFinite(v.duration)) ? v.currentTime / v.duration : 1;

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

  let lastPath = location.pathname;
  let firing = false;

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

  setInterval(async () => {
    const path = location.pathname;
    if (path === lastPath) return;
    const prev = lastPath;
    const progressBefore = lastProgress;
    lastPath = path;
    lastProgress = 0;
    if (!PLAY_RE.test(prev) || !PLAY_RE.test(path)) return;

    // "End of this episode" sleep timer: Disney+ moved on to the next episode.
    if (progressBefore > 0.8 && await sleepAfterEpisodeIfSet()) return;

    let st;
    try { st = await chrome.storage.local.get(["settings", "expected"]); } catch { return; }
    const exp = st.expected;
    if (!exp || !st.settings || st.settings.autoShuffle === false) return;
    const age = Date.now() - exp.at;

    if (prev === exp.path && age < 60 * 1000) {
      // Disney+ rewrote the URL right after we opened the episode — follow it.
      await chrome.storage.local.set({ expected: { ...exp, path } });
      return;
    }
    if (prev === exp.path && age > 3 * 60 * 1000) {
      // Disney+ auto-played the next episode in order — swap it for a random one.
      shuffleNext("autoplay");
    }
  }, 1000);

  // If Disney+ autoplay is off, the video simply ends.
  document.addEventListener("ended", async (e) => {
    if (!(e.target instanceof HTMLVideoElement)) return;
    if (!PLAY_RE.test(location.pathname)) return;
    if (await sleepAfterEpisodeIfSet()) return;
    const st = await chrome.storage.local.get("expected");
    if (st.expected && st.expected.path === location.pathname) shuffleNext("ended");
  }, true);
})();
