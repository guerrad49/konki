import { ANILIST_URL, TVMAZE_BASE } from '../src/constants.js';
import {
  mergeAniListEpisode,
  pickAniListMedia,
  refreshAllShows,
  refreshShow,
  runWithConcurrency,
  searchShows,
} from '../src/api.js';
import {
  assert,
  assertDeepEqual,
  assertEqual,
  assertRejects,
  test,
} from './harness.js';

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body;
    },
  };
}

test('pickAniListMedia prefers RELEASING title match over finished season 1', () => {
  const finishedS1 = {
    status: 'FINISHED',
    title: { romaji: 'Sousou no Frieren', english: 'Frieren' },
    externalLinks: [{ site: 'Crunchyroll', type: 'STREAMING' }],
  };
  const unrelatedReleasing = {
    status: 'RELEASING',
    title: { romaji: 'Completely Different Show', english: 'Other' },
    nextAiringEpisode: { episode: 3, airingAt: 1800000000 },
  };
  const releasingS2 = {
    status: 'RELEASING',
    title: { romaji: 'Sousou no Frieren 2nd Season', english: 'Frieren Season 2' },
    nextAiringEpisode: { episode: 5, airingAt: 1800000500 },
  };

  const picked = pickAniListMedia(
    [finishedS1, unrelatedReleasing, releasingS2],
    'Frieren'
  );
  assertEqual(picked, releasingS2);

  // Falls back to top match when nothing is RELEASING
  const fallback = pickAniListMedia([finishedS1], 'Frieren');
  assertEqual(fallback, finishedS1);
  assertEqual(pickAniListMedia([], 'Frieren'), null);

  // Does not pick an unrelated RELEASING anime over a FINISHED exact match
  const finishedExact = {
    status: 'FINISHED',
    title: { romaji: 'Cowboy Bebop', english: 'Cowboy Bebop' },
    externalLinks: [{ site: 'Crunchyroll', type: 'STREAMING' }],
  };
  const unrelatedAiring = {
    status: 'RELEASING',
    title: { romaji: 'Space Jazz Academy', english: 'Space Jazz' },
    nextAiringEpisode: { episode: 2, airingAt: 1800000900 },
  };
  assertEqual(
    pickAniListMedia([finishedExact, unrelatedAiring], 'Cowboy Bebop'),
    finishedExact,
    'must not pick unrelated RELEASING anime with zero title match'
  );
});

test('mergeAniListEpisode updates existing, appends next, rejects far-off ep', () => {
  const baseTime = Date.parse('2026-04-10T04:00:00Z');
  const existingEps = [
    { s: 2, e: 11, n: 'Ep 11', t: baseTime - 7 * 86400 * 1000 },
    { s: 2, e: 12, n: 'Ep 12', t: baseTime },
  ];

  // Updates existing ep air time when within 14-day tolerance
  const shiftedSec = Math.floor((baseTime + 3 * 3600 * 1000) / 1000);
  const updated = mergeAniListEpisode(existingEps, 2, {
    episode: 12,
    airingAt: shiftedSec,
  });
  assertEqual(updated.length, 2);
  assertEqual(updated[1].t, shiftedSec * 1000);
  assertEqual(existingEps[1].t, baseTime, 'must not mutate input episodes');

  // Appends sequential next episode (ep 13 after max 12)
  const nextSec = Math.floor((baseTime + 7 * 86400 * 1000) / 1000);
  const appended = mergeAniListEpisode(existingEps, 2, {
    episode: 13,
    airingAt: nextSec,
  });
  assertEqual(appended.length, 3);
  assertDeepEqual(appended[2], { s: 2, e: 13, n: '', t: nextSec * 1000 });

  // Rejects mismatched absolute numbering like ep 1100 vs season max 12
  const rejected = mergeAniListEpisode(existingEps, 2, {
    episode: 1100,
    airingAt: nextSec,
  });
  assertEqual(rejected.length, 2);
});

