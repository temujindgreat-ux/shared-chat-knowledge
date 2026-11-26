'use strict';
// "Rough estimate textbox draft": a per-agreement working draft plus a shared wording library,
// autosaved to the private PAJOE backend (api/drafts/*). Holds only a title and wording — never
// client intake data. Browser storage keeps opaque draft IDs only. Loaded as a classic script;
// exposes window.PajoeRoughDrafts. Nothing here touches the agreement until "Use in repair scope".
(function (root) {
  const DEBOUNCE_MS = 900;
  const MAX_TITLE = 120;
  const MAX_BODY = 3000;
  const STORAGE_KEY = 'pajoe-fa-rough-draft-ids';

  function createController(opts) {
    const request = opts.request; // (name, body, {keepalive}) => Promise<{ok, status, data}>
    const agreements = opts.agreements;
    const newId = opts.newId;
    const storage = opts.storage || null;
    const onChange = opts.onChange || (() => {});
    const timers = opts.timers || {set: (fn, ms) => setTimeout(fn, ms), clear: id => clearTimeout(id)};
    const now = opts.now || (() => new Date());
    const working = {};
    let library = {items: [], status: 'idle'};
    for (const a of agreements) working[a] = blank(a);

    function blank(agreement) {
      return {agreement, id: null, version: null, title: '', body: '', dirty: false, inflight: false, status: 'idle',
        savedAt: null, error: '', conflict: null, gen: 0, rev: 0, timer: null, fromTemplate: null, restoring: false, promise: null, deleting: false};
    }
    function readIds() {
      try { const v = JSON.parse((storage && storage.getItem(STORAGE_KEY)) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
    }
    function rememberId(agreement, id) {
      if (!storage) return;
      const ids = readIds();
      if (id) ids[agreement] = id; else delete ids[agreement];
      try { storage.setItem(STORAGE_KEY, JSON.stringify(ids)); } catch { /* storage unavailable: backend picker still recovers */ }
    }
    function emit(agreement) { onChange(agreement); }
    // Replaces the working draft of one agreement; bumps the generation so any in-flight
    // response for the previous draft is ignored instead of being written onto the new one.
    function reset(agreement, values) {
      const w = working[agreement];
      if (w.timer !== null) timers.clear(w.timer);
      const gen = w.gen + 1;
      working[agreement] = Object.assign(blank(agreement), values || {}, {gen, rev: w.rev + 1});
      rememberId(agreement, working[agreement].id);
      emit(agreement);
      return working[agreement];
    }
    function clean(text, max) { return String(text == null ? '' : text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max); }

    function edit(agreement, patch) {
      const w = working[agreement];
      if ('title' in patch) w.title = clean(patch.title, MAX_TITLE);
      if ('body' in patch) w.body = clean(patch.body, MAX_BODY);
      w.rev += 1; // any late restore/load read must not overwrite this newer text
      w.dirty = true;
      if (w.status !== 'conflict' && w.status !== 'missing') w.status = 'pending';
      schedule(agreement);
      emit(agreement);
    }
    function schedule(agreement) {
      const w = working[agreement];
      if (w.timer !== null) timers.clear(w.timer);
      w.timer = timers.set(() => { w.timer = null; save(agreement); }, DEBOUNCE_MS);
    }
    // Saves now (blur, navigation, tab switch, page hide). Conflicts and deleted drafts wait
    // for an explicit choice; nothing is created for an untouched empty draft.
    // Returns once this draft's text is saved, or has settled in error/conflict/missing. A save
    // requested while another is in flight waits for it and then saves the latest text.
    function save(agreement, options) {
      const w = working[agreement];
      if (w.timer !== null) { timers.clear(w.timer); w.timer = null; }
      if (w.inflight && w.promise) return w.promise.then(() => (working[agreement] === w ? save(agreement, options) : undefined));
      const run = saveOnce(agreement, options);
      w.promise = run;
      return run;
    }
    async function saveOnce(agreement, options) {
      const w = working[agreement];
      if (!w.dirty || w.deleting || w.status === 'conflict' || w.status === 'missing') return;
      if (!w.id && !w.title.trim() && !w.body.trim()) { w.dirty = false; w.status = 'idle'; emit(agreement); return; }
      const gen = w.gen;
      // Create until the server has confirmed a version (a lost create response is reconciled below).
      const creating = w.version === null;
      if (!w.id) { w.id = newId(); rememberId(agreement, w.id); }
      const sent = {title: w.title, body: w.body};
      w.inflight = true; w.dirty = false; w.status = 'saving'; w.error = '';
      emit(agreement);
      let res;
      try {
        res = creating
          ? await request('create', {id: w.id, kind: 'working', agreement, title: sent.title, body: sent.body}, options)
          : await request('update', {id: w.id, version: w.version, title: sent.title, body: sent.body}, options);
      } catch {
        res = {ok: false, status: 0, data: {}};
      }
      const cur = working[agreement];
      if (cur.gen !== gen) return; // draft replaced or deleted meanwhile: ignore the stale response
      cur.inflight = false;
      const changed = cur.title !== sent.title || cur.body !== sent.body;
      if (res.ok && res.data && res.data.item) {
        cur.version = res.data.item.version;
        cur.savedAt = now();
        cur.status = changed ? 'pending' : 'saved';
        cur.dirty = changed;
      } else if (res.status === 409 && res.data && res.data.current) {
        cur.dirty = true; cur.status = 'conflict'; cur.conflict = res.data.current;
      } else if (res.status === 409 && creating) {
        // The create reached the server but its response was lost: adopt it only if identical.
        const got = await safe(() => request('get', {id: cur.id}));
        if (working[agreement].gen !== gen) return;
        if (got.ok && got.data.item && got.data.item.title === sent.title && got.data.item.body === sent.body) {
          cur.version = got.data.item.version; cur.savedAt = now(); cur.status = changed ? 'pending' : 'saved'; cur.dirty = changed;
        } else if (got.ok && got.data.item) {
          cur.dirty = true; cur.status = 'conflict'; cur.conflict = got.data.item;
        } else { cur.dirty = true; cur.status = 'error'; cur.error = 'Not saved. Your text is kept here — try again.'; }
      } else if (res.status === 404) {
        cur.dirty = true; cur.status = 'missing'; cur.error = 'This draft was deleted on another device. Your text is kept here; save it as a new draft to keep it.';
      } else {
        cur.dirty = true; cur.status = 'error';
        cur.error = res.status === 400 ? 'Not saved: the title or text is not accepted.' : 'Not saved. Your text is kept here — try again.';
      }
      emit(agreement);
      if (cur.dirty && cur.status === 'pending') await saveOnce(agreement, options);
    }
    // Settles every pending/in-flight save of one agreement and reports whether its text is safe.
    async function drain(agreement) {
      const w = working[agreement];
      await save(agreement);
      while (working[agreement] === w && w.inflight && w.promise) await w.promise;
      const cur = working[agreement];
      const ok = !cur.dirty && (cur.status === 'saved' || cur.status === 'idle');
      return {ok, status: cur.status, error: ok ? '' : (cur.error || R_STATUS[cur.status] || 'Not saved.')};
    }
    async function safe(fn) { try { return await fn(); } catch { return {ok: false, status: 0, data: {}}; } }

    // Conflict choices: keep this device's text over the newer saved one, or take the saved one.
    function keepMine(agreement) {
      const w = working[agreement];
      if (w.status !== 'conflict' || !w.conflict) return;
      w.version = w.conflict.version; w.conflict = null; w.status = 'pending'; w.dirty = true;
      return save(agreement);
    }
    function useSaved(agreement) {
      const w = working[agreement];
      if (w.status !== 'conflict' || !w.conflict) return;
      const c = w.conflict;
      reset(agreement, {id: c.id, version: c.version, title: c.title, body: c.body, status: 'saved', savedAt: now()});
    }
    // After a remote delete: keep the typed text as a brand-new draft (explicit user action).
    function saveAsNew(agreement) {
      const w = working[agreement];
      const keep = {title: w.title, body: w.body};
      reset(agreement, {...keep, dirty: true, status: 'pending'});
      return save(agreement);
    }
    function retry(agreement) {
      const w = working[agreement];
      if (w.status !== 'error') return;
      w.status = 'pending'; w.dirty = true;
      return save(agreement);
    }
    function newDraft(agreement) { return reset(agreement); }

    async function refreshLibrary() {
      library.status = 'loading';
      emit(null);
      const res = await safe(() => request('list', {}));
      library = res.ok && Array.isArray(res.data.items) ? {items: res.data.items, status: 'ready'} : {items: library.items, status: 'error'};
      emit(null);
      return library;
    }
    function choices(agreement) {
      return library.items.filter(i => i.kind === 'template' || i.agreement === agreement);
    }
    // Loading a working draft resumes it; loading a template copies its wording into a new,
    // independent working draft (the shared template is never changed by later typing).
    async function load(agreement, id) {
      const {gen, rev} = working[agreement];
      const res = await safe(() => request('get', {id}));
      if (working[agreement].gen !== gen) return {ok: false, error: 'stale'};
      if (working[agreement].rev !== rev) return {ok: false, error: 'You kept typing, so nothing was loaded. Your text is kept.'};
      if (!res.ok || !res.data.item) {
        if (res.status === 404) await refreshLibrary();
        return {ok: false, error: res.status === 404 ? 'That saved entry no longer exists.' : 'Could not load it. Try again.'};
      }
      const item = res.data.item;
      if (item.kind === 'working') {
        if (item.agreement !== agreement) return {ok: false, error: 'That draft belongs to another agreement.'};
        reset(agreement, {id: item.id, version: item.version, title: item.title, body: item.body, status: 'saved', savedAt: now()});
      } else {
        reset(agreement, {title: item.title, body: item.body, dirty: true, status: 'pending', fromTemplate: {id: item.id, title: item.title}});
        await save(agreement);
      }
      return {ok: true, item};
    }
    // Restores each agreement's remembered working draft after a refresh (IDs only in storage).
    async function restore() {
      const ids = readIds();
      await Promise.all(agreements.map(async agreement => {
        const id = ids[agreement];
        if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return;
        const w = working[agreement];
        if (w.id || w.body || w.title) return;
        w.restoring = true; emit(agreement);
        const gen = w.gen;
        const rev = w.rev;
        const res = await safe(() => request('get', {id}));
        if (working[agreement].gen !== gen) return;
        const cur = working[agreement];
        cur.restoring = false;
        if (res.ok && res.data.item && res.data.item.kind === 'working' && res.data.item.agreement === agreement) {
          const item = res.data.item;
          if (cur.rev !== rev || cur.id) {
            // Typed while restoring: keep the newer text and save it onto the remembered draft.
            if (!cur.id && cur.version === null && !cur.inflight) { cur.id = item.id; cur.version = item.version; rememberId(agreement, item.id); }
            emit(agreement);
            if (cur.dirty) save(agreement);
            return;
          }
          reset(agreement, {id: item.id, version: item.version, title: item.title, body: item.body, status: 'saved', savedAt: now()});
        } else {
          if (res.status === 404) rememberId(agreement, null);
          emit(agreement);
        }
      }));
    }
    async function saveAsTemplate(agreement, title) {
      const name = clean(title, MAX_TITLE).trim();
      if (!name) return {ok: false, error: 'Enter a template name.'};
      const res = await safe(() => request('create', {id: newId(), kind: 'template', title: name, body: working[agreement].body}));
      await refreshLibrary();
      return res.ok ? {ok: true, item: res.data.item} : {ok: false, error: 'Template not saved. Try again.'};
    }
    // Explicit: replaces a shared template's wording for every device, only if it is still the
    // version the user selected; a newer edit elsewhere is a conflict that needs review.
    async function updateTemplate(item, body) {
      if (!item || item.kind !== 'template') return {ok: false, error: 'Choose a template to update.'};
      const text = clean(body, MAX_BODY);
      const res = await safe(() => request('update', {id: item.id, version: item.version, title: item.title, body: text}));
      await refreshLibrary();
      if (res.ok) return {ok: true, item: res.data.item};
      if (res.status === 409) return {ok: false, conflict: true, error: 'That template was changed on another device. Load it to review the newer wording, then try again.'};
      return {ok: false, error: res.status === 404 ? 'That template no longer exists.' : 'Template not updated. Try again.'};
    }
    async function rename(item, title) {
      const name = clean(title, MAX_TITLE).trim();
      if (!name) return {ok: false, error: 'Enter a name.'};
      for (const a of agreements) if (working[a].id === item.id) {
        edit(a, {title: name});
        const r = await drain(a);
        await refreshLibrary();
        return r.ok ? {ok: true} : {ok: false, error: r.error};
      }
      const got = await safe(() => request('get', {id: item.id}));
      if (!got.ok || !got.data.item) { await refreshLibrary(); return {ok: false, error: 'That saved entry no longer exists.'}; }
      if (got.data.item.version !== item.version) { await refreshLibrary(); return {ok: false, error: 'It changed on another device. Review it and try again.'}; }
      const res = await safe(() => request('update', {id: item.id, version: item.version, title: name, body: got.data.item.body}));
      await refreshLibrary();
      return res.ok ? {ok: true} : {ok: false, error: res.status === 409 ? 'It changed on another device. Try again.' : 'Not renamed. Try again.'};
    }
    // Deletes a saved entry. An open working draft keeps its text until the server confirms the
    // delete; its autosave is paused meanwhile so a late save cannot bring the entry back.
    async function remove(item) {
      const holders = agreements.filter(a => working[a].id === item.id);
      for (const a of holders) {
        const w = working[a];
        w.deleting = true;
        if (w.timer !== null) { timers.clear(w.timer); w.timer = null; }
        while (working[a] === w && w.inflight && w.promise) await w.promise;
      }
      const release = () => { for (const a of holders) { const w = working[a]; if (w.id === item.id) { w.deleting = false; emit(a); if (w.dirty && w.status === 'pending') schedule(a); } } };
      const got = await safe(() => request('get', {id: item.id}));
      if (!got.ok || !got.data.item) {
        if (got.status !== 404) { release(); await refreshLibrary(); return {ok: false, error: 'Not deleted. Your text is kept — try again.'}; }
      } else {
        const res = await safe(() => request('delete', {id: item.id, version: got.data.item.version}));
        if (!res.ok && res.status !== 404) { release(); await refreshLibrary(); return {ok: false, error: res.status === 409 ? 'It changed on another device. Review it and try again.' : 'Not deleted. Your text is kept — try again.'}; }
      }
      for (const a of holders) if (working[a].id === item.id) reset(a);
      await refreshLibrary();
      return {ok: true};
    }
    async function flushAll(options) {
      if (options && options.keepalive) { agreements.forEach(a => save(a, options)); return true; }
      const results = await Promise.all(agreements.map(a => drain(a)));
      return results.every(r => r.ok);
    }

    return {working: a => working[a], library: () => library, choices, edit, save, drain, flushAll, keepMine, useSaved, saveAsNew, retry,
      newDraft, refreshLibrary, load, restore, saveAsTemplate, updateTemplate, rename, remove};
  }

  const R_STATUS = {conflict: 'Changed on another device.', missing: 'Deleted on another device.', error: 'Not saved.', pending: 'Not saved yet.', saving: 'Still saving.'};
  function statusText(w) {
    const time = w.savedAt ? w.savedAt.toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York'}) : '';
    if (w.restoring) return 'Restoring your saved draft…';
    if (w.status === 'saving') return 'Saving…';
    if (w.status === 'saved') return 'Saved on PAJOE' + (time ? ' at ' + time : '') + '.';
    if (w.status === 'pending') return 'Unsaved changes — saving shortly…';
    if (w.status === 'conflict') return 'This draft was changed on another device. Choose which text to keep.';
    if (w.status === 'missing' || w.status === 'error') return w.error;
    return 'Autosaves on PAJOE as you type.';
  }
  // Replacement rule for "Use in repair scope": ask before replacing different, non-empty text.
  function needsReplaceConfirm(currentRepair, incoming) {
    const cur = String(currentRepair || '').trim();
    return Boolean(cur) && cur !== String(incoming || '').trim();
  }

  root.PajoeRoughDrafts = {createController, statusText, needsReplaceConfirm, DEBOUNCE_MS, MAX_TITLE, MAX_BODY, STORAGE_KEY};
})(typeof window !== 'undefined' ? window : globalThis);

