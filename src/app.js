import { refreshAllShows, refreshShow, searchShows } from './api.js';
import { SEARCH_DEBOUNCE_MS, STALE_AFTER_MS, TIME_ZONE } from './constants.js';
import { displayName, episodeKey } from './episodes.js';
import {
  renderDetailDialog,
  renderSearchResults,
  renderSettingsView,
  renderShowsView,
  renderWeekView,
} from './render.js';
import {
  buildBackupFile,
  loadState,
  normalizeState,
  saveState,
} from './state.js';

const VIEW_TITLES = {
  week: 'This week',
  shows: 'My shows',
  set: 'Settings',
};

function formatLocalClock(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getErrorMessage(error) {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return String(error || 'Unknown error');
}

export function initApp(env = {}) {
  const doc = env.document ?? globalThis.document;
  const storage = env.storage !== undefined ? env.storage : globalThis.localStorage;
  const fetchImpl = env.fetchImpl ?? globalThis.fetch;
  const nav = env.navigator !== undefined ? env.navigator : globalThis.navigator;
  const confirmFn = env.confirmFn ?? globalThis.confirm;
  const promptFn = env.promptFn ?? globalThis.prompt;
  const setTimeoutFn = env.setTimeoutFn ?? globalThis.setTimeout;
  const clearTimeoutFn = env.clearTimeoutFn ?? globalThis.clearTimeout;
  const nowFn = env.nowFn ?? (() => Date.now());
  const reloadFn = env.reloadFn ?? (() => globalThis.location?.reload?.());
  const registerSw = env.registerSw ?? true;
  const autoRefresh = env.autoRefresh ?? true;

  const titleEl = doc.getElementById('ttl');
  const statusEl = doc.getElementById('st');
  const updateEl = doc.getElementById('upd');
  const viewEl = doc.getElementById('v');
  const dialogEl = doc.getElementById('dlg');

  let state = loadState(storage);
  let view = state.shows.length > 0 ? 'week' : 'shows';
  let openShowId = null;
  let searchTimer = null;
  let searchController = null;
  let searchSeq = 0;

  const searchState = {
    query: '',
    results: [],
    loading: false,
    error: '',
  };

  function setStatus(message) {
    if (statusEl) {
      statusEl.textContent = message || '';
    }
  }

  function persistState() {
    const ok = saveState(state, storage);
    if (!ok) {
      setStatus('Could not save changes (storage full or unavailable).');
    }
    return ok;
  }

  function findShow(id) {
    return state.shows.find((item) => String(item.id) === String(id));
  }

  function updateSearchResults() {
    const container = doc.getElementById('search-results');
    if (!container) {
      return;
    }
    const trackedIds = new Set(state.shows.map((show) => show.id));
    container.innerHTML = renderSearchResults(
      searchState.results,
      trackedIds,
      searchState
    );
  }

  function openDetail(id) {
    const show = findShow(id);
    if (!show || !dialogEl) {
      return;
    }
    let prevScrollTop = null;
    if (openShowId === String(show.id)) {
      const prevList = dialogEl.querySelector('.ep-list');
      if (prevList) {
        prevScrollTop = prevList.scrollTop;
      }
    }
    openShowId = String(show.id);
    dialogEl.innerHTML = renderDetailDialog(
      show,
      state.watched,
      nowFn(),
      state.tz
    );
    if (prevScrollTop !== null) {
      const nextList = dialogEl.querySelector('.ep-list');
      if (nextList) {
        nextList.scrollTop = prevScrollTop;
      }
    }
    if (!dialogEl.open && typeof dialogEl.showModal === 'function') {
      dialogEl.showModal();
    }
  }

  function closeDetail() {
    openShowId = null;
    if (dialogEl && dialogEl.open && typeof dialogEl.close === 'function') {
      dialogEl.close();
    }
  }

  function render() {
    if (titleEl) {
      titleEl.textContent = VIEW_TITLES[view] || '';
    }
    const navButtons = doc.querySelectorAll('nav button');
    navButtons.forEach((btn) => {
      btn.classList.toggle('on', btn.dataset.t === view);
    });
    if (viewEl) {
      const now = nowFn();
      if (view === 'week') {
        viewEl.innerHTML = renderWeekView(state, now);
      } else if (view === 'shows') {
        viewEl.innerHTML = renderShowsView(state, searchState, now);
      } else {
        viewEl.innerHTML = renderSettingsView(state);
      }
    }
    if (openShowId !== null && dialogEl && dialogEl.open) {
      openDetail(openShowId);
    }
  }

  async function refreshAll() {
    if (state.shows.length === 0) {
      return { total: 0, succeeded: 0, failed: 0, errors: [] };
    }
    const result = await refreshAllShows(state, {
      fetchImpl,
      onProgress: (done, total) => setStatus(`Updating ${done}/${total}…`),
      save: () => persistState(),
    });
    if (result.failed === 0) {
      setStatus(`Updated ${formatLocalClock(nowFn())}`);
    } else if (result.succeeded > 0) {
      setStatus(
        `Updated ${result.succeeded}/${result.total} (${result.failed} failed)`
      );
    } else {
      setStatus(`Update failed: ${getErrorMessage(result.errors[0])}`);
    }
    render();
    return result;
  }

  async function handleAddShow(addId) {
    const existing = findShow(addId);
    if (existing) {
      openDetail(existing.id);
      return;
    }
    const match = searchState.results.find(
      (item) => String(item.id) === String(addId)
    );
    if (!match) {
      return;
    }
    const show = { id: match.id, name: match.name, cat: 'Other' };
    state.shows.push(show);
    searchState.query = '';
    searchState.results = [];
    searchState.loading = false;
    searchState.error = '';
    persistState();
    setStatus(`Adding ${match.name}…`);
    render();
    try {
      await refreshShow(show, { fetchImpl, save: () => persistState() });
      setStatus(`Added ${show.name}`);
    } catch (error) {
      setStatus(getErrorMessage(error));
    }
    render();
  }

  async function handleExportBackup() {
    const backup = buildBackupFile(state, new Date(nowFn()));
    const file = new File([backup.content], backup.filename, {
      type: backup.mimeType,
    });
    const ua = nav?.userAgent || '';
    const isTouchApple =
      /iPhone|iPad/.test(ua) ||
      ((nav?.maxTouchPoints || 0) > 1 && /Mac/.test(ua));
    try {
      if (isTouchApple && nav?.canShare?.({ files: [file] })) {
        await nav.share({ files: [file] });
        setStatus('Backup ready to save');
        return;
      }
    } catch (error) {
      if (error?.name === 'AbortError') {
        return;
      }
    }
    const urlApi = globalThis.URL;
    const anchor = doc.createElement('a');
    anchor.href = urlApi.createObjectURL(file);
    anchor.download = backup.filename;
    doc.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeoutFn(() => urlApi.revokeObjectURL(anchor.href), 5000);
    setStatus(`Backup downloaded: ${backup.filename}`);
  }

  async function handleCopyBackup() {
    const backup = buildBackupFile(state, new Date(nowFn()));
    try {
      if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
        await nav.clipboard.writeText(backup.content);
        setStatus('Backup copied to clipboard');
        return;
      }
      if (typeof doc.createElement === 'function' && doc.body) {
        const area = doc.createElement('textarea');
        area.value = backup.content;
        area.setAttribute?.('readonly', '');
        doc.body.appendChild(area);
        area.select?.();
        const copied = typeof doc.execCommand === 'function' && doc.execCommand('copy');
        area.remove();
        if (copied) {
          setStatus('Backup copied to clipboard');
          return;
        }
      }
      setStatus('Could not copy backup to clipboard.');
    } catch {
      setStatus('Could not copy backup to clipboard.');
    }
  }

  function showUpdateBanner() {
    if (!updateEl) {
      return;
    }
    updateEl.innerHTML =
      '<span>A new version is ready.</span>' +
      '<button type="button" class="p sm" id="rl">Reload</button>';
    updateEl.hidden = false;
  }

  function handleSearchInput(rawValue) {
    searchState.query = rawValue;
    if (searchTimer !== null) {
      clearTimeoutFn(searchTimer);
      searchTimer = null;
    }
    if (searchController) {
      searchController.abort();
      searchController = null;
    }
    searchSeq += 1;
    const trimmed = rawValue.trim();
    if (trimmed.length < 2) {
      searchState.results = [];
      searchState.loading = false;
      searchState.error = '';
      updateSearchResults();
      return;
    }
    searchState.loading = true;
    searchState.error = '';
    updateSearchResults();

    const currentSeq = searchSeq;
    searchTimer = setTimeoutFn(async () => {
      searchTimer = null;
      const controller =
        typeof AbortController !== 'undefined' ? new AbortController() : null;
      searchController = controller;
      try {
        const found = await searchShows(trimmed, {
          fetchImpl,
          signal: controller?.signal,
        });
        if (currentSeq !== searchSeq) {
          return;
        }
        searchState.results = found;
        searchState.loading = false;
        searchState.error = '';
        setStatus('');
        updateSearchResults();
      } catch (error) {
        if (currentSeq !== searchSeq || error?.name === 'AbortError') {
          return;
        }
        searchState.results = [];
        searchState.loading = false;
        searchState.error = getErrorMessage(error);
        updateSearchResults();
      }
    }, SEARCH_DEBOUNCE_MS);
  }

  async function onClick(event) {
    const target = event.target;
    if (target === dialogEl && dialogEl && dialogEl.open) {
      closeDetail();
      return;
    }
    const closest = (selector) =>
      typeof target?.closest === 'function' ? target.closest(selector) : null;

    const navBtn = closest('nav button');
    if (navBtn) {
      view = navBtn.dataset.t;
      render();
      return;
    }
    const openEl = closest('[data-open]');
    if (openEl) {
      openDetail(openEl.dataset.open);
      return;
    }
    const addEl = closest('[data-add]');
    if (addEl) {
      await handleAddShow(addEl.dataset.add);
      return;
    }
    if (target.id === 'ra') {
      await refreshAll();
    } else if (target.id === 'rl') {
      reloadFn();
    } else if (target.id === 'ex') {
      await handleExportBackup();
    } else if (target.id === 'cp') {
      await handleCopyBackup();
    } else if (target.id === 'im') {
      doc.getElementById('fi')?.click();
    } else if (target.id === 'cl') {
      closeDetail();
    } else if (closest('[data-ms]')) {
      const msEl = closest('[data-ms]');
      const show = findShow(openShowId);
      if (!show) {
        return;
      }
      const seasonNum = Number(msEl.dataset.ms);
      const now = nowFn();
      const seasonKeys = (show.eps || [])
        .filter((ep) => ep.s === seasonNum && ep.t <= now)
        .map(episodeKey);
      const current = state.watched[show.id] || [];
      state.watched[show.id] = [...new Set([...current, ...seasonKeys])];
      persistState();
      render();
    } else if (target.id === 'ma') {
      const show = findShow(openShowId);
      if (!show) {
        return;
      }
      const now = nowFn();
      const airedKeys = (show.eps || [])
        .filter((ep) => ep.t <= now)
        .map(episodeKey);
      const current = state.watched[show.id] || [];
      state.watched[show.id] = [...new Set([...current, ...airedKeys])];
      persistState();
      render();
    } else if (target.id === 'sv') {
      const show = findShow(openShowId);
      if (!show) {
        return;
      }
      const next = promptFn(
        'Streaming service name (e.g. Crunchyroll, Hulu, Netflix):',
        show.svc || ''
      );
      if (next && next.trim()) {
        show.svc = next.trim();
        show.svcM = true;
        persistState();
        render();
      }
    } else if (target.id === 'rn') {
      const show = findShow(openShowId);
      if (!show) {
        return;
      }
      const next = promptFn(
        'Display name (leave blank to restore the original):',
        displayName(show)
      );
      if (next !== null) {
        const trimmed = next.trim();
        if (trimmed && trimmed !== show.name) {
          show.alias = trimmed;
        } else {
          delete show.alias;
        }
        persistState();
        render();
      }
    } else if (target.id === 'rm') {
      if (confirmFn('Remove this show?')) {
        state.shows = state.shows.filter(
          (item) => String(item.id) !== String(openShowId)
        );
        delete state.watched[openShowId];
        persistState();
        closeDetail();
        render();
      }
    }
  }

  async function onChange(event) {
    const target = event.target;
    if (target?.dataset?.w) {
      const [showId, key] = target.dataset.w.split('|');
      const watchedSet = new Set(state.watched[showId] || []);
      if (target.checked) {
        watchedSet.add(key);
      } else {
        watchedSet.delete(key);
      }
      state.watched[showId] = [...watchedSet];
      persistState();
      render();
    } else if (target?.id === 'sc') {
      const show = findShow(openShowId);
      if (!show) {
        return;
      }
      show.cat = target.value;
      show.catM = true;
      persistState();
      render();
    } else if (target?.id === 'tz') {
      state.tz = target.value === 'local' ? 'local' : TIME_ZONE;
      persistState();
      render();
    } else if (target?.id === 'fi') {
      const file = target.files?.[0];
      if (!file) {
        return;
      }
      try {
        const parsed = JSON.parse(await file.text());
        state = normalizeState(parsed);
        persistState();
        setStatus('Backup imported');
        render();
        refreshAll();
      } catch {
        setStatus('That file is not a valid backup.');
      } finally {
        target.value = '';
      }
    }
  }

  function onInput(event) {
    if (event.target?.id === 'q') {
      handleSearchInput(event.target.value);
    }
  }

  function onKeydown(event) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }
    const target = event.target;
    const tag = target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') {
      return;
    }
    const closest = (selector) =>
      typeof target?.closest === 'function' ? target.closest(selector) : null;
    const openEl = closest('[data-open]') || (target?.dataset?.open ? target : null);
    const addEl = closest('[data-add]') || (target?.dataset?.add ? target : null);
    if (openEl) {
      event.preventDefault();
      openDetail(openEl.dataset.open);
    } else if (addEl) {
      event.preventDefault();
      handleAddShow(addEl.dataset.add);
    }
  }

  function onDialogClose() {
    openShowId = null;
  }

  doc.addEventListener('click', onClick);
  doc.addEventListener('change', onChange);
  doc.addEventListener('input', onInput);
  doc.addEventListener('keydown', onKeydown);
  if (dialogEl && typeof dialogEl.addEventListener === 'function') {
    dialogEl.addEventListener('close', onDialogClose);
  }

  const sw = nav && 'serviceWorker' in nav ? nav.serviceWorker : null;
  const hadController = Boolean(sw?.controller);
  function onControllerChange() {
    if (hadController) {
      showUpdateBanner();
    }
  }
  if (registerSw && sw) {
    if (typeof sw.addEventListener === 'function') {
      sw.addEventListener('controllerchange', onControllerChange);
    }
    sw.register('sw.js').catch(() => {});
  }

  render();

  if (
    autoRefresh &&
    state.shows.some((show) => !show.at || nowFn() - show.at > STALE_AFTER_MS)
  ) {
    refreshAll();
  }

  function destroy() {
    if (searchTimer !== null) {
      clearTimeoutFn(searchTimer);
      searchTimer = null;
    }
    if (searchController) {
      searchController.abort();
      searchController = null;
    }
    doc.removeEventListener('click', onClick);
    doc.removeEventListener('change', onChange);
    doc.removeEventListener('input', onInput);
    doc.removeEventListener('keydown', onKeydown);
    if (dialogEl && typeof dialogEl.removeEventListener === 'function') {
      dialogEl.removeEventListener('close', onDialogClose);
    }
    if (registerSw && sw && typeof sw.removeEventListener === 'function') {
      sw.removeEventListener('controllerchange', onControllerChange);
    }
  }

  return {
    getState: () => state,
    getView: () => view,
    getOpenShowId: () => openShowId,
    setView: (nextView) => {
      view = nextView;
      render();
    },
    render,
    openDetail,
    closeDetail,
    refreshAll,
    handleSearchInput,
    destroy,
  };
}

export const createController = initApp;

if (typeof document !== 'undefined' && document.getElementById('v')) {
  initApp();
}
