import { SEASON_HIATUS_MS, TIME_ZONE } from './constants.js';

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const PARTS_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const AIR_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});

export function displayName(show) {
  return show?.alias || show?.name || '';
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

export function episodeKey(episode) {
  return `${episode.s}-${episode.e}`;
}

function getEasternDateParts(utcMs) {
  const parts = {};
  for (const part of PARTS_FORMATTER.formatToParts(new Date(utcMs))) {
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

function getEasternOffsetMs(utcMs) {
  const floored = Math.floor(utcMs / 1000) * 1000;
  const parts = getEasternDateParts(floored);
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

export function parseEasternMidnight(airdate) {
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
  const firstGuess = wallUtc - getEasternOffsetMs(wallUtc);
  return wallUtc - getEasternOffsetMs(firstGuess);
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

export function formatAirTime(timestamp) {
  return AIR_TIME_FORMATTER.format(new Date(timestamp));
}

function formatIsoDate(date) {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getWeekBounds(now = Date.now()) {
  const parts = getEasternDateParts(now);
  const dayOfWeek = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const monday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day - daysSinceMonday));
  const nextMonday = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day - daysSinceMonday + 7)
  );
  return {
    start: parseEasternMidnight(formatIsoDate(monday)),
    end: parseEasternMidnight(formatIsoDate(nextMonday)),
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
