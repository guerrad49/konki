import { CATEGORIES, SERVICE_COLORS, TIME_ZONE } from './constants.js';
import {
  compareShows,
  displayName,
  episodeKey,
  escapeHtml,
  formatAirTime,
  getShowInfo,
  getWeekBounds,
  isKnownFinale,
} from './episodes.js';

function computeServiceHue(name) {
  let hash = 0;
  for (const ch of name) {
    hash += ch.charCodeAt(0);
  }
  return (hash * 37) % 360;
}

function resolveCategory(cat) {
  return CATEGORIES.includes(cat) ? cat : 'Other';
}

export function renderLogo(show) {
  const name = show?.svc || '?';
  const color = SERVICE_COLORS[name] || `hsl(${computeServiceHue(name)} 45% 38%)`;
  const textColor = name === 'Hulu' ? '#000' : '#fff';
  const initials =
    name
      .replace(/[^A-Za-z0-9 ]/g, '')
      .split(' ')
      .filter(Boolean)
      .map((word) => word[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || '?';
  const style = `background:${color};color:${textColor}`;
  return (
    `<div class="logo" style="${style}" title="${escapeHtml(name)}">` +
    `${escapeHtml(initials)}</div>`
  );
}

export function renderShowCard(
  show,
  watchedMap = {},
  now = Date.now(),
  tz = TIME_ZONE
) {
  const info = getShowInfo(show, watchedMap, now);
  const lines = [];
  if (info.unwatched.length > 0) {
    const latest = info.unwatched[info.unwatched.length - 1];
    lines.push(
      `<div class="ln hot">${info.unwatched.length} unwatched` +
        ` · latest S${latest.s}E${latest.e}</div>`
    );
  }
  if (info.upcoming) {
    const airLabel = formatAirTime(info.upcoming.t, tz);
    lines.push(
      `<div class="ln">Next: S${info.upcoming.s}E${info.upcoming.e}` +
        ` · ${escapeHtml(airLabel)}</div>`
    );
  }
  if (info.unwatched.length === 0 && !info.upcoming) {
    lines.push('<div class="ln">Caught up</div>');
  }

  const tags = [];
  if (info.seriesEnded) {
    tags.push('<span class="tag fin">Series finale aired</span>');
  } else if (info.seasonComplete) {
    tags.push(`<span class="tag ok">Season ${info.latestSeason} complete</span>`);
  }
  if (info.upcoming && isKnownFinale(show, info.upcoming, info.latestSeason)) {
    const tagClass = info.ended ? 'fin' : 'ok';
    const label = info.ended ? 'Series' : 'Season';
    tags.push(`<span class="tag ${tagClass}">${label} finale next</span>`);
  }

  const cardClass = info.waiting ? 'card wait' : 'card';
  const serviceText = escapeHtml(show.svc || 'Service unknown');
  return (
    `<div class="${cardClass}" data-open="${escapeHtml(show.id)}"` +
    ` role="button" tabindex="0">` +
    `${renderLogo(show)}` +
    `<div class="m"><b>${escapeHtml(displayName(show))}</b>` +
    `<div class="sub">${serviceText}</div>` +
    `${lines.join('')}${tags.join('')}</div></div>`
  );
}

export function renderWeekView(state, now = Date.now()) {
  const tz = state.tz || TIME_ZONE;
  const { start, end } = getWeekBounds(now, tz);
  const grouped = {};
  for (const show of state.shows || []) {
    const episodes = show.eps || [];
    const latestSeason = episodes.length
      ? Math.max(...episodes.map((ep) => ep.s))
      : 0;
    for (const ep of episodes) {
      if (ep.t >= start && ep.t < end) {
        const category = resolveCategory(show.cat);
        if (!grouped[category]) {
          grouped[category] = [];
        }
        grouped[category].push({ show, ep, latestSeason });
      }
    }
  }
  const activeCategories = CATEGORIES.filter((cat) => grouped[cat]);
  if (activeCategories.length === 0) {
    return (
      '<p class="sub">Nothing scheduled this week yet.' +
      ' Add shows under My shows.</p>'
    );
  }
  return activeCategories
    .map((category) => {
      const rows = grouped[category]
        .sort((a, b) => a.ep.t - b.ep.t)
        .map(({ show, ep, latestSeason }) => {
          const key = episodeKey(ep);
          const watchedList = state.watched?.[show.id] || [];
          const isWatched = watchedList.includes(key);
          const isFuture = ep.t > now;
          const finale = isKnownFinale(show, ep, latestSeason)
            ? ' · finale'
            : '';
          const epTitle = ep.n ? ` · ${escapeHtml(ep.n)}` : '';
          const meta =
            `<div class="m"><b>${escapeHtml(displayName(show))}</b>` +
            `<div class="sub">S${ep.s}E${ep.e}${epTitle} · ` +
            `${escapeHtml(formatAirTime(ep.t, tz))}${finale}</div></div>`;
          if (isFuture) {
            return (
              `<div class="row wait">` +
              `<span class="row-gap" aria-hidden="true"></span>` +
              `${renderLogo(show)}${meta}</div>`
            );
          }
          const checkedAttr = isWatched ? ' checked' : '';
          const dataAttr = `${escapeHtml(show.id)}|${key}`;
          return (
            `<label class="row">` +
            `<input type="checkbox" data-w="${dataAttr}"${checkedAttr}>` +
            `${renderLogo(show)}${meta}</label>`
          );
        })
        .join('');
      return `<h2>${escapeHtml(category)}</h2>${rows}`;
    })
    .join('');
}

function isTrackedId(trackedIds, id) {
  if (!trackedIds) {
    return false;
  }
  if (trackedIds instanceof Set) {
    return (
      trackedIds.has(id) ||
      trackedIds.has(String(id)) ||
      trackedIds.has(Number(id))
    );
  }
  return Array.isArray(trackedIds) && trackedIds.some((item) => item == id);
}

export function renderSearchResults(
  results = [],
  trackedIds = new Set(),
  { loading = false, query = '', error = '' } = {}
) {
  if (error) {
    return `<p class="sub">${escapeHtml(error)}</p>`;
  }
  if (loading) {
    return '<p class="sub">Searching…</p>';
  }
  const trimmed = String(query || '').trim();
  if (trimmed.length >= 2 && results.length === 0) {
    return '<p class="sub">No shows found.</p>';
  }
  if (results.length === 0) {
    return '';
  }
  return results
    .map((result) => {
      const added = isTrackedId(trackedIds, result.id);
      const poster = result.image?.medium
        ? `<img src="${escapeHtml(result.image.medium)}" alt="">`
        : '<div class="res-ph" aria-hidden="true">TV</div>';
      const year = (result.premiered || '').slice(0, 4);
      const service =
        result.webChannel?.name || result.network?.name || 'No service listed';
      const genres = (result.genres || []).slice(0, 2).join(', ');
      const meta = [year, service, genres].filter(Boolean).join(' · ');
      const badge = added ? ' <span class="added">Added</span>' : '';
      return (
        `<div class="res" data-add="${escapeHtml(result.id)}"` +
        ` role="button" tabindex="0">` +
        `${poster}<div class="m"><b>${escapeHtml(result.name)}${badge}</b>` +
        `<div class="sub">${escapeHtml(meta)}</div></div></div>`
      );
    })
    .join('');
}

export function renderShowsList(state, now = Date.now()) {
  const shows = state.shows || [];
  if (shows.length === 0) {
    return (
      '<p class="sub">No shows yet.' +
      ' Search above to add your first one.</p>'
    );
  }
  const tz = state.tz || TIME_ZONE;
  const grouped = {};
  for (const show of shows) {
    const category = resolveCategory(show.cat);
    if (!grouped[category]) {
      grouped[category] = [];
    }
    grouped[category].push(show);
  }
  return CATEGORIES.filter((cat) => grouped[cat])
    .map((category) => {
      const cards = grouped[category]
        .slice()
        .sort((a, b) => compareShows(a, b, state.watched, now))
        .map((show) => renderShowCard(show, state.watched, now, tz))
        .join('');
      return `<h2>${escapeHtml(category)}</h2>${cards}`;
    })
    .join('');
}

export function renderShowsView(state, searchState = {}, now = Date.now()) {
  const trackedIds = new Set((state.shows || []).map((show) => show.id));
  const query = escapeHtml(searchState.query || '');
  const resultsHtml = renderSearchResults(
    searchState.results || [],
    trackedIds,
    searchState
  );
  const showsHtml = renderShowsList(state, now);
  return (
    `<input type="search" id="q" placeholder="Search for a show to add"` +
    ` enterkeyhint="search" value="${query}">` +
    `<div id="search-results">${resultsHtml}</div>` +
    `<div id="shows-list">${showsHtml}</div>`
  );
}

export function renderSettingsView(state = {}) {
  const isLocal = state.tz === 'local';
  const tzNote = isLocal
    ? 'Times are shown in your local timezone'
    : 'Times are shown in Eastern Time';
  return (
    '<div class="bar"><button id="ra">Refresh all shows</button></div>' +
    '<h2>Timezone</h2>' +
    '<div class="bar"><select id="tz" aria-label="Timezone">' +
    `<option value="${TIME_ZONE}"${isLocal ? '' : ' selected'}>` +
    'Eastern Time</option>' +
    `<option value="local"${isLocal ? ' selected' : ''}>` +
    'Local time</option></select></div>' +
    '<h2>Backup</h2>' +
    '<p class="sub">Your list lives only on this device.' +
    ' Export or copy a backup now and then.</p>' +
    '<div class="bar">' +
    '<button id="ex">Export backup</button>' +
    '<button id="cp">Copy backup</button>' +
    '<button id="im">Import backup</button></div>' +
    '<input type="file" id="fi" accept=".json,application/json" hidden>' +
    `<p class="sub">${tzNote} and come from TVmaze` +
    ' and AniList. When a source only has a date, midnight ET is assumed.' +
    ' Show data comes from TVmaze and AniList.</p>'
  );
}

export function renderDetailDialog(
  show,
  watchedMap = {},
  now = Date.now(),
  tz = TIME_ZONE
) {
  const info = getShowInfo(show, watchedMap, now);
  const bySeason = {};
  for (const ep of show.eps || []) {
    if (!bySeason[ep.s]) {
      bySeason[ep.s] = [];
    }
    bySeason[ep.s].push(ep);
  }
  const activeCat = resolveCategory(show.cat);
  const categoryOptions = CATEGORIES.map((cat) => {
    const selected = cat === activeCat ? ' selected' : '';
    return `<option${selected}>${escapeHtml(cat)}</option>`;
  }).join('');

  const seasonNumbers = Object.keys(bySeason)
    .map(Number)
    .sort((a, b) => b - a);
  const seasonsHtml = seasonNumbers
    .map((seasonNum) => {
      let suffix = '';
      if (info.latestSeason === seasonNum && info.seasonComplete) {
        suffix = info.seriesEnded ? ' · series finale aired' : ' · complete';
      }
      const hasUnwatchedAired = bySeason[seasonNum].some(
        (ep) => ep.t <= now && !info.watchedSet.has(episodeKey(ep))
      );
      const markBtn = hasUnwatchedAired
        ? `<button type="button" class="sm" data-ms="${seasonNum}">` +
          'Mark season watched</button>'
        : '';
      const rows = bySeason[seasonNum]
        .slice()
        .reverse()
        .map((ep) => {
          const key = episodeKey(ep);
          const isFuture = ep.t > now;
          const finale = isKnownFinale(show, ep, info.latestSeason)
            ? ' · finale'
            : '';
          const title = `E${ep.e} ${escapeHtml(ep.n)}`;
          const sub = `${escapeHtml(formatAirTime(ep.t, tz))}${finale}`;
          if (isFuture) {
            return (
              `<div class="row wait">` +
              `<input type="checkbox" disabled>` +
              `<div class="m">${title}<div class="sub">${sub}</div></div>` +
              `</div>`
            );
          }
          const checked = info.watchedSet.has(key) ? ' checked' : '';
          const dataAttr = `${escapeHtml(show.id)}|${key}`;
          return (
            `<label class="row">` +
            `<input type="checkbox" data-w="${dataAttr}"${checked}>` +
            `<div class="m">${title}<div class="sub">${sub}</div></div>` +
            `</label>`
          );
        })
        .join('');
      return (
        `<div class="season-head">` +
        `<h2>Season ${seasonNum}${suffix}</h2>${markBtn}</div>${rows}`
      );
    })
    .join('');

  const subtitle = [show.svc || 'Service unknown', show.cat, show.status || '']
    .map(escapeHtml)
    .join(' · ');
  const bodyContent =
    seasonsHtml || '<p class="sub">No episode data yet.</p>';

  return (
    `<div class="dlg-body">` +
    `<h2 class="dlg-title">${escapeHtml(displayName(show))}</h2>` +
    `<div class="sub">${subtitle}</div>` +
    `<div class="bar">` +
    `<button id="ma">Mark all aired as watched</button>` +
    `<button id="rn">Rename</button>` +
    `<button id="sv">Change service</button>` +
    `<select id="sc">${categoryOptions}</select>` +
    `<button class="d" id="rm">Remove</button>` +
    `<button id="cl">Close</button></div>` +
    `<div class="ep-list">${bodyContent}</div>` +
    `</div>`
  );
}
