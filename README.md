# 🎲 Episode Shuffle

A Chrome extension that plays **random episodes** of a show instead of in order, and has a **sleep timer**. It works on **Disney+, Netflix, Prime Video and HBO Max**.

Scan a show once and the extension saves its episode list. After that, one click (or **Alt+Shift+R**) starts a random episode. When an episode ends, it can start another random one.

## Supported sites

| Site | Status |
| --- | --- |
| Disney+ | Works |
| HBO Max (play.hbomax.com, play.max.com) | New in 2.0, needs more testing |
| Netflix | New in 2.0. If the show page has no episode links, the extension reads the episode list from Netflix's page data. Needs more testing. |
| Prime Video (primevideo.com and Amazon's video pages) | New in 2.0. Prime plays episodes on top of the show page, so replacing Prime's own "next episode" with a random one may not work. A random episode still plays when one ends normally. |

Streaming sites change their pages often. If scanning stops working on a site, please [open an issue](https://github.com/bugraOzd/episode-shuffle/issues).

## Features

- **Random episode** from the popup, from a floating 🎲 button on the streaming site, or with **Alt+Shift+R**
- **No repeats**: every episode plays once, in random order, before any episode repeats
- **Auto-shuffle**: when an episode ends, a random one plays instead of the next one in order
- **Season filter**: only pick from certain seasons, for example `1-8` or `3, 5, 10-12`
- **Sleep timer**: 15 min to 1½ hours, a custom number of minutes, or the end of the current episode. The sound can fade out over the last 30 seconds.
- **Several shows on several sites**: each scanned show keeps its own episode list, shown as "Family Guy · Netflix"
- **Private**: everything stays in Chrome's local extension storage. Nothing is sent anywhere.

## Install

The extension is not in the Chrome Web Store. Load it unpacked:

1. Clone or download this repository:
   ```bash
   git clone https://github.com/bugraOzd/episode-shuffle.git
   ```
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `episode-shuffle` folder.
5. Optional: pin **Episode Shuffle** from the puzzle-piece menu in the toolbar.

Chromium-based browsers that support Manifest V3, such as Edge or Brave, should work the same way.

**Updating from 1.x:** click the reload icon on the extension in `chrome://extensions` and accept the new site permissions. Your saved Disney+ lists are kept.

## Usage

### 1. Scan a show (once)

1. Sign in to the streaming site and open a show's page, the one that lists seasons and episodes.
2. Click the extension icon, then **Scan this show**.
3. The extension opens each season and saves its episodes. Wait until it says "Saved … episodes". On Prime Video, picking a season can load a new page; the scan carries on there.
   - If a season is missing, click that season on the page yourself. During a scan the extension keeps listening for 10 minutes and adds any episodes that appear.

To pick up new episodes later, scan the show again.

### 2. Watch

- Pick the show in the popup and click **Play a random episode**, or
- click the 🎲 button in the bottom-right corner of the streaming site, or
- press **Alt+Shift+R**.

The 🎲 button and the shortcut prefer a show from the site you're on. If the show is on another site, it opens in a new tab.

### 3. Sleep timer

Pick a time in the popup, or choose **End of this episode**.

- When time is up, the video pauses and a "Sleep timer" screen appears. Click **Keep watching** to continue.
- The toolbar icon shows the minutes left, or **EP** for "end of this episode".
- While the timer runs, you can add 15 minutes or cancel it.

### Settings

| Setting | What it does |
| --- | --- |
| No repeats | Plays every episode once before repeating any |
| When an episode ends, play another random one | Replaces the site's "next episode" with a random one |
| Show the 🎲 button | Shows or hides the floating button on streaming sites |
| Only these seasons | Limits shuffling to the seasons you list (blank means all seasons) |
| Start a fresh shuffle | Resets the no-repeats round |
| Forget this show | Deletes the saved episode list for the show |

## How it works

| File | Role |
| --- | --- |
| `manifest.json` | Manifest V3 config: permissions, content scripts, keyboard shortcut |
| `sites.js` | Everything that differs between sites: which links are episodes, how to read the show name, which URL is the player |
| `background.js` | Service worker: stores the episode library, picks random episodes, runs the sleep timer badge |
| `content.js` | Runs on the streaming sites: scans season and episode links, adds the 🎲 button, notices when an episode ends, pauses for the sleep timer |
| `netflix-page.js` | Runs inside Netflix pages and reads the episode list from Netflix's page data when there are no episode links |
| `popup.html` / `popup.js` / `popup.css` | The toolbar popup |

To add another site, add an entry to `sites.js`, its hosts to `manifest.json`, and tests to `test/sites.test.js`.

The extension asks for these permissions: `storage` to save episode lists and settings, `scripting` plus access to the supported streaming sites to read show pages, and `alarms` for the sleep timer. On Amazon sites, the extension's script only runs on video pages (`/gp/video/…` and `/dp/…`).

## Development

There is no build step. The tests use Node's built-in test runner (Node 18 or newer):

```bash
node --test
```

## Limitations

- The scanner reads each site's page structure. If a site changes its pages, scanning may stop working until the extension is updated. While a scan is running you can still click through the seasons yourself.
- Season names are recognized in several languages (English, Turkish, German, French, Spanish, Italian, Dutch, Scandinavian languages and others).

## Disclaimer

This is an unofficial, personal project. It is not affiliated with, endorsed by, or sponsored by Disney, Netflix, Amazon or Warner Bros. Discovery. You need your own subscription to each service. Disney+, Netflix, Prime Video and HBO Max are trademarks of their owners.

## License

[MIT](LICENSE)
