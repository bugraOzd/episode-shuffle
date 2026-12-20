// Episode Shuffle for Disney+ — background service worker.
// Keeps the episode library, picks random episodes and opens them.

const ORIGIN = "https://www.disneyplus.com";

const DEFAULT_SETTINGS = {
  noRepeats: true,      // go through every episode once before repeating
  autoShuffle: true,    // when an episode ends, play another random one
  showButton: true,     // show the floating dice button on Disney+
  seasonFilter: "",     // e.g. "1-8, 12" — empty means all seasons
  sleepFade: true       // fade the sound out before the sleep timer pauses
};

async function getState() {
  const st = await chrome.storage.local.get(["library", "queues", "settings", "activeShow"]);
  return {
    library: st.library || {},
    queues: st.queues || {},
    settings: { ...DEFAULT_SETTINGS, ...(st.settings || {}) },
    activeShow: st.activeShow || null
  };
}

// "1-5, 8, 10-12" -> Set{1,2,3,4,5,8,10,11,12}; empty -> null (all seasons)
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

function eligibleEpisodes(show, library, settings) {
  const eps = (library[show] && library[show].episodes) || [];
  const filter = parseSeasonFilter(settings.seasonFilter);
  if (!filter) return eps;
  return eps.filter(e => e.season != null && filter.has(e.season));
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function pickEpisode(show) {
  const { library, queues, settings, activeShow } = await getState();
  show = show || activeShow || Object.keys(library)[0];
  if (!show || !library[show]) return { error: "No episodes saved yet. Open the show's page on Disney+ and click \"Scan this show\"." };

  const eps = eligibleEpisodes(show, library, settings);
  if (!eps.length) return { error: "No episodes match your season filter." };

  const st = await chrome.storage.local.get("lastPlayed");
  const lastHref = st.lastPlayed && st.lastPlayed.href;

  let href;
  if (!settings.noRepeats) {
    const pool = eps.length > 1 ? eps.filter(e => e.href !== lastHref) : eps;
    href = pool[Math.floor(Math.random() * pool.length)].href;
  } else {
    const valid = new Set(eps.map(e => e.href));
    let q = (queues[show] || []).filter(h => valid.has(h));
    if (!q.length) {
      q = shuffle([...valid]);
      // don't start a new round with the episode you just watched
      if (q.length > 1 && q[0] === lastHref) q.push(q.shift());
    }
    href = q.shift();
    queues[show] = q;
    await chrome.storage.local.set({ queues });
  }
  return { show, episode: eps.find(e => e.href === href) };
}

async function playRandom(tabId) {
  const res = await pickEpisode();
  if (res.error) return res;

  const url = ORIGIN + res.episode.href;
  let tab = null;
  if (tabId != null) {
    tab = await chrome.tabs.update(tabId, { url });
  } else {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (active && active.url && active.url.startsWith(ORIGIN)) {
      tab = await chrome.tabs.update(active.id, { url });
    } else {
      tab = await chrome.tabs.create({ url });
    }
  }

  const now = Date.now();
  await chrome.storage.local.set({
    lastPlayed: { show: res.show, href: res.episode.href, label: res.episode.label, season: res.episode.season, at: now },
    expected: { tabId: tab && tab.id, path: res.episode.href, at: now }
  });
  return { ok: true, episode: res.episode, show: res.show };
}

async function addEpisodes(show, episodes) {
  if (!show || !episodes || !episodes.length) return { added: 0 };
  const { library, activeShow } = await getState();
  const entry = library[show] || { episodes: [], updatedAt: 0 };
  const byHref = new Map(entry.episodes.map(e => [e.href, e]));
  let added = 0;
  for (const ep of episodes) {
    const old = byHref.get(ep.href);
    if (!old) {
      byHref.set(ep.href, { href: ep.href, label: ep.label || "", season: ep.season ?? null });
      added++;
    } else {
      // keep the most informative label and any known season
      if ((ep.label || "").length > (old.label || "").length) old.label = ep.label;
      if (old.season == null && ep.season != null) old.season = ep.season;
    }
  }
  entry.episodes = [...byHref.values()];
  entry.updatedAt = Date.now();
  library[show] = entry;
  const update = { library };
  if (!activeShow) update.activeShow = show;
  await chrome.storage.local.set(update);
  return { added, total: entry.episodes.length };
}

chrome.runtime.onInstalled.addListener(async () => {
  const st = await chrome.storage.local.get("settings");
  await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, ...(st.settings || {}) } });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "addEpisodes") {
        sendResponse(await addEpisodes(msg.show, msg.episodes));
      } else if (msg.type === "playRandom") {
        const tabId = msg.tabId ?? (sender.tab ? sender.tab.id : null);
        sendResponse(await playRandom(tabId));
      } else {
        sendResponse({ error: "unknown message" });
      }
    } catch (e) {
      sendResponse({ error: String(e && e.message || e) });
    }
  })();
  return true; // async response
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command === "play-random") await playRandom(null);
});

// ---------- sleep timer: toolbar badge + cleanup ----------
// The pausing itself happens in the Disney+ tab (content.js). Here we just show
// the minutes left on the toolbar icon and clear the timer once it has fired.

async function updateSleepBadge() {
  const { sleepTimer: t } = await chrome.storage.local.get("sleepTimer");
  await chrome.alarms.clear("sleepBadge");
  await chrome.alarms.clear("sleepEnd");
  if (!t) { await chrome.action.setBadgeText({ text: "" }); return; }
  await chrome.action.setBadgeBackgroundColor({ color: "#6b5cff" });
  if (t.mode === "episode") { await chrome.action.setBadgeText({ text: "EP" }); return; }

  const left = t.endsAt - Date.now();
  if (left <= 0) {
    await chrome.storage.local.remove("sleepTimer");
    return;
  }
  const mins = Math.ceil(left / 60000);
  await chrome.action.setBadgeText({ text: mins >= 100 ? "99+" : `${mins}m` });
  chrome.alarms.create("sleepBadge", { delayInMinutes: 1, periodInMinutes: 1 });
  // give the tabs a few seconds to pause before the timer is cleared
  chrome.alarms.create("sleepEnd", { when: t.endsAt + 5000 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sleepBadge" || alarm.name === "sleepEnd") updateSleepBadge();
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.sleepTimer) updateSleepBadge();
});
chrome.runtime.onStartup.addListener(updateSleepBadge);
