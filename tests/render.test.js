import {
  renderDetailDialog,
  renderLogo,
  renderSearchResults,
  renderSettingsView,
  renderShowCard,
  renderShowsList,
  renderWeekView,
} from '../src/render.js';
import { assert, test } from './harness.js';

const DAY_MS = 24 * 60 * 60 * 1000;

test('renderLogo uses service color, Hulu contrast, and HTML escaping', () => {
  const hulu = renderLogo({ svc: 'Hulu' });
  assert(hulu.includes('background:#1ce783;color:#000'), 'Hulu should use black text');
  assert(hulu.includes('>H</div>'), 'Hulu initials');

  const custom = renderLogo({ svc: '<Bad & "Svc">' });
  assert(!custom.includes('<Bad'), 'must escape title attribute');
  assert(custom.includes('title="&lt;Bad &amp; &quot;Svc&quot;&gt;"'));
});

test('renderShowCard avoids false finale on ongoing show and adds a11y attrs', () => {
  const now = Date.parse('2026-04-10T12:00:00Z');
  const ongoing = {
    id: 1,
    name: 'Ongoing <Show>',
    svc: 'Netflix',
    status: 'Running',
    eps: [
      { s: 1, e: 1, n: 'Ep 1', t: now - 7 * DAY_MS },
      { s: 1, e: 2, n: 'Ep 2', t: now + 2 * DAY_MS },
    ],
  };

  const html = renderShowCard(ongoing, { 1: ['1-1'] }, now);
  assert(html.includes('role="button" tabindex="0"'), 'must be keyboard accessible');
  assert(html.includes('class="card wait"'), 'caught-up with upcoming should dim');
  assert(html.includes('Ongoing &lt;Show&gt;'), 'must escape show name');
  assert(!html.includes('finale'), 'ongoing latest ep must not show finale tag');

  const ended = { ...ongoing, status: 'Ended' };
  const endedHtml = renderShowCard(ended, { 1: ['1-1'] }, now);
  assert(endedHtml.includes('Series finale next'), 'ended show upcoming last ep');
});

test('renderWeekView wraps aired rows in <label class="row"> and future in wait div', () => {
  // Wednesday 2026-04-08 12:00 ET = 16:00Z
  const now = Date.parse('2026-04-08T16:00:00Z');
  const state = {
    shows: [
      {
        id: 11,
        name: 'Frieren',
        cat: 'Anime',
        svc: 'Crunchyroll',
        status: 'Running',
        eps: [
          { s: 2, e: 4, n: 'Past', t: Date.parse('2026-04-07T16:00:00Z') },
          { s: 2, e: 5, n: 'Future', t: Date.parse('2026-04-10T16:00:00Z') },
        ],
      },
    ],
    watched: { 11: ['2-4'] },
  };

  const html = renderWeekView(state, now);
  assert(html.includes('<h2>Anime</h2>'));
  assert(html.includes('<label class="row"><input type="checkbox" data-w="11|2-4" checked>'));
  assert(html.includes('S2E4 · Past ·'), 'should include episode title in week view');
  assert(html.includes('S2E5 · Future ·'), 'should include future episode title in week view');
  assert(html.includes('<div class="row wait"><span class="row-gap"'));
  assert(!html.includes('· finale'), 'ongoing show should not show finale label');

  const emptyHtml = renderWeekView({ shows: [], watched: {} }, now);
  assert(emptyHtml.includes('Nothing scheduled this week yet.'));

  const unknownCatState = {
    shows: [
      {
        id: 12,
        name: 'Unknown Cat Show',
        cat: 'LegacyGenre',
        eps: [{ s: 1, e: 1, n: 'Ep 1', t: Date.parse('2026-04-07T16:00:00Z') }],
      },
    ],
    watched: {},
  };
  assert(
    renderWeekView(unknownCatState, now).includes('Unknown Cat Show'),
    'show with unknown category must not vanish from week view'
  );
  assert(
    renderShowsList(unknownCatState, now).includes('Unknown Cat Show'),
    'show with unknown category must not vanish from shows list'
  );
});

