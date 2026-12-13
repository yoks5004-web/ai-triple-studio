/* =========================================================
   AI 트리플 스튜디오 - 순수 JavaScript (API·서버 없음)
   모든 데이터는 이 브라우저의 localStorage 에만 저장됩니다.
   ========================================================= */
(function () {
  'use strict';

  // ---------- 설정 ----------
  var AIS = {
    claude:  { name: 'Claude',  url: 'https://claude.ai/new',        prefill: 'https://claude.ai/new?q=' },
    chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/',         prefill: 'https://chatgpt.com/?q=' },
    gemini:  { name: 'Gemini',  url: 'https://gemini.google.com/app', prefill: null }
  };
  var AI_KEYS = ['claude', 'chatgpt', 'gemini'];
  var PREFILL_MAX = 1500; // 주소창에 넣기엔 너무 긴 질문은 복사만
  var MAX_IMPORT_BYTES = 10 * 1024 * 1024; // 백업 파일 최대 크기

  var KEY_DRAFT = 'ats.draft.v1';
  var KEY_SAVED = 'ats.saved.v1';
  var KEY_PREFS = 'ats.prefs.v1';
  var KEY_UNDO = 'ats.undo.v1'; // 템플릿 적용 직전의 작성 내용 (되돌리기용)
  var KEY_RECOVER = 'ats.recover.v1'; // 다른 탭과 겹쳐 사라질 뻔한 작성 내용 보관 (복구함)
  var RECOVER_MAX = 10;
  // 탭마다 고유 번호 (여러 탭을 열었을 때 누가 저장했는지 구분)
  var TAB_ID = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  // ---------- 콘텐츠 채널 (설정은 이 브라우저의 ats.channels.v1 에 저장) ----------
  //  · js/channels.js 의 기본 채널 6개는 처음 한 번만 등록 (사용자가 지우거나 고친 채널은 되살리지 않음)
  //  · 새 채널은 화면에서 추가 → 코드 수정·재배포 필요 없음, 개수 제한 없음
  var CHX = window.ATS_CH;
  var TASK_IDS = CHX.TASK_IDS;
  var KEY_CHANNELS = 'ats.channels.v1';
  var KEY_CHANNELS_BAD = 'ats.channels.corrupt.v1'; // 읽을 수 없게 된 채널 설정의 원본 보관
  var KEY_CHFORM = 'ats.chform.v1'; // (sessionStorage) 작성 중인 채널 설정 화면 내용
  var SAFE_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
  var PALETTE = ['#16a34a', '#2563eb', '#ca8a04', '#ea580c', '#9333ea', '#db2777', '#0891b2', '#dc2626', '#4f46e5', '#475569'];
  var CH_TEXT = ['name', 'desc', 'emoji', 'age', 'gender', 'field', 'purpose', 'format', 'formatOther', 'length', 'tone', 'structure',
    'subtitle', 'shooting', 'media', 'mustInclude', 'forbidden', 'lastLine', 'warning', 'descRule', 'hashtagRule', 'custom', 'topicLabel', 'highlights'];
  var CH_MAX = { name: 60, emoji: 8, topicLabel: 20, lastLine: 200, formatOther: 40, age: 100, field: 200, length: 200 };

  function clip(v, n) { v = typeof v === 'string' ? v.replace(/\r\n/g, '\n') : ''; return v.length > n ? v.slice(0, n) : v; }
  function newChId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  // 채널 한 개를 안전한 모양으로 (모르는 값·너무 긴 값 정리)
  function normChannel(c) {
    if (!c || typeof c !== 'object' || !SAFE_ID.test(String(c.id || ''))) return null;
    var n = { id: String(c.id) };
    CH_TEXT.forEach(function (k) { n[k] = clip(c[k], CH_MAX[k] || 3000); });
    n.name = n.name.trim() || '이름 없는 채널';
    if (!CHX.FORMATS[n.format]) n.format = '';
    if (!CHX.GENDERS[n.gender]) n.gender = '';
    if (!CHX.MEDIA[n.media]) n.media = '';
    n.color = /^#[0-9a-fA-F]{6}$/.test(c.color || '') ? c.color.toLowerCase() : PALETTE[8];
    n.verify = c.verify === true;
    n.archived = c.archived === true;
    n.builtin = CHX.defaultById(c.builtin) ? c.builtin : '';
    n.createdAt = toTime(c.createdAt) || Date.now();
    n.updatedAt = toTime(c.updatedAt) || n.createdAt;
    n.tasks = {};
    TASK_IDS.forEach(function (id) {
      var t = c.tasks && c.tasks[id] && typeof c.tasks[id] === 'object' ? c.tasks[id] : {};
      n.tasks[id] = { title: clip(t.title, 60), sub: clip(t.sub, 80), label: clip(t.label, 20), icon: clip(t.icon, 8), note: clip(t.note, 3000) };
    });
    return n;
  }
  // 설정 내용 비교용 (날짜·보관 상태·순서 제외)
  function chSig(c) {
    var o = {};
    CH_TEXT.forEach(function (k) { o[k] = (c[k] || '').trim(); });
    o.color = c.color; o.verify = !!c.verify;
    o.tasks = {};
    TASK_IDS.forEach(function (id) { var t = c.tasks[id] || {}; o.tasks[id] = [t.title || '', t.sub || '', t.label || '', t.icon || '', (t.note || '').trim()]; });
    return JSON.stringify(o);
  }
  function normStore(d) {
    var st = { v: 1, _rev: 0, list: [], removed: {}, seeded: [] };
    if (!d || typeof d !== 'object' || !Array.isArray(d.list)) return null;
    st._rev = typeof d._rev === 'number' && isFinite(d._rev) ? d._rev : 0;
    var seen = {};
    d.list.forEach(function (c) { var n = normChannel(c); if (n && !seen[n.id]) { seen[n.id] = true; st.list.push(n); } });
    if (d.removed && typeof d.removed === 'object') {
      Object.keys(d.removed).forEach(function (id) {
        var r = d.removed[id];
        if (SAFE_ID.test(id) && r && typeof r === 'object' && !seen[id]) st.removed[id] = { name: clip(r.name, 60), emoji: clip(r.emoji, 8), at: toTime(r.at) };
      });
    }
    st.seeded = Array.isArray(d.seeded) ? d.seeded.filter(function (x) { return typeof x === 'string'; }) : [];
    return st;
  }
  function seedStore() {
    var now = Date.now();
    var list = CHX.defaults().map(function (c) { c.builtin = c.id; c.createdAt = now; c.updatedAt = now; return normChannel(c); });
    return { v: 1, _rev: 1, list: list, removed: {}, seeded: list.map(function (c) { return c.id; }) };
  }
  // 저장소에서 채널 설정 읽기. 처음이면 기본 채널 등록 (한 번만)
  var chBroken = false;
  function readChannelStore(init) {
    var raw = null;
    try { raw = localStorage.getItem(KEY_CHANNELS); } catch (e) { raw = null; }
    if (raw === null) {
      if (!init) return null;
      var seeded = seedStore();
      saveJSON(KEY_CHANNELS, seeded);
      return seeded;
    }
    var parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
    var st = normStore(parsed);
    if (st) return st;
    if (!init) return null;
    // 읽을 수 없는 설정: 원본을 따로 보관한 뒤 기본값으로 다시 시작
    try { if (localStorage.getItem(KEY_CHANNELS_BAD) === null) localStorage.setItem(KEY_CHANNELS_BAD, raw); } catch (e) { /* 무시 */ }
    chBroken = true;
    var fresh = seedStore();
    saveJSON(KEY_CHANNELS, fresh);
    return fresh;
  }
  var chStore = readChannelStore(true);

  function findCh(id) {
    for (var i = 0; i < chStore.list.length; i++) if (chStore.list[i].id === id) return chStore.list[i];
    return null;
  }
  function activeChannels() { return chStore.list.filter(function (c) { return !c.archived; }); }
  function archivedChannels() { return chStore.list.filter(function (c) { return c.archived; }); }

  // 채널 설정 바꾸기: 매번 저장소에서 새로 읽은 뒤 바꿔서 기록 → 다른 탭이 바꾼 내용을 덮어쓰지 않음
  // fn(store) 가 false 를 돌려주면 취소. 저장에 실패하면 아무것도 바뀌지 않음
  function mutateChannels(fn) {
    var fresh = readChannelStore(false) || chStore;
    var next = JSON.parse(JSON.stringify(fresh));
    if (fn(next) === false) return false;
    next._rev = (fresh._rev || 0) + 1;
    next._tab = TAB_ID;
    next._at = Date.now();
    if (!saveJSON(KEY_CHANNELS, next)) { chStore = fresh; return false; }
    chStore = normStore(next);
    return true;
  }

  // 기록에 남은 채널 정보 (삭제된 채널도 이름을 보여 줌)
  function channelInfo(id, item) {
    if (!id) return null;
    var c = findCh(id);
    if (c) return { id: id, name: c.name, emoji: c.emoji, color: c.color, state: c.archived ? 'archived' : 'active', ch: c };
    var name = item && typeof item.channelName === 'string' && item.channelName.trim() ? item.channelName.trim() : '';
    var emoji = item && typeof item.channelEmoji === 'string' ? item.channelEmoji : '';
    var r = chStore.removed[id];
    var d = CHX.defaultById(id);
    if (!name && r) { name = r.name; emoji = emoji || r.emoji; }
    if (!name && d) { name = d.name; emoji = emoji || d.emoji; }
    if (!name) return null;
    return { id: id, name: name, emoji: emoji || (d ? d.emoji : ''), color: d ? d.color : '', state: 'deleted', ch: null };
  }
  function taskTitle(id, taskId) {
    var c = findCh(id) || CHX.defaultById(id);
    var base = CHX.TASK_BASE[taskId];
    if (!base) return '';
    var t = c && c.tasks && c.tasks[taskId];
    return (t && (t.title || '').trim()) || base.title;
  }
  function paint(el, id) {
    var info = channelInfo(id);
    if (info && info.color) el.style.setProperty('--c', info.color);
    else el.style.removeProperty('--c');
  }

  // ---------- 상태 ----------
  var state = normalizeDraft(loadJSON(KEY_DRAFT, null));
  var prefs = normalizePrefs(loadJSON(KEY_PREFS, null));
  var saved = readSaved();
  // 작성 중 내용의 버전 (다른 탭이 그사이 저장했는지 확인용)
  var baseRev = draftRev(loadJSON(KEY_DRAFT, null));
  var dirty = false; // 이 탭에서 고쳤지만 아직 저장소에 쓰지 않은 내용이 있는지

  function readSaved() {
    var list = loadJSON(KEY_SAVED, []);
    if (!Array.isArray(list)) list = [];
    return list.filter(function (s) { return s && typeof s === 'object' && s.id; });
  }
  // 저장함을 바꾸기 직전에는 항상 저장소에서 새로 읽음 → 다른 탭이 저장한 기록을 지우지 않음
  function refreshSaved() { saved = readSaved(); return saved; }
  function draftRev(d) { return d && typeof d._rev === 'number' && isFinite(d._rev) ? d._rev : 0; }

  function newDraft() {
    return { id: null, question: '', answers: { claude: '', chatgpt: '', gemini: '' }, best: null, memo: '', channel: null, task: null };
  }

  function str(v) { return typeof v === 'string' ? v : ''; }

  function normalizeDraft(d) {
    var n = newDraft();
    if (!d || typeof d !== 'object') return n;
    n.id = d.id ? String(d.id) : null;
    n.question = str(d.question);
    n.memo = str(d.memo);
    AI_KEYS.forEach(function (k) { n.answers[k] = str(d.answers && d.answers[k]); });
    n.best = AIS[d.best] ? d.best : null;
    // 2.0: 어떤 채널·작업에서 시작했는지 (없으면 빠른 질문)
    n.channel = typeof d.channel === 'string' && SAFE_ID.test(d.channel) ? d.channel : null;
    n.task = n.channel && TASK_IDS.indexOf(d.task) >= 0 ? d.task : null;
    return n;
  }

  function normalizePrefs(p) {
    var n = { theme: 'auto', prefill: false, enabled: { claude: true, chatgpt: true, gemini: true }, view: 'stack', single: 'claude' };
    if (!p || typeof p !== 'object') return n;
    if (['auto', 'light', 'dark'].indexOf(p.theme) >= 0) n.theme = p.theme;
    n.prefill = p.prefill === true;
    if (p.enabled && typeof p.enabled === 'object') {
      AI_KEYS.forEach(function (k) { n.enabled[k] = p.enabled[k] !== false; });
      if (!AI_KEYS.some(function (k) { return n.enabled[k]; })) n.enabled = { claude: true, chatgpt: true, gemini: true };
    }
    if (p.view === 'single') n.view = 'single';
    if (AIS[p.single]) n.single = p.single;
    return n;
  }

  function isEnabled(k) { return prefs.enabled[k] !== false; }
  function enabledKeys() { return AI_KEYS.filter(isEnabled); }

  function toTime(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? n : 0;
  }

  // ---------- 유틸 ----------
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function loadJSON(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) { return fallback; }
  }
  var lastWarn = 0;
  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      if (Date.now() - lastWarn > 5000) {
        lastWarn = Date.now();
        toast('⚠️ 저장 공간이 부족하거나 저장이 차단되었습니다. 백업 후 오래된 기록을 지워 주세요.');
      }
      return false;
    }
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }

  function countText(s) { return (s || '').length.toLocaleString('ko-KR') + '자'; }

  function formatDate(ts) {
    var d = new Date(ts);
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  var draftTimer = null;
  // 사용자가 고칠 때마다 호출 (0.3초 모아서 저장)
  function saveDraft() {
    dirty = true;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () { writeDraft(); }, 300);
  }

  function draftSig(d) {
    return JSON.stringify([d.question || '', d.answers && d.answers.claude || '', d.answers && d.answers.chatgpt || '', d.answers && d.answers.gemini || '', d.memo || '']);
  }

  // 작성 중 내용을 저장소에 기록
  //  · 이 탭에서 고친 게 없으면 쓰지 않음 (다른 탭의 최신 내용을 덮어쓰지 않기 위해)
  //  · 그사이 다른 탭이 저장했다면, 그 내용을 복구함에 보관한 뒤 기록
  function writeDraft(force) {
    clearTimeout(draftTimer);
    if (!dirty && !force) return true;
    var stored = loadJSON(KEY_DRAFT, null);
    var storedRev = draftRev(stored);
    if (stored && storedRev !== baseRev) {
      var other = normalizeDraft(stored);
      if (hasContent(other) && draftSig(other) !== draftSig(state)) addRecovery(other, 'other-tab');
    }
    var rec = Object.assign({}, state, { _rev: Math.max(storedRev, baseRev) + 1, _tab: TAB_ID, _at: Date.now() });
    if (saveJSON(KEY_DRAFT, rec)) {
      baseRev = rec._rev;
      dirty = false;
      hideSyncBar();
      return true;
    }
    return false;
  }
  // 앱이 직접 작성 내용을 통째로 바꿀 때 (템플릿, 불러오기, 새로 시작 등)
  function commitDraft() { dirty = true; return writeDraft(true); }

  // ---------- 복구함 ----------
  function readRecovery() {
    var list = loadJSON(KEY_RECOVER, []);
    return Array.isArray(list) ? list.filter(function (r) { return r && r.draft && typeof r.draft === 'object'; }) : [];
  }
  function addRecovery(draft, reason) {
    var d = normalizeDraft(draft);
    if (!hasContent(d)) return;
    var list = readRecovery();
    var sig = draftSig(d);
    if (list.some(function (r) { return draftSig(normalizeDraft(r.draft)) === sig; })) return; // 같은 내용은 한 번만
    list.unshift({ id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), reason: reason, draft: d });
    saveJSON(KEY_RECOVER, list.slice(0, RECOVER_MAX));
    if (typeof renderRecovery === 'function') renderRecovery();
  }
  function savePrefs() { saveJSON(KEY_PREFS, prefs); }

  // ---------- 클립보드 ----------
  // 브라우저별 차이
  //  · 크롬 / 삼성 인터넷(https): Clipboard API 사용 가능 (처음 한 번 '허용' 필요)
  //  · 네이버·카카오톡 등 앱 내장 브라우저(WebView): 보안상 클립보드 읽기 권한을 줄 수 없어
  //    readText()가 거부되거나, 빈 값을 주거나, 아예 응답하지 않는다.
  //    → 자동 붙여넣기를 시도하지 않고 바로 입력칸에 커서를 두고 '길게 눌러 붙여넣기'를 안내한다.
  var UA = navigator.userAgent || '';
  var IN_APP = /NAVER\(inapp|KAKAOTALK|DaumApps|Line\/|Instagram|FBAN|FBAV|; wv\)/i.test(UA);
  var CLIP_TIMEOUT = 1500;   // 응답이 없으면 이 시간 뒤 안내로 전환
  var clipReadBlocked = false; // 한 번 막히면 이 화면에서는 기다리지 않고 바로 안내

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('timeout')); }, ms);
      Promise.resolve(promise).then(
        function (v) { clearTimeout(t); resolve(v); },
        function (e) { clearTimeout(t); reject(e); }
      );
    });
  }

  // 복사: ① 클릭 직후 동기 방식(execCommand) → 앱 내장 브라우저 포함 가장 넓게 동작
  //       ② 안 되면 Clipboard API (응답 없으면 시간 제한)
  function copyText(text) {
    if (!text) { toast('복사할 내용이 없습니다.'); return Promise.resolve(false); }
    if (legacyCopy(text)) return Promise.resolve(true);
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      var p;
      try { p = navigator.clipboard.writeText(text); } catch (e) { p = Promise.reject(e); }
      return withTimeout(p, CLIP_TIMEOUT).then(function () { return true; }, function () { return false; });
    }
    return Promise.resolve(false);
  }
  function legacyCopy(text) {
    var active = document.activeElement;
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.setAttribute('aria-hidden', 'true');
    ta.setAttribute('tabindex', '-1');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    if (active && active !== document.body && typeof active.focus === 'function') {
      try { active.focus({ preventScroll: true }); } catch (e) { /* 무시 */ }
    }
    return ok;
  }

  function canAutoRead() {
    return !clipReadBlocked && !IN_APP && window.isSecureContext &&
      !!(navigator.clipboard && typeof navigator.clipboard.readText === 'function');
  }

  // 입력칸에 커서를 두기 (내용 끝). 내용은 절대 바꾸지 않는다.
  function focusEnd(textarea) {
    try { textarea.focus({ preventScroll: true }); } catch (e) { textarea.focus(); }
    var n = textarea.value.length;
    try { textarea.setSelectionRange(n, n); } catch (e) { /* 무시 */ }
    if (textarea.scrollIntoView) {
      try { textarea.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { textarea.scrollIntoView(); }
    }
  }

  // 일부 WebView는 앱이 허용하면 execCommand('paste')가 동작한다 (클릭 안에서 동기 실행)
  function tryExecPaste(textarea) {
    var ok = false;
    try {
      textarea.focus();
      textarea.select();
      ok = document.execCommand('paste') === true;
    } catch (e) { ok = false; }
    if (ok) textarea.dispatchEvent(new Event('input', { bubbles: true }));
    return ok;
  }

  var GUIDE_MSG = {
    inapp: '이 앱 안의 브라우저(네이버 앱 등)는 보안상 자동 붙여넣기를 막아요. 입력칸을 <b>길게 눌러</b> ‘<b>붙여넣기</b>’를 누르세요.',
    denied: '클립보드 권한이 꺼져 있어요. 입력칸을 <b>길게 눌러</b> ‘<b>붙여넣기</b>’를 누르세요. (주소창 🔒 → 권한에서 클립보드를 허용하면 버튼도 동작합니다)',
    empty: '클립보드에서 가져온 내용이 없어요. 복사한 내용이 있다면 입력칸을 <b>길게 눌러</b> ‘<b>붙여넣기</b>’를 누르세요.',
    unsupported: '이 브라우저에서는 자동 붙여넣기가 안 돼요. 입력칸을 <b>길게 눌러</b> ‘<b>붙여넣기</b>’를 누르세요.'
  };

  function guideFor(textarea) {
    var g = textarea.nextElementSibling;
    if (g && g.classList.contains('paste-guide')) return g;
    g = document.createElement('div');
    g.className = 'paste-guide hidden';
    g.setAttribute('role', 'status');
    g.setAttribute('aria-live', 'polite');
    var msg = document.createElement('p');
    msg.className = 'pg-msg';
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'pg-close';
    close.textContent = '확인';
    close.addEventListener('click', function () { hideGuide(textarea); });
    g.appendChild(msg);
    g.appendChild(close);
    textarea.parentNode.insertBefore(g, textarea.nextSibling);
    // 사용자가 직접 붙여넣거나 입력하면 안내를 닫는다
    textarea.addEventListener('input', function () { hideGuide(textarea); });
    return g;
  }
  function showGuide(textarea, reason) {
    var g = guideFor(textarea);
    // 메시지는 고정 문구만 사용 (사용자 내용 없음)
    $('.pg-msg', g).innerHTML = '📋 ' + (GUIDE_MSG[reason] || GUIDE_MSG.unsupported);
    g.classList.remove('hidden');
    toast('입력칸을 길게 눌러 ‘붙여넣기’를 선택하세요.');
  }
  function hideGuide(textarea) {
    var g = textarea.nextElementSibling;
    if (g && g.classList.contains('paste-guide')) g.classList.add('hidden');
  }

  function pasteInto(textarea, onDone) {
    hideGuide(textarea);

    // 자동 읽기가 불가능한 환경: 클릭 안에서 바로 커서 이동 → 키보드가 올라오고 길게 눌러 붙여넣기 가능
    if (!canAutoRead()) {
      if (tryExecPaste(textarea)) {
        focusEnd(textarea);
        toast('붙여넣었습니다.');
        if (onDone) onDone();
        return;
      }
      focusEnd(textarea);
      showGuide(textarea, IN_APP ? 'inapp' : 'unsupported');
      return;
    }

    var p;
    try { p = navigator.clipboard.readText(); } catch (e) { p = Promise.reject(e); }
    withTimeout(p, CLIP_TIMEOUT).then(function (text) {
      if (typeof text !== 'string' || !text) {
        focusEnd(textarea);
        showGuide(textarea, 'empty');
        return;
      }
      textarea.value = text;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      focusEnd(textarea);
      toast('붙여넣었습니다.');
      if (onDone) onDone();
    }).catch(function (err) {
      var denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      clipReadBlocked = true;
      focusEnd(textarea);
      showGuide(textarea, denied ? 'denied' : 'unsupported');
    });
  }

  // ---------- 테마 ----------
  var THEME_COLORS = { light: '#4f46e5', dark: '#111827' };
  function applyTheme() {
    var root = document.documentElement;
    if (prefs.theme === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', prefs.theme);
    $$('meta[name="theme-color"]').forEach(function (m) {
      if (!m.dataset.auto) m.dataset.auto = m.getAttribute('content');
      m.setAttribute('content', prefs.theme === 'auto' ? m.dataset.auto : THEME_COLORS[prefs.theme]);
    });
  }
  $('#themeBtn').addEventListener('click', function () {
    var order = ['auto', 'light', 'dark'];
    prefs.theme = order[(order.indexOf(prefs.theme) + 1) % order.length];
    applyTheme();
    savePrefs();
    toast({ auto: '테마: 시스템 설정 따름', light: '테마: 밝게', dark: '테마: 어둡게' }[prefs.theme]);
  });

  // ---------- 탭 ----------
  var TABS = ['home', 'ask', 'compare', 'saved'];
  var currentChannel = null;

  var editTarget = null;   // 채널 설정 화면에서 고치는 채널 id (null 이면 새 채널)
  var currentTab = null;

  function histDepth() { return history.state && typeof history.state.d === 'number' ? history.state.d : 0; }
  function tabHash(name) {
    if (name === 'channel') return '#channel/' + currentChannel;
    if (name === 'manage') return '#channels';
    if (name === 'chedit') return editTarget ? '#channel-edit/' + editTarget : '#channel-new';
    return '#' + name;
  }

  // name: home | ask | compare | saved | channel | manage | chedit
  // push: true 이면 방문 기록을 남겨 휴대폰 '뒤로 가기'로 돌아올 수 있게 함
  // force: 채널 설정 화면의 저장 안 한 내용 확인을 건너뜀
  function showTab(name, push, force) {
    if (name === 'channel' && !findCh(currentChannel)) name = 'home';
    if (currentTab === 'chedit' && name !== 'chedit' && !force && chForm && chForm.dirty) {
      if (!confirm('저장하지 않은 채널 설정이 있어요.\n저장하지 않고 나갈까요?')) {
        if (location.hash !== tabHash('chedit')) history.pushState(null, '', tabHash('chedit'));
        return false;
      }
      discardChForm();
    }
    $$('.tab-panel').forEach(function (p) { p.classList.toggle('active', p.id === 'tab-' + name); });
    var navName = ['channel', 'manage', 'chedit'].indexOf(name) >= 0 ? 'home' : name;
    $$('.nav-btn').forEach(function (b) {
      var on = b.dataset.tab === navName;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    currentTab = name;
    if (name === 'home') { refreshSaved(); renderHome(); }
    if (name === 'channel') renderChannel();
    if (name === 'manage') renderManage();
    if (name === 'chedit') openChForm(editTarget);
    if (name === 'compare') renderQuestionPreview();
    if (name === 'saved') { refreshSaved(); renderSaved(); renderRecovery(); renderMoveGuide(); }
    window.scrollTo(0, 0);
    var hash = tabHash(name);
    if (location.hash !== hash) {
      // 방문 기록 깊이를 함께 남김 → '뒤로' 버튼이 앱 밖으로 나가는지 알 수 있음
      if (push) history.pushState({ d: histDepth() + 1 }, '', hash);
      else history.replaceState({ d: histDepth() }, '', hash);
    }
    return true;
  }
  $$('.nav-btn').forEach(function (b) {
    b.addEventListener('click', function () { showTab(b.dataset.tab); });
  });

  // 주소(#...)로 화면 결정: 기존 #ask #compare #saved 즐겨찾기도 그대로 동작
  function routeFromHash() {
    var h = (location.hash || '').replace('#', '');
    var m = /^channel\/([a-z0-9-]+)$/.exec(h);
    if (m && findCh(m[1])) { currentChannel = m[1]; return 'channel'; }
    if (h === 'channels') return 'manage';
    m = /^channel-edit\/([a-z0-9-]+)$/.exec(h);
    if (m && findCh(m[1])) { editTarget = m[1]; return 'chedit'; }
    if (h === 'channel-new') { editTarget = null; return 'chedit'; }
    return TABS.indexOf(h) >= 0 ? h : 'home';
  }
  window.addEventListener('popstate', function () {
    if (typeof modalOpen === 'function' && modalOpen()) closeModal(true);
    showTab(routeFromHash());
  });

  // ---------- 질문 ----------
  var qEl = $('#question');
  qEl.addEventListener('input', function () {
    state.question = qEl.value;
    $('#qCount').textContent = countText(qEl.value);
    // 질문·답변을 모두 지우면 채널 연결도 해제 (빠른 질문으로 돌아감)
    if (state.channel && !hasContent(state)) { state.channel = null; state.task = null; renderTaskLabel(); }
    saveDraft();
  });

  $$('#templates .chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      var tpl = chip.dataset.tpl;
      qEl.value = qEl.value ? tpl + qEl.value : tpl;
      qEl.dispatchEvent(new Event('input'));
      qEl.focus();
      qEl.setSelectionRange(qEl.value.length, qEl.value.length);
    });
  });

  $('#copyQ').addEventListener('click', function () {
    copyText(qEl.value.trim()).then(function (ok) {
      if (ok) toast('✅ 질문을 복사했습니다.');
      else if (qEl.value.trim()) toast('복사에 실패했습니다. 직접 선택해 복사하세요.');
    });
  });
  $('#pasteQ').addEventListener('click', function () { pasteInto(qEl); });
  $('#clearQ').addEventListener('click', function () {
    if (!qEl.value || confirm('질문을 지울까요?')) {
      qEl.value = '';
      qEl.dispatchEvent(new Event('input'));
    }
  });

  // ---------- AI 선택 / 열기 ----------
  $$('.ai-select input').forEach(function (cb) {
    cb.checked = prefs.enabled[cb.value] !== false;
    cb.addEventListener('change', function () {
      var checkedCount = $$('.ai-select input:checked').length;
      if (checkedCount === 0) { cb.checked = true; toast('최소 하나의 AI는 선택해야 합니다.'); return; }
      prefs.enabled[cb.value] = cb.checked;
      savePrefs();
      applyEnabled();
    });
  });

  function applyEnabled() {
    AI_KEYS.forEach(function (k) {
      var on = isEnabled(k);
      $$('[data-open="' + k + '"]').forEach(function (b) { b.classList.toggle('hidden', !on); });
      var card = $('.answer-card[data-ai="' + k + '"]');
      if (card) card.classList.toggle('off', !on);
      var st = $('.st-btn[data-ai="' + k + '"]');
      if (st) st.classList.toggle('hidden', !on);
    });
    if (prefs.enabled[prefs.single] === false) {
      prefs.single = AI_KEYS.filter(function (k) { return isEnabled(k); })[0];
    }
    applyView();
    updateBadge();
  }

  var prefillEl = $('#optPrefill');
  prefillEl.checked = !!prefs.prefill;
  prefillEl.addEventListener('change', function () { prefs.prefill = prefillEl.checked; savePrefs(); });

  function openAI(key) {
    var ai = AIS[key];
    var q = (state.question || '').trim();
    var url = ai.url;
    if (prefs.prefill && ai.prefill && q && q.length <= PREFILL_MAX) {
      url = ai.prefill + encodeURIComponent(q);
    }

    // ① 창을 열기 "전에" 복사: 새 창이 열리면 이 화면이 포커스를 잃어
    //    클립보드 쓰기가 거부될 수 있으므로, 즉시 끝나는 방식(execCommand)을 먼저 쓴다.
    var copied = false;
    if (q) {
      copied = legacyCopy(q);
      if (!copied && navigator.clipboard && window.isSecureContext) {
        // 대체: 비동기 API 호출을 창 열기 전에 시작
        navigator.clipboard.writeText(q).catch(function () {});
        copied = true;
      }
    }

    // ② 고친 내용이 있으면 즉시 기록 (AI 앱으로 넘어가도 내용 유지, 고친 게 없으면 쓰지 않음)
    writeDraft();

    toast(q ? (copied ? '📋 질문 복사 완료 → ' + ai.name + '에 붙여넣기 하세요' : '복사에 실패했습니다. 질문을 직접 복사하세요.')
            : ai.name + '을(를) 엽니다. 질문을 먼저 쓰면 자동 복사됩니다.');

    // ③ 클릭 이벤트 안에서 바로 창을 연다 (팝업 차단 방지)
    //    ('noopener' 옵션을 주면 반환값이 항상 null 이라 직접 opener 를 끊는다)
    var win = window.open(url, '_blank');
    if (win) { try { win.opener = null; } catch (e) { /* 무시 */ } }
    else location.href = url; // 새 창이 막혔다면 현재 창에서 이동 (내용은 이미 저장됨)
  }
  $$('[data-open]').forEach(function (b) {
    b.addEventListener('click', function () { openAI(b.dataset.open); });
  });

  $('#goCompare').addEventListener('click', function () { showTab('compare'); });

  // ---------- 답변 카드 ----------
  var answersEl = $('#answers');
  var tpl = $('#answerTpl');

  AI_KEYS.forEach(function (k) {
    var node = tpl.content.firstElementChild.cloneNode(true);
    node.dataset.ai = k;
    $('.ai-name', node).textContent = AIS[k].name + ' 답변';
    var ta = $('textarea', node);
    ta.placeholder = AIS[k].name + '의 답변을 여기에 붙여넣으세요.';
    ta.setAttribute('aria-label', AIS[k].name + ' 답변');
    ta.value = state.answers[k] || '';
    $('.counter', node).textContent = countText(ta.value);

    ta.addEventListener('input', function () {
      state.answers[k] = ta.value;
      $('.counter', node).textContent = countText(ta.value);
      updateBadge();
      saveDraft();
    });
    $('.act-paste', node).addEventListener('click', function () { pasteInto(ta); });
    $('.act-copy', node).addEventListener('click', function () {
      copyText(ta.value.trim()).then(function (ok) { if (ok) toast('✅ ' + AIS[k].name + ' 답변을 복사했습니다.'); });
    });
    $('.act-open', node).addEventListener('click', function () { openAI(k); });
    $('.act-clear', node).addEventListener('click', function () {
      if (!ta.value || confirm(AIS[k].name + ' 답변을 지울까요?')) {
        ta.value = '';
        ta.dispatchEvent(new Event('input'));
      }
    });
    $('.star', node).addEventListener('click', function () {
      state.best = state.best === k ? null : k;
      renderBest();
      saveDraft();
      if (state.best) toast('⭐ ' + AIS[k].name + ' 답변을 최고로 표시했습니다.');
    });
    answersEl.appendChild(node);
  });

  function renderBest() {
    $$('.answer-card').forEach(function (card) {
      var on = card.dataset.ai === state.best;
      card.classList.toggle('best', on);
      var star = $('.star', card);
      star.textContent = on ? '★' : '☆';
      star.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function updateBadge() {
    var n = AI_KEYS.filter(function (k) { return isEnabled(k) && (state.answers[k] || '').trim(); }).length;
    var b = $('#ansBadge');
    b.textContent = n;
    b.classList.toggle('hidden', n === 0);
  }

  function renderQuestionPreview() {
    $('#qPreview').textContent = (state.question || '').trim() || '아직 질문이 없습니다. ‘질문’ 탭에서 작성하세요.';
  }

  // 보기 방식 (전체 / 하나씩)
  function applyView() {
    $$('.seg-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.view === prefs.view); });
    answersEl.classList.toggle('view-stack', prefs.view === 'stack');
    answersEl.classList.toggle('view-single', prefs.view === 'single');
    $('#singleTabs').classList.toggle('hidden', prefs.view !== 'single');
    $$('.st-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.ai === prefs.single); });
    $$('.answer-card').forEach(function (c) { c.classList.toggle('current', c.dataset.ai === prefs.single); });
  }
  $$('.seg-btn').forEach(function (b) {
    b.addEventListener('click', function () { prefs.view = b.dataset.view; savePrefs(); applyView(); });
  });
  $$('.st-btn').forEach(function (b) {
    b.addEventListener('click', function () { prefs.single = b.dataset.ai; savePrefs(); applyView(); });
  });

  // 하나씩 보기에서 좌우 스와이프로 AI 전환
  (function enableSwipe() {
    var sx = 0, sy = 0;
    answersEl.addEventListener('touchstart', function (e) {
      sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    }, { passive: true });
    answersEl.addEventListener('touchend', function (e) {
      if (prefs.view !== 'single') return;
      var dx = e.changedTouches[0].clientX - sx;
      var dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      var list = AI_KEYS.filter(function (k) { return isEnabled(k); });
      var i = list.indexOf(prefs.single);
      i = (i + (dx < 0 ? 1 : -1) + list.length) % list.length;
      prefs.single = list[i];
      savePrefs();
      applyView();
    }, { passive: true });
  })();

  // ---------- 메모 ----------
  var memoEl = $('#memo');
  memoEl.addEventListener('input', function () {
    state.memo = memoEl.value;
    $('#memoCount').textContent = countText(memoEl.value);
    saveDraft();
  });

  // ---------- 결과 만들기 / 복사 / 저장 ----------
  // 현재 화면 상태 → 켜진 AI의 답변만 담은 결과 객체
  function currentResult() {
    var answers = { claude: '', chatgpt: '', gemini: '' };
    enabledKeys().forEach(function (k) { answers[k] = state.answers[k] || ''; });
    return {
      id: state.id,
      question: state.question,
      answers: answers,
      best: state.best && isEnabled(state.best) ? state.best : null,
      memo: state.memo,
      channel: state.channel,
      task: state.task
    };
  }

  // 저장 기록에 채널 이름을 함께 남김 → 나중에 채널을 지워도 어떤 채널 기록인지 보임
  function snapChannel(item) {
    var info = channelInfo(item.channel, item);
    if (info) { item.channelName = info.name; if (info.emoji) item.channelEmoji = info.emoji; }
    return item;
  }

  function channelLabel(item) {
    var info = channelInfo(item && item.channel, item);
    if (!info) return '';
    var t = item.task ? taskTitle(info.id, item.task) : '';
    return (info.emoji ? info.emoji + ' ' : '') + info.name + (info.state === 'deleted' ? ' (삭제된 채널)' : '') + (t ? ' · ' + t : '');
  }

  function buildResultText(item) {
    var lines = [];
    lines.push('■ AI 답변 비교 결과');
    if (item.createdAt) lines.push('일시: ' + formatDate(item.createdAt));
    if (channelLabel(item)) lines.push('채널: ' + channelLabel(item));
    lines.push('');
    lines.push('【질문】');
    lines.push((item.question || '').trim() || '(없음)');
    AI_KEYS.forEach(function (k) {
      var a = (item.answers[k] || '').trim();
      if (!a) return;
      lines.push('');
      lines.push('【' + AIS[k].name + ' 답변】' + (item.best === k && (item.answers[k] || '').trim() ? ' ⭐최고' : ''));
      lines.push(a);
    });
    if ((item.memo || '').trim()) {
      lines.push('');
      lines.push('【나의 결론】');
      lines.push(item.memo.trim());
    }
    return lines.join('\n');
  }

  function hasContent(item) {
    return !!((item.question || '').trim() || AI_KEYS.some(function (k) { return (item.answers[k] || '').trim(); }) || (item.memo || '').trim());
  }

  $('#copyResult').addEventListener('click', function () {
    var r = currentResult();
    if (!hasContent(r)) { toast('복사할 내용이 없습니다.'); return; }
    copyText(buildResultText(Object.assign({ createdAt: Date.now() }, r))).then(function (ok) {
      toast(ok ? '✅ 비교 결과 전체를 복사했습니다.' : '복사에 실패했습니다.');
    });
  });

  $('#shareResult').addEventListener('click', function () {
    var r = currentResult();
    if (!hasContent(r)) { toast('공유할 내용이 없습니다.'); return; }
    var text = buildResultText(Object.assign({ createdAt: Date.now() }, r));
    if (navigator.share) {
      navigator.share({ title: 'AI 답변 비교 결과', text: text }).catch(function () {});
    } else {
      copyText(text).then(function (ok) { if (ok) toast('공유 기능이 없어 클립보드에 복사했습니다.'); });
    }
  });

  $('#saveResult').addEventListener('click', function () {
    var r = currentResult();
    if (!hasContent(r)) { toast('저장할 내용이 없습니다.'); return; }
    var now = Date.now();
    var item = {
      id: r.id || ('s' + now.toString(36) + Math.random().toString(36).slice(2, 6)),
      createdAt: now,
      question: r.question,
      answers: r.answers,
      best: r.best,
      memo: r.memo
    };
    if (r.channel) { item.channel = r.channel; if (r.task) item.task = r.task; snapChannel(item); }
    refreshSaved();
    var before = saved.slice();
    var idx = saved.findIndex(function (s) { return s.id === item.id; });
    if (idx >= 0) {
      item.createdAt = saved[idx].createdAt;
      item.updatedAt = now;
      saved.splice(idx, 1);
    }
    saved.unshift(item);
    if (saveJSON(KEY_SAVED, saved)) {
      state.id = item.id;
      saveDraft();
      toast(idx >= 0 ? '💾 기존 기록을 업데이트했습니다.' : '💾 저장함에 저장했습니다.');
    } else {
      saved = before; // 저장 실패 → 원래 목록으로 복구
    }
  });

  $('#newSession').addEventListener('click', function () {
    if (hasContent(state) && !confirm('현재 작성 중인 내용을 비우고 새로 시작할까요?\n(저장하지 않은 내용은 사라집니다)')) return;
    state = newDraft();
    clearUndo();
    fillForm();
    commitDraft();
    showTab('ask');
    toast('새로 시작합니다.');
  });

  function fillForm() {
    qEl.value = state.question || '';
    $('#qCount').textContent = countText(qEl.value);
    memoEl.value = state.memo || '';
    $('#memoCount').textContent = countText(memoEl.value);
    $$('.answer-card').forEach(function (card) {
      var k = card.dataset.ai;
      var ta = $('textarea', card);
      ta.value = state.answers[k] || '';
      $('.counter', card).textContent = countText(ta.value);
    });
    renderBest();
    updateBadge();
    renderQuestionPreview();
    renderTaskLabel();
  }

  function renderTaskLabel() {
    var el = $('#taskLabel');
    var label = channelLabel(state);
    el.className = 'task-label' + (label ? ' ch-' + state.channel : ' hidden');
    el.textContent = label;
    paint(el, state.channel);
  }

  // ---------- 저장함 ----------
  var searchEl = $('#search');
  searchEl.addEventListener('input', renderSaved);

  function renderSaved() {
    var list = $('#savedList');
    var term = searchEl.value.trim().toLowerCase();
    var items = saved.filter(function (s) {
      if (!term) return true;
      return buildResultText(s).toLowerCase().indexOf(term) >= 0;
    });
    $('#savedCount').textContent = saved.length + '개';
    list.innerHTML = '';
    var empty = $('#emptySaved');
    empty.classList.toggle('hidden', items.length > 0);
    empty.innerHTML = saved.length && term ? '검색 결과가 없습니다.' : '저장된 기록이 없습니다.<br>비교 탭에서 ‘브라우저에 저장’을 눌러 보세요.';

    items.forEach(function (s) {
      var li = document.createElement('li');
      li.className = 'saved-item';

      var meta = document.createElement('div');
      meta.className = 'meta';
      var date = document.createElement('span');
      var t = toTime(s.updatedAt) || toTime(s.createdAt);
      date.textContent = (t ? formatDate(t) : '날짜 없음') + (toTime(s.updatedAt) ? ' (수정)' : '');
      var best = document.createElement('span');
      best.textContent = s.best && AIS[s.best] ? '⭐ ' + AIS[s.best].name : '';
      meta.appendChild(date); meta.appendChild(best);

      var title = document.createElement('div');
      title.className = 'title';
      title.textContent = (s.question || '').trim() || '(질문 없음)';
      var chl = channelLabel(s);
      if (chl) {
        var chTag = document.createElement('div');
        chTag.className = 'saved-ch ch-' + s.channel;
        chTag.textContent = chl;
        paint(chTag, s.channel);
        li.appendChild(chTag);
      }

      var tags = document.createElement('div');
      tags.className = 'tags';
      AI_KEYS.forEach(function (k) {
        var t = document.createElement('span');
        var has = !!(s.answers && (s.answers[k] || '').trim());
        t.className = 'tag ' + k + (has ? '' : ' off');
        t.textContent = AIS[k].name;
        tags.appendChild(t);
      });

      var row = document.createElement('div');
      row.className = 'row';
      row.appendChild(makeBtn('불러오기', 'btn sm primary', function () { loadItem(s); }));
      row.appendChild(makeBtn('복사', 'btn sm', function () {
        copyText(buildResultText(s)).then(function (ok) { if (ok) toast('✅ 복사했습니다.'); });
      }));
      row.appendChild(makeBtn('삭제', 'btn sm danger', function () { deleteItem(s.id); }));

      li.insertBefore(meta, li.firstChild); li.appendChild(title); li.appendChild(tags); li.appendChild(row);
      list.appendChild(li);
    });
  }

  function makeBtn(label, cls, fn) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  }

  function loadItem(s) {
    if (hasContent(state) && state.id !== s.id && !confirm('현재 작성 중인 내용을 이 기록으로 바꿀까요?')) return;
    state = normalizeDraft(s);
    state.id = s.id;
    fillForm();
    commitDraft();
    showTab('compare');
    toast('기록을 불러왔습니다.');
  }

  function deleteItem(id) {
    if (!confirm('이 기록을 삭제할까요?')) return;
    refreshSaved();
    var before = saved;
    saved = saved.filter(function (s) { return s.id !== id; });
    if (!saveJSON(KEY_SAVED, saved)) { saved = before; return; }
    if (state.id === id) { state.id = null; saveDraft(); }
    renderSaved();
    toast('삭제했습니다.');
  }

  $('#deleteAll').addEventListener('click', function () {
    refreshSaved();
    if (!saved.length) { renderSaved(); toast('삭제할 기록이 없습니다.'); return; }
    if (!confirm('저장된 기록 ' + saved.length + '개를 모두 삭제할까요?\n이 작업은 되돌릴 수 없습니다.')) return;
    var before = saved;
    saved = [];
    if (!saveJSON(KEY_SAVED, saved)) { saved = before; return; }
    state.id = null;
    saveDraft();
    renderSaved();
    toast('모두 삭제했습니다.');
  });

  // =========================================================
  // 2.0 홈 화면 · 채널 화면
  // =========================================================
  function shorten(text, n) {
    var t = (text || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n) + '…' : t;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  // 홈의 채널 카드 (보관하지 않은 채널, 사용자가 정한 순서) + 새 채널 추가 카드
  function renderChannelGrid() {
    var grid = $('#channelGrid');
    grid.innerHTML = '';
    activeChannels().forEach(function (c) {
      var b = el('button', 'ch-card ch-' + c.id);
      b.type = 'button';
      b.dataset.channel = c.id;
      b.style.setProperty('--c', c.color);
      if (c.verify) b.appendChild(el('span', 'verify-badge', '검증 필수'));
      var em = el('span', 'ch-emoji', c.emoji || '📺'); em.setAttribute('aria-hidden', 'true');
      b.appendChild(em);
      b.appendChild(el('span', 'ch-name', c.name));
      b.appendChild(el('span', 'ch-desc', c.desc || CHX.formatLabel(c) || ''));
      b.addEventListener('click', function () { openChannel(c.id); });
      grid.appendChild(b);
    });
    var add = el('button', 'ch-card ch-add');
    add.type = 'button';
    add.id = 'chAddCard';
    var ai = el('span', 'ch-emoji', '＋'); ai.setAttribute('aria-hidden', 'true');
    add.appendChild(ai);
    add.appendChild(el('span', 'ch-name', '새 채널 추가'));
    add.appendChild(el('span', 'ch-desc', '내 유튜브 채널을 직접 만들어요'));
    add.addEventListener('click', function () { openChEdit(null); });
    grid.appendChild(add);
    var arch = archivedChannels().length;
    var note = $('#archivedNote');
    note.classList.toggle('hidden', !arch);
    note.textContent = '📦 보관된 채널 ' + arch + '개 보기 ›';
  }

  function renderHome() {
    renderChannelGrid();
    // 이어하기
    var card = $('#resumeCard');
    if (hasContent(state)) {
      var n = enabledKeys().filter(function (k) { return (state.answers[k] || '').trim(); }).length;
      var parts = [];
      var sinfo = channelInfo(state.channel);
      if (sinfo) parts.push(sinfo.name);
      parts.push(state.question.trim() ? '“' + shorten(state.question, 40) + '”' : '(질문 없음)');
      parts.push('답변 ' + n + '개');
      $('#resumeInfo').textContent = parts.join(' · ');
      card.classList.remove('hidden');
    } else {
      card.classList.add('hidden');
    }
    // 최근 저장 3개
    var list = $('#recentList');
    list.innerHTML = '';
    saved.slice(0, 3).forEach(function (s) {
      var li = document.createElement('li');
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'recent-item';
      var t = document.createElement('span'); t.className = 'r-title';
      var ch = channelInfo(s.channel, s);
      t.textContent = (ch && ch.emoji ? ch.emoji + ' ' : '') + (shorten(s.question, 60) || '(질문 없음)');
      var m = document.createElement('span'); m.className = 'r-meta';
      var time = toTime(s.updatedAt) || toTime(s.createdAt);
      m.textContent = [time ? formatDate(time) : '', ch ? ch.name + (ch.state === 'deleted' ? ' (삭제된 채널)' : '') : '빠른 질문', s.best && AIS[s.best] ? '⭐ ' + AIS[s.best].name : '']
        .filter(Boolean).join(' · ');
      b.appendChild(t); b.appendChild(m);
      b.addEventListener('click', function () { loadItem(s); });
      li.appendChild(b);
      list.appendChild(li);
    });
    $('#recentEmpty').classList.toggle('hidden', saved.length > 0);
  }

  $('#quickAsk').addEventListener('click', function () {
    showTab('ask');
    try { qEl.focus({ preventScroll: true }); } catch (e) { qEl.focus(); }
  });
  $('#resumeBtn').addEventListener('click', function () {
    var hasAnswer = AI_KEYS.some(function (k) { return (state.answers[k] || '').trim(); });
    showTab(hasAnswer ? 'compare' : 'ask');
  });
  $('#recentAll').addEventListener('click', function () { showTab('saved'); });

  // 홈에서 채널을 열면 방문 기록을 남김 → 휴대폰 '뒤로 가기'와 ‘‹ 홈’ 버튼이 같은 동작
  function openChannel(id) {
    if (currentChannel !== id) $('#chTopic').value = '';
    currentChannel = id;
    showTab('channel', true);
  }
  // 채널 주소로 바로 들어온 경우에는 '뒤로'가 앱 밖으로 나가지 않게 홈으로
  $('#chBack').addEventListener('click', function () { goBackOr('home'); });

  function renderChannel() {
    var c = findCh(currentChannel);
    if (!c) return;
    $('#chHero').className = 'card ch-hero ch-' + c.id;
    $('#chHero').style.setProperty('--c', c.color);
    $('#chEmoji').textContent = c.emoji || '📺';
    $('#chName').textContent = c.name;
    $('#chDesc').textContent = c.desc;
    $('#chArchived').classList.toggle('hidden', !c.archived);
    var rules = $('#chRules');
    rules.innerHTML = '';
    CHX.ruleChips(c).forEach(function (r) { rules.appendChild(el('li', null, r)); });
    var warnText = (c.warning || '').trim() || (c.verify ? 'AI 답변은 틀리거나 오래된 정보일 수 있어요. 공식 자료로 꼭 확인하세요. 앱이 자동으로 사실을 확인해 주지는 않아요.' : '');
    var warn = $('#chWarn');
    warn.textContent = warnText ? '⚠️ ' + warnText : '';
    warn.classList.toggle('hidden', !warnText);
    $('#chTopic').placeholder = '예) ' + ((c.topicLabel || '').trim() || '주제') + '을(를) 입력하세요';
    $('#chTopicLabel').textContent = ((c.topicLabel || '').trim() || '주제') + ' (선택)';

    var box = $('#chTasks');
    box.innerHTML = '';
    box.className = 'task-list ch-' + c.id;
    CHX.taskList(c).forEach(function (t) {
      var b = el('button', 'task-btn');
      b.type = 'button';
      b.dataset.task = t.id;
      var ico = el('span', 't-ico', t.icon); ico.setAttribute('aria-hidden', 'true');
      var body = el('span', 't-body');
      body.appendChild(el('span', 't-title', t.title));
      body.appendChild(el('span', 't-sub', t.sub));
      var ar = el('span', 't-arrow', '›'); ar.setAttribute('aria-hidden', 'true');
      b.appendChild(ico); b.appendChild(body); b.appendChild(ar);
      b.addEventListener('click', function () { applyTemplate(c.id, t.id); });
      box.appendChild(b);
    });
  }
  $('#chSettings').addEventListener('click', function () { openChEdit(currentChannel); });
  $('#chUnarchive').addEventListener('click', function () { restoreChannel(currentChannel); renderChannel(); });

  // ---------- 템플릿 적용 (기존 작성 내용 보호) ----------
  function applyTemplate(chId, taskId) {
    var c = findCh(chId);
    if (!c || TASK_IDS.indexOf(taskId) < 0) return;
    var topic = $('#chTopic').value.trim();
    // 지금 저장된 채널 설정으로 기본 질문을 만듦 (설정을 고치면 바로 반영)
    var text = CHX.buildPrompt(c, taskId, topic);

    var had = hasContent(state);
    if (had && !confirm('작성 중인 질문·답변이 있어요.\n새 템플릿으로 시작할까요?\n\n· 지금 내용은 질문 탭의 ‘되돌리기’로 되살릴 수 있어요.\n· 저장함에 저장한 기록은 그대로 남아요.')) return;
    if (had) saveJSON(KEY_UNDO, { draft: state, at: Date.now(), applied: text });
    else clearUndo();

    state = newDraft();
    state.question = text;
    state.channel = chId;
    state.task = taskId;
    fillForm();
    commitDraft();
    showTab('ask');
    renderUndo();
    toast(topic ? '✅ 기본 질문을 채웠어요. 확인 후 AI에 보내세요.' : '✅ 기본 질문을 채웠어요. [주제]를 바꿔 쓰세요.');
  }

  function getUndo() {
    var u = loadJSON(KEY_UNDO, null);
    return u && u.draft && typeof u.draft === 'object' ? u : null;
  }
  function clearUndo() {
    try { localStorage.removeItem(KEY_UNDO); } catch (e) { /* 무시 */ }
    renderUndo();
  }
  function renderUndo() {
    var u = getUndo();
    var bar = $('#undoBar');
    bar.classList.toggle('hidden', !u);
    if (u) $('#undoMsg').textContent = '이전 작성 내용을 되돌릴 수 있어요.';
  }
  $('#undoBtn').addEventListener('click', function () {
    var u = getUndo();
    if (!u) { renderUndo(); return; }
    var changed = state.question !== u.applied || AI_KEYS.some(function (k) { return (state.answers[k] || '').trim(); }) || (state.memo || '').trim();
    if (changed && !confirm('템플릿 적용 후 작성한 내용은 사라져요.\n이전 내용으로 되돌릴까요?')) return;
    state = normalizeDraft(u.draft);
    state.id = u.draft.id ? String(u.draft.id) : null;
    clearUndo();
    fillForm();
    commitDraft();
    toast('↩️ 이전 작성 내용으로 되돌렸어요.');
  });
  $('#undoClose').addEventListener('click', clearUndo);

  // ---------- 홈 화면 추가 안내 (PWA 설치 vs 네이버 앱 바로가기) ----------
  (function setupInstallGuide() {
    var env = $('#installEnv');
    var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    var msg;
    if (standalone) msg = '✅ 지금 홈 화면 앱(설치된 앱)으로 사용 중이에요.';
    else if (location.protocol === 'file:') msg = '지금은 파일로 열어서 앱 설치가 안 돼요. GitHub Pages 주소(https)로 열어 주세요.';
    else if (/NAVER\(inapp/i.test(UA)) msg = '지금 네이버 앱 안에서 보고 있어요. 여기서는 바로가기만 만들 수 있고 앱 설치(PWA)는 안 돼요.';
    else if (IN_APP) msg = '지금 앱 안의 브라우저로 보고 있어요. 앱 설치는 삼성 인터넷이나 크롬에서 해 주세요.';
    else if (/SamsungBrowser/i.test(UA)) msg = '지금 삼성 인터넷이에요. 메뉴(≡) → ‘페이지 추가’ → ‘홈 화면’을 누르면 앱으로 설치돼요.';
    else if (/Chrome\//i.test(UA)) msg = '지금 크롬이에요. 오른쪽 위 ⋮ → ‘홈 화면에 추가’ 또는 ‘앱 설치’를 누르세요.';
    else msg = '브라우저 메뉴에서 ‘홈 화면에 추가’를 찾아 보세요.';
    env.textContent = msg;

    var deferred = null;
    var btn = $('#installBtn');
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferred = e;
      btn.classList.remove('hidden');
      $('#installTitle').textContent = '📲 앱으로 설치할 수 있어요';
    });
    btn.addEventListener('click', function () {
      if (!deferred) return;
      deferred.prompt();
      Promise.resolve(deferred.userChoice).then(function (c) {
        if (c && c.outcome === 'accepted') toast('📲 설치를 시작했어요.');
      }).catch(function () {});
      deferred = null;
      btn.classList.add('hidden');
    });
    window.addEventListener('appinstalled', function () {
      btn.classList.add('hidden');
      toast('✅ 홈 화면에 앱이 설치되었어요.');
    });
  })();

  // =========================================================
  // 2-1단계: 알림 창 (미리보기·확인·결과를 눈에 띄게 보여 줌)
  // =========================================================
  var modalOnClose = null;
  // opts: { title, body: [Node|string], actions: [{ id, label, cls, onClick(returns false = 창 유지) }], onClose }
  function showModal(opts) {
    var m = $('#modal');
    $('#modalTitle').textContent = opts.title || '';
    var body = $('#modalBody');
    body.innerHTML = '';
    (opts.body || []).forEach(function (n) { body.appendChild(typeof n === 'string' ? el('p', null, n) : n); });
    var acts = $('#modalActions');
    acts.innerHTML = '';
    (opts.actions || [{ label: '확인', cls: 'btn primary' }]).forEach(function (a) {
      var b = makeBtn(a.label, a.cls || 'btn', function () {
        var keep = a.onClick ? a.onClick() === false : false;
        if (!keep) closeModal(true);
      });
      if (a.id) b.id = a.id;
      acts.appendChild(b);
    });
    modalOnClose = opts.onClose || null;
    m.classList.remove('hidden');
    document.body.classList.add('modal-open');
    var first = $('button', acts);
    if (first) { try { first.focus({ preventScroll: true }); } catch (e) { first.focus(); } }
  }
  function closeModal(byAction) {
    $('#modal').classList.add('hidden');
    document.body.classList.remove('modal-open');
    var fn = modalOnClose;
    modalOnClose = null;
    if (!byAction && fn) fn();
  }
  function modalOpen() { return !$('#modal').classList.contains('hidden'); }
  $('#modal').addEventListener('click', function (e) { if (e.target.id === 'modal') closeModal(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && modalOpen()) closeModal(false); });
  function infoList(lines) {
    var ul = el('ul', 'modal-list');
    lines.forEach(function (l) { if (l) ul.appendChild(el('li', null, l)); });
    return ul;
  }

  // 화면에 계속 남는 결과 표시 (알림이 금방 사라져도 확인 가능)
  function setStatus(target, kind, text) {
    var box = $(target);
    if (!box) return;
    box.className = 'status-box ' + kind;
    box.textContent = text + ' (' + formatDate(Date.now()) + ')';
  }

  // =========================================================
  // 2-1단계: 채널 관리 화면
  // =========================================================
  function openManage(push) { showTab('manage', push !== false); }
  $('#openManage').addEventListener('click', function () { openManage(); });
  $('#archivedNote').addEventListener('click', function () { openManage(); });
  $('#manageBack').addEventListener('click', function () { goBackOr('home'); });
  $('#manageAdd').addEventListener('click', function () { openChEdit(null); });

  // 방문 기록이 있으면 '뒤로', 없으면 지정 화면으로 (앱 밖으로 나가지 않게)
  function goBackOr(name) {
    if (histDepth() > 0) history.back();
    else showTab(name);
  }

  function renderManage() {
    var act = activeChannels();
    var arch = archivedChannels();
    $('#manageCount').textContent = '사용 중 ' + act.length + '개 · 보관 ' + arch.length + '개';
    var ul = $('#manageList');
    ul.innerHTML = '';
    act.forEach(function (c, i) {
      var li = el('li', 'mg-item');
      li.style.setProperty('--c', c.color);
      li.dataset.channel = c.id;
      var head = el('div', 'mg-head');
      var em = el('span', 'mg-emoji', c.emoji || '📺'); em.setAttribute('aria-hidden', 'true');
      var tx = el('div', 'mg-text');
      tx.appendChild(el('b', 'mg-name', c.name));
      tx.appendChild(el('span', 'mg-sub', [CHX.formatLabel(c), (c.length || '').replace(/\s*\(.*\)$/, ''), c.verify ? '검증 필수' : '', c.builtin ? '기본 채널' : ''].filter(Boolean).join(' · ') || '설정 전'));
      var order = el('div', 'mg-order');
      var up = makeBtn('▲', 'btn sm mg-up', function () { moveChannel(c.id, -1); });
      up.setAttribute('aria-label', c.name + ' 위로');
      up.disabled = i === 0;
      var dn = makeBtn('▼', 'btn sm mg-down', function () { moveChannel(c.id, 1); });
      dn.setAttribute('aria-label', c.name + ' 아래로');
      dn.disabled = i === act.length - 1;
      order.appendChild(up); order.appendChild(dn);
      head.appendChild(em); head.appendChild(tx); head.appendChild(order);
      var row = el('div', 'row mg-actions');
      row.appendChild(makeBtn('⚙️ 설정', 'btn sm mg-edit', function () { openChEdit(c.id); }));
      row.appendChild(makeBtn('복제', 'btn sm mg-copy', function () { duplicateChannel(c.id); }));
      row.appendChild(makeBtn('보관', 'btn sm mg-archive', function () { archiveChannel(c.id); }));
      li.appendChild(head); li.appendChild(row);
      ul.appendChild(li);
    });
    $('#manageEmpty').classList.toggle('hidden', act.length > 0);

    var al = $('#archivedList');
    al.innerHTML = '';
    $('#archivedCount').textContent = arch.length + '개';
    $('#archivedEmpty').classList.toggle('hidden', arch.length > 0);
    arch.forEach(function (c) {
      var li = el('li', 'mg-item archived');
      li.style.setProperty('--c', c.color);
      li.dataset.channel = c.id;
      var head = el('div', 'mg-head');
      var em = el('span', 'mg-emoji', c.emoji || '📺'); em.setAttribute('aria-hidden', 'true');
      var tx = el('div', 'mg-text');
      tx.appendChild(el('b', 'mg-name', c.name));
      tx.appendChild(el('span', 'mg-sub', '보관됨 · 홈에는 보이지 않아요'));
      head.appendChild(em); head.appendChild(tx);
      var row = el('div', 'row mg-actions');
      row.appendChild(makeBtn('복원', 'btn sm primary mg-restore', function () { restoreChannel(c.id); }));
      row.appendChild(makeBtn('⚙️ 설정', 'btn sm mg-edit', function () { openChEdit(c.id); }));
      row.appendChild(makeBtn('삭제', 'btn sm danger mg-delete', function () { deleteChannel(c.id); }));
      li.appendChild(head); li.appendChild(row);
      al.appendChild(li);
    });

    // 지운 기본 채널 다시 추가 (사용자가 직접 누를 때만)
    var missing = CHX.defaults().filter(function (d) { return !findCh(d.id); });
    $('#readdDefaults').classList.toggle('hidden', !missing.length);
    $('#readdDefaults').textContent = '↩️ 지운 기본 채널 다시 추가 (' + missing.length + '개)';
  }

  function moveChannel(id, dir) {
    var ok = mutateChannels(function (st) {
      var act = st.list.filter(function (c) { return !c.archived; });
      var i = act.findIndex(function (c) { return c.id === id; });
      var j = i + dir;
      if (i < 0 || j < 0 || j >= act.length) return false;
      var a = st.list.indexOf(act[i]), b = st.list.indexOf(act[j]);
      var tmp = st.list[a]; st.list[a] = st.list[b]; st.list[b] = tmp;
    });
    if (ok) {
      renderManage();
      var btn = $('#manageList [data-channel="' + id + '"] ' + (dir < 0 ? '.mg-up' : '.mg-down'));
      if (btn && !btn.disabled) { try { btn.focus({ preventScroll: true }); } catch (e) { /* 무시 */ } }
      toast('순서를 바꿨어요.');
    } else if (findCh(id)) renderManage();
  }

  function duplicateChannel(id, replace) {
    var src = findCh(id);
    if (!src) { renderManage(); return; }
    var copyId = newChId();
    var ok = mutateChannels(function (st) {
      var i = st.list.findIndex(function (c) { return c.id === id; });
      if (i < 0) return false;
      var c = JSON.parse(JSON.stringify(st.list[i]));
      c.id = copyId; c.name = clip(c.name + ' (복사본)', 60); c.builtin = ''; c.archived = false;
      c.createdAt = c.updatedAt = Date.now();
      st.list.splice(i + 1, 0, c);
    });
    if (!ok) { renderManage(); return; }
    toast('📄 채널을 복제했어요. 이름을 바꿔 보세요.');
    openChEdit(copyId, replace);
  }

  function archiveChannel(id) {
    var c = findCh(id);
    if (!c) { renderManage(); return; }
    if (!confirm('‘' + c.name + '’ 채널을 보관할까요?\n· 홈 화면에서만 숨겨지고, 채널 관리 > 보관된 채널에서 언제든 복원할 수 있어요.\n· 이 채널로 만든 기록은 그대로 남아요.')) return;
    if (mutateChannels(function (st) {
      var x = st.list.find(function (k) { return k.id === id; });
      if (!x) return false;
      x.archived = true; x.updatedAt = Date.now();
    })) toast('📦 ‘' + c.name + '’ 채널을 보관했어요.');
    refreshChannelViews();
  }

  function restoreChannel(id) {
    var c = findCh(id);
    if (!c) { refreshChannelViews(); return; }
    if (mutateChannels(function (st) {
      var x = st.list.find(function (k) { return k.id === id; });
      if (!x) return false;
      x.archived = false; x.updatedAt = Date.now();
    })) toast('✅ ‘' + c.name + '’ 채널을 홈 화면에 다시 표시해요.');
    refreshChannelViews();
  }

  // 삭제: 보관을 먼저 권하고, 그래도 지우면 설정만 지움 (기록은 그대로, 이름은 기록에 남김)
  function deleteChannel(id, after) {
    var c = findCh(id);
    if (!c) { refreshChannelViews(); return; }
    var body = [
      el('p', null, '‘' + c.name + '’ 채널을 어떻게 할까요?'),
      infoList([
        c.archived ? '' : '보관하면 홈에서만 숨겨지고 언제든 복원할 수 있어요. (추천)',
        '삭제하면 이 채널의 설정이 지워지고 되돌릴 수 없어요.',
        '어느 쪽이든 이 채널로 만든 질문·답변·대본 기록과 작성 중인 내용은 지워지지 않아요.',
        '지우기 전에 ‘채널 백업’을 받아 두면 나중에 다시 불러올 수 있어요.'
      ])
    ];
    var actions = [];
    if (!c.archived) actions.push({ id: 'delArchive', label: '📦 보관하기', cls: 'btn primary', onClick: function () {
      if (mutateChannels(function (st) { var x = st.list.find(function (k) { return k.id === id; }); if (!x) return false; x.archived = true; x.updatedAt = Date.now(); })) toast('📦 보관했어요.');
      refreshChannelViews();
      if (after) after('archived');
    } });
    actions.push({ id: 'delBackup', label: '⬇️ 채널 백업 받기', cls: 'btn', onClick: function () { exportChannels([id]); return false; } });
    actions.push({ id: 'delConfirm', label: '🗑️ 삭제', cls: 'btn danger', onClick: function () {
      var ok = mutateChannels(function (st) {
        var i = st.list.findIndex(function (k) { return k.id === id; });
        if (i < 0) return false;
        var x = st.list[i];
        st.removed[id] = { name: x.name, emoji: x.emoji, at: Date.now() };
        st.list.splice(i, 1);
      });
      if (ok) toast('🗑️ ‘' + c.name + '’ 채널을 삭제했어요. 기록은 그대로 남아 있어요.');
      if (currentChannel === id) currentChannel = null;
      refreshChannelViews();
      if (after && ok) after('deleted');
    } });
    actions.push({ id: 'delCancel', label: '취소', cls: 'btn ghost' });
    showModal({ title: c.archived ? '채널 삭제' : '채널 보관 또는 삭제', body: body, actions: actions });
  }

  $('#readdDefaults').addEventListener('click', function () {
    var missing = CHX.defaults().filter(function (d) { return !findCh(d.id); });
    if (!missing.length) { renderManage(); return; }
    var box = el('div', 'check-list');
    missing.forEach(function (d) {
      var lab = el('label', 'check-row');
      var cb = el('input'); cb.type = 'checkbox'; cb.checked = true; cb.value = d.id;
      lab.appendChild(cb); lab.appendChild(el('span', null, d.emoji + ' ' + d.name));
      box.appendChild(lab);
    });
    showModal({
      title: '기본 채널 다시 추가',
      body: [el('p', null, '처음 기본값으로 다시 추가해요. 지금 있는 채널은 바뀌지 않아요.'), box],
      actions: [
        { id: 'readdOk', label: '추가', cls: 'btn primary', onClick: function () {
          var ids = $$('input:checked', box).map(function (x) { return x.value; });
          if (!ids.length) return;
          var ok = mutateChannels(function (st) {
            ids.forEach(function (id) {
              if (st.list.some(function (c) { return c.id === id; })) return;
              var d = CHX.defaultById(id); if (!d) return;
              d.builtin = id; d.createdAt = d.updatedAt = Date.now();
              st.list.push(d);
              delete st.removed[id];
            });
          });
          if (ok) toast('✅ 기본 채널 ' + ids.length + '개를 다시 추가했어요.');
          refreshChannelViews();
        } },
        { label: '취소', cls: 'btn ghost' }
      ]
    });
  });

  // 채널 설정이 바뀐 뒤 보이는 화면 다시 그리기
  function refreshChannelViews() {
    if (currentTab === 'home') renderHome();
    if (currentTab === 'manage') renderManage();
    if (currentTab === 'channel') { if (findCh(currentChannel)) renderChannel(); else showTab('home'); }
    if (currentTab === 'chedit') chEditCheckRemote();
    renderTaskLabel();
  }

  // =========================================================
  // 2-1단계: 채널 설정 화면 (새 채널 / 수정)
  // =========================================================
  var OPT_FORMAT = [['', '지정 안 함'], ['shorts', '쇼츠'], ['long', '롱폼'], ['audio', '오디오 드라마'], ['other', '기타 (직접 입력)']];
  var OPT_GENDER = [['', '지정 안 함'], ['all', '성별 무관'], ['female', '여성 중심'], ['male', '남성 중심']];
  var OPT_MEDIA = [['', '지정 안 함'], ['both', '이미지·영상 모두 제작'], ['image', '이미지만 제작'], ['video', '영상만 제작'], ['none', '제작 안 함 (음성·글 중심)']];
  var EMOJIS = ['📺', '🎬', '🎙️', '📚', '💡', '🏥', '💪', '🌿', '✈️', '🐶', '🎮', '🎵'];
  // 화면에 보일 설정 항목 (필수는 채널 이름 하나뿐)
  var CH_FORM = [
    { id: 'basic', title: '기본 정보', open: true, fields: [
      { k: 'name', label: '채널 이름 (필수)', type: 'text', max: 60, ph: '예) 건강 상식 쇼츠' },
      { k: 'desc', label: '채널 설명', type: 'text', max: 200, ph: '예) 40~60대를 위한 쉬운 건강 상식' },
      { k: 'emoji', label: '아이콘', type: 'emoji' },
      { k: 'color', label: '대표 색상', type: 'color' },
      { k: 'topicLabel', label: '주제 입력칸 이름', type: 'text', max: 20, ph: '예) 주제, 용어, 요리', hint: '채널 화면의 입력칸과 질문에 “이름: 내용”으로 들어가요. 비우면 ‘주제’.' },
      { k: 'highlights', label: '채널 화면에 보일 핵심 포인트', type: 'lines', ph: '한 줄에 하나씩', hint: '시청자·길이·검증·마지막 줄은 자동으로 표시돼요.' }
    ] },
    { id: 'audience', title: '시청자·분야', fields: [
      { k: 'age', label: '주요 시청자 연령', type: 'text', max: 100, ph: '예) 50~70대' },
      { k: 'gender', label: '주요 시청자 성별', type: 'select', opts: OPT_GENDER },
      { k: 'field', label: '콘텐츠 분야', type: 'text', max: 200, ph: '예) 건강, 요리, 경제' },
      { k: 'purpose', label: '콘텐츠 제작 목적', type: 'area', ph: '예) 어려운 건강 정보를 쉽게 전달' }
    ] },
    { id: 'format', title: '영상 형식', fields: [
      { k: 'format', label: '영상 유형', type: 'select', opts: OPT_FORMAT },
      { k: 'formatOther', label: '기타 영상 유형', type: 'text', max: 40, ph: '예) 라이브, 브이로그', showIf: function (d) { return d.format === 'other'; } },
      { k: 'length', label: '영상 길이', type: 'text', max: 200, ph: '예) 약 50초 / 10분 / 약 50분 낭독 분량' },
      { k: 'media', label: '이미지 및 영상 제작 여부', type: 'select', opts: OPT_MEDIA }
    ] },
    { id: 'script', title: '대본 규칙', fields: [
      { k: 'tone', label: '내레이션 말투', type: 'area', ph: '예) 친근한 존댓말, 쉬운 말' },
      { k: 'structure', label: '대본 구성 방식', type: 'lines', ph: '예) 관심 끌기 → 핵심 → 정리' },
      { k: 'subtitle', label: '자막 작성 규칙', type: 'lines', ph: '예) 한 줄 15자 이내, 핵심 단어 강조' },
      { k: 'shooting', label: '촬영 방법', type: 'lines', ph: '예) 손만 나오는 탑뷰 촬영' }
    ] },
    { id: 'phrases', title: '꼭 넣을 문구·금지 표현', fields: [
      { k: 'mustInclude', label: '필수 포함 문구', type: 'lines', ph: '한 줄에 하나씩', hint: '대본 초안 질문에 “반드시 그대로 넣기”로 들어가요.' },
      { k: 'forbidden', label: '금지 표현', type: 'lines', ph: '한 줄에 하나씩' },
      { k: 'lastLine', label: '대본 마지막 줄 고정 문구', type: 'text', max: 200, ph: '예) 구독과 좋아요 부탁드려요', hint: '대본 초안 질문에 “마지막 줄은 반드시 이 문구 그대로”로 들어가요. 띄어쓰기까지 그대로 써요.' }
    ] },
    { id: 'verify', title: '사실 검증', fields: [
      { k: 'verify', label: '사실 검증 필수 채널', type: 'check', hint: '켜면 질문에 [확인 필요] 표시 요청이 들어가요. 앱이 사실을 자동으로 확인하지는 않으며, “검증 완료”로 표시하지 않아요.' },
      { k: 'warning', label: '채널 화면 주의 문구', type: 'area', ph: '예) 금액은 공식 자료로 꼭 확인하세요' }
    ] },
    { id: 'upload', title: '설명란·해시태그', fields: [
      { k: 'descRule', label: '설명란 작성 규칙', type: 'lines', ph: '예) 첫 줄에 핵심 요약, 출처 표기' },
      { k: 'hashtagRule', label: '해시태그 작성 규칙', type: 'lines', ph: '예) 5개 이내, #쇼츠 포함' }
    ] },
    { id: 'custom', title: '기타 제작 규칙', fields: [
      { k: 'custom', label: '사용자 지정 제작 규칙', type: 'lines', ph: '한 줄에 하나씩', hint: '작업 4가지 질문 모두에 들어가요.' }
    ] },
    { id: 'tasks', title: '작업별 추가 지시', fields: TASK_IDS.reduce(function (arr, id) {
      var base = CHX.TASK_BASE[id];
      arr.push({ k: 'tasks.' + id + '.title', label: base.icon + ' ' + base.title + ' · 작업 이름', type: 'text', max: 60, ph: base.title });
      arr.push({ k: 'tasks.' + id + '.note', label: base.icon + ' ' + base.title + ' · 추가 지시', type: 'lines', ph: '비워 두면 기본 지시를 써요' });
      return arr;
    }, []) }
  ];

  var chForm = null; // { id, isNew, baseUpdated, data, dirty, open:{} }

  function blankChannel() {
    var c = normChannel({ id: newChId(), name: '새 채널', emoji: '📺', color: PALETTE[(chStore.list.length) % PALETTE.length] });
    c.name = '';
    return c;
  }
  function getK(d, k) {
    if (k.indexOf('tasks.') === 0) { var p = k.split('.'); return (d.tasks[p[1]] || {})[p[2]] || ''; }
    return d[k];
  }
  function setK(d, k, v) {
    if (k.indexOf('tasks.') === 0) { var p = k.split('.'); d.tasks[p[1]][p[2]] = v; return; }
    d[k] = v;
  }

  function openChEdit(id, replace) {
    editTarget = id && findCh(id) ? id : null;
    showTab('chedit', !replace);
  }

  // 화면 열기: 같은 채널을 고치던 중 앱이 닫혔다면 그 내용을 이어서 보여 줌
  function openChForm(id) {
    var c = id ? findCh(id) : null;
    var pending = null;
    try { pending = JSON.parse(sessionStorage.getItem(KEY_CHFORM) || 'null'); } catch (e) { pending = null; }
    if (chForm && chForm.id === (c ? c.id : chForm.id) && (c ? !chForm.isNew : chForm.isNew)) { renderChForm(); return; }
    if (pending && pending.data && ((c && pending.id === c.id && !pending.isNew) || (!c && pending.isNew))) {
      var d = normChannel(pending.data);
      if (d) {
        chForm = { id: d.id, isNew: !!pending.isNew, baseUpdated: pending.baseUpdated || 0, data: d, dirty: true, open: { basic: true } };
        renderChForm();
        setStatus('#chEditNotice', 'warn', '저장하지 않고 나갔던 설정을 다시 불러왔어요. 저장하거나 취소하세요.');
        return;
      }
    }
    var data = c ? JSON.parse(JSON.stringify(c)) : blankChannel();
    chForm = { id: data.id, isNew: !c, baseUpdated: c ? c.updatedAt : 0, data: data, dirty: false, open: { basic: true } };
    renderChForm();
  }
  function discardChForm() {
    chForm = null;
    try { sessionStorage.removeItem(KEY_CHFORM); } catch (e) { /* 무시 */ }
  }
  function keepChForm() {
    if (!chForm) return;
    chForm.dirty = true;
    try { sessionStorage.setItem(KEY_CHFORM, JSON.stringify({ id: chForm.id, isNew: chForm.isNew, baseUpdated: chForm.baseUpdated, data: chForm.data, at: Date.now() })); } catch (e) { /* 무시 */ }
    updateChPreview();
    updateSecCounts();
  }

  function fieldFilled(d, f) {
    var v = getK(d, f.k);
    if (f.type === 'check') return v === true;
    if (f.k === 'color' || f.k === 'emoji') return false;
    return typeof v === 'string' && v.trim() !== '';
  }
  function updateSecCounts() {
    if (!chForm) return;
    CH_FORM.forEach(function (sec) {
      var n = sec.fields.filter(function (f) { return fieldFilled(chForm.data, f); }).length;
      var badge = $('#sec-' + sec.id + ' .sec-count');
      if (badge) badge.textContent = n ? n + '개 설정됨' : '비어 있음';
      sec.fields.forEach(function (f) {
        if (!f.showIf) return;
        var w = $('[data-wrap="' + f.k + '"]');
        if (w) w.classList.toggle('hidden', !f.showIf(chForm.data));
      });
    });
  }

  function renderChForm() {
    var d = chForm.data;
    var c = findCh(chForm.id);
    $('#chEditTitle').textContent = chForm.isNew ? '새 채널 추가' : '채널 설정';
    $('#chEditNotice').className = 'status-box hidden';
    var box = $('#chEditForm');
    box.innerHTML = '';
    CH_FORM.forEach(function (sec) {
      var wrap = el('section', 'card fold-sec');
      wrap.id = 'sec-' + sec.id;
      var btn = el('button', 'fold-btn');
      btn.type = 'button';
      var open = !!chForm.open[sec.id];
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      btn.setAttribute('aria-controls', 'secb-' + sec.id);
      btn.appendChild(el('span', 'fold-title', sec.title));
      btn.appendChild(el('span', 'sec-count', ''));
      var ico = el('span', 'fold-ico', '▾'); ico.setAttribute('aria-hidden', 'true');
      btn.appendChild(ico);
      var body = el('div', 'fold-body' + (open ? '' : ' hidden'));
      body.id = 'secb-' + sec.id;
      btn.addEventListener('click', function () {
        var now = btn.getAttribute('aria-expanded') !== 'true';
        btn.setAttribute('aria-expanded', now ? 'true' : 'false');
        body.classList.toggle('hidden', !now);
        chForm.open[sec.id] = now;
      });
      sec.fields.forEach(function (f) { body.appendChild(buildField(f, d)); });
      wrap.appendChild(btn); wrap.appendChild(body);
      box.appendChild(wrap);
    });
    // 관리 버튼 (기존 채널만)
    var mg = $('#chEditManage');
    mg.classList.toggle('hidden', chForm.isNew || !c);
    $('#chEditReset').classList.toggle('hidden', !(c && c.builtin));
    $('#chEditArchive').textContent = c && c.archived ? '복원' : '보관';
    $('#chEditPreviewTask').value = 'script';
    updateSecCounts();
    updateChPreview();
  }

  function buildField(f, d) {
    var w = el('div', 'field');
    w.dataset.wrap = f.k;
    var id = 'f-' + f.k.replace(/\./g, '-');
    var v = getK(d, f.k);
    if (f.type === 'check') {
      var lab = el('label', 'check-row');
      var cb = el('input'); cb.type = 'checkbox'; cb.id = id; cb.checked = v === true; cb.dataset.k = f.k;
      cb.addEventListener('change', function () { setK(chForm.data, f.k, cb.checked); keepChForm(); });
      lab.appendChild(cb); lab.appendChild(el('span', null, f.label));
      w.appendChild(lab);
      if (f.hint) w.appendChild(el('p', 'hint small', f.hint));
      return w;
    }
    var l = el('label', 'field-label', f.label); l.htmlFor = id;
    w.appendChild(l);
    var input;
    if (f.type === 'select') {
      input = el('select', 'text-input');
      f.opts.forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; input.appendChild(op); });
      input.value = v || '';
      input.addEventListener('change', function () { setK(chForm.data, f.k, input.value); keepChForm(); });
    } else if (f.type === 'area' || f.type === 'lines') {
      input = el('textarea', 'text-area');
      input.rows = f.type === 'lines' ? 3 : 2;
      input.value = v || '';
      input.maxLength = 3000;
      input.addEventListener('input', function () { setK(chForm.data, f.k, input.value); keepChForm(); });
    } else if (f.type === 'emoji') {
      input = el('input', 'text-input emoji-input');
      input.type = 'text'; input.maxLength = 8; input.value = v || ''; input.autocomplete = 'off';
      input.addEventListener('input', function () { setK(chForm.data, 'emoji', input.value.trim()); keepChForm(); });
      var picks = el('div', 'pick-row');
      EMOJIS.forEach(function (e) {
        var b = makeBtn(e, 'pick-btn', function () { input.value = e; setK(chForm.data, 'emoji', e); keepChForm(); });
        b.setAttribute('aria-label', '아이콘 ' + e);
        picks.appendChild(b);
      });
      input.id = id;
      w.appendChild(input); w.appendChild(picks);
      return w;
    } else if (f.type === 'color') {
      var row = el('div', 'pick-row');
      function mark() { $$('.swatch', row).forEach(function (s) { s.setAttribute('aria-pressed', s.dataset.color === chForm.data.color ? 'true' : 'false'); }); }
      PALETTE.forEach(function (col) {
        var b = makeBtn('', 'swatch', function () { chForm.data.color = col; custom.value = col; mark(); keepChForm(); });
        b.dataset.color = col; b.style.setProperty('--sw', col);
        b.setAttribute('aria-label', '색상 ' + col);
        row.appendChild(b);
      });
      var custom = el('input', 'color-input'); custom.type = 'color'; custom.value = v || PALETTE[8]; custom.id = id;
      custom.setAttribute('aria-label', '직접 고르기');
      custom.addEventListener('input', function () { chForm.data.color = custom.value.toLowerCase(); mark(); keepChForm(); });
      row.appendChild(custom);
      w.appendChild(row);
      mark();
      return w;
    } else {
      input = el('input', 'text-input');
      input.type = 'text'; input.value = v || ''; input.autocomplete = 'off';
      if (f.max) input.maxLength = f.max;
      input.addEventListener('input', function () { setK(chForm.data, f.k, input.value); keepChForm(); });
    }
    input.id = id;
    input.dataset.k = f.k;
    if (f.ph) input.placeholder = f.ph;
    w.appendChild(input);
    if (f.hint) w.appendChild(el('p', 'hint small', f.hint));
    return w;
  }

  function updateChPreview() {
    if (!chForm) return;
    var t = $('#chEditPreviewTask').value || 'script';
    var d = JSON.parse(JSON.stringify(chForm.data));
    if (!d.name.trim()) d.name = '새 채널';
    $('#chEditPreview').textContent = CHX.buildPrompt(d, t, '');
  }
  $('#chEditPreviewTask').addEventListener('change', updateChPreview);

  // 다른 탭에서 지금 고치는 채널이 바뀌었는지 알려 줌 (저장할 때 다시 물어봄)
  function chEditCheckRemote() {
    if (!chForm || chForm.isNew) return;
    var c = findCh(chForm.id);
    if (!c) setStatus('#chEditNotice', 'warn', '다른 탭(창)에서 이 채널이 삭제되었어요. 저장하면 이 내용으로 다시 만들어요.');
    else if (c.updatedAt !== chForm.baseUpdated) setStatus('#chEditNotice', 'warn', '다른 탭(창)에서 이 채널 설정이 바뀌었어요. 저장할 때 어떻게 할지 물어볼게요.');
  }

  function saveChForm() {
    if (!chForm) return;
    var d = normChannel(chForm.data);
    if (!d || !(chForm.data.name || '').trim()) {
      var sec = $('#sec-basic .fold-btn');
      if (sec && sec.getAttribute('aria-expanded') !== 'true') sec.click();
      var n = $('#f-name'); if (n) n.focus();
      toast('채널 이름을 입력해 주세요.');
      setStatus('#chEditNotice', 'error', '채널 이름은 꼭 필요해요. 다른 항목은 비워 둬도 돼요.');
      return;
    }
    d.name = chForm.data.name.trim();
    var form = chForm;
    var result = '';
    var ok = mutateChannels(function (st) {
      var i = st.list.findIndex(function (c) { return c.id === d.id; });
      var now = Date.now();
      if (form.isNew) {
        d.createdAt = d.updatedAt = now; d.archived = false; d.builtin = '';
        st.list.push(d);
        result = 'new';
        return;
      }
      if (i < 0) {
        if (!confirm('다른 탭(창)에서 이 채널이 삭제되었어요.\n지금 수정한 내용으로 채널을 다시 만들까요?')) return false;
        d.updatedAt = now;
        st.list.push(d);
        delete st.removed[d.id];
        result = 'recreated';
        return;
      }
      var cur = st.list[i];
      if (cur.updatedAt !== form.baseUpdated && chSig(normChannel(cur)) !== chSig(d)) {
        if (!confirm('다른 탭(창)에서 이 채널 설정이 먼저 바뀌었어요.\n\n[확인] 내 수정 내용으로 저장해요. 다른 탭에서 바꾼 설정은 ‘보관된 채널’에 사본으로 남겨요.\n[취소] 저장하지 않아요.')) return false;
        var other = JSON.parse(JSON.stringify(cur));
        other.id = newChId(); other.name = clip(cur.name + ' (다른 탭 수정본)', 60); other.archived = true; other.builtin = '';
        st.list.splice(i + 1, 0, other);
        result = 'conflict';
      }
      d.archived = cur.archived; d.builtin = cur.builtin; d.createdAt = cur.createdAt; d.updatedAt = now;
      st.list[i] = d;
      if (!result) result = 'saved';
    });
    if (!ok) {
      if (result === '' && !findCh(d.id) && !form.isNew) { /* 사용자가 취소 */ }
      setStatus('#chEditNotice', 'error', '저장하지 않았어요. 저장 공간이 부족하거나 취소했어요. 기존 채널 설정은 그대로예요.');
      return;
    }
    discardChForm();
    toast({ new: '✅ 새 채널을 추가했어요.', recreated: '✅ 채널을 다시 만들었어요.', conflict: '✅ 저장했어요. 다른 탭 수정본은 보관된 채널에 있어요.', saved: '✅ 채널 설정을 저장했어요. 기본 질문에 바로 반영돼요.' }[result]);
    if (result === 'new' || result === 'recreated') {
      // 설정 화면 자리를 새 채널 화면으로 바꿈 ('뒤로'는 원래 있던 화면으로)
      currentChannel = d.id;
      $('#chTopic').value = '';
      showTab('channel', false, true);
      return;
    }
    leaveChEdit();
  }
  function leaveChEdit() {
    currentTab = 'chedit-closed';
    if (histDepth() > 0) history.back();
    else showTab(findCh(currentChannel) ? 'channel' : 'manage', false, true);
  }
  $('#chEditSave').addEventListener('click', saveChForm);
  $('#chEditSave2').addEventListener('click', saveChForm);
  $('#chEditCancel').addEventListener('click', function () {
    if (chForm && chForm.dirty && !confirm('수정한 내용을 저장하지 않고 닫을까요?')) return;
    discardChForm();
    leaveChEdit();
  });
  $('#chEditCopy').addEventListener('click', function () {
    if (!chForm) return;
    if (chForm.dirty && !confirm('저장하지 않은 수정 내용은 복제되지 않아요. 저장된 설정으로 복제할까요?')) return;
    var id = chForm.id;
    discardChForm();
    currentTab = 'chedit-closed';
    duplicateChannel(id, true);
  });
  $('#chEditBackup').addEventListener('click', function () { if (chForm) exportChannels([chForm.id]); });
  $('#chEditArchive').addEventListener('click', function () {
    if (!chForm) return;
    var c = findCh(chForm.id);
    if (!c) return;
    if (c.archived) restoreChannel(c.id); else archiveChannel(c.id);
    var n = findCh(chForm.id);
    if (n) { chForm.baseUpdated = n.updatedAt; chForm.data.archived = n.archived; }
    $('#chEditArchive').textContent = n && n.archived ? '복원' : '보관';
  });
  $('#chEditDelete').addEventListener('click', function () {
    if (!chForm) return;
    var id = chForm.id;
    deleteChannel(id, function (what) {
      if (what === 'deleted') { discardChForm(); currentTab = 'chedit-closed'; showTab('manage', false, true); }
      else { var n = findCh(id); if (n && chForm) { chForm.baseUpdated = n.updatedAt; $('#chEditArchive').textContent = n.archived ? '복원' : '보관'; } }
    });
  });
  $('#chEditReset').addEventListener('click', function () {
    if (!chForm) return;
    var c = findCh(chForm.id);
    var def = c && CHX.defaultById(c.builtin);
    if (!def) return;
    if (!confirm('‘' + c.name + '’ 채널을 처음 기본값으로 되돌릴까요?\n· 이 채널에서 고친 설정이 모두 기본값으로 바뀌어요.\n· 저장 기록과 작성 중인 내용은 그대로예요.\n· 지금 설정을 남기려면 먼저 ‘채널 백업’을 받으세요.')) return;
    var ok = mutateChannels(function (st) {
      var i = st.list.findIndex(function (k) { return k.id === c.id; });
      if (i < 0) return false;
      var cur = st.list[i];
      def.id = cur.id; def.builtin = cur.builtin; def.archived = cur.archived; def.createdAt = cur.createdAt; def.updatedAt = Date.now();
      st.list[i] = def;
    });
    if (!ok) return;
    discardChForm();
    toast('↩️ 기본값으로 되돌렸어요.');
    openChForm(c.id);
  });

  // =========================================================
  // 백업 / 복원 (2-1단계: 채널 포함, 미리보기·확인, 결과를 분명하게 표시)
  //  · 불러오기는 "새 항목 더하기"만 함: 지금 있는 기록·채널은 지우거나 덮어쓰지 않음
  // =========================================================
  function stamp() {
    var d = new Date();
    return d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
  }
  function downloadJSON(obj, filename) {
    var blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function safeName(name) { return (name || 'channel').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 30); }

  // 전체 백업: 저장 기록 + 채널 설정
  $('#exportJson').addEventListener('click', function () {
    refreshSaved();
    chStore = readChannelStore(false) || chStore;
    var data = { app: 'ai-triple-studio', version: 2, kind: 'full', exportedAt: new Date().toISOString(), items: saved,
      channels: { list: chStore.list, removed: chStore.removed } };
    downloadJSON(data, 'ai-studio-backup-' + stamp() + '.json');
    var msg = '⬇️ 백업 파일을 내려받았습니다. (기록 ' + saved.length + '개 · 채널 ' + chStore.list.length + '개 · 내 파일 > 다운로드)';
    toast(msg);
    setStatus('#backupStatus', 'ok', msg);
  });

  // 채널 백업: 고른 채널만 (ids 가 없으면 모든 채널)
  function exportChannels(ids) {
    chStore = readChannelStore(false) || chStore;
    var list = ids ? chStore.list.filter(function (c) { return ids.indexOf(c.id) >= 0; }) : chStore.list;
    if (!list.length) { toast('백업할 채널이 없어요.'); return; }
    var data = { app: 'ai-triple-studio', version: 2, kind: 'channels', exportedAt: new Date().toISOString(), channels: { list: list } };
    var fname = list.length === 1 ? 'ai-studio-channel-' + safeName(list[0].name) + '-' + stamp() + '.json' : 'ai-studio-channels-' + stamp() + '.json';
    downloadJSON(data, fname);
    var msg = '⬇️ 채널 ' + list.length + '개를 백업 파일로 내려받았어요. (내 파일 > 다운로드)';
    toast(msg);
    setStatus(currentTab === 'chedit' ? '#chEditNotice' : '#chBackupStatus', 'ok', msg);
  }
  $('#chExportAll').addEventListener('click', function () { exportChannels(null); });

  // ---- 파일 고르기 (취소도 알려 줌) ----
  var pick = { active: false, timer: null, ctx: 'saved' };
  function statusTarget() { return pick.ctx === 'channels' ? '#chBackupStatus' : '#backupStatus'; }
  function startPick(ctx) {
    var input = $('#importFile');
    pick.ctx = ctx;
    pick.active = true;
    clearTimeout(pick.timer);
    input.value = '';
    setStatus(statusTarget(), 'info', '📂 백업 파일을 고르는 중이에요…');
    input.click();
  }
  function pickCancelled() {
    if (!pick.active) return;
    pick.active = false;
    var msg = '파일 선택을 취소했어요. 아무것도 바뀌지 않았어요.';
    toast(msg);
    setStatus(statusTarget(), 'info', '↩️ ' + msg);
  }
  $('#importBtn').addEventListener('click', function () { startPick('saved'); });
  $('#chImport').addEventListener('click', function () { startPick('channels'); });
  // 최신 브라우저: 취소 신호
  $('#importFile').addEventListener('cancel', pickCancelled);
  // 그 밖의 브라우저: 화면으로 돌아왔는데 파일이 오지 않으면 취소로 봄
  function pickReturned() {
    if (!pick.active) return;
    clearTimeout(pick.timer);
    pick.timer = setTimeout(function () {
      var input = $('#importFile');
      if (pick.active && !(input.files && input.files.length)) pickCancelled();
    }, 1500);
  }
  window.addEventListener('focus', pickReturned);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') pickReturned(); });

  function importFail(msg) {
    toast(msg);
    setStatus(statusTarget(), 'error', '❌ ' + msg + ' 지금 기록과 채널은 그대로예요.');
    showModal({ title: '❌ 불러오지 못했어요', body: [el('p', null, msg), el('p', 'hint', '지금 저장된 기록과 채널은 바뀌지 않았어요.')], actions: [{ id: 'modalOk', label: '확인', cls: 'btn primary' }] });
  }

  $('#importFile').addEventListener('change', function (e) {
    pick.active = false;
    clearTimeout(pick.timer);
    var file = e.target.files && e.target.files[0];
    if (!file) { pick.active = true; pickCancelled(); return; }
    if (file.size > MAX_IMPORT_BYTES) {
      e.target.value = '';
      importFail('파일이 너무 큽니다. (최대 10MB)');
      return;
    }
    setStatus(statusTarget(), 'info', '📂 ‘' + file.name + '’ 파일을 읽는 중이에요…');
    var reader = new FileReader();
    reader.onerror = function () { importFail('백업 파일을 읽을 수 없습니다. 파일을 다시 받아 보세요.'); };
    reader.onload = function () {
      e.target.value = '';
      var data;
      try { data = JSON.parse(reader.result); } catch (err) { importFail('백업 파일을 읽을 수 없습니다. (손상되었거나 백업 파일이 아니에요)'); return; }
      var parsed = parseBackup(data);
      if (!parsed) { importFail('백업 파일을 읽을 수 없습니다. (AI 트리플 스튜디오 백업 형식이 아니에요)'); return; }
      parsed.fileName = file.name;
      previewImport(parsed);
    };
    reader.readAsText(file);
  });

  // 백업 파일 해석: 1.0(기록만), 2.0 1단계(기록+채널 정보), 2-1단계(기록+채널 설정), 채널 백업
  function parseBackup(data) {
    var items = null, chs = [], removed = {}, kind = 'v1', exportedAt = '';
    if (Array.isArray(data)) items = data;
    else if (data && typeof data === 'object') {
      if (Array.isArray(data.items)) items = data.items;
      if (data.channels && typeof data.channels === 'object' && Array.isArray(data.channels.list)) {
        chs = data.channels.list;
        removed = data.channels.removed && typeof data.channels.removed === 'object' ? data.channels.removed : {};
      }
      kind = data.kind === 'channels' ? 'channels' : (data.version === 2 ? 'full' : 'v1');
      exportedAt = typeof data.exportedAt === 'string' ? data.exportedAt : '';
    }
    if (!items && !chs.length) return null;
    var cleanItems = [];
    (items || []).forEach(function (s) {
      if (!s || typeof s !== 'object' || !s.id) return;
      var d = normalizeDraft(s);
      var item = { id: String(s.id).slice(0, 80), createdAt: toTime(s.createdAt) || Date.now(), question: d.question, answers: d.answers, best: d.best, memo: d.memo };
      if (d.channel) {
        item.channel = d.channel;
        if (d.task) item.task = d.task;
        if (typeof s.channelName === 'string' && s.channelName.trim()) item.channelName = clip(s.channelName.trim(), 60);
        if (typeof s.channelEmoji === 'string' && s.channelEmoji) item.channelEmoji = clip(s.channelEmoji, 8);
      }
      if (toTime(s.updatedAt)) item.updatedAt = toTime(s.updatedAt);
      cleanItems.push(item);
    });
    var cleanChs = [];
    var seen = {};
    chs.forEach(function (c) { var n = normChannel(c); if (n && !seen[n.id]) { seen[n.id] = true; cleanChs.push(n); } });
    var cleanRemoved = normStore({ list: [], removed: removed }).removed;
    return { kind: kind, exportedAt: exportedAt, items: cleanItems, channels: cleanChs, removed: cleanRemoved, hadItems: !!items };
  }

  function itemSig(s) { return JSON.stringify([s.question || '', s.answers.claude || '', s.answers.chatgpt || '', s.answers.gemini || '', s.memo || '', s.best || null]); }

  // 지금 저장된 내용과 비교해 무엇이 새로 더해지는지 계산
  function planImport(parsed) {
    var cur = readSaved();
    var byId = {};
    cur.forEach(function (s) { byId[s.id] = s; });
    var plan = { newItems: [], sameItems: 0, diffItems: [], newChs: [], sameChs: 0, diffChs: [], nameClash: 0 };
    parsed.items.forEach(function (s) {
      var c = byId[s.id];
      if (!c) plan.newItems.push(s);
      else if (itemSig(normalizeDraft(c)) === itemSig(normalizeDraft(s))) plan.sameItems++;
      else plan.diffItems.push(s);
    });
    var st = readChannelStore(false) || chStore;
    var names = {};
    st.list.forEach(function (c) { names[c.name.trim()] = true; });
    parsed.channels.forEach(function (c) {
      var ex = st.list.find(function (k) { return k.id === c.id; });
      if (!ex) { plan.newChs.push(c); if (names[c.name.trim()]) plan.nameClash++; }
      else if (chSig(ex) === chSig(c)) plan.sameChs++;
      else plan.diffChs.push(c);
    });
    return plan;
  }

  var KIND_LABEL = { v1: '예전 백업 (기록만)', full: '전체 백업 (기록 + 채널)', channels: '채널 백업' };
  function previewImport(parsed) {
    var plan = planImport(parsed);
    var body = [];
    var when = parsed.exportedAt && !isNaN(Date.parse(parsed.exportedAt)) ? formatDate(Date.parse(parsed.exportedAt)) : '알 수 없음';
    body.push(infoList(['파일: ' + parsed.fileName, '종류: ' + KIND_LABEL[parsed.kind], '백업한 날짜: ' + when]));
    var opts = {};
    function check(id, label, checked) {
      var lab = el('label', 'check-row');
      var cb = el('input'); cb.type = 'checkbox'; cb.id = id; cb.checked = checked;
      lab.appendChild(cb); lab.appendChild(el('span', null, label));
      opts[id] = cb;
      return lab;
    }
    var hasItems = plan.newItems.length || plan.diffItems.length;
    if (parsed.items.length) {
      var sec = el('div', 'modal-sec');
      sec.appendChild(el('h3', null, '🗂️ 저장 기록 ' + parsed.items.length + '개'));
      sec.appendChild(infoList([
        '새 기록: ' + plan.newItems.length + '개',
        plan.sameItems ? '이미 있는 기록: ' + plan.sameItems + '개 (건너뜀)' : '',
        plan.diffItems.length ? '같은 기록인데 내용이 다른 것: ' + plan.diffItems.length + '개 (기본: 건너뜀)' : ''
      ]));
      if (hasItems) sec.appendChild(check('impItems', '새 기록 불러오기', pick.ctx !== 'channels' || !parsed.channels.length));
      if (plan.diffItems.length) sec.appendChild(check('impItemCopies', '내용이 다른 기록도 사본으로 추가 (지금 기록은 그대로)', false));
      body.push(sec);
    }
    var hasChs = plan.newChs.length || plan.diffChs.length;
    if (parsed.channels.length) {
      var cs = el('div', 'modal-sec');
      cs.appendChild(el('h3', null, '🎬 채널 ' + parsed.channels.length + '개'));
      cs.appendChild(infoList([
        '새 채널: ' + plan.newChs.length + '개' + (plan.nameClash ? ' (이름이 같은 채널 ' + plan.nameClash + '개는 이름 뒤에 ‘(가져옴)’을 붙여요)' : ''),
        plan.sameChs ? '이미 있는 채널: ' + plan.sameChs + '개 (건너뜀)' : '',
        plan.diffChs.length ? '같은 채널인데 설정이 다른 것: ' + plan.diffChs.length + '개 (기본: 건너뜀)' : ''
      ]));
      if (plan.newChs.length) {
        var lst = el('div', 'check-list');
        plan.newChs.forEach(function (c) { lst.appendChild(check('impCh-' + c.id, (c.emoji ? c.emoji + ' ' : '') + c.name + (c.archived ? ' (보관됨)' : ''), true)); });
        cs.appendChild(el('p', 'hint small', '불러올 채널을 고르세요.'));
        cs.appendChild(lst);
      }
      if (plan.diffChs.length) cs.appendChild(check('impChCopies', '설정이 다른 채널도 사본으로 추가 (보관된 채널에 넣어요, 지금 채널은 그대로)', false));
      body.push(cs);
    }
    if (!hasItems && !hasChs) {
      var none = '새로 불러올 기록이 없습니다. (이미 모두 있음)';
      toast(none);
      setStatus(statusTarget(), 'info', 'ℹ️ ' + none + ' 바뀐 것은 없어요.');
      body.push(el('p', 'status-box info', 'ℹ️ 이 파일의 내용은 이미 모두 있어요. 바뀐 것은 없어요.'));
      showModal({ title: '새로 불러올 내용이 없어요', body: body, actions: [{ id: 'modalOk', label: '확인', cls: 'btn primary' }] });
      return;
    }
    body.push(el('p', 'hint small', '🛡️ 지금 있는 기록과 채널은 지우거나 바꾸지 않아요. 고른 새 항목만 더해요.'));
    showModal({
      title: '백업 불러오기 미리보기',
      body: body,
      actions: [
        { id: 'modalOk', label: '불러오기', cls: 'btn primary', onClick: function () {
          var choice = {
            items: opts.impItems ? opts.impItems.checked : false,
            itemCopies: opts.impItemCopies ? opts.impItemCopies.checked : false,
            chIds: plan.newChs.filter(function (c) { return opts['impCh-' + c.id] && opts['impCh-' + c.id].checked; }).map(function (c) { return c.id; }),
            chCopies: opts.impChCopies ? opts.impChCopies.checked : false
          };
          setTimeout(function () { applyImport(parsed, choice); }, 0);
        } },
        { id: 'modalCancel', label: '취소', cls: 'btn ghost', onClick: function () { importCancelled(); } }
      ],
      onClose: importCancelled
    });
  }
  function importCancelled() {
    var msg = '불러오기를 취소했어요. 아무것도 바뀌지 않았어요.';
    toast(msg);
    setStatus(statusTarget(), 'info', '↩️ ' + msg);
  }

  function applyImport(parsed, choice) {
    // 확인 사이에 다른 탭이 바꿨을 수 있으므로 다시 계산
    var plan = planImport(parsed);
    var addItems = [];
    if (choice.items) addItems = plan.newItems.slice();
    if (choice.itemCopies) plan.diffItems.forEach(function (s) {
      var c = JSON.parse(JSON.stringify(s));
      c.id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      addItems.push(c);
    });
    var addChs = plan.newChs.filter(function (c) { return choice.chIds.indexOf(c.id) >= 0; });
    var copyChs = choice.chCopies ? plan.diffChs : [];

    var beforeSaved = readSaved();
    var savedOk = true;
    if (addItems.length) {
      var next = beforeSaved.concat(addItems);
      next.sort(function (a, b) { return (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt); });
      savedOk = saveJSON(KEY_SAVED, next);
    }
    var chOk = true, renamed = 0;
    if (savedOk && (addChs.length || copyChs.length || Object.keys(parsed.removed).length)) {
      chOk = mutateChannels(function (st) {
        var names = {};
        st.list.forEach(function (c) { names[c.name.trim()] = true; });
        addChs.forEach(function (c) {
          if (st.list.some(function (k) { return k.id === c.id; })) return;
          var n = JSON.parse(JSON.stringify(c));
          if (names[n.name.trim()]) { n.name = clip(n.name + ' (가져옴)', 60); renamed++; }
          names[n.name.trim()] = true;
          delete st.removed[n.id];
          st.list.push(n);
        });
        copyChs.forEach(function (c) {
          var n = JSON.parse(JSON.stringify(c));
          n.id = newChId(); n.name = clip(n.name + ' (가져옴)', 60); n.archived = true; n.builtin = '';
          st.list.push(n);
        });
        // 삭제된 채널 이름 기록은 비어 있는 것만 더함 (기존 것은 그대로)
        Object.keys(parsed.removed).forEach(function (id) {
          if (!st.removed[id] && !st.list.some(function (k) { return k.id === id; })) st.removed[id] = parsed.removed[id];
        });
      });
      if (!chOk && addItems.length) saveJSON(KEY_SAVED, beforeSaved); // 채널 저장 실패 → 기록도 원래대로
    }
    refreshSaved();
    renderSaved();
    refreshChannelViews();
    if (!savedOk || !chOk) {
      importFail('저장 공간이 부족하거나 저장이 막혀 있어 불러오지 못했어요.');
      return;
    }
    var parts = [];
    if (addItems.length) parts.push('기록 ' + addItems.length + '개');
    if (addChs.length) parts.push('채널 ' + addChs.length + '개');
    if (copyChs.length) parts.push('채널 사본 ' + copyChs.length + '개(보관됨)');
    var skipped = plan.sameItems + plan.sameChs + (choice.itemCopies ? 0 : plan.diffItems.length) + (choice.chCopies ? 0 : plan.diffChs.length);
    var msg = parts.length ? '⬆️ ' + parts.join(', ') + '를 불러왔습니다.' : '선택한 항목이 없어 아무것도 불러오지 않았어요.';
    toast(msg);
    setStatus(statusTarget(), parts.length ? 'ok' : 'info', (parts.length ? '✅ ' : 'ℹ️ ') + msg.replace(/^⬆️ /, '') + (skipped ? ' 이미 있거나 고르지 않은 항목 ' + skipped + '개는 건너뛰었어요.' : ''));
    showModal({
      title: parts.length ? '✅ 불러오기 완료' : 'ℹ️ 불러온 항목 없음',
      body: [infoList([
        addItems.length ? '저장 기록 ' + addItems.length + '개를 더했어요.' : '',
        addChs.length ? '채널 ' + addChs.length + '개를 더했어요.' + (renamed ? ' (이름이 같은 ' + renamed + '개는 ‘(가져옴)’을 붙였어요)' : '') : '',
        copyChs.length ? '설정이 다른 채널 ' + copyChs.length + '개를 사본으로 보관했어요.' : '',
        skipped ? '이미 있거나 고르지 않은 항목 ' + skipped + '개는 건너뛰었어요.' : '',
        '원래 있던 기록과 채널은 그대로예요.'
      ])],
      actions: [{ id: 'modalOk', label: '확인', cls: 'btn primary' }]
    });
  }

  // ---- 브라우저별 저장 공간 안내 ----
  function browserName() {
    if (/NAVER\(inapp/i.test(UA)) return '네이버 앱';
    if (/KAKAOTALK/i.test(UA)) return '카카오톡 안의 브라우저';
    if (/SamsungBrowser/i.test(UA)) return '삼성 인터넷';
    if (IN_APP) return '앱 안의 브라우저';
    if (/Chrome\//i.test(UA)) return '크롬';
    return '이 브라우저';
  }
  function renderMoveGuide() {
    var n = readSaved().length;
    $('#moveHere').textContent = '지금 쓰는 곳: ' + browserName() + ' · 여기에 저장된 기록 ' + n + '개, 채널 ' + chStore.list.length + '개';
    var url = /^https?:$/.test(location.protocol) ? location.origin + location.pathname : '';
    $('#moveUrl').textContent = url || 'GitHub Pages 주소';
  }

  // ---- 접고 펼치는 안내 (홈 화면 추가 방법, 브라우저 옮기기) ----
  $$('.fold-toggle').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var body = document.getElementById(btn.getAttribute('aria-controls'));
      var open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      body.classList.toggle('hidden', !open);
      if (open && body.scrollIntoView) {
        try { body.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { body.scrollIntoView(false); }
      }
    });
  });

  // ---------- 다른 탭과 동기화 ----------
  // 다른 탭이 작성 내용을 저장했을 때
  //  · 이 탭에 고친 내용이 없으면 → 최신 내용을 그대로 불러옴
  //  · 이 탭에도 고친 내용이 있으면 → 덮어쓰지 않고 안내 막대로 선택하게 함
  function syncDraftFromStorage() {
    var stored = loadJSON(KEY_DRAFT, null);
    var rev = draftRev(stored);
    if (!stored || rev === baseRev) return;
    if (dirty) { showSyncBar(); return; }
    adoptStored(stored, false);
  }
  function adoptStored(stored, keepLocal) {
    if (keepLocal) addRecovery(state, 'this-tab');
    state = normalizeDraft(stored);
    state.id = stored.id ? String(stored.id) : null;
    baseRev = draftRev(stored);
    dirty = false;
    fillForm();
    renderUndo();
    hideSyncBar();
    if ($('#tab-home').classList.contains('active')) renderHome();
  }

  function showSyncBar() { $('#syncBar').classList.remove('hidden'); }
  function hideSyncBar() { $('#syncBar').classList.add('hidden'); }
  $('#syncLoad').addEventListener('click', function () {
    var stored = loadJSON(KEY_DRAFT, null);
    if (stored) adoptStored(stored, true);
    toast('다른 탭의 내용을 불러왔어요. 이 탭의 내용은 저장함 > 복구함에 보관했어요.');
  });
  $('#syncKeep').addEventListener('click', function () {
    hideSyncBar();
    writeDraft(); // 다른 탭 내용은 복구함에 보관된 뒤 이 탭 내용이 기록됨
    toast('이 탭의 내용을 유지해요. 다른 탭의 내용은 저장함 > 복구함에 보관했어요.');
  });

  window.addEventListener('storage', function (e) {
    if (e.key === KEY_SAVED || e.key === null) {
      refreshSaved();
      renderSaved();
      if ($('#tab-home').classList.contains('active')) renderHome();
    }
    if (e.key === KEY_DRAFT || e.key === null) syncDraftFromStorage();
    if (e.key === KEY_UNDO || e.key === null) renderUndo();
    if (e.key === KEY_RECOVER || e.key === null) renderRecovery();
    if (e.key === KEY_CHANNELS || e.key === null) {
      // 다른 탭에서 채널을 추가·수정·보관·삭제함 → 이 탭 화면에도 반영 (고치던 설정 화면은 그대로 두고 알림)
      chStore = readChannelStore(false) || chStore;
      refreshChannelViews();
    }
    if (e.key === KEY_PREFS) {
      prefs = normalizePrefs(loadJSON(KEY_PREFS, null));
      applyTheme();
      prefillEl.checked = !!prefs.prefill;
      $$('.ai-select input').forEach(function (cb) { cb.checked = isEnabled(cb.value); });
      applyEnabled();
    }
  });

  // 앱 전환(AI 앱 갔다가 돌아오기) 직전: 이 탭에서 고친 내용만 즉시 저장
  // 다시 보일 때: 그사이 다른 탭이 저장한 내용이 있는지 확인
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') writeDraft();
    else syncDraftFromStorage();
  });
  window.addEventListener('pagehide', function () { writeDraft(); });

  // ---------- 복구함 화면 (저장함 탭) ----------
  var RECOVER_REASON = {
    'other-tab': '다른 탭과 겹쳐서 보관',
    'this-tab': '다른 탭 내용을 불러오기 전 보관',
    'before-restore': '복구 전 작성 중이던 내용'
  };
  function renderRecovery() {
    var list = readRecovery();
    var box = $('#recoverCard');
    box.classList.toggle('hidden', list.length === 0);
    $('#recoverCount').textContent = list.length + '개';
    var ul = $('#recoverList');
    ul.innerHTML = '';
    list.forEach(function (r) {
      var d = normalizeDraft(r.draft);
      var li = document.createElement('li');
      li.className = 'recover-item';
      var meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = (toTime(r.at) ? formatDate(r.at) : '') + ' · ' + (RECOVER_REASON[r.reason] || '보관');
      var title = document.createElement('div');
      title.className = 'title';
      var chl = channelLabel(d);
      title.textContent = (chl ? chl + ' — ' : '') + (shorten(d.question, 80) || '(질문 없음)');
      var info = document.createElement('div');
      info.className = 'meta';
      info.textContent = '답변 ' + AI_KEYS.filter(function (k) { return (d.answers[k] || '').trim(); }).length + '개' + ((d.memo || '').trim() ? ' · 메모 있음' : '');
      var row = document.createElement('div');
      row.className = 'row';
      row.appendChild(makeBtn('불러오기', 'btn sm primary', function () { restoreRecovery(r.id); }));
      row.appendChild(makeBtn('저장함에 저장', 'btn sm', function () { saveRecovery(r.id); }));
      row.appendChild(makeBtn('삭제', 'btn sm danger', function () { removeRecovery(r.id, true); }));
      li.appendChild(meta); li.appendChild(title); li.appendChild(info); li.appendChild(row);
      ul.appendChild(li);
    });
  }
  function findRecovery(id) {
    var list = readRecovery();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function removeRecovery(id, ask) {
    if (ask && !confirm('복구함에서 이 내용을 삭제할까요?')) return;
    saveJSON(KEY_RECOVER, readRecovery().filter(function (r) { return r.id !== id; }));
    renderRecovery();
  }
  function restoreRecovery(id) {
    var r = findRecovery(id);
    if (!r) { renderRecovery(); return; }
    // 지금 작성 중인 내용도 잃지 않도록 먼저 복구함에 보관
    if (hasContent(state) && draftSig(state) !== draftSig(normalizeDraft(r.draft))) addRecovery(state, 'before-restore');
    state = normalizeDraft(r.draft);
    state.id = r.draft.id ? String(r.draft.id) : null;
    removeRecovery(id, false);
    fillForm();
    commitDraft();
    showTab('compare');
    toast('복구함의 내용을 불러왔어요.');
  }
  function saveRecovery(id) {
    var r = findRecovery(id);
    if (!r) { renderRecovery(); return; }
    var d = normalizeDraft(r.draft);
    var now = Date.now();
    var item = { id: 's' + now.toString(36) + Math.random().toString(36).slice(2, 6), createdAt: now, question: d.question, answers: d.answers, best: d.best, memo: d.memo };
    if (d.channel) { item.channel = d.channel; if (d.task) item.task = d.task; snapChannel(item); }
    refreshSaved();
    var before = saved.slice();
    saved.unshift(item);
    if (!saveJSON(KEY_SAVED, saved)) { saved = before; return; }
    removeRecovery(id, false);
    renderSaved();
    toast('💾 저장함에 저장했어요.');
  }

  // ---------- 초기화 ----------
  applyTheme();
  fillForm();
  applyEnabled();
  renderUndo();
  renderRecovery();
  showTab(routeFromHash());
  if (chBroken) toast('⚠️ 채널 설정을 읽을 수 없어 기본 채널로 다시 시작했어요. (원본은 따로 보관했어요)');

  // 오프라인 지원 / 홈 화면 설치 (https 또는 localhost 에서만 동작)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
