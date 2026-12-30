# MMM-ZDiTM

A MagicMirror² module showing live departures from **ZDiTM Szczecin**'s public
API v2 (`/api/v2/departure-boards/{stopNumber}`), grouped by physical
stop/platform. Free, no API key, CC0-licensed data, refreshed by ZDiTM
roughly every 10 seconds server-side.

Replaces MMM-transitfeed (the GTFS-reader module by bnitkin,
https://github.com/bnitkin/MMM-transitfeed) for this use case — that module
reads static GTFS only and has no live-delay layer, whereas ZDiTM's own API
already fuses schedule + live vehicle position server-side.

## Install

```bash
cd ~/MagicMirror/modules
git clone https://github.com/Maryushi3/MMM-ZDiTM
```

Requires Node.js 18+ (for global `fetch`), which current MagicMirror²
releases already require anyway. No `npm install` needed — the module has
no external dependencies.

## Display modes

Set via `displayMode`:

- **`compact`** (default) — one row per line, showing several upcoming times
  as small colored chips, e.g. `1  Centrum   >>>, 12′ (14:22), 14:41`.
  Departures under `absoluteTimeThresholdMinutes` (default 15) show a
  relative countdown, optionally with a small clock time alongside it
  (`showClockInCompact`); departures at/past the threshold switch to
  showing only the clock time, since an exact time is more useful than a
  large countdown number at that distance. `>>>` replaces a chip when that
  vehicle is departing right now.
- **`absolute`** — same one-row-per-line chip layout as compact, but every
  chip is always a clock time (e.g. `14:20, 14:32, 14:47`) — no relative
  countdown, no `>>>`. Chip coloring rules are unchanged.
- **`detailed`** — one row per individual departure, flattened across a
  stop's lines and sorted by time, each row showing minutes, clock time,
  and a separate delay badge (`+3′` / `•` / `-2′`).
- **`columns`** — grouped by stop like compact, but calmer: the next departure
  in minutes, later ones as clock times in columns. The direction is only named
  in the stop heading, and in a row when that tram goes somewhere else.
- **`board`** — one short row per line and stop: the next departure big, in
  minutes, and the clock time of the one after it. Best for small screens.

In all modes, chip/text color follows the same rule: green =
live-tracked and on time, red = live-tracked and running late (≥2 min),
gray = scheduled only (no live vehicle position yet).

## Config reference

Every option below has a sensible default — you only need to override what
you want to change. `stops` is the one thing you must set yourself.

| Option | Default | Applies to | Description |
|---|---|---|---|
| `updateInterval` | `20000` | all | Milliseconds between re-fetches. ZDiTM's own backend refreshes roughly every 10s, so going below ~10000 just repeats requests for identical data. |
| `fetchLimit` | `20` | all | How many upcoming departures to request per stop *before* filtering down to your configured lines. Raise this if a stop has many other lines and your line's departures are getting pushed past the API's returned window. |
| `departuresPerLine` | `3` | all | How many upcoming times to keep per line, after filtering. This is a per-line cap, not a per-stop cap — a stop with 2 lines can show up to `departuresPerLine × 2` entries. |
| `displayMode` | `"compact"` | — | `"compact"`, `"absolute"`, `"detailed"`, `"board"`, or `"columns"`. See above. |
| `absoluteTimeThresholdMinutes` | `15` | compact | Departures at or after this many minutes out show a clock time instead of a countdown. Set to `null` to always show relative minutes (never switch to clock time) in compact mode. |
| `showClockInCompact` | `true` | compact | When a compact-mode chip is still showing relative minutes (i.e. under the threshold above), also print a small clock time next to it, e.g. `12′ (14:22)`. Set `false` for just `12′`. Has no effect once a chip has switched to clock-time display (no point showing the same time twice). |
| `detailedMaxRows` | `6` | detailed | Total departure rows shown per stop block, across all of that stop's configured lines combined. |
| `animationSpeed` | `0` | all | Milliseconds for MagicMirror's built-in fade transition each time this module redraws. `0` means an instant swap with no fade — recommended here, since this module refreshes often (every `updateInterval`) and a repeated fade reads as flicker. Raise it only if you specifically want the crossfade back. |
| `showHeader` | `true` | all | Standard MagicMirror option — show/hide this module's header text. |
| `header` | `"Odjazdy ZDiTM"` | all | The header text itself (only shown if `showHeader` is true). |
| `userAgent` | `"MMM-ZDiTM (MagicMirror module, personal/non-commercial use)"` | all | Sent as the `User-Agent` header on API requests. If you run multiple mirror instances, consider giving each a distinguishing suffix (e.g. adding a hostname) — purely for your own log-reading convenience, not required by ZDiTM. |
| `requestTimeoutMs` | `12000` | all | A single API request is aborted if it takes longer than this, so a hung connection can't accumulate across refresh cycles. |
| `maxRetries` | `1` | all | How many times to retry a failed request (in addition to the first attempt) before giving up and showing an error for that stop this cycle. |
| `retryDelayMs` | `1500` | all | Wait time between a failed attempt and its retry. |
| `startupJitterMaxMs` | `5000` | all | The very first fetch after MagicMirror starts is delayed by a random amount between 0 and this value. This only decorrelates the *initial* request timing — useful if you run more than one mirror instance against the same stops and don't want them polling in lockstep — every fetch after the first stays exactly `updateInterval` apart, so the refresh cadence itself stays perfectly regular. |
| `requestStaggerMs` | `300` | all | Delay between issuing each configured stop's request within a single refresh cycle (instead of firing all of them at once). Reduces simultaneous-connection contention on constrained networks/hardware, which is a common cause of requests timing out together in a burst. Set to `0` to fire all stop requests simultaneously (old behavior). |
| `stops` | none, **required** | all | Array of stop/platform configs. See below. |

### `stops` entry shape

```js
{
    id: "unique-string-id",     // used internally as a React-key-style identifier; must be unique across your stops array
    number: "12345",            // the numeric stop/platform ID used by ZDiTM's API — find it via a timetable page's "Przystanek: NAME (NUMBER)" text
    name: "Przykładowa",        // display name for the block heading
    direction: "Centrum",       // display text for "→ Direction" next to the name
    lines: ["1", "2"],          // which line numbers to keep from this platform's board. Multiple lines sharing one physical platform (same stop number) can be listed together and are fetched in a single request.
    short: "Przykł.",           // optional: a shorter name for board mode
    divider: true               // optional: a short line above this stop, for example between two directions (not in board mode)
}
```

## Example config

```js
{
    module: "MMM-ZDiTM",
    position: "top_right",
    config: {
        updateInterval: 20000,
        displayMode: "compact",
        departuresPerLine: 3,
        absoluteTimeThresholdMinutes: 15,
        showClockInCompact: true,
        detailedMaxRows: 6,
        animationSpeed: 0,
        header: "Odjazdy",
        stops: [
            {
                id: "example-centre",
                number: "12345",
                name: "Przykładowa",
                direction: "Centrum",
                lines: ["1", "2"]
            },
            {
                id: "example-suburbs",
                number: "12346",
                name: "Przykładowa",
                direction: "Osiedle",
                lines: ["1"],
                divider: true
            }
        ]
    }
}
```

## Running multiple mirror instances against the same stops

If more than one MagicMirror instance polls the same ZDiTM stops (e.g. two
physical mirrors on the same home network), each instance makes its own
independent set of requests — there's no shared cache between them. A few
things that help keep this well-behaved:

- `startupJitterMaxMs` (default 5000) staggers each instance's *first*
  request after boot, so two mirrors powered on at the same moment don't
  poll in perfect lockstep every cycle thereafter.
- `requestTimeoutMs` + `maxRetries` + `retryDelayMs` mean a single slow or
  failed request degrades gracefully (one retry, then that stop shows an
  error for one cycle) instead of hanging or cascading.
- If you see `Błąd: rate limited (HTTP 429)` in the module (or `Błąd fetch
  failed` more generally) across many lines on both instances at once,
  that's a strong signal you're genuinely hitting ZDiTM's published rate
  limit (100 requests/minute/IP, shared across all their endpoints) or
  their API is having a transient issue — check the node_helper console
  logs (`[MMM-ZDiTM] fetch failed for stop ...`) for the specific error
  message and status code. With 3 stops per instance at the default
  20-second interval, two instances together generate only ~18
  requests/minute, well under that limit — so a widespread failure across
  every line is more likely a temporary outage on ZDiTM's side than actual
  throttling. If it recurs often, try setting a slightly different
  `updateInterval` on each instance (e.g. 20000 and 23000) so their request
  bursts drift apart over time rather than staying aligned.

## Notes

- One API call is made **per stop entry**, not per line — that's why lines
  1 and 2 share a single `lines: [...]` array in the example above. Filtering by line happens after the
  fetch, in `node_helper.js`.
- `real_time: false` on a departure means ZDiTM has no live vehicle position
  for that trip yet (e.g. too far in the future); in that case no delay
  coloring is applied — the time is just shown gray/neutral.
- If you ever want to find additional stop numbers for other lines/stops,
  open the relevant timetable page on zditm.szczecin.pl and look at the
  "Przystanek: NAME (NUMBER)" text, or use their "API – przystanki" (stops)
  endpoint.

## License / attribution

Departure data: CC0 1.0, courtesy of Zarząd Dróg i Transportu Miejskiego w
Szczecinie (ZDiTM Szczecin). Attribution appreciated but not legally
required: https://www.zditm.szczecin.pl
