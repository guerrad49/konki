import { ANILIST_URL, REFRESH_CONCURRENCY, TVMAZE_BASE } from './constants.js';
import { guessCategory, parseEpisodeTime } from './episodes.js';
import { saveState } from './state.js';

const ANILIST_QUERY = [
  'query ($q: String) {',
  '  Page(perPage: 5) {',
  '    media(search: $q, type: ANIME, sort: SEARCH_MATCH) {',
  '      status',
  '      title { romaji english }',
  '      externalLinks { site type }',
  '      nextAiringEpisode { episode airingAt }',
  '    }',
  '  }',
  '}',
].join('\n');

const MAX_TIME_SHIFT_MS = 14 * 24 * 60 * 60 * 1000;

export function normalizeTitle(title) {
  return String(title ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function scoreTitleMatch(media, targetNorm, targetCompact) {
  if (!targetNorm) {
    return 0;
  }
  const candidates = [media?.title?.romaji, media?.title?.english];
  let best = 0;
  for (const rawTitle of candidates) {
    const norm = normalizeTitle(rawTitle);
    if (!norm) {
      continue;
    }
    const compact = norm.replace(/\s+/g, '');
    if (norm === targetNorm || compact === targetCompact) {
      return 3;
    }
    if (norm.startsWith(targetNorm) || targetNorm.startsWith(norm)) {
      best = Math.max(best, 2);
    } else if (
      targetNorm.length >= 4 &&
      (norm.includes(targetNorm) || targetNorm.includes(norm))
    ) {
      best = Math.max(best, 1);
    }
  }
  return best;
}

export function pickAniListMedia(mediaList, showName) {
  if (!Array.isArray(mediaList) || mediaList.length === 0) {
    return null;
  }
  const targetNorm = normalizeTitle(showName);
  const targetCompact = targetNorm.replace(/\s+/g, '');
  const releasing = mediaList.filter((item) => item && item.status === 'RELEASING');
  if (releasing.length > 0) {
    let bestMedia = releasing[0];
    let bestScore = scoreTitleMatch(releasing[0], targetNorm, targetCompact);
    for (let index = 1; index < releasing.length; index += 1) {
      const candidate = releasing[index];
      const score = scoreTitleMatch(candidate, targetNorm, targetCompact);
      if (score > bestScore) {
        bestScore = score;
        bestMedia = candidate;
      }
    }
    if (bestScore > 0) {
      return bestMedia;
    }
  }
  return mediaList[0];
}

export function mergeAniListEpisode(episodes, latestSeason, nextAiring) {
  const list = Array.isArray(episodes) ? episodes.map((ep) => ({ ...ep })) : [];
  if (
    !nextAiring ||
    typeof nextAiring.episode !== 'number' ||
    typeof nextAiring.airingAt !== 'number'
  ) {
    return list;
  }
  const airTime = nextAiring.airingAt * 1000;
  const existing = list.find(
    (ep) => ep.s === latestSeason && ep.e === nextAiring.episode
  );
  if (existing) {
    if (Math.abs(airTime - existing.t) <= MAX_TIME_SHIFT_MS) {
      existing.t = airTime;
    }
    return list;
  }
  const seasonEpisodes = list.filter((ep) => ep.s === latestSeason);
  if (seasonEpisodes.length > 0) {
    const maxEp = Math.max(...seasonEpisodes.map((ep) => ep.e));
    if (nextAiring.episode > maxEp && nextAiring.episode <= maxEp + 2) {
      list.push({ s: latestSeason, e: nextAiring.episode, n: '', t: airTime });
    }
  } else if (nextAiring.episode >= 1 && nextAiring.episode <= 2) {
    list.push({ s: latestSeason, e: nextAiring.episode, n: '', t: airTime });
  }
  return list;
}

export async function fetchAniListInfo(showName, fetchImpl = fetch) {
  const response = await fetchImpl(ANILIST_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: ANILIST_QUERY,
      variables: { q: showName },
    }),
  });
  if (!response.ok) {
    throw new Error(`AniList request failed (${response.status})`);
  }
  const payload = await response.json();
  const mediaList = payload?.data?.Page?.media || [];
  return pickAniListMedia(mediaList, showName);
}