test('renderSearchResults handles loading, empty, missing images, Added badge, escaping', () => {
  assert(
    renderSearchResults([], new Set(), { loading: true, query: 'an' }).includes('Searching…')
  );
  assert(
    renderSearchResults([], new Set(), { loading: false, query: 'zzz' }).includes(
      'No shows found.'
    )
  );
  assert(
    renderSearchResults([], new Set(), { error: '<Err>' }).includes('&lt;Err&gt;')
  );

  const html = renderSearchResults(
    [
      {
        id: 5,
        name: 'Tracked <Show>',
        premiered: '2025-01-01',
        webChannel: { name: 'Netflix' },
        genres: ['Drama', 'Sci-Fi'],
        image: null,
      },
      {
        id: 6,
        name: 'New Show',
        premiered: '2026-02-01',
        network: { name: 'HBO' },
        genres: [],
        image: { medium: 'https://img.example/6.jpg' },
      },
    ],
    new Set([5]),
    { query: 'show' }
  );

  assert(!html.includes('<img src=""'), 'must not render empty img src');
  assert(html.includes('<div class="res-ph" aria-hidden="true">TV</div>'));
  assert(html.includes('src="https://img.example/6.jpg"'));
  assert(html.includes('<span class="added">Added</span>'));
  assert(html.includes('Tracked &lt;Show&gt;'));
  assert(html.includes('role="button" tabindex="0"'));
});

test('renderDetailDialog renders .ep-list and <label class="row"> for aired episodes', () => {
  const now = Date.parse('2026-04-10T12:00:00Z');
  const show = {
    id: 7,
    name: 'Andor',
    cat: 'Sci-Fi & Fantasy',
    svc: 'Disney+',
    status: 'Ended',
    eps: [
      { s: 1, e: 1, n: 'Kassa', t: now - 10 * DAY_MS },
      { s: 1, e: 2, n: 'Upcoming & <Final>', t: now + 2 * DAY_MS },
    ],
  };

  const html = renderDetailDialog(show, { 7: ['1-1'] }, now);
  assert(html.includes('<div class="ep-list">'), 'must include .ep-list container');
  assert(html.includes('<label class="row"><input type="checkbox" data-w="7|1-1" checked>'));
  assert(html.includes('<div class="row wait"><input type="checkbox" disabled>'));
  assert(html.includes('Upcoming &amp; &lt;Final&gt;'));
  assert(html.includes('· finale'), 'ended show last ep is a finale');
  assert(html.includes('<option selected>Sci-Fi &amp; Fantasy</option>'));
  assert(
    !html.includes('data-ms="1"'),
    'watched season should not show Mark season watched button'
  );

  const unwatchedHtml = renderDetailDialog(show, {}, now);
  assert(
    unwatchedHtml.includes('data-ms="1"'),
    'season with aired unwatched episodes should show Mark season watched button'
  );
});

test('renderShowsList sorts shows within each category and Settings renders tz + copy', () => {
  const now = Date.parse('2026-04-10T12:00:00Z');
  const state = {
    shows: [
      { id: 1, name: 'Caught Up', cat: 'Drama', eps: [{ s: 1, e: 1, t: now - 5 * DAY_MS }] },
      { id: 2, name: 'Upcoming', cat: 'Drama', eps: [{ s: 1, e: 1, t: now + 2 * DAY_MS }] },
      { id: 3, name: 'Ready Now', cat: 'Drama', eps: [{ s: 1, e: 1, t: now - DAY_MS }] },
    ],
    watched: { 1: ['1-1'] },
    tz: 'local',
  };
  const listHtml = renderShowsList(state, now);
  assert(listHtml.indexOf('Ready Now') < listHtml.indexOf('Upcoming'));
  assert(listHtml.indexOf('Upcoming') < listHtml.indexOf('Caught Up'));

  const setLocal = renderSettingsView({ tz: 'local' });
  assert(setLocal.includes('id="cp"'), 'Settings should render Copy backup button');
  assert(setLocal.includes('value="local" selected'), 'local tz should be selected');
  assert(setLocal.includes('your local timezone'));

  const setEt = renderSettingsView({ tz: 'America/New_York' });
  assert(setEt.includes('value="America/New_York" selected'));
  assert(setEt.includes('Eastern Time and come from TVmaze'));
});
