# Konki

Konki is a lightweight, zero-build, zero-dependency Progressive Web App (PWA) for
tracking TV shows and anime airing schedules locally on your device.

## Features

- **This week**: View episodes airing Monday through Sunday with episode titles in
  Eastern Time or your local timezone (DST-safe), and check them off as watched.
- **My shows**: Search TVmaze to add shows, sorted by unwatched, upcoming, then
  caught-up; mark individual episodes, whole seasons, or all aired episodes as watched;
  and customize aliases, services, and categories.
- **Offline-ready PWA**: Works offline via a service worker cache with an in-app reload
  banner when updates arrive, and stores all data locally in `localStorage`
  (`show-tracker-v1`) with JSON export, clipboard copy, and import.

## Data Sources

- [TVmaze API](https://www.tvmaze.com/api) for show search, metadata, and episode
  schedules.
- [AniList GraphQL API](https://anilist.co/) for anime streaming links and upcoming
  airing times.

## Project Structure

- `index.html` — Minimal semantic HTML shell and PWA metadata
- `manifest.webmanifest` — Web App Manifest
- `sw.js` — Classic Service Worker for offline caching
- `assets/` — PWA icons (`icon-180.png`, `icon-512.png`)
- `src/styles.css` — Application stylesheet
- `src/constants.js` — Shared constants, categories, and service colors
- `src/state.js` — `localStorage` persistence, state normalization, and backup export
- `src/episodes.js` — DST-safe timezone formatting, week bounds, sorting, and finale logic
- `src/api.js` — TVmaze/AniList integration, concurrency control, and search
- `src/render.js` — Pure HTML rendering helpers
- `src/app.js` — UI controller, event delegation, and initialization
- `tests/` — Zero-dependency unit/UI tests and test runner (`test.sh`)

## Running Locally

Serve the repository root with any static HTTP server, for example:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

## Testing

Run the unit tests (uses macOS JavaScriptCore automatically):

```sh
sh tests/test.sh
```