test('refreshShow enriches anime via AniList, honors manual flags & errors', async () => {
  const nextAirSec = Math.floor(Date.parse('2026-04-17T15:00:00Z') / 1000);
  const fetchImpl = async (url) => {
    if (url === `${TVMAZE_BASE}/shows/10?embed=episodes`) {
      return jsonResponse({
        name: 'Frieren',
        status: 'Running',
        language: 'Japanese',
        type: 'Animation',
        genres: ['Anime', 'Fantasy'],
        network: { name: 'Nippon TV' },
        _embedded: {
          episodes: [
            { season: 1, number: 1, name: 'Start', airdate: '2026-04-10' },
          ],
        },
      });
    }
    if (url === ANILIST_URL) {
      return jsonResponse({
        data: {
          Page: {
            media: [
              {
                status: 'RELEASING',
                title: { romaji: 'Frieren', english: 'Frieren' },
                externalLinks: [
                  { site: 'Netflix', type: 'STREAMING' },
                  { site: 'Crunchyroll', type: 'STREAMING' },
                ],
                nextAiringEpisode: { episode: 2, airingAt: nextAirSec },
              },
            ],
          },
        },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  let saveCalls = 0;
  const show = { id: 10, name: 'Frieren', cat: 'Other' };
  await refreshShow(show, { fetchImpl, save: () => { saveCalls += 1; } });

  assertEqual(show.cat, 'Anime');
  assertEqual(show.svc, 'Crunchyroll');
  assertEqual(show.eps.length, 2);
  assertEqual(show.eps[1].e, 2);
  assertEqual(show.eps[1].t, nextAirSec * 1000);
  assertEqual(saveCalls, 1);

  // Respects catM and svcM manual overrides, and tolerates AniList failure
  const failingAniListFetch = async (url) => {
    if (url.startsWith(TVMAZE_BASE)) {
      return jsonResponse({
        name: 'Frieren',
        status: 'Running',
        language: 'Japanese',
        genres: ['Anime'],
        network: { name: 'Nippon TV' },
        _embedded: {
          episodes: [{ season: 1, number: 1, name: 'Ep 1', airdate: '2026-04-10' }],
        },
      });
    }
    throw new Error('AniList offline');
  };

  const manualShow = {
    id: 10,
    name: 'Frieren',
    cat: 'Drama',
    catM: true,
    svc: 'My Service',
    svcM: true,
  };
  await refreshShow(manualShow, { fetchImpl: failingAniListFetch, save: false });
  assertEqual(manualShow.cat, 'Drama');
  assertEqual(manualShow.svc, 'My Service');
  assertEqual(manualShow.eps.length, 1);
});

test('runWithConcurrency enforces concurrency cap and preserves output order', async () => {
  const items = [1, 2, 3, 4, 5, 6];
  let inFlight = 0;
  let maxInFlight = 0;

  const results = await runWithConcurrency(items, 2, async (num) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, (7 - num) * 2));
    inFlight -= 1;
    if (num === 4) {
      throw new Error('boom-4');
    }
    return num * 10;
  });

  assert(maxInFlight <= 2, `maxInFlight ${maxInFlight} should be <= 2`);
  assertEqual(maxInFlight, 2);
  assertEqual(results.length, 6);
  assertEqual(results[0].value, 10);
  assertEqual(results[2].value, 30);
  assertEqual(results[3].status, 'rejected');
  assertEqual(results[3].reason.message, 'boom-4');
  assertEqual(results[5].value, 60);
});

test('refreshAllShows throttles, saves once, and reports partial/full failures', async () => {
  const state = {
    shows: [
      { id: 1, name: 'Show 1', cat: 'Drama' },
      { id: 2, name: 'Show 2', cat: 'Drama' },
      { id: 3, name: 'Show 3', cat: 'Drama' },
      { id: 4, name: 'Show 4', cat: 'Drama' },
    ],
    watched: {},
  };
  let inFlight = 0;
  let peak = 0;
  let saveCount = 0;
  const progress = [];

  const partialFetch = async (url) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 2));
    inFlight -= 1;
    if (url.includes('/shows/3?')) {
      return jsonResponse({}, 500);
    }
    return jsonResponse({
      name: 'Updated',
      status: 'Running',
      genres: ['Drama'],
      _embedded: { episodes: [] },
    });
  };

  const partial = await refreshAllShows(state, {
    concurrency: 2,
    fetchImpl: partialFetch,
    onProgress: (done, total) => progress.push([done, total]),
    save: () => { saveCount += 1; },
  });

  assert(peak <= 2, 'concurrency must not exceed 2');
  assertEqual(saveCount, 1, 'should save once for entire batch');
  assertEqual(partial.total, 4);
  assertEqual(partial.succeeded, 3);
  assertEqual(partial.failed, 1);
  assertEqual(partial.errors.length, 1);
  assertEqual(progress.length, 4);
  assertDeepEqual(progress[3], [4, 4]);

  // Full failure should not call save
  let failSaveCount = 0;
  const allFail = await refreshAllShows(state, {
    concurrency: 2,
    fetchImpl: async () => jsonResponse({}, 503),
    save: () => { failSaveCount += 1; },
  });
  assertEqual(failSaveCount, 0);
  assertEqual(allFail.succeeded, 0);
  assertEqual(allFail.failed, 4);
});

test('searchShows propagates AbortSignal, handles HTTP errors, and limits to 6', async () => {
  let seenSignal = null;
  let seenUrl = '';
  const controller = new AbortController();

  const items = Array.from({ length: 10 }, (_, idx) => ({
    show: { id: idx + 1, name: `Show ${idx + 1}` },
  }));

  const results = await searchShows('  andor  ', {
    signal: controller.signal,
    fetchImpl: async (url, opts) => {
      seenUrl = url;
      seenSignal = opts?.signal;
      return jsonResponse(items);
    },
  });

  assertEqual(seenUrl, `${TVMAZE_BASE}/search/shows?q=andor`);
  assertEqual(seenSignal, controller.signal);
  assertEqual(results.length, 6);
  assertEqual(results[5].id, 6);

  // Blank query skips fetch
  let fetchedBlank = false;
  const empty = await searchShows('   ', {
    fetchImpl: async () => {
      fetchedBlank = true;
      return jsonResponse([]);
    },
  });
  assertDeepEqual(empty, []);
  assertEqual(fetchedBlank, false);

  await assertRejects(
    () => searchShows('err', { fetchImpl: async () => jsonResponse({}, 502) }),
    /Search failed \(TVmaze 502\)/
  );
});
