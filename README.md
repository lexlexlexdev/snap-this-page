# SnapThisPage

A private Chrome extension. Click the icon to capture the whole page, then split it into a series of screenshots, draw on them, blur or pixelate parts, and copy or download them.

## Install

```sh
bun install
bun run build
```

Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick the `dist` folder. After rebuilding, press the reload button on the extension's card.

To capture local files, turn on **Allow access to file URLs** in the extension's details.

## How it works

- `src/capture.ts` renders the page through the DevTools protocol (`chrome.debugger`), tile by tile, without scrolling for each shot. Chrome shows a "started debugging this browser" bar while it does this. If the debugger is refused, it falls back to scrolling, which Chrome limits to 2 shots per second. Tiles are requested one at a time on purpose: overlapping requests return wrong pixels.
- `src/page-scripts.ts` runs inside the captured page: it wakes lazy content and restores the page afterwards.
- `src/slices.ts` decides where to cut, preferring blank gaps over lines of text.
- `src/editor.ts`, `series.ts`, `shapes.ts` and `render.ts` are the editor. Preview and export share the same drawing code.
- `src/db.ts` keeps the 15 most recent captures and their drawings in IndexedDB. Nothing leaves the computer.

## Test

```sh
bun run test                                  # unit tests
bunx playwright install --no-shell chromium   # once
bun run test:e2e                              # the real extension, all scenarios in parallel
node tests/e2e.ts redact                      # one scenario, after a build
```

Blur and mosaic average the page before drawing, but large text can stay readable at small sizes. For passwords and the like, use a large size.
