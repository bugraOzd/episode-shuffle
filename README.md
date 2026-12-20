# 🎲 Episode Shuffle for Disney+

A Chrome extension that plays **random episodes** of a show on Disney+ instead of in order, and has a **sleep timer**.

It works with any series. Scan a show once and the extension saves its episode list. After that, one click (or **Alt+Shift+R**) starts a random episode. When an episode ends, it can start another random one.

## Features

- **Random episode** from the popup, from a floating 🎲 button on Disney+, or with **Alt+Shift+R**
- **No repeats**: every episode plays once, in random order, before any episode repeats
- **Auto-shuffle**: when an episode ends, a random one plays instead of the next one in order
- **Season filter**: only pick from certain seasons, for example `1-8` or `3, 5, 10-12`
- **Sleep timer**: 15 min to 1½ hours, a custom number of minutes, or the end of the current episode. The sound can fade out over the last 30 seconds.
- **Several shows**: each scanned show keeps its own episode list
- **Private**: everything stays in Chrome's local extension storage. Nothing is sent anywhere.

## Install

The extension is not in the Chrome Web Store. Load it unpacked:

1. Clone or download this repository:
   ```bash
   git clone https://github.com/bugraOzd/disney-shuffle.git
   ```
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the `disney-shuffle` folder.
5. Optional: pin **Episode Shuffle** from the puzzle-piece menu in the toolbar.

Chromium-based browsers that support Manifest V3, such as Edge or Brave, should work the same way.

## Usage

### 1. Scan a show (once)

1. Sign in to [disneyplus.com](https://www.disneyplus.com) and open a show's page, the one that lists seasons and episodes.
2. Click the extension icon, then **Scan this show**.
3. The extension opens each season and saves its episodes. Wait until it says "Saved … episodes".
   - If a season is missing, click that season on the page yourself. During a scan the extension keeps listening for 10 minutes and adds any episodes that appear.

To pick up new episodes later, scan the show again.

### 2. Watch

- Click **Play a random episode** in the popup, or
- click the 🎲 button in the bottom-right corner of any Disney+ page, or
- press **Alt+Shift+R**.

### 3. Sleep timer

Pick a time in the popup, or choose **End of this episode**.

- When time is up, the video pauses and a "Sleep timer" screen appears. Click **Keep watching** to continue.
- The toolbar icon shows the minutes left, or **EP** for "end of this episode".
- While the timer runs, you can add 15 minutes or cancel it.

### Settings

| Setting | What it does |
| --- | --- |
| No repeats | Plays every episode once before repeating any |
| When an episode ends, play another random one | Replaces Disney+'s "next episode" with a random one |
| Show the 🎲 button | Shows or hides the floating button on Disney+ |
| Only these seasons | Limits shuffling to the seasons you list (blank means all seasons) |
| Start a fresh shuffle | Resets the no-repeats round |
| Forget this show | Deletes the saved episode list for the show |

## How it works

| File | Role |
| --- | --- |
| `manifest.json` | Manifest V3 config: permissions, content script, keyboard shortcut |
| `background.js` | Service worker: stores the episode library, picks random episodes, runs the sleep timer |
| `content.js` | Runs on disneyplus.com: scans season and episode links, adds the 🎲 button, notices when an episode ends |
| `popup.html` / `popup.js` / `popup.css` | The toolbar popup |

The extension asks for these permissions: `storage` to save episode lists and settings, `scripting` and access to `https://www.disneyplus.com/*` to read the show page, and `alarms` for the sleep timer.

## Limitations

- The scanner reads Disney+'s page structure. If Disney+ changes its website, scanning may stop working until the extension is updated. While a scan is running you can still click through the seasons yourself.
- Season names are recognized in several languages (English, Turkish, German, French, Spanish, Italian, Dutch, Scandinavian languages and others).

## Disclaimer

This is an unofficial, personal project. It is not affiliated with, endorsed by, or sponsored by Disney or Disney+. You need your own Disney+ subscription. "Disney+" is a trademark of its owner.

## License

[MIT](LICENSE)
