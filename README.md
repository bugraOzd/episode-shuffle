# 🎲 Episode Shuffle

A Chrome extension that plays **random episodes** of a show instead of in order, and has a **sleep timer**. It works on **Disney+, Netflix, Prime Video and HBO Max**.

Scan a show once and the extension saves its episode list. After that, one click (or **Alt+Shift+R**) starts a random episode. When an episode ends, it can start another random one.

## Supported sites

| Site | Status |
| --- | --- |
| Disney+ | Works |
| HBO Max (hbomax.com) | Works. The extension opens each season in turn while scanning. |
| Netflix | Works. The whole show is read in one go, no need to click through seasons. |
| Prime Video (primevideo.com and Amazon's video pages) | Works. Every season's page is read, no need to click through seasons. |

Streaming sites change their pages often. If scanning stops working on a site, please [open an issue](https://github.com/bugraOzd/episode-shuffle/issues).

## Features

- **Random episode** from the popup, from a floating 🎲 button on the streaming site, or with **Alt+Shift+R**
- **No repeats**: every episode plays once, in random order, before any episode repeats
- **Auto-shuffle**: when the credits start, a random episode plays instead of the next one in order (see [Auto-shuffle](#auto-shuffle))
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
3. The extension saves every season's episodes. On Netflix and Prime Video it reads them straight from the site; on Disney+ and HBO Max it opens each season in turn. Wait until it says "Saved … episodes".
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
| Shuffle the next episode | On (default): when the credits start, a random episode plays instead of the next one. Off: the site plays the next episode in order, as usual. |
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
| `content.js` | Runs on the streaming sites: reads or scans the episode list, adds the 🎲 button, notices when an episode ends, pauses for the sleep timer |
| `popup.html` / `popup.js` / `popup.css` | The toolbar popup |

To add another site, add an entry to `sites.js`, its hosts to `manifest.json`, and tests to `test/sites.test.js`.

The extension asks for these permissions: `storage` to save episode lists and settings, `scripting` plus access to the supported streaming sites to read show pages, and `alarms` for the sleep timer. On Amazon sites, the extension's script only runs on video pages (`/gp/video/…` and `/dp/…`).

## Development

There is no build step. The tests use Node's built-in test runner (Node 18 or newer):

```bash
node --test
```

## Auto-shuffle

When an episode you started from the extension reaches its credits, the site shows its own "next episode" button or countdown. At that moment the extension opens a random episode instead, so the site's next episode never starts and the credits are skipped.

| Site | What the extension watches for |
| --- | --- |
| Disney+ | the "Up next" countdown |
| Netflix | the "Next episode" button during the credits |
| Prime Video | the "Next Up" card near the end |
| HBO Max | the "Next episode" button during the credits |

If it misses that moment, it still swaps in a random episode when the site moves on by itself, or when the video ends.

The **End of this episode** sleep timer uses the same moment: the video pauses when the credits start.

Good to know:

- Opening the random episode loads a new page, so **full screen ends** between episodes. Browsers don't let a page go back into full screen without a click.
- Chrome sometimes blocks a page that a script opened from playing on its own (seen on HBO Max). The extension tries to start the video and, if Chrome blocks it, shows "Press play to continue the shuffle."
- Auto-shuffle only follows episodes the extension started. If you pick an episode yourself, the site's normal autoplay applies.

## Limitations

- The scanner reads each site's page structure. If a site changes its pages, scanning may stop working until the extension is updated. While a scan is running you can still click through the seasons yourself.
- Season names are recognized in several languages (English, Turkish, German, French, Spanish, Italian, Dutch, Scandinavian languages and others).

## Disclaimer

This is an unofficial, personal project. It is not affiliated with, endorsed by, or sponsored by Disney, Netflix, Amazon or Warner Bros. Discovery. You need your own subscription to each service. Disney+, Netflix, Prime Video and HBO Max are trademarks of their owners.

## License

[MIT](LICENSE)
