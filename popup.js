const { siteForUrl, siteById, siteOf } = self.EpisodeShuffleSites;
const $ = (id) => document.getElementById(id);

let state = {};

function parseSeasonFilter(text) {
  if (!text || !text.trim()) return null;
  const set = new Set();
  for (const part of text.split(/[,\s]+/)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) continue;
    const a = +m[1], b = m[2] ? +m[2] : a;
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) set.add(i);
  }
  return set.size ? set : null;
}

function seasonsSummary(eps) {
  const nums = [...new Set(eps.map(e => e.season).filter(n => n != null))].sort((a, b) => a - b);
  if (!nums.length) return "";
  // compress 1,2,3,5 -> 1–3, 5
  const parts = [];
  let start = nums[0], prev = nums[0];
  for (const n of nums.slice(1).concat([Infinity])) {
    if (n === prev + 1) { prev = n; continue; }
    parts.push(start === prev ? `${start}` : `${start}–${prev}`);
    start = prev = n;
  }
  return `seasons ${parts.join(", ")}`;
}

async function load() {
  state = await chrome.storage.local.get(["library", "activeShow", "settings", "queues", "lastPlayed", "scanStatus", "sleepTimer"]);
  state.library = state.library || {};
  state.settings = state.settings || {};
  render();
}

// "Family Guy · Netflix"
function displayName(key) {
  const e = state.library[key];
  if (!e) return key;
  const site = siteById(siteOf(e));
  return `${e.name || key}${site ? " · " + site.name : ""}`;
}

function render() {
  const shows = Object.keys(state.library).sort((a, b) => displayName(a).localeCompare(displayName(b)));
  const has = shows.length > 0;
  $("library").hidden = !has;
  $("empty").hidden = has;

  const sel = $("show");
  sel.innerHTML = "";
  for (const s of shows) {
    const o = document.createElement("option");
    o.value = s;
    o.textContent = `${displayName(s)} (${state.library[s].episodes.length})`;
    sel.appendChild(o);
  }
  const active = state.activeShow && state.library[state.activeShow] ? state.activeShow : shows[0];
  if (active) sel.value = active;

  if (active) {
    const eps = state.library[active].episodes;
    const filter = parseSeasonFilter(state.settings.seasonFilter);
    const match = filter ? eps.filter(e => e.season != null && filter.has(e.season)).length : eps.length;
    const summary = seasonsSummary(eps);
    let info = `${eps.length} episodes${summary ? " · " + summary : ""}`;
    if (filter) info += ` · ${match} match your season filter`;
    const left = (state.queues && state.queues[active]) ? state.queues[active].length : 0;
    if (state.settings.noRepeats !== false && left) info += ` · ${left} left in this shuffle`;
    $("showInfo").textContent = info;
  }

  const lp = state.lastPlayed;
  $("nowPlaying").textContent = lp && lp.show === active && lp.label ? `Last picked: ${lp.label}` : "";

  $("noRepeats").checked = state.settings.noRepeats !== false;
  $("autoShuffle").checked = state.settings.autoShuffle !== false;
  $("showButton").checked = state.settings.showButton !== false;
  $("sleepFade").checked = state.settings.sleepFade !== false;
  renderSleep();
  if (document.activeElement !== $("seasons")) $("seasons").value = state.settings.seasonFilter || "";

  const ss = state.scanStatus;
  const scanning = ss && (ss.state === "scanning" || ss.state === "listening") && Date.now() - ss.at < 11 * 60 * 1000;
  $("stop").hidden = !scanning;
  $("scan").disabled = ss && ss.state === "scanning" && Date.now() - ss.at < 60 * 1000;
  if (ss && Date.now() - ss.at < 30 * 60 * 1000) setMsg("scanMsg", (ss.show ? `${ss.show}: ` : "") + ss.message);
}

function setMsg(id, text, isError) {
  const el = $(id);
  el.textContent = text || "";
  el.classList.toggle("error", !!isError);
}

async function saveSettings(patch) {
  const st = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...(st.settings || {}), ...patch } });
}

async function activeSupportedTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url || !siteForUrl(tab.url)) return null;
  return tab;
}

async function sendToTab(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    // Tab was open before the extension was installed — inject the script and retry.
    const tab = await chrome.tabs.get(tabId);
    if (siteForUrl(tab.url)?.id === "netflix") {
      await chrome.scripting.executeScript({ target: { tabId }, files: ["netflix-page.js"], world: "MAIN" });
    }
    await chrome.scripting.executeScript({ target: { tabId }, files: ["sites.js", "content.js"] });
    return await chrome.tabs.sendMessage(tabId, msg);
  }
}

$("play").addEventListener("click", async () => {
  setMsg("playMsg", "");
  const res = await chrome.runtime.sendMessage({ type: "playRandom" });
  if (res && res.error) setMsg("playMsg", res.error, true);
  else window.close();
});

