import { SEASON_HIATUS_MS } from '../src/constants.js';
import {
  compareShows,
  displayName,
  escapeHtml,
  formatAirTime,
  getShowInfo,
  getWeekBounds,
  guessCategory,
  isKnownFinale,
  parseEasternMidnight,
  parseEpisodeTime,
  resolveTimeZone,
} from '../src/episodes.js';
import { assert, assertDeepEqual, assertEqual, test } from './harness.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

test('escapeHtml escapes special HTML characters safely', () => {
  assertEqual(
    escapeHtml(`<script>"a" & 'b'</script>`),
    '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;'
  );
  assertEqual(escapeHtml(null), '');
  assertEqual(escapeHtml(undefined), '');
  assertEqual(escapeHtml(42), '42');
});

test('displayName prefers alias over name', () => {
  assertEqual(displayName({ name: 'Sousou no Frieren', alias: 'Frieren' }), 'Frieren');
  assertEqual(displayName({ name: 'Andor' }), 'Andor');
  assertEqual(displayName({}), '');
});

test('guessCategory classifies anime, types, and genres', () => {
  assertEqual(guessCategory({ language: 'Japanese', genres: ['Anime'] }), 'Anime');
  assertEqual(guessCategory({ language: 'Japanese', type: 'Animation' }), 'Anime');
  assertEqual(
    guessCategory({ language: 'English', type: 'Animation', genres: ['Comedy'] }),
    'Comedy'
  );
  assertEqual(guessCategory({ type: 'Reality', genres: ['Drama'] }), 'Reality');
  assertEqual(guessCategory({ type: 'Documentary' }), 'Documentary');
  assertEqual(guessCategory({ genres: ['Science-Fiction'] }), 'Sci-Fi & Fantasy');
  assertEqual(guessCategory({ genres: ['Fantasy'] }), 'Sci-Fi & Fantasy');
  assertEqual(guessCategory({ genres: ['Crime', 'Drama'] }), 'Crime');
  assertEqual(guessCategory({ genres: ['Drama'] }), 'Drama');
  assertEqual(guessCategory({ genres: [] }), 'Other');
});

test('parseEasternMidnight handles EST, EDT, and DST transition days', () => {
  assertEqual(
    parseEasternMidnight('2026-01-15'),
    Date.parse('2026-01-15T05:00:00Z'),
    'winter EST should be UTC-5'
  );
  assertEqual(
    parseEasternMidnight('2026-07-15'),
    Date.parse('2026-07-15T04:00:00Z'),
    'summer EDT should be UTC-4'
  );
  // Spring forward 2026-03-08: midnight is still EST; next midnight is EDT (23h day)
  const springStart = parseEasternMidnight('2026-03-08');
  const springNext = parseEasternMidnight('2026-03-09');
  assertEqual(springStart, Date.parse('2026-03-08T05:00:00Z'));
  assertEqual(springNext, Date.parse('2026-03-09T04:00:00Z'));
  assertEqual((springNext - springStart) / HOUR_MS, 23);

  // Fall back 2026-11-01: midnight is still EDT; next midnight is EST (25h day)
  const fallStart = parseEasternMidnight('2026-11-01');
  const fallNext = parseEasternMidnight('2026-11-02');
  assertEqual(fallStart, Date.parse('2026-11-01T04:00:00Z'));
  assertEqual(fallNext, Date.parse('2026-11-02T05:00:00Z'));
  assertEqual((fallNext - fallStart) / HOUR_MS, 25);

  assert(Number.isNaN(parseEasternMidnight('2026-02-30')), 'invalid calendar date');
  assert(Number.isNaN(parseEasternMidnight('not-a-date')), 'non-ISO string');
});

test('parseEpisodeTime uses airstamp first, then Eastern midnight airdate', () => {
  assertEqual(
    parseEpisodeTime({ airstamp: '2026-01-15T20:00:00-05:00', airdate: '2026-01-15' }),
    Date.parse('2026-01-16T01:00:00Z')
  );
  assertEqual(
    parseEpisodeTime({ airdate: '2026-07-15' }),
    Date.parse('2026-07-15T04:00:00Z')
  );
  assert(Number.isNaN(parseEpisodeTime({})));
});