export async function refreshShow(
  show,
  { fetchImpl = fetch, save = true, state, storage } = {}
) {
  const url = `${TVMAZE_BASE}/shows/${show.id}?embed=episodes`;
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Could not load show data (TVmaze ${response.status})`);
  }
  const data = await response.json();
  show.name = data.name;
  show.status = data.status;
  if (!show.catM) {
    show.cat = guessCategory(data);
  }
  if (!show.svcM) {
    show.svc = data.webChannel?.name || data.network?.name || show.svc || '';
  }
  const rawEpisodes = data._embedded?.episodes || [];
  let episodes = rawEpisodes
    .filter((ep) => ep.season > 0 && ep.number && (ep.airstamp || ep.airdate))
    .map((ep) => ({
      s: ep.season,
      e: ep.number,
      n: ep.name || '',
      t: parseEpisodeTime(ep),
    }))
    .filter((ep) => Number.isFinite(ep.t));

  if (show.cat === 'Anime') {
    try {
      const media = await fetchAniListInfo(show.name, fetchImpl);
      if (media) {
        const streamingSites = (media.externalLinks || [])
          .filter((link) => link.type === 'STREAMING')
          .map((link) => link.site);
        if (!show.svcM) {
          const preferred =
            streamingSites.find((site) => /crunchyroll/i.test(site)) ||
            streamingSites[0];
          if (preferred) {
            show.svc = preferred;
          }
        }
        if (media.nextAiringEpisode) {
          const latestSeason = Math.max(...episodes.map((ep) => ep.s), 1);
          episodes = mergeAniListEpisode(
            episodes,
            latestSeason,
            media.nextAiringEpisode
          );
        }
      }
    } catch {
      // AniList enrichment is optional; keep TVmaze data on failure.
    }
  }

  show.eps = episodes.sort((a, b) => a.t - b.t);
  show.at = Date.now();
  if (typeof save === 'function') {
    save();
  } else if (save && state) {
    saveState(state, storage);
  }
  return show;
}

export async function runWithConcurrency(items, limit, worker) {
  if (!Array.isArray(items) || items.length === 0) {
    return [];
  }
  const maxWorkers = Math.min(Math.max(1, Math.floor(limit || 1)), items.length);
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      try {
        const value = await worker(items[currentIndex], currentIndex);
        results[currentIndex] = { status: 'fulfilled', value };
      } catch (reason) {
        results[currentIndex] = { status: 'rejected', reason };
      }
    }
  }

  const workers = Array.from({ length: maxWorkers }, () => runWorker());
  await Promise.all(workers);
  return results;
}

export async function refreshAllShows(
  state,
  { concurrency = REFRESH_CONCURRENCY, fetchImpl = fetch, onProgress, save } = {}
) {
  const shows = state?.shows || [];
  const total = shows.length;
  if (total === 0) {
    return { total: 0, succeeded: 0, failed: 0, errors: [] };
  }
  let done = 0;
  const settled = await runWithConcurrency(shows, concurrency, async (show) => {
    try {
      return await refreshShow(show, { fetchImpl, save: false });
    } finally {
      done += 1;
      if (typeof onProgress === 'function') {
        onProgress(done, total);
      }
    }
  });

  let succeeded = 0;
  let failed = 0;
  const errors = [];
  for (const outcome of settled) {
    if (outcome.status === 'fulfilled') {
      succeeded += 1;
    } else {
      failed += 1;
      errors.push(outcome.reason);
    }
  }

  if (succeeded > 0) {
    if (typeof save === 'function') {
      save();
    } else if (save !== false) {
      saveState(state);
    }
  }

  return { total, succeeded, failed, errors };
}

export async function searchShows(query, { fetchImpl = fetch, signal } = {}) {
  const trimmed = String(query ?? '').trim();
  if (!trimmed) {
    return [];
  }
  const url = `${TVMAZE_BASE}/search/shows?q=${encodeURIComponent(trimmed)}`;
  const options = signal ? { signal } : undefined;
  const response = await fetchImpl(url, options);
  if (!response.ok) {
    throw new Error(`Search failed (TVmaze ${response.status})`);
  }
  const data = await response.json();
  if (!Array.isArray(data)) {
    return [];
  }
  return data
    .map((item) => item?.show)
    .filter(Boolean)
    .slice(0, 6);
}
