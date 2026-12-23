<p align="center">
  <img src="public/icons/128.png" width="88" height="88" alt="SnapThisPage icon" />
</p>

<h1 align="center">SnapThisPage</h1>

<p align="center">
  Fast full-page Chrome screenshots you can split into a series, annotate, blur, copy, and download.<br />
  No account, no uploads, no runtime dependencies.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Chrome-Manifest_V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Bun-bundled-000000?style=flat-square&logo=bun&logoColor=white" alt="Bun" />
  <img src="https://img.shields.io/badge/runtime_deps-0-2ea44f?style=flat-square" alt="Zero runtime dependencies" />
  <img src="https://img.shields.io/badge/privacy-local_only-6e7681?style=flat-square" alt="Local only" />
</p>

---

## Why

Most full-page screenshot extensions are slow because they scroll and call Chrome's screenshot API at its **2 shots/second** rate limit — and they export one giant image with no way to split, redact, or copy sections one by one.

SnapThisPage renders tiles directly through the Chrome DevTools Protocol (`chrome.debugger`), so long pages finish in seconds instead of tens of seconds.

| Test page (CSS height) | Capture time |
| --- | --- |
| Text page, 4,800 px | **~0.6 s** |
| Very long page, 31,000 px | **~2.1–2.4 s** |

> *Measured on local test pages in Chromium. At Chrome's standard 2 shots/second limit, a 31,000 px page takes roughly 19 s.*

---

## Features

- **One-click full-page capture** — Click the toolbar icon to capture the tab (no global keyboard shortcut). Handles sticky headers, lazy-loaded content, browser zoom, and app-style inner-scrolling panels.
- **Smart page splitting** — Opens as a **whole page** by default, or split into `1`, `2`, or `3` screens each, or a custom max height (`200–20,000 px`). Cuts prefer quiet horizontal gaps so lines of text aren't sliced in half.
- **Built-in Canvas 2D editor** — Mark up directly across the series of screenshots, with undo/redo, selection, move, and resize handles. Preview and export share the same rendering code.
- **Blur & mosaic redaction** — Both **Rectangle** and **Brush** modes in 4 sizes (`S`, `M`, `L`, `XL`). Works cleanly across slice boundaries.
- **Quick copy** — Copy any individual screenshot directly to the clipboard (PNG). Copied slices get a checkmark so you don't lose your place.
- **Folder download** — Export as **PNG** or **JPG**. Single images save to `Downloads/SnapThisPage/<title>.<ext>`; multi-slice series save as numbered files inside `Downloads/SnapThisPage/<title> <timestamp>/`.
- **Light & dark themes** — Follows your system appearance automatically.
- **Local storage** — Keeps the **15 most recent captures** and their drawings in IndexedDB, so reloading an editor tab loses nothing.

---

## Install

Requires **Chrome 120+** and **[Bun](https://bun.sh)**.

```sh
bun install
bun run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `dist` folder.
3. Pin **SnapThisPage** to your toolbar and click it on any page.

> **Tip:** After rebuilding, click the reload button on the SnapThisPage card in `chrome://extensions`. To capture local files, enable **Allow access to file URLs** in the extension's details.

---

## Editor Tools

| Category | Tools |
| --- | --- |
| **Select & erase** | Select (move, resize), Eraser |
| **Draw** | Pen, Highlighter, Arrow, Line, Rectangle, Ellipse, Text |
| **Redact** | Blur (rectangle or brush), Mosaic (rectangle or brush) |
| **Options** | Colors, sizes (`S` / `M` / `L` / `XL`), Zoom (`Fit` / `50%–200%`), Format (`PNG` / `JPG`) |

### Editing shortcuts

| Key | Action |
| --- | --- |
| `Cmd` / `Ctrl` + `Z` | Undo |
| `Cmd` / `Ctrl` + `Shift` + `Z` | Redo |
| `Delete` / `Backspace` | Delete selected shape |
| `Shift` *(while drawing)* | Constrain squares, circles, and 45° lines/arrows |
| `Esc` | Deselect / cancel current action |

---

## How It Works

```text
src/
├── background.ts     # Toolbar click handler & editor tab launcher
├── capture.ts        # DevTools Protocol tile capture + scroll-and-stitch fallback
├── page-scripts.ts   # In-page helpers: wake lazy content, handle inner scroll, restore
├── slices.ts         # Slice math, quiet-row gap finder, safe filenames, canvas limits
├── render.ts         # Shared Canvas 2D renderer for drawings, blur, and mosaic
├── shapes.ts         # Hit-testing, move/resize handles, and undo/redo history
├── series.ts         # Virtualized series view (paints only nearby screenshots)
├── export.ts         # Full-resolution slice exporter
├── editor.ts         # Editor UI, toolbar, clipboard copy, and downloads
├── db.ts             # IndexedDB persistence (last 15 captures + edits)
└── types.ts          # Shared TypeScript types
```

- Tiles are captured sequentially at `2000 DIP` tall to stay well under GPU texture limits — requesting them sequentially is intentional, because overlapping requests can return wrong pixels.
- The viewport is pinned before capture so Chrome's `"started debugging this browser"` bar doesn't reflow the page mid-shot.
- If the debugger is refused (for example, by enterprise policy or certain iframes), capture falls back automatically to scrolling and notes it in the editor header.

---

## Good to Know

- **Debugging bar:** Fast capture shows Chrome's `"started debugging this browser"` banner briefly during the shot.
- **Restricted pages:** Chrome does not allow extensions to capture `chrome://`, `about:`, `devtools:`, `view-source:`, or the Chrome Web Store.
- **Height cap:** Endless feeds are capped at **100,000 px** (DIPs).
- **Clipboard format:** Copying always uses **PNG** (a Chrome clipboard limitation). Downloads support both **PNG** and **JPG**.
- **Large images:** Exports that exceed Chrome's canvas limits (65,000 px per side or 260M px²) are scaled down automatically with a notice — split the page to keep full detail.
- **Redaction strength:** Blur and mosaic average the underlying pixels before drawing, but very large text can remain readable at small sizes. For passwords or sensitive data, use **L** or **XL**.

---

## Development

```sh
bun run typecheck                             # strict TypeScript check
bun run build                                 # typecheck + bundle into dist/
bun run test                                  # unit tests (slices, shapes, history)
bunx playwright install --no-shell chromium   # install test browser (once)
bun run test:e2e                              # build + run all extension e2e scenarios
node tests/e2e.ts redact                      # run a single scenario after building
```

---

<p align="center">
  <sub>Private personal tool · built with TypeScript, Bun, and Canvas 2D.</sub>
</p>