test('getWeekBounds computes Monday-Sunday ET bounds across DST and Sunday night', () => {
  // Spring-forward week: Mon 2026-03-02 (EST) -> Mon 2026-03-09 (EDT) = 167 hours
  const springMidweek = Date.parse('2026-03-04T15:00:00Z');
  const springBounds = getWeekBounds(springMidweek);
  assertEqual(springBounds.start, Date.parse('2026-03-02T05:00:00Z'));
  assertEqual(springBounds.end, Date.parse('2026-03-09T04:00:00Z'));
  assertEqual((springBounds.end - springBounds.start) / HOUR_MS, 167);

  // Sunday night ET (2026-03-08 23:30 EDT = 2026-03-09T03:30:00Z, already Monday UTC!)
  const sundayNightEt = Date.parse('2026-03-09T03:30:00Z');
  const sundayBounds = getWeekBounds(sundayNightEt);
  assertEqual(sundayBounds.start, springBounds.start);
  assertEqual(sundayBounds.end, springBounds.end);

  // 31 minutes later is Monday 00:01 EDT -> next week
  const mondayEarlyEt = Date.parse('2026-03-09T04:01:00Z');
  const nextBounds = getWeekBounds(mondayEarlyEt);
  assertEqual(nextBounds.start, Date.parse('2026-03-09T04:00:00Z'));
  assertEqual(nextBounds.end, Date.parse('2026-03-16T04:00:00Z'));

  // Fall-back week: Mon 2026-10-26 (EDT) -> Mon 2026-11-02 (EST) = 169 hours
  const fallBounds = getWeekBounds(Date.parse('2026-10-28T16:00:00Z'));
  assertEqual(fallBounds.start, Date.parse('2026-10-26T04:00:00Z'));
  assertEqual(fallBounds.end, Date.parse('2026-11-02T05:00:00Z'));
  assertEqual((fallBounds.end - fallBounds.start) / HOUR_MS, 169);
});

test('isKnownFinale distinguishes past seasons, ongoing latest, and ended shows', () => {
  const ongoing = {
    status: 'Running',
    eps: [
      { s: 1, e: 1, t: 100 },
      { s: 1, e: 2, t: 200 },
      { s: 2, e: 1, t: 300 },
      { s: 2, e: 2, t: 400 },
    ],
  };
  assertEqual(isKnownFinale(ongoing, ongoing.eps[0]), false);
  assertEqual(isKnownFinale(ongoing, ongoing.eps[1]), true, 'past season finale');
  assertEqual(isKnownFinale(ongoing, ongoing.eps[2]), false);
  assertEqual(
    isKnownFinale(ongoing, ongoing.eps[3]),
    false,
    'ongoing show last listed ep must not be flagged as finale'
  );

  const ended = { ...ongoing, status: 'Ended' };
  assertEqual(isKnownFinale(ended, ended.eps[3]), true, 'ended show last ep is finale');
  assertEqual(isKnownFinale(ended, ended.eps[2]), false);

  const canceled = { ...ongoing, status: 'Canceled' };
  assertEqual(isKnownFinale(canceled, canceled.eps[3]), true);
});