$("show").addEventListener("change", async (e) => {
  await chrome.storage.local.set({ activeShow: e.target.value });
});

$("scan").addEventListener("click", async () => {
  const tab = await activeSupportedTab();
  if (!tab) { setMsg("scanMsg", "Open a show's page on Disney+, Netflix, Prime Video or HBO Max in this tab first.", true); return; }
  setMsg("scanMsg", "Starting…");
  try {
    const res = await sendToTab(tab.id, { type: "scan" });
    if (res && res.show) await chrome.storage.local.set({ activeShow: res.show });
  } catch (e) {
    setMsg("scanMsg", "Couldn't reach the page. Reload the tab and try again.", true);
  }
});

$("stop").addEventListener("click", async () => {
  const tab = await activeSupportedTab();
  if (tab) { try { await sendToTab(tab.id, { type: "stopScan" }); } catch {} }
  await chrome.storage.local.remove("scanJob");
  const st = await chrome.storage.local.get("scanStatus");
  if (st.scanStatus && st.scanStatus.state !== "idle") {
    await chrome.storage.local.set({ scanStatus: { ...st.scanStatus, state: "idle", at: Date.now() } });
  }
});

$("noRepeats").addEventListener("change", e => saveSettings({ noRepeats: e.target.checked }));
$("autoShuffle").addEventListener("change", e => saveSettings({ autoShuffle: e.target.checked }));
$("showButton").addEventListener("change", e => saveSettings({ showButton: e.target.checked }));

let seasonTimer = null;
$("seasons").addEventListener("input", e => {
  clearTimeout(seasonTimer);
  seasonTimer = setTimeout(() => saveSettings({ seasonFilter: e.target.value.trim() }), 300);
});

$("restart").addEventListener("click", async () => {
  const show = $("show").value;
  const st = await chrome.storage.local.get("queues");
  const queues = st.queues || {};
  delete queues[show];
  await chrome.storage.local.set({ queues });
  setMsg("playMsg", "Fresh shuffle started.");
});

$("forget").addEventListener("click", async () => {
  const show = $("show").value;
  if (!show || !confirm(`Forget the saved episode list for "${displayName(show)}"?`)) return;
  const st = await chrome.storage.local.get(["library", "queues", "activeShow"]);
  delete st.library[show];
  if (st.queues) delete st.queues[show];
  const update = { library: st.library, queues: st.queues || {} };
  if (st.activeShow === show) update.activeShow = Object.keys(st.library)[0] || null;
  await chrome.storage.local.set(update);
});

// ---------- sleep timer ----------

function renderSleep() {
  const t = state.sleepTimer;
  const active = t && (t.mode === "episode" || t.endsAt > Date.now());
  $("sleepOff").hidden = !!active;
  $("sleepOn").hidden = !active;
  $("sleepPlus").hidden = !active || t.mode === "episode";
  if (!active) return;
  if (t.mode === "episode") {
    $("sleepLeft").innerHTML = "Pausing at the end of this episode";
    return;
  }
  const left = Math.max(0, Math.round((t.endsAt - Date.now()) / 1000));
  const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), sec = left % 60;
  const clock = (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(sec).padStart(2, "0")}`;
  const at = new Date(t.endsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  $("sleepLeft").innerHTML = `Pausing in ${clock}<small>at ${at}</small>`;
}
setInterval(renderSleep, 1000);

async function startSleep(minutes) {
  minutes = Math.round(Number(minutes));
  if (!minutes || minutes < 1 || minutes > 600) return;
  await chrome.storage.local.set({ sleepTimer: { id: Date.now(), mode: "time", endsAt: Date.now() + minutes * 60000 } });
}

for (const b of document.querySelectorAll("[data-min]")) {
  b.addEventListener("click", () => startSleep(b.dataset.min));
}
$("sleepSet").addEventListener("click", () => startSleep($("sleepCustom").value));
$("sleepCustom").addEventListener("keydown", (e) => { if (e.key === "Enter") startSleep(e.target.value); });
$("sleepEpisode").addEventListener("click", () =>
  chrome.storage.local.set({ sleepTimer: { id: Date.now(), mode: "episode" } }));
$("sleepPlus").addEventListener("click", async () => {
  const { sleepTimer: t } = await chrome.storage.local.get("sleepTimer");
  if (t && t.mode === "time") await chrome.storage.local.set({ sleepTimer: { ...t, id: Date.now(), endsAt: Math.max(t.endsAt, Date.now()) + 15 * 60000 } });
});
$("sleepCancel").addEventListener("click", () => chrome.storage.local.remove("sleepTimer"));
$("sleepFade").addEventListener("change", e => saveSettings({ sleepFade: e.target.checked }));

chrome.storage.onChanged.addListener(load);
load();
