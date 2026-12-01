---
title: Demo Films
description: Record a demo of your plugin from an integration test, and encode it into an MP4, a GIF and a poster for the README, with cursor and tap overlays, captions and a phone layout.
---

A **demo film** is a short animation of your plugin at work, recorded from an integration test so it stays true to the current build. Recording takes screenshots and writes them as frames. `encode-demo-films` turns each recorded film into three files for the README:

- `<name>.mp4`: x264 video, which every browser and phone plays.
- `<name>.gif`: an animated GIF with its own palette, which `GitHub` plays inline in a README.
- `<name>.png`: a poster, the first frame, for a page that shows the video with a still.

Recording and encoding are separate steps. The test only writes PNG files and a manifest, so it needs no `ffmpeg`, and encoding needs no Obsidian.

## Record a film

Call `startFilm()` in an integration test, call `shot()` for each step, and `finish()` at the end. `shot()` takes the PNG bytes of a screenshot, so it works with any capture. With `obsidian-integration-testing`, pass it what `captureObsidianScreenshot()` returns, on desktop and Android alike:

<!-- snippet-check: context declare function openCommandPalette(): Promise<void>; declare function closeCommandPalette(): Promise<void>; -->

```ts
import { startFilm } from '@mnaoumov/obsidian-dev-toolkit/demo-films/film-recorder';
import { captureObsidianScreenshot } from 'obsidian-integration-testing';

const film = await startFilm({ filmsFolder: 'demo-films', name: 'open-palette', scale: 2 });
await film.shot(await captureObsidianScreenshot(), { caption: 'Start from a note', hold: 1.5 });
await openCommandPalette();
await film.shot(await captureObsidianScreenshot(), {
  caption: 'Open the command palette',
  pointer: { kind: 'cursor', x: 320, y: 48 }
});
await closeCommandPalette();
await film.shot(await captureObsidianScreenshot(), { hold: 1.5 });
await film.finish();
```

`startFilm()` empties `demo-films/<name>/`, so each run records the film afresh. Its options:

- `name`: lowercase letters, digits and dashes. It names the folder and the encoded files.
- `kind`: `'desktop'` (the default) or `'phone'`. See [Phone films](#phone-films).
- `scale`: the device pixel ratio the screenshots are taken at, `1` by default. Pointer positions are CSS pixels, multiplied by it. Shoot at `2`: a scale-1 film looks soft on a high-density screen, and the encoder warns about it.
- `theme`: `'light'` or `'dark'`, which picks the colors of the phone layout.

Each `shot()` takes:

- `hold`: the seconds the frame is shown, `1` by default.
- `caption`: the step the frame shows. A caption equal to the previous one continues that step. A line break splits it into a heading and a text: `'Tap a day\nSee its value'`.
- `pointer`: `{ kind: 'cursor' | 'tap', x, y }`, drawn over the frame at encode time. Screenshots do not show the mouse, and a phone shows no taps.

Every frame of a film must be the same size, so keep the window size fixed while recording. Until `finish()` runs, the manifest says the film is incomplete, and the encoder skips it. A test that fails half way therefore never ships half a film.

## Encode the films

`encode-demo-films` needs `ffmpeg` with the `libx264` encoder. Install it (`winget install ffmpeg`, `brew install ffmpeg`, or `sudo apt install ffmpeg`), or point the `OBSIDIAN_DEV_TOOLKIT_FFMPEG` environment variable at the binary. Drawing pointers, captions or a phone layout also needs `@resvg/resvg-js`, an optional peer:

```bash
npm install --save-dev @resvg/resvg-js
```

Then encode every film:

```bash
npx encode-demo-films --films=demo-films --out=docs/media
```

Name films to encode only those: `npx encode-demo-films open-palette`. The options:

| Option | Default | What it does |
| --- | --- | --- |
| `--films=<folder>` | `demo-films` | The folder the films were recorded into. |
| `--out=<folder>` | `docs/media` | Where the MP4, GIF and poster go. |
| `--gif-width=<px>` | the frame width, at most 1000 | The GIF width. `GitHub` shows a README about 1000 px wide, so a wider GIF only costs bytes. |
| `--gif-fps=<n>` | `10` | The GIF frames per second. |
| `--gif-colors=<n>` | `128` | The GIF palette size, 2 to 256. |
| `--mp4-fps=<n>` | `30` | The MP4 frames per second. |
| `--poster-width=<px>` | the GIF width | The poster width. |
| `--warn-kb=<n>` `--fail-kb=<n>` | 2048 and 10240 | The size above which an output warns, and above which it fails. |
| `--loop=warn\|fail\|off` | `warn` | What happens when the last frame differs from the first, so the GIF jumps when it repeats. |
| `--title=<text>` | none | The heading above a phone film's steps. `\n` breaks the line. |
| `--no-captions` | | Leaves the caption bar off desktop films. |
| `--no-mp4` `--no-gif` `--no-poster` | | Skips that output. |

The command exits `1` when a film fails (an output over `--fail-kb`, a missing frame, a failed encode) or no film is complete. Warnings are printed and do not fail it:

- an output over `--warn-kb`;
- a film shot at a scale below 2;
- a frame held for less than one GIF frame, which the GIF can skip;
- a loop that does not close. End the film on the frame it began with, as the example above does.

An output is written to a temporary folder and moved into place only once it is complete, so a failed encode never leaves a broken GIF where the last good one was.

To run it from code, call `encodeDemoFilms()` from `@mnaoumov/obsidian-dev-toolkit/demo-films/encode-demo-films`. It takes the same settings as named options and returns what it wrote, warned and skipped.

## Desktop films

A desktop film is encoded at the size it was captured. A frame with a `pointer` gets a cursor arrow or a tap ring at that spot. A frame with a `caption` gets the caption in a dark bar along the bottom, unless you pass `--no-captions`. A frame with neither is encoded as captured.

## Phone films

A phone screen is tall and narrow, and as a GIF on its own it fills a README with empty space. A film recorded with `kind: 'phone'` is laid out on a 1000 x 620 page instead, rendered at twice that size: the screen with rounded corners on the left, and the film's numbered steps on the right, with the current step lit. A frame with no caption of its own keeps the previous step lit. The colors follow the film's `theme`, and `--title` adds a heading above the steps.

## Where it comes from

The film manifest, the encoder arguments and the checks are re-implemented after the demo films of [`obsidian-plugin-dev-kit`](https://github.com/Dimagious/obsidian-plugin-dev-kit) v0.4.0 (MIT). The overlays and the phone layout are drawn here as SVG rendered by `@resvg/resvg-js`, rather than as HTML in the page and an Electron window, so the same code serves desktop and Android captures.