test('getShowInfo computes unwatched, upcoming, waiting, hiatus, and ended flags', () => {
  const now = Date.parse('2026-05-01T12:00:00Z');

  // Ongoing show with 1 watched, 1 unwatched, and 1 upcoming
  const activeShow = {
    id: 1,
    status: 'Running',
    eps: [
      { s: 1, e: 1, t: now - 14 * DAY_MS },
      { s: 1, e: 2, t: now - 7 * DAY_MS },
      { s: 1, e: 3, t: now + 3 * DAY_MS },
    ],
  };
  const activeInfo = getShowInfo(activeShow, { 1: ['1-1'] }, now);
  assertEqual(activeInfo.unwatched.length, 1);
  assertEqual(activeInfo.unwatched[0].e, 2);
  assertEqual(activeInfo.upcoming.e, 3);
  assertEqual(activeInfo.waiting, false);
  assertEqual(activeInfo.seasonComplete, false);
  assertEqual(activeInfo.seriesEnded, false);

  // Caught up and waiting for next episode
  const waitingInfo = getShowInfo(activeShow, { 1: ['1-1', '1-2'] }, now);
  assertEqual(waitingInfo.unwatched.length, 0);
  assertEqual(waitingInfo.waiting, true);
  assertEqual(waitingInfo.seasonComplete, false);

  // Ongoing show whose last listed ep aired 5 days ago -> NOT seasonComplete
  const recentOngoing = {
    id: 2,
    status: 'Running',
    eps: [{ s: 2, e: 6, t: now - 5 * DAY_MS }],
  };
  const recentInfo = getShowInfo(recentOngoing, {}, now);
  assertEqual(recentInfo.seasonComplete, false);
  assertEqual(recentInfo.seriesEnded, false);

  // Ongoing show in hiatus >= 21 days -> seasonComplete = true, seriesEnded = false
  const hiatusShow = {
    id: 3,
    status: 'Running',
    eps: [{ s: 2, e: 12, t: now - SEASON_HIATUS_MS }],
  };
  const hiatusInfo = getShowInfo(hiatusShow, {}, now);
  assertEqual(hiatusInfo.seasonComplete, true);
  assertEqual(hiatusInfo.seriesEnded, false);

  // Ended show with all eps aired -> seasonComplete = true, seriesEnded = true
  const endedShow = {
    id: 4,
    status: 'Ended',
    eps: [{ s: 3, e: 10, t: now - DAY_MS }],
  };
  const endedInfo = getShowInfo(endedShow, {}, now);
  assertEqual(endedInfo.seasonComplete, true);
  assertEqual(endedInfo.seriesEnded, true);
});

test('formatAirTime and getWeekBounds support explicit and local timezones', () => {
  const ts = Date.parse('2026-01-15T20:00:00Z');
  const eastern = formatAirTime(ts, 'America/New_York');
  const pacific = formatAirTime(ts, 'America/Los_Angeles');
  assert(eastern.includes('3:00'), `expected 3:00 PM ET, got ${eastern}`);
  assert(pacific.includes('12:00'), `expected 12:00 PM PT, got ${pacific}`);
  assert(resolveTimeZone('local').length > 0);

  // Sunday 2026-01-18 22:00 PT = Monday 2026-01-19 01:00 ET (06:00Z)
  const boundary = Date.parse('2026-01-19T06:00:00Z');
  const etWeek = getWeekBounds(boundary, 'America/New_York');
  const ptWeek = getWeekBounds(boundary, 'America/Los_Angeles');
  assertEqual(etWeek.start, Date.parse('2026-01-19T05:00:00Z'));
  assertEqual(ptWeek.start, Date.parse('2026-01-12T08:00:00Z'));
});

test('compareShows orders unwatched latest-first, upcoming soonest-first, caught-up A-Z', () => {
  const now = Date.parse('2026-05-01T12:00:00Z');
  const shows = [
    { id: 1, name: 'Zeta', eps: [{ s: 1, e: 1, t: now - 10 * DAY_MS }] },
    { id: 2, name: 'Alpha', eps: [{ s: 1, e: 1, t: now - 10 * DAY_MS }] },
    { id: 3, name: 'Later Next', eps: [{ s: 1, e: 1, t: now + 5 * DAY_MS }] },
    { id: 4, name: 'Sooner Next', eps: [{ s: 1, e: 1, t: now + 1 * DAY_MS }] },
    { id: 5, name: 'Older Unwatched', eps: [{ s: 1, e: 1, t: now - 4 * DAY_MS }] },
    { id: 6, name: 'Fresh Unwatched', eps: [{ s: 1, e: 1, t: now - 1 * DAY_MS }] },
  ];
  const watched = { 1: ['1-1'], 2: ['1-1'] };
  const ordered = shows
    .slice()
    .sort((a, b) => compareShows(a, b, watched, now))
    .map((s) => s.name);

  assertDeepEqual(ordered, [
    'Fresh Unwatched',
    'Older Unwatched',
    'Sooner Next',
    'Later Next',
    'Alpha',
    'Zeta',
  ]);
});
