import { SEASON_HIATUS_MS, TIME_ZONE } from './constants.js';

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const partsFormatters = new Map();
const airTimeFormatters = new Map();

export function resolveTimeZone(tz = TIME_ZONE) {
  if (tz === 'local') {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || TIME_ZONE;
  }
  if (typeof tz === 'string' && tz.trim()) {
    return tz.trim();
  }
  return TIME_ZONE;
}

function getPartsFormatter(timeZone) {
  let formatter = partsFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    partsFormatters.set(timeZone, formatter);
  }
  return formatter;
}

function getAirTimeFormatter(timeZone) {
  let formatter = airTimeFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    });
    airTimeFormatters.set(timeZone, formatter);
  }
  return formatter;
}

export function displayName(show) {
  return show?.alias || show?.name || '';
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

export function episodeKey(episode) {
  return `${episode.s}-${episode.e}`;
}

function getZoneDateParts(utcMs, timeZone) {
  const parts = {};
  for (const part of getPartsFormatter(timeZone).formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value);
    }
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour % 24,
    minute: parts.minute,
    second: parts.second,
  };
}

function getZoneOffsetMs(utcMs, timeZone) {
  const floored = Math.floor(utcMs / 1000) * 1000;
  const parts = getZoneDateParts(floored, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  return asUtc - floored;
}

function parseMidnightInZone(airdate, timeZone) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(airdate ?? '').trim());
  if (!match) {
    return NaN;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return NaN;
  }
  const wallUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
  const firstGuess = wallUtc - getZoneOffsetMs(wallUtc, timeZone);
  return wallUtc - getZoneOffsetMs(firstGuess, timeZone);
}

export function parseEasternMidnight(airdate) {
  return parseMidnightInZone(airdate, TIME_ZONE);
}

export function parseEpisodeTime(ep) {
  if (ep?.airstamp) {
    return Date.parse(ep.airstamp);
  }
  if (ep?.airdate) {
    return parseEasternMidnight(ep.airdate);
  }
  return NaN;
}

export function formatAirTime(timestamp, tz = TIME_ZONE) {
  return getAirTimeFormatter(resolveTimeZone(tz)).format(new Date(timestamp));
}

function formatIsoDate(date) {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getWeekBounds(now = Date.now(), tz = TIME_ZONE) {
  const timeZone = resolveTimeZone(tz);
  const parts = getZoneDateParts(now, timeZone);
  const dayOfWeek = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const monday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day - daysSinceMonday));
  const nextMonday = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day - daysSinceMonday + 7)
  );
  return {
    start: parseMidnightInZone(formatIsoDate(monday), timeZone),
    end: parseMidnightInZone(formatIsoDate(nextMonday), timeZone),
  };
}

export function guessCategory(showData) {
  const genres = showData?.genres || [];
  const isJapanese = showData?.language === 'Japanese';
  if (isJapanese && (genres.includes('Anime') || showData?.type === 'Animation')) {
    return 'Anime';
  }
  if (showData?.type === 'Reality') {
    return 'Reality';
  }
  if (showData?.type === 'Documentary') {
    return 'Documentary';
  }
  if (genres.includes('Comedy')) {
    return 'Comedy';
  }
  if (genres.includes('Science-Fiction') || genres.includes('Fantasy')) {
    return 'Sci-Fi & Fantasy';
  }
  if (genres.includes('Crime')) {
    return 'Crime';
  }
  if (genres.includes('Drama')) {
    return 'Drama';
  }
  return 'Other';
}

export function isKnownFinale(show, episode, latestSeason) {
  const episodes = show?.eps || [];
  if (!episode || episodes.length === 0) {
    return false;
  }
  const effectiveLatest =
    latestSeason !== undefined
      ? latestSeason
      : Math.max(0, ...episodes.map((item) => item.s));
  const seasonEpisodes = episodes.filter((item) => item.s === episode.s);
  if (seasonEpisodes.length === 0) {
    return false;
  }
  const maxEp = Math.max(...seasonEpisodes.map((item) => item.e));
  if (episode.e !== maxEp) {
    return false;
  }
  if (episode.s < effectiveLatest) {
    return true;
  }
  if (episode.s === effectiveLatest) {
    return /Ended|Canceled/i.test(show?.status || '');
  }
  return false;
}

export function getShowInfo(show, watchedMap = {}, now = Date.now()) {
  const watchedSet = new Set(watchedMap?.[show.id] || []);
  const episodes = show?.eps || [];
  const unwatched = episodes.filter(
    (ep) => ep.t <= now && !watchedSet.has(episodeKey(ep))
  );
  let upcoming;
  for (const ep of episodes) {
    if (ep.t > now && (!upcoming || ep.t < upcoming.t)) {
      upcoming = ep;
    }
  }
  const latestSeason = episodes.length
    ? Math.max(...episodes.map((ep) => ep.s))
    : 0;
  const latestEpisodes = episodes.filter((ep) => ep.s === latestSeason);
  const ended = /Ended|Canceled/i.test(show?.status || '');
  const allLatestAired =
    episodes.length > 0 &&
    latestEpisodes.length > 0 &&
    latestEpisodes.every((ep) => ep.t <= now);
  const lastAiredTime = latestEpisodes.length
    ? Math.max(...latestEpisodes.map((ep) => ep.t))
    : 0;
  const seasonComplete =
    allLatestAired && (ended || now - lastAiredTime >= SEASON_HIATUS_MS);
  const seriesEnded = seasonComplete && ended;
  const waiting = unwatched.length === 0 && Boolean(upcoming);
  return {
    watchedSet,
    unwatched,
    upcoming,
    latestSeason,
    seasonComplete,
    ended,
    seriesEnded,
    waiting,
  };
}

function getShowSortKey(show, watchedMap, now) {
  const info = getShowInfo(show, watchedMap, now);
  const name = displayName(show).toLowerCase();
  if (info.unwatched.length > 0) {
    const latestTime = Math.max(...info.unwatched.map((ep) => ep.t));
    return { bucket: 0, time: -latestTime, name };
  }
  if (info.upcoming) {
    return { bucket: 1, time: info.upcoming.t, name };
  }
  return { bucket: 2, time: 0, name };
}

export function compareShows(a, b, watchedMap = {}, now = Date.now()) {
  const keyA = getShowSortKey(a, watchedMap, now);
  const keyB = getShowSortKey(b, watchedMap, now);
  if (keyA.bucket !== keyB.bucket) {
    return keyA.bucket - keyB.bucket;
  }
  if (keyA.time !== keyB.time) {
    return keyA.time - keyB.time;
  }
  return keyA.name.localeCompare(keyB.name);
}
