/* =========================================================
   AI 트리플 스튜디오 - 순수 JavaScript (API·서버 없음)
   모든 데이터는 이 브라우저의 localStorage 에만 저장됩니다.
   ========================================================= */
(function () {
  'use strict';

  // ---------- 설정 ----------
  var AIS = {
    claude:  { name: 'Claude',  url: 'https://claude.ai/',           prefill: 'https://claude.ai/new?q=', pkg: 'com.anthropic.claude' },
    chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/',         prefill: 'https://chatgpt.com/?q=', pkg: 'com.openai.chatgpt' },
    gemini:  { name: 'Gemini',  url: 'https://gemini.google.com/', prefill: null, pkg: 'com.google.android.apps.bard' }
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
    'subtitle', 'shooting', 'media', 'mustInclude', 'forbidden', 'lastLine', 'warning', 'descRule', 'hashtagRule', 'custom', 'topicLabel', 'highlights', 'finalFormat',
    'mode', 'roleTopic', 'roleResearch', 'roleScript', 'roleCheck', 'roleTitle', 'roleFinal'];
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
    if (!CHX.MODES[n.mode]) n.mode = '';
    CHX.ROLE_IDS.forEach(function (r) { var k = CHX.ROLE_KEY[r]; if (AI_KEYS.indexOf(n[k]) < 0) n[k] = ''; });
    n.color = /^#[0-9a-fA-F]{6}$/.test(c.color || '') ? c.color.toLowerCase() : PALETTE[8];
    n.verify = c.verify === true;
    n.archived = c.archived === true;
    n.builtin = CHX.defaultById(c.builtin) ? c.builtin : '';
    n.createdAt = toTime(c.createdAt) || Date.now();
    n.updatedAt = toTime(c.updatedAt) || n.createdAt;
    if (Array.isArray(c.formats) && c.formats.length) { var fs = c.formats.map(normFmt).filter(Boolean).slice(0, 50); if (fs.length) n.formats = fs; }
    n.tasks = {};
    TASK_IDS.forEach(function (id) {
      var t = c.tasks && c.tasks[id] && typeof c.tasks[id] === 'object' ? c.tasks[id] : {};
      n.tasks[id] = { title: clip(t.title, 60), sub: clip(t.sub, 80), label: clip(t.label, 20), icon: clip(t.icon, 8), note: clip(t.note, 3000) };
    });
    return n;
  }
  // 영상 포멧 한 개 (채널에 저장한 포멧 · 프로젝트에 이번만 적용한 포멧)
  function normFmt(f) {
    if (!f || typeof f !== 'object') return null;
    var n = { id: SAFE_ID.test(String(f.id || '')) ? String(f.id) : 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: clip(f.name, 40).replace(/\s+/g, ' ').trim() };
    if (!n.name) return null;
    CHX.FMT_FIELDS.forEach(function (k) { n[k] = clip(f[k], CH_MAX[k] || 3000); });
    if (n.format && !CHX.FORMATS[n.format]) n.format = '';
    n.note = clip(f.note, 4000);
    n.at = toTime(f.at) || Date.now();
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
    return { id: null, question: '', answers: { claude: '', chatgpt: '', gemini: '' }, best: null, memo: '', channel: null, task: null, project: null, step: null,
      notes: { claude: '', chatgpt: '', gemini: '' }, unpick: [], rid: newRid() };
  }
  // 4단계: 빠른 질문의 종합·검증 기록을 묶는 번호
  function newRid() { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function normNotes(x) { var o = { claude: '', chatgpt: '', gemini: '' }; AI_KEYS.forEach(function (k) { o[k] = x && typeof x[k] === 'string' ? x[k].slice(0, 2000) : ''; }); return o; }
  function normUnpick(x) { return Array.isArray(x) ? AI_KEYS.filter(function (k) { return x.indexOf(k) >= 0; }) : []; }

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
    // 3단계: 연결된 프로젝트와 작업 단계 (없으면 프로젝트 밖의 작성 내용)
    n.project = typeof d.project === 'string' && SAFE_ID.test(d.project) ? d.project : null;
    n.step = n.project && ['plan', 'research', 'script', 'title', 'final'].indexOf(d.step) >= 0 ? d.step : null;
    if (!n.step) n.project = null;
    // 4단계: 답변별 메모, 비교·종합에서 뺀 답변, 종합·검증 기록 묶음 번호
    n.notes = normNotes(d.notes);
    n.unpick = normUnpick(d.unpick);
    if (typeof d.rid === 'string' && SAFE_ID.test(d.rid)) n.rid = d.rid;
    return n;
  }

  function normalizePrefs(p) {
    var n = { theme: 'auto', prefill: false, openMode: 'web', enabled: { claude: true, chatgpt: true, gemini: true }, view: 'stack', single: 'claude', readCps: 0 };
    if (!p || typeof p !== 'object') return n;
    if (['auto', 'light', 'dark'].indexOf(p.theme) >= 0) n.theme = p.theme;
    n.prefill = p.prefill === true;
    if (p.openMode === 'app') n.openMode = 'app';
    if (p.enabled && typeof p.enabled === 'object') {
      AI_KEYS.forEach(function (k) { n.enabled[k] = p.enabled[k] !== false; });
      if (!AI_KEYS.some(function (k) { return n.enabled[k]; })) n.enabled = { claude: true, chatgpt: true, gemini: true };
    }
    if (p.view === 'single') n.view = 'single';
    if (AIS[p.single]) n.single = p.single;
    if (typeof p.readCps === 'number' && p.readCps >= 3 && p.readCps <= 9) n.readCps = p.readCps;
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
  // 2.1.3: 저장에 실패하면 화면 위에 계속 보이게 알리고, 다음 저장이 성공하면 '다시 저장됐어요'로 바꿈
  var saveFailed = 0;
  function saveStateShow() {
    var box = document.getElementById('saveState'); if (!box) return;
    if (saveFailed) {
      box.className = 'status-box save-state error';
      box.textContent = '⚠️ 방금 내용을 저장하지 못했어요. 지금 화면의 글은 남아 있지만 앱을 닫으면 사라질 수 있어요. 저장함에서 백업 파일을 받거나 오래된 기록을 정리한 뒤 다시 시도해 주세요.';
    } else if (navigator.onLine === false) {
      box.className = 'status-box save-state warn';
      box.textContent = '📴 인터넷이 끊겼어요. 작성 내용은 이 기기에 계속 저장돼요. AI 열기와 출처 확인은 인터넷이 다시 연결된 뒤에 할 수 있어요.';
    } else box.className = 'status-box save-state hidden';
  }
  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      if (saveFailed) { saveFailed = 0; saveStateShow(); toast('✅ 다시 저장됐어요.'); }
      return true;
    } catch (e) {
      if (!saveFailed) { saveFailed = Date.now(); saveStateShow(); }
      if (Date.now() - lastWarn > 5000) {
        lastWarn = Date.now();
        toast('⚠️ 저장 공간이 부족하거나 저장이 차단되었습니다. 백업 후 오래된 기록을 지워 주세요.');
      }
      return false;
    }
  }
  window.addEventListener('offline', saveStateShow);
  saveStateShow();
  window.addEventListener('online', function () { saveStateShow(); if (!saveFailed) toast('🌐 인터넷이 다시 연결됐어요.'); });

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
    return JSON.stringify([d.question || '', d.answers && d.answers.claude || '', d.answers && d.answers.chatgpt || '', d.answers && d.answers.gemini || '', d.memo || '', d.notes || null]);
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
      if (state.project && typeof pushDraftToProject === 'function' && PJ) pushDraftToProject(); // 프로젝트 단계에 자동 저장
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

  // 2.1.2: 입력칸을 화면에 보이게만 하고 잠깐 강조 (커서를 두지 않아 키보드가 올라오지 않음).
  //  키보드는 사용자가 입력칸을 직접 눌러 고칠 때만 뜸. 내용은 절대 바꾸지 않는다.
  function showField(x) {
    if (!x) return;
    if (x.scrollIntoView) {
      try { x.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { x.scrollIntoView(); }
    }
    x.classList.add('field-hint');
    setTimeout(function () { x.classList.remove('field-hint'); }, 1600);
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

    // 자동 읽기가 불가능한 환경: 입력칸을 보여 주고 ‘길게 눌러 붙여넣기’ 안내 (키보드는 사용자가 누를 때만)
    if (!canAutoRead()) {
      showField(textarea);
      showGuide(textarea, IN_APP ? 'inapp' : 'unsupported');
      return;
    }

    var p;
    try { p = navigator.clipboard.readText(); } catch (e) { p = Promise.reject(e); }
    withTimeout(p, CLIP_TIMEOUT).then(function (text) {
      if (typeof text !== 'string' || !text) {
        showField(textarea);
        showGuide(textarea, 'empty');
        return;
      }
      textarea.value = text;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      showField(textarea);
      if (onDone) onDone(); // 붙여넣은 답변은 바로 저장
      toast(onDone ? '붙여넣고 저장했어요.' : '붙여넣었습니다.');
    }).catch(function (err) {
      var denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      clipReadBlocked = true;
      showField(textarea);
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
    if (name === 'project') return '#project/' + currentProject;
    if (name === 'projects') return '#projects';
    if (name === 'prompts') return '#prompts';
    if (name === 'records') return '#records';
    return '#' + name;
  }

  // name: home | ask | compare | saved | channel | manage | chedit
  // push: true 이면 방문 기록을 남겨 휴대폰 '뒤로 가기'로 돌아올 수 있게 함
  // force: 채널 설정 화면의 저장 안 한 내용 확인을 건너뜀
  function showTab(name, push, force) {
    if (name === 'channel' && !findCh(currentChannel)) name = 'home';
    if (name === 'project' && !findProject(currentProject)) name = 'projects';
    if (currentTab === 'chedit' && name !== 'chedit' && !force && chForm && chForm.dirty) {
      if (!confirm('저장하지 않은 채널 설정이 있어요.\n저장하지 않고 나갈까요?')) {
        if (location.hash !== tabHash('chedit')) history.pushState(null, '', tabHash('chedit'));
        return false;
      }
      discardChForm();
    }
    $$('.tab-panel').forEach(function (p) { p.classList.toggle('active', p.id === 'tab-' + name); });
    var navName = ['channel', 'manage', 'chedit', 'project', 'projects', 'prompts'].indexOf(name) >= 0 ? 'home' : name === 'records' ? 'saved' : name;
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
    if (name === 'projects') renderProjects();
    if (name === 'project') renderProject();
    if (name === 'prompts') renderPrompts();
    if (name === 'compare') { renderQuestionPreview(); if (typeof renderReview === 'function' && RV) renderReview(); }
    if (name === 'saved') { refreshSaved(); renderSaved(); renderRecovery(); renderMoveGuide(); if (typeof renderFinals === 'function' && PJ) renderFinals(); if (typeof renderRecordsCard === 'function' && SV) renderRecordsCard(); }
    if (name === 'records') renderRecords();
    window.scrollTo(0, 0);
    var hash = tabHash(name);
    if (location.hash !== hash) {
      // 방문 기록 깊이를 함께 남김 → '뒤로' 버튼이 앱 밖으로 나가는지 알 수 있음
      if (push) history.pushState({ d: histDepth() + 1 }, '', hash);
      else history.replaceState({ d: histDepth() }, '', hash);
    }
    if (typeof saveUiSoon === 'function' && uiReady) saveUiSoon();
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
    m = /^project\/([a-z0-9-]+)$/.exec(h);
    if (m && findProject(m[1])) { currentProject = m[1]; return 'project'; }
    if (h === 'projects' || /^project\//.test(h)) return 'projects';
    if (h === 'prompts') return 'prompts';
    if (h === 'records') return 'records';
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
      showField(qEl);
    });
  });

  $('#copyQ').addEventListener('click', function () {
    copyText(qEl.value.trim()).then(function (ok) {
      if (ok) toast('✅ 질문을 복사했습니다.');
      else if (qEl.value.trim()) toast('복사에 실패했습니다. 직접 선택해 복사하세요.');
    });
  });
  $('#pasteQ').addEventListener('click', function () { pasteInto(qEl, function () { clearTimeout(draftTimer); writeDraft(); }); });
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
  var IS_ANDROID = /Android/i.test(navigator.userAgent || '');
  var openModeEl = $('#optOpenMode');
  openModeEl.value = prefs.openMode;
  openModeEl.addEventListener('change', function () { prefs.openMode = openModeEl.value === 'app' ? 'app' : 'web'; savePrefs(); toast(prefs.openMode === 'app' ? '📱 AI를 설치된 앱으로 열어요. (앱이 없으면 웹으로 열려요)' : '🌐 AI를 웹 새 창으로 열어요.'); });
  // 안드로이드 앱 열기 주소: 앱이 없으면 웹 주소로 열림
  function appIntentUrl(ai, webUrl) {
    var u = webUrl.replace(/^https:\/\//, '');
    return 'intent://' + u + '#Intent;scheme=https;package=' + ai.pkg + ';S.browser_fallback_url=' + encodeURIComponent(webUrl) + ';end';
  }

  function openAI(key, text, what) {
    var ai = AIS[key];
    var q = (typeof text === 'string' ? text : (state.question || '')).trim();
    var url = ai.url;
    if (prefs.prefill && ai.prefill && q && q.length <= PREFILL_MAX) {
      url = ai.prefill + encodeURIComponent(q);
    }

    // ① 창을 열기 "전에" 복사: 새 창이 열리면 이 화면이 포커스를 잃어
    //    클립보드 쓰기가 거부될 수 있으므로, 즉시 끝나는 방식(execCommand)을 먼저 쓴다.
    var copied = false;
    if (q) {
      copied = legacyCopy(q);
      // 앱 안 브라우저(네이버 등)는 execCommand가 '성공'이라 답해도 실제로 안 쓰는 경우가 있어 한 번 더 씀
      if (copied && navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
        try { navigator.clipboard.writeText(q).catch(function () { /* 첫 방법으로 복사됨 */ }); } catch (e) { /* 무시 */ }
      }
      if (!copied && navigator.clipboard && window.isSecureContext) {
        // 대체: 비동기 API 호출을 창 열기 전에 시작
        navigator.clipboard.writeText(q).catch(function () { showManualCopy(q, '질문'); });
        copied = true;
      }
    }

    // ② 고친 내용이 있으면 즉시 기록 (AI 앱으로 넘어가도 내용 유지, 고친 게 없으면 쓰지 않음)
    writeDraft();

    toast(q ? (copied ? (what ? '📋 ' + what + ' 복사 완료 (' + countText(q) + ') → ' + ai.name + '에 붙여넣기 하세요' : '📋 질문 복사 완료 → ' + ai.name + '에 붙여넣기 하세요') : '복사에 실패했습니다. 질문을 직접 복사하세요.')
            : ai.name + '을(를) 엽니다. 질문을 먼저 쓰면 자동 복사됩니다.');
    if (q && !copied) setTimeout(function () { showManualCopy(q, what || '질문'); }, 0);
    if (typeof saveUi === 'function') saveUi();

    // ③ 클릭 이벤트 안에서 바로 연다 (팝업 차단 방지). 세 AI 모두 같은 방식.
    //    앱으로 열기(안드로이드에서 고른 경우): 설치된 AI 앱을 열고, 앱이 없으면 웹 주소로 열림. 이 화면은 그대로 남음.
    if (prefs.openMode === 'app' && IS_ANDROID && ai.pkg) { location.href = appIntentUrl(ai, url); return; }
    //    웹 새 창(기본) ('noopener' 옵션을 주면 반환값이 항상 null 이라 직접 opener 를 끊는다)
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
    // 2.1.3: AI 이름을 누르면 질문을 복사하고 바로 그 AI를 엶 (‘열기 ↗’ 버튼과 같은 동작)
    var nameBtn = el('button', 'ai-name-btn', AIS[k].name + ' 답변 ↗'); nameBtn.type = 'button';
    nameBtn.setAttribute('aria-label', AIS[k].name + ' 열기 (질문 복사)');
    nameBtn.addEventListener('click', function () { openAI(k); });
    $('.ai-name', node).textContent = ''; $('.ai-name', node).appendChild(nameBtn);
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
      if (typeof renderPickInfo === 'function') renderPickInfo();
    });
    var note = $('.note', node), pick = $('.pick', node);
    note.setAttribute('aria-label', AIS[k].name + ' 답변 메모');
    note.value = (state.notes && state.notes[k]) || '';
    note.addEventListener('input', function () { state.notes[k] = note.value; saveDraft(); });
    pick.checked = state.unpick.indexOf(k) < 0;
    pick.addEventListener('change', function () { setPick(k, pick.checked); });
    $('.act-paste', node).addEventListener('click', function () { pasteInto(ta, function () { clearTimeout(draftTimer); writeDraft(); }); });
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
    var notes = { claude: '', chatgpt: '', gemini: '' };
    enabledKeys().forEach(function (k) { answers[k] = state.answers[k] || ''; notes[k] = (state.notes && state.notes[k]) || ''; });
    return {
      notes: notes,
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
    var pjn = item.projectName || (item.project && typeof findProject === 'function' && PJ && findProject(item.project) ? findProject(item.project).name : '');
    if (pjn) lines.push('프로젝트: ' + pjn + (item.stepId || item.step ? ' · ' + stepLabel(item.stepId || item.step) : ''));
    lines.push('');
    lines.push('【질문】');
    lines.push((item.question || '').trim() || '(없음)');
    AI_KEYS.forEach(function (k) {
      var a = (item.answers[k] || '').trim();
      if (!a) return;
      lines.push('');
      lines.push('【' + AIS[k].name + ' 답변】' + (item.best === k && (item.answers[k] || '').trim() ? ' ⭐최고' : ''));
      lines.push(a);
      if (item.notes && (item.notes[k] || '').trim()) lines.push('(내 메모) ' + item.notes[k].trim());
    });
    if ((item.memo || '').trim()) {
      lines.push('');
      lines.push('【나의 결론】');
      lines.push(item.memo.trim());
    }
    return lines.join('\n');
  }

  function hasContent(item) {
    return !!((item.question || '').trim() || AI_KEYS.some(function (k) { return (item.answers[k] || '').trim() || (item.notes && (item.notes[k] || '').trim()); }) || (item.memo || '').trim());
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
    if (AI_KEYS.some(function (k) { return (r.notes[k] || '').trim(); })) item.notes = r.notes;
    if (state.rid) item.rid = state.rid;
    if (r.channel) { item.channel = r.channel; if (r.task) item.task = r.task; snapChannel(item); }
    var proj = state.project ? findProject(state.project) : null;
    if (proj) { item.projectId = proj.id; item.projectName = proj.name; item.stepId = state.step; }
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
      if (proj) PJ.mutate(function (st) { var x = st.list.find(function (k) { return k.id === proj.id; }); if (!x) return false; x.steps[item.stepId].savedId = item.id; });
      toast(idx >= 0 ? '💾 기존 기록을 업데이트했습니다.' : '💾 저장함에 저장했습니다.');
    } else {
      saved = before; // 저장 실패 → 원래 목록으로 복구
    }
  });

  $('#newSession').addEventListener('click', function () {
    if (state.project) { if (!confirm('프로젝트 작업은 프로젝트에 저장되어 있어요.\n프로젝트 밖에서 새 질문을 시작할까요?')) return; writeDraft(); }
    else if (hasContent(state) && !confirm('현재 작성 중인 내용을 비우고 새로 시작할까요?\n(저장하지 않은 질문·답변은 사라집니다. 이미 저장한 종합·검증·출처 기록은 저장함 › 기록 보관함에 남아요)')) return;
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
      $('.note', card).value = (state.notes && state.notes[k]) || '';
      $('.pick', card).checked = state.unpick.indexOf(k) < 0;
    });
    renderBest();
    updateBadge();
    renderQuestionPreview();
    renderTaskLabel();
  }

  function renderTaskLabel() {
    if (typeof renderProjBars === 'function' && PJ) renderProjBars();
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
    if (state.project) writeDraft(); // 프로젝트 작업은 프로젝트에 저장해 두고
    state = normalizeDraft(s);
    state.id = s.id;
    state.project = null; state.step = null; // 저장함 기록은 프로젝트와 연결하지 않음 (프로젝트 내용을 덮어쓰지 않게)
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
      var ts = topicStats(c.id);
      if (ts.total) b.appendChild(el('span', 'ch-prog', '완료 ' + ts.done + '/' + ts.total + ' · ' + ts.rate + '%'));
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
    // 기록이 하나도 없으면(새 브라우저·새로 설치한 앱) 다른 브라우저 기록 옮기는 방법 안내
    var tpN = Object.keys(tpStore.byCh || {}).reduce(function (n, k) { return n + tpStore.byCh[k].length; }, 0);
    $('#moveHint').classList.toggle('hidden', !!(tpN || saved.length || (typeof PJ !== 'undefined' && PJ && PJ.data.list.length)));
    renderChannelGrid();
    renderHomeProjects();
    renderResume($('#resumeList'), $('#resumeCard'), null);
    renderResumeTop($('#resumeTop'), null);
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

  // ---- 제작 중인 작업 이어하기 (제작 완료한 작업은 빼고, 없으면 영역을 숨김) ----
  //  chId 가 있으면 그 채널만: 미완성 프로젝트 + 아직 프로젝트가 없는 '제작 중' 주제
  //  홈: 미완성 프로젝트 + 작성 중인 빠른 질문
  function projFinished(p) {
    if (scriptDone(p)) return true;
    var t = p.topicId ? findTopic(p.channel, p.topicId) : null;
    return !!t && t.status === 'done';
  }
  function unfinishedProjects(chId) {
    return PJ.data.list.filter(function (p) { return !p.archived && (!chId || p.channel === chId) && !projFinished(p); })
      .sort(function (a, b) { return b.updatedAt - a.updatedAt; });
  }
  function resumeMeta(p) {
    var st = projMode(p) ? stageOf(p) : null;
    var txt = p.steps.final.finalText.trim();
    return [st ? '지금 단계: ' + st.no + ' ' + st.title : stepLabel(p.step), txt && !scriptFmtOk(p) ? '🎞️ 포멧 변경 · 대본 다시 받기' : (txt ? '최종 대본 저장됨' : ''), formatDate(p.updatedAt)].filter(Boolean).join(' · ');
  }
  function renderResume(ul, card, chId) {
    if (!ul || !card) return;
    ul.innerHTML = '';
    var n = 0;
    unfinishedProjects(chId).slice(0, chId ? 10 : 5).forEach(function (p) {
      var ci = projChannelInfo(p), t = projTopic(p).title;
      var b = el('button', 'recent-item proj-item resume-item'); b.type = 'button'; b.dataset.project = p.id;
      paint(b, p.channel);
      b.appendChild(el('span', 'r-title', (ci.emoji ? ci.emoji + ' ' : '📁 ') + (t || p.name)));
      b.appendChild(el('span', 'r-meta', (chId ? '' : (ci.name || '') + ' · ') + resumeMeta(p)));
      b.addEventListener('click', function () { openProject(p.id); });
      var li = el('li'); li.appendChild(b); ul.appendChild(li); n++;
    });
    if (chId) {
      topicsOf(chId).filter(function (t) { return t.status === 'doing' && !sameTopicProjects(chId, t.id).length; }).forEach(function (t) {
        var b = el('button', 'recent-item resume-item'); b.type = 'button'; b.dataset.topic = t.id;
        b.appendChild(el('span', 'r-title', '🎯 ' + t.title));
        b.appendChild(el('span', 'r-meta', '제작 중 · 눌러서 대본 제작 시작'));
        b.addEventListener('click', function () { startProduction(chId, t.id); });
        var li = el('li'); li.appendChild(b); ul.appendChild(li); n++;
      });
    } else if (hasContent(state) && !state.project) {
      var qn = enabledKeys().filter(function (k) { return (state.answers[k] || '').trim(); }).length;
      var sinfo = channelInfo(state.channel);
      var b = el('button', 'recent-item resume-item'); b.type = 'button'; b.id = 'resumeQuick';
      b.appendChild(el('span', 'r-title', '✍️ 작성 중인 질문 ' + (state.question.trim() ? '“' + shorten(state.question, 30) + '”' : '')));
      b.appendChild(el('span', 'r-meta', [sinfo ? sinfo.name : '빠른 질문', '답변 ' + qn + '개'].join(' · ')));
      b.addEventListener('click', function () {
        var hasAnswer = AI_KEYS.some(function (k) { return (state.answers[k] || '').trim(); });
        showTab(hasAnswer ? 'compare' : 'ask');
      });
      var li = el('li'); li.appendChild(b); ul.appendChild(li); n++;
    }
    card.classList.toggle('hidden', !n);
  }
  // 2.1.3: 가장 최근에 하던 작업 하나를 맨 위에 크게 (제작 완료한 작업은 빼고 · 없으면 숨김)
  function renderResumeTop(btn, chId) {
    if (!btn) return;
    var p = unfinishedProjects(chId)[0] || null;
    btn.innerHTML = '';
    btn.onclick = null;
    if (p) {
      var ci = projChannelInfo(p), t = projTopic(p).title;
      btn.appendChild(el('span', 'rt-label', '▶ 하던 작업 이어서 하기'));
      btn.appendChild(el('span', 'rt-title', (ci.emoji ? ci.emoji + ' ' : '📁 ') + (t || p.name)));
      btn.appendChild(el('span', 'rt-meta', (chId ? '' : (ci.name || '') + ' · ') + resumeMeta(p)));
      btn.dataset.project = p.id;
      btn.onclick = function () { openProject(p.id); };
    } else if (!chId && hasContent(state) && !state.project) {
      btn.appendChild(el('span', 'rt-label', '▶ 작성하던 질문 이어서 하기'));
      btn.appendChild(el('span', 'rt-title', state.question.trim() ? '“' + shorten(state.question, 40) + '”' : '✍️ 작성 중인 질문'));
      btn.dataset.project = '';
      btn.onclick = function () { showTab(AI_KEYS.some(function (k) { return (state.answers[k] || '').trim(); }) ? 'compare' : 'ask'); };
    }
    // 내용이 채워지면 보이는 글자를 그대로 읽도록 고정 이름표를 뗌 (비어 있을 땐 HTML 검증용 이름표 유지)
    if (btn.onclick) { if (!btn.dataset.al) btn.dataset.al = btn.getAttribute('aria-label') || ''; btn.removeAttribute('aria-label'); }
    else if (btn.dataset.al) btn.setAttribute('aria-label', btn.dataset.al);
    btn.classList.toggle('hidden', !btn.onclick);
  }
  $('#recentAll').addEventListener('click', function () { showTab('saved'); });

  // 홈에서 채널을 열면 방문 기록을 남김 → 휴대폰 '뒤로 가기'와 ‘‹ 홈’ 버튼이 같은 동작
  function openChannel(id) {
    if (currentChannel !== id) { $('#chTopic').value = ''; $('#topicSearch').value = ''; topicQuery = ''; $('#chTools').open = false; $('#chInfo').open = false; }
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
    // 2-2단계: 고른 주제가 있으면 주제 칸에 넣어 둠 (직접 입력한 내용은 그대로)
    var ct = curTopic(c.id);
    if (ct && !$('#chTopic').value.trim()) $('#chTopic').value = ct.title;
    renderTopics();
    renderReco(c);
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
    if (taskId === 'idea') text = withExistingTopics(text, chId, false);

    if (state.project) writeDraft(); // 프로젝트 작업은 프로젝트에 남음
    var had = hasContent(state) && !state.project;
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
    m.classList.toggle('modal-wide', !!opts.wide);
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
    if (!confirm('‘' + c.name + '’ 채널을 보관할까요?\n· 홈 화면에서만 숨겨지고, 채널 관리 > 보관된 채널에서 언제든 복원할 수 있어요.\n· 이 채널로 만든 기록과 주제 목록은 그대로 남아요.')) return;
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
        '어느 쪽이든 이 채널로 만든 질문·답변·대본 기록, 작성 중인 내용, 주제 목록과 제작 상태는 지워지지 않아요.',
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
  var OPT_MODE = [['', '추천값 따르기'], ['simple', '⚡ 간편 제작 (5단계)'], ['precise', '🔬 정밀 제작 (8단계)'], ['free', '🗂️ 자유 진행 (기존 방식·장편)']];
  var OPT_MEDIA = [['', '지정 안 함'], ['both', '이미지·영상 모두 제작'], ['image', '이미지만 제작'], ['video', '영상만 제작'], ['none', '제작 안 함 (음성·글 중심)']];
  var EMOJIS = ['📺', '🎬', '🎙️', '📚', '💡', '🏥', '💪', '🌿', '✈️', '🐶', '🎮', '🎵'];
  // 화면에 보일 설정 항목 (필수는 채널 이름 하나뿐)
  var CH_FORM = [
    { id: 'basic', title: '기본 정보', open: true, fields: [
      { k: 'name', label: '채널 이름 (필수)', type: 'text', max: 60, ph: '예) 건강 상식 쇼츠', hint: '필수는 이 칸 하나예요. 이름만 쓰고 저장해도 돼요.' },
      { k: 'desc', label: '채널 설명 (선택)', type: 'text', max: 200, ph: '예) 40~60대를 위한 쉬운 건강 상식' }
    ] },
    { id: 'look', title: '아이콘·색상·화면 표시', fields: [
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
      { k: 'shooting', label: '촬영 방법', type: 'lines', ph: '예) 손만 나오는 탑뷰 촬영' },
      { k: 'finalFormat', label: '최종 대본 구성 항목', type: 'lines', ph: '예) 유튜브 제목 / 장면별 자막 / 내레이션 / 설명란 / 해시태그 (한 줄에 하나씩)',
        phFn: function (d) { var t = CHX.finalFormatText(d); return t ? '비워 두면 기본 구성:\n' + t : ''; },
        hint: '⑤ 최종 대본 제작 요청에 들어가요. 비워 두면 기본 채널은 처음 정한 기본 구성을, 새 채널은 위 설정으로 만든 구성을 써요. 마지막 줄 고정 문구·촬영 표기는 위 항목에서 그대로 가져와요.' }
    ] },
    { id: 'phrases', title: '꼭 넣을 문구·금지 표현', fields: [
      { k: 'mustInclude', label: '필수 포함 문구', type: 'lines', ph: '한 줄에 하나씩', hint: '대본 초안 질문에 “반드시 그대로 넣기”로 들어가요.' },
      { k: 'forbidden', label: '금지 표현', type: 'lines', ph: '한 줄에 하나씩' },
      { k: 'lastLine', label: '대본 마지막 줄 고정 문구', type: 'text', max: 200, ph: '예) 구독과 좋아요 부탁드려요', hint: '대본 초안 질문에 “마지막 줄은 반드시 이 문구 그대로”로 들어가요. 띄어쓰기까지 그대로 써요.' }
    ] },
    { id: 'verify', title: '사실 검증', fields: [
      { k: 'verify', label: '사실 검증 필수 채널', type: 'check', hint: '켜면 질문에 [확인 필요] 표시 요청이 들어가요. 이 설정을 켜도 앱이 사실을 확인해 주지는 않아요. 사실 확인은 공식 자료로 직접 하고, 출처 관리에서 직접 확인한 출처만 ‘출처 확인 완료’로 바꾸세요.' },
      { k: 'warning', label: '채널 화면 주의 문구', type: 'area', ph: '예) 금액은 공식 자료로 꼭 확인하세요' }
    ] },
    { id: 'upload', title: '설명란·해시태그', fields: [
      { k: 'descRule', label: '설명란 작성 규칙', type: 'lines', ph: '예) 첫 줄에 핵심 요약, 출처 표기' },
      { k: 'hashtagRule', label: '해시태그 작성 규칙', type: 'lines', ph: '예) 5개 이내, #쇼츠 포함' }
    ] },
    { id: 'flow', title: '제작 방식·AI 역할', fields: [
      { k: 'mode', label: '기본 제작 모드', type: 'select', opts: OPT_MODE,
        hint: '새 프로젝트를 만들 때 처음 골라져 있는 모드예요. 프로젝트마다 바꿀 수 있어요. 비워 두면 추천값(정책·경제·역사 = 정밀, 생활꿀팁·요리 = 간편, 오디오 드라마 = 자유 진행, 새 채널은 사실 검증 필수면 정밀).' }
    ].concat(CHX.ROLE_IDS.map(function (r) {
      return { k: CHX.ROLE_KEY[r], label: CHX.ROLE_NAME[r] + ' AI', type: 'select', opts: [['', '추천값 (' + AIS[CHX.ROLE_DEFAULT[r]].name + ')']].concat(AI_KEYS.map(function (k) { return [k, AIS[k].name]; })),
        hint: r === 'final' ? '추천값일 뿐이에요. 대본 작성 AI와 사실 검증 AI를 다르게 두면 서로의 실수를 찾기 좋아요. 앱이 AI 답변을 가져오지는 않아요. 답변은 직접 붙여넣어요.' : '' };
    })) },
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
    chAiForget();
  }

  // ---- 2.1.3: AI 답변 한 번 붙여넣기로 채널 설정 채우기 ----
  //  기기 안에서 정해진 항목만 읽음 (서버·외부 API 없음) → 바뀌는 항목 미리보기 → 고른 항목만 화면에 채움 → 💾 저장을 눌러야 저장
  //  비었거나 '없음'·잘못된 값은 버려서 기존 값을 지우거나 덮어쓰지 않음. 기존 채널의 이미 채운 항목은 기본으로 고르지 않음
  var KEY_CHAI = 'ats.chai.v1'; // (sessionStorage) 붙여넣은 AI 답변 (AI 앱에 다녀와도 유지)
  var CHAI = { card: $('#chAiFill'), parsed: null };
  function chAiKey() { return chForm ? (chForm.isNew ? 'new' : chForm.id) : ''; }
  function chAiLoad() {
    try { var x = JSON.parse(sessionStorage.getItem(KEY_CHAI) || 'null'); return x && x.key === chAiKey() ? x : null; } catch (e) { return null; }
  }
  function chAiKeep() {
    if (!chForm) return;
    try { sessionStorage.setItem(KEY_CHAI, JSON.stringify({ key: chAiKey(), ans: $('#chAiAns').value, idea: $('#chAiIdea').value, at: Date.now() })); } catch (e) { /* 무시 */ }
  }
  function chAiForget() {
    try { sessionStorage.removeItem(KEY_CHAI); } catch (e) { /* 무시 */ }
    CHAI.parsed = null;
    $('#chAiAns').value = ''; $('#chAiIdea').value = '';
    $('#chAiPreview').innerHTML = ''; $('#chAiPreview').classList.add('hidden');
    $('#chAiStatus').className = 'status-box hidden';
  }
  function chAiRender() {
    var x = chAiLoad();
    $('#chAiAns').value = x ? x.ans || '' : '';
    $('#chAiIdea').value = x ? x.idea || '' : '';
    $('#chAiIdea').placeholder = chForm && chForm.data.desc ? chForm.data.desc : '예) 50~70대를 위한 쉬운 건강 상식 쇼츠';
    CHAI.parsed = null;
    $('#chAiPreview').innerHTML = ''; $('#chAiPreview').classList.add('hidden');
    $('#chAiStatus').className = 'status-box hidden';
  }
  function chAiQuestion() {
    var d = chForm ? chForm.data : {};
    return CHX.buildChSetupPrompt({ name: (d.name || '').trim(), idea: $('#chAiIdea').value.trim() || (d.desc || '').trim() });
  }
  $('#chAiIdea').addEventListener('input', chAiKeep);
  $('#chAiAns').addEventListener('input', function () { chAiKeep(); if (CHAI.parsed) { CHAI.parsed = null; $('#chAiPreview').classList.add('hidden'); } });
  $$('[data-chai-open]').forEach(function (b) {
    b.addEventListener('click', function () { if (!chForm) return; chAiKeep(); keepChFormQuiet(); openAI(b.dataset.chaiOpen, chAiQuestion(), '채널 설정 질문'); });
  });
  $('#chAiCopyQ').addEventListener('click', function () { if (chForm) copyOrManual(chAiQuestion(), '채널 설정 질문'); });
  $('#chAiPaste').addEventListener('click', function () {
    var ta = $('#chAiAns');
    if (ta.value.trim() && !confirm('이미 붙여넣은 답변이 있어요.\n새로 붙여넣은 내용으로 바꿀까요?')) return;
    pasteInto(ta, function () { chAiKeep(); if (ta.value.trim()) chAiPreview(); });
  });
  $('#chAiRead').addEventListener('click', chAiPreview);
  function chAiShow(v, k) {
    if (v === true) return '예 (켜기)';
    if (v === false) return '아니오 (끄기)';
    v = String(v || '');
    var sel = { gender: OPT_GENDER, format: OPT_FORMAT, media: OPT_MEDIA, mode: OPT_MODE }[k];
    if (sel) { var o = sel.find(function (x) { return x[0] === v; }); if (o && v) return o[1]; }
    return v.trim() ? v : '(비어 있음)';
  }
  function chAiPreview() {
    if (!chForm) return;
    var text = $('#chAiAns').value;
    var box = $('#chAiPreview');
    box.innerHTML = '';
    if (!text.trim()) { box.classList.add('hidden'); setStatus('#chAiStatus', 'warn', 'AI 답변을 먼저 붙여넣어 주세요.'); return; }
    var r = CHX.parseChSetup(text), d = chForm.data, rows = [], same = 0;
    Object.keys(r.fields).forEach(function (k) {
      var nv = r.fields[k], cv = d[k];
      if (k === 'verify' ? (cv === true) === nv : String(cv || '').trim() === String(nv).trim()) { same++; return; }
      var filled = k === 'verify' ? cv === true : String(cv || '').trim() !== '';
      rows.push({ k: k, label: r.labels[k], cur: cv, nv: nv, def: chForm.isNew ? true : !filled });
    });
    CHAI.parsed = { rows: rows, sig: textSig(text) };
    if (!r.found) {
      box.classList.add('hidden');
      setStatus('#chAiStatus', 'error', '읽을 수 있는 항목이 없어요. AI에게 보낸 질문의 [답변 형식] 그대로 답했는지 확인해 주세요. 지금 설정은 그대로예요.');
      return;
    }
    box.classList.remove('hidden');
    box.appendChild(el('p', 'field-label', '바뀌는 항목 ' + rows.length + '개' + (same ? ' · 지금과 같은 항목 ' + same + '개' : '')));
    if (!chForm.isNew && rows.some(function (x) { return !x.def; })) box.appendChild(el('p', 'hint small', '이미 채워 둔 항목은 기본으로 고르지 않았어요. 바꾸려면 직접 체크하세요.'));
    var ul = el('ul', 'ai-fill-list'); ul.id = 'chAiRows';
    rows.forEach(function (x) {
      var li = el('li', 'ai-fill-row');
      var lab = el('label', 'check-row');
      var cb = el('input'); cb.type = 'checkbox'; cb.id = 'chAiRow-' + x.k; cb.dataset.k = x.k; cb.checked = x.def;
      lab.appendChild(cb); lab.appendChild(el('span', 'ai-fill-name', x.label));
      li.appendChild(lab);
      li.appendChild(el('p', 'ai-fill-old', '지금: ' + chAiShow(x.cur, x.k)));
      li.appendChild(el('p', 'ai-fill-new', '새 값: ' + chAiShow(x.nv, x.k)));
      ul.appendChild(li);
    });
    box.appendChild(ul);
    if (r.invalid.length) {
      var iv = el('div', 'status-box warn');
      iv.appendChild(el('p', null, '읽지 않은 항목 ' + r.invalid.length + '개 (지금 값 그대로 둬요)'));
      var il = el('ul', 'ai-fill-bad');
      r.invalid.forEach(function (x) { il.appendChild(el('li', null, x.label + ': ' + x.value + ' → ' + x.reason)); });
      iv.appendChild(il); box.appendChild(iv);
    }
    var row = el('div', 'row wrap');
    var ap = makeBtn('✅ 고른 항목 채우기', 'btn primary', chAiApply); ap.id = 'chAiApply'; ap.disabled = !rows.length;
    row.appendChild(ap);
    var cn = makeBtn('닫기', 'btn ghost', function () { box.classList.add('hidden'); CHAI.parsed = null; }); cn.id = 'chAiCancel';
    row.appendChild(cn);
    box.appendChild(row);
    setStatus('#chAiStatus', 'ok', rows.length ? '아래에서 확인하고 ‘✅ 고른 항목 채우기’를 누르세요. 아직 저장 전이에요.' : '바뀌는 항목이 없어요. 지금 설정과 같아요.');
  }
  function chAiApply() {
    if (!chForm || !CHAI.parsed) return;
    if (CHAI.parsed.sig !== textSig($('#chAiAns').value)) { chAiPreview(); toast('답변이 바뀌어 미리보기를 다시 만들었어요.'); return; }
    var picked = CHAI.parsed.rows.filter(function (x) { var cb = $('#chAiRow-' + x.k); return cb && cb.checked; });
    if (!picked.length) { toast('채울 항목을 하나 이상 골라 주세요.'); return; }
    var opened = {};
    picked.forEach(function (x) {
      chForm.data[x.k] = x.nv;
      CH_FORM.forEach(function (sec) { if (sec.fields.some(function (f) { return f.k === x.k; })) opened[sec.id] = true; });
    });
    Object.keys(opened).forEach(function (id) { chForm.open[id] = true; });
    keepChForm();
    var ans = $('#chAiAns').value, idea = $('#chAiIdea').value;
    renderChForm();
    $('#chAiAns').value = ans; $('#chAiIdea').value = idea; chAiKeep();
    setStatus('#chEditNotice', 'warn', '🤖 ' + picked.length + '개 항목을 채웠어요. 아직 저장 전이에요. 확인한 뒤 💾 저장을 눌러 주세요.');
    showField($('#chEditSave2'));
  }
  // AI 앱으로 넘어가기 전에 작성 중인 설정을 남김 (고친 것이 있을 때만)
  function keepChFormQuiet() {
    if (!chForm || !chForm.dirty) return;
    try { sessionStorage.setItem(KEY_CHFORM, JSON.stringify({ id: chForm.id, isNew: chForm.isNew, baseUpdated: chForm.baseUpdated, data: chForm.data, at: Date.now() })); } catch (e) { /* 무시 */ }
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
      if (sec.id === 'basic') box.appendChild(CHAI.card);
    });
    chAiRender();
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
    if (f.phFn && f.phFn(d)) input.placeholder = f.phFn(d);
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
      showField($('#f-name'));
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
    tpStore = readTopicStore(false) || tpStore;
    var data = { app: 'ai-triple-studio', version: 2, kind: 'full', exportedAt: new Date().toISOString(), items: saved,
      channels: { list: chStore.list, removed: chStore.removed },
      topics: { byCh: tpStore.byCh, cur: tpStore.cur, deleted: tpStore.deleted || {} } };
    writeDraft();
    PJ.reload(); PR.reload();
    data.projects = { list: PJ.data.list };
    data.prompts = { list: PR.data.list };
    RV.reload();
    data.review = { list: RV.data.list };
    finSave(); SV.reload();
    data.scripts = { list: SV.data.list };
    var rdx = readReco();
    data.reco = { byCh: rdx.byCh, hist: recoHistMap(rdx) }; // 주제 추천 질문·답변 (채널별) · 2.1.3 이전 추천 기록
    downloadJSON(data, 'ai-studio-backup-' + stamp() + '.json');
    var tpN = Object.keys(tpStore.byCh).reduce(function (n, k) { return n + tpStore.byCh[k].length; }, 0);
    var msg = '⬇️ 백업 파일을 내려받았습니다. (기록 ' + saved.length + '개 · 채널 ' + chStore.list.length + '개 · 주제 ' + tpN + '개 · 프로젝트 ' + PJ.data.list.length + '개 · 내 프롬프트 ' + PR.data.list.length + '개 · 종합·검증·출처 ' + RV.data.list.length + '개 · 최종 대본 이전 버전 ' + SV.data.list.length + '개 · 내 파일 > 다운로드)';
    toast(msg);
    setStatus('#backupStatus', 'ok', msg);
  });

  // 채널 백업: 고른 채널만 (ids 가 없으면 모든 채널)
  function exportChannels(ids) {
    chStore = readChannelStore(false) || chStore;
    var list = ids ? chStore.list.filter(function (c) { return ids.indexOf(c.id) >= 0; }) : chStore.list;
    if (!list.length) { toast('백업할 채널이 없어요.'); return; }
    tpStore = readTopicStore(false) || tpStore;
    var byCh = {}, cur = {};
    list.forEach(function (c) { if (tpStore.byCh[c.id]) byCh[c.id] = tpStore.byCh[c.id]; if (tpStore.cur[c.id]) cur[c.id] = tpStore.cur[c.id]; });
    var data = { app: 'ai-triple-studio', version: 2, kind: 'channels', exportedAt: new Date().toISOString(), channels: { list: list }, topics: { byCh: byCh, cur: cur } };
    var fname = list.length === 1 ? 'ai-studio-channel-' + safeName(list[0].name) + '-' + stamp() + '.json' : 'ai-studio-channels-' + stamp() + '.json';
    downloadJSON(data, fname);
    var msg = '⬇️ 채널 ' + list.length + '개를 백업 파일로 내려받았어요. (내 파일 > 다운로드)';
    toast(msg);
    setStatus(currentTab === 'chedit' ? '#chEditNotice' : '#chBackupStatus', 'ok', msg);
  }
  $('#chExportAll').addEventListener('click', function () { exportChannels(null); });

  // ---- 파일 고르기 (취소도 알려 줌) ----
  // 브라우저마다 취소 신호가 다름: cancel 이벤트(최신 크롬·삼성 인터넷) → 없으면 '화면을 떠났다가 돌아왔는데 파일이 없음'으로 판단
  //  · 선택 창이 열리기 전에 오는 focus 신호는 무시 (잘못된 취소 안내 방지)
  //  · 파일이 늦게 도착하면(안드로이드 파일 선택기) 취소 안내 뒤라도 그대로 불러오기 진행
  var pick = { active: false, timer: null, ctx: 'saved', left: false, at: 0 };
  function statusTarget() { return pick.ctx === 'channels' ? '#chBackupStatus' : '#backupStatus'; }
  function startPick(ctx) {
    var input = $('#importFile');
    pick.ctx = ctx;
    pick.active = true;
    pick.left = false;
    pick.at = Date.now();
    clearTimeout(pick.timer);
    input.value = '';
    setStatus(statusTarget(), 'info', '📂 백업 파일을 고르는 중이에요… 고르지 않고 돌아오면 아무것도 바뀌지 않아요.');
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
    if (!pick.left && Date.now() - pick.at < 1000) return; // 선택 창이 열리기 전의 신호
    clearTimeout(pick.timer);
    pick.timer = setTimeout(function () {
      var input = $('#importFile');
      if (pick.active && !(input.files && input.files.length)) pickCancelled();
    }, 2500);
  }
  window.addEventListener('blur', function () { if (pick.active) pick.left = true; });
  window.addEventListener('focus', pickReturned);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { if (pick.active) pick.left = true; }
    else pickReturned();
  });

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
    var items = null, chs = [], removed = {}, kind = 'v1', exportedAt = '', topics = null, projects = [], prompts = [], review = [], scripts = [], reco = {}, recoHist = {};
    if (Array.isArray(data)) items = data;
    else if (data && typeof data === 'object') {
      if (Array.isArray(data.items)) items = data.items;
      if (data.channels && typeof data.channels === 'object' && Array.isArray(data.channels.list)) {
        chs = data.channels.list;
        removed = data.channels.removed && typeof data.channels.removed === 'object' ? data.channels.removed : {};
      }
      kind = data.kind === 'channels' ? 'channels' : (data.version === 2 ? 'full' : 'v1');
      exportedAt = typeof data.exportedAt === 'string' ? data.exportedAt : '';
      if (data.topics && typeof data.topics === 'object') topics = normTopicStore(data.topics);
      if (data.projects && typeof data.projects === 'object') projects = (normListStore(data.projects, normProject) || { list: [] }).list;
      if (data.prompts && typeof data.prompts === 'object') prompts = (normListStore(data.prompts, normPrompt) || { list: [] }).list;
      if (data.review && typeof data.review === 'object') review = (normListStore(data.review, normReview) || { list: [] }).list;
      if (data.scripts && typeof data.scripts === 'object') scripts = (normListStore(data.scripts, normVersion) || { list: [] }).list;
      if (data.reco && typeof data.reco === 'object' && data.reco.byCh && typeof data.reco.byCh === 'object') reco = normRecoMap(data.reco.byCh);
      if (data.reco && typeof data.reco === 'object' && data.reco.hist) recoHist = recoHistMap(data.reco);
    }
    if (topics && !Object.keys(topics.byCh).length) topics = null;
    if (!items && !chs.length && !topics && !projects.length && !prompts.length && !review.length && !scripts.length && !Object.keys(reco).length) return null;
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
      if (s.notes && typeof s.notes === 'object') { var nn = normNotes(s.notes); if (AI_KEYS.some(function (k) { return nn[k].trim(); })) item.notes = nn; }
      if (typeof s.rid === 'string' && SAFE_ID.test(s.rid)) item.rid = s.rid;
      if (typeof s.projectId === 'string' && SAFE_ID.test(s.projectId)) { item.projectId = s.projectId; item.projectName = clip(s.projectName, 80); if (STEP_IDS.indexOf(s.stepId) >= 0) item.stepId = s.stepId; }
      cleanItems.push(item);
    });
    var cleanChs = [];
    var seen = {};
    chs.forEach(function (c) { var n = normChannel(c); if (n && !seen[n.id]) { seen[n.id] = true; cleanChs.push(n); } });
    var cleanRemoved = normStore({ list: [], removed: removed }).removed;
    return { kind: kind, exportedAt: exportedAt, items: cleanItems, channels: cleanChs, removed: cleanRemoved, hadItems: !!items, topics: topics ? topics.byCh : {}, projects: projects, prompts: prompts, review: review, scripts: scripts, reco: reco, recoHist: recoHist };
  }
  // 백업 속 주제 추천 기록 정리: 채널 ID가 안전하고 질문이나 답변이 있는 것만
  function normRecoMap(byCh) {
    var out = {};
    Object.keys(byCh).forEach(function (ch) {
      var r = byCh[ch];
      if (!SAFE_ID.test(ch) || !r || typeof r !== 'object') return;
      var n = normRecoRec(r);
      if (recoHas(n)) out[ch] = n;
    });
    return out;
  }
  function recoSame(a, b) { a = normRecoRec(a); b = normRecoRec(b); return JSON.stringify([a.q, a.answers, a.mq, a.mans]) === JSON.stringify([b.q, b.answers, b.mq, b.mans]); }

  function topicSig(t) { return JSON.stringify([t.title, t.memo || '', t.status]); }
  function itemSig(s) { return JSON.stringify([s.question || '', s.answers.claude || '', s.answers.chatgpt || '', s.answers.gemini || '', s.memo || '', s.best || null]); }

  // 지금 저장된 내용과 비교해 무엇이 새로 더해지는지 계산
  function planImport(parsed) {
    var cur = readSaved();
    var byId = {};
    cur.forEach(function (s) { byId[s.id] = s; });
    var plan = { newItems: [], sameItems: 0, diffItems: [], newChs: [], sameChs: 0, diffChs: [], nameClash: 0, newTopics: [], sameTopics: 0, diffTopics: 0, dupTopics: [], newProjects: [], sameProjects: 0, diffProjects: 0, newPrompts: [], samePrompts: 0, diffPrompts: 0, newReview: [], sameReview: 0, diffReview: 0, newScripts: [], sameScripts: 0, delTopics: [], newReco: [], sameReco: 0, keepReco: 0 };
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
    // 주제: 같은 주제(같은 번호)는 건너뜀, 지금 주제는 바꾸지 않음. 같은 제목의 새 주제는 따로 표시
    var tps = readTopicStore(false) || tpStore;
    Object.keys(parsed.topics || {}).forEach(function (ch) {
      var cur = tps.byCh[ch] || [];
      var titles = {};
      cur.forEach(function (t) { titles[normTitle(t.title)] = true; });
      parsed.topics[ch].forEach(function (t) {
        var ex = cur.find(function (k) { return k.id === t.id; });
        if (ex) { if (topicSig(ex) === topicSig(t)) plan.sameTopics++; else plan.diffTopics++; return; }
        var n = normTitle(t.title);
        if (!titles[n] && deletedMatch(tps, ch, t)) { plan.delTopics.push({ ch: ch, t: t }); return; } // 이 브라우저에서 지운 주제는 자동으로 되살리지 않음
        if (titles[n]) plan.dupTopics.push({ ch: ch, t: t });
        else { plan.newTopics.push({ ch: ch, t: t }); titles[n] = true; }
      });
    });
    // 프로젝트·내 프롬프트: 같은 번호가 있으면 건너뜀 (지금 내용은 바꾸지 않음)
    var pjs = PJ.read(false) || PJ.data, prs = PR.read(false) || PR.data;
    (parsed.projects || []).forEach(function (x) {
      var ex = pjs.list.find(function (k) { return k.id === x.id; });
      if (!ex) plan.newProjects.push(x); else if (JSON.stringify(ex.steps) === JSON.stringify(x.steps) && ex.name === x.name) plan.sameProjects++; else plan.diffProjects++;
    });
    (parsed.prompts || []).forEach(function (x) {
      var ex = prs.list.find(function (k) { return k.id === x.id; });
      if (!ex) plan.newPrompts.push(x); else if (ex.name === x.name && ex.content === x.content) plan.samePrompts++; else plan.diffPrompts++;
    });
    // 종합·검증·출처: 같은 번호가 있으면 건너뜀 (지금 내용·확인 상태는 바꾸지 않음)
    var rvs = RV.read(false) || RV.data;
    (parsed.review || []).forEach(function (x) {
      var ex = rvs.list.find(function (k) { return k.id === x.id; });
      if (!ex) plan.newReview.push(x); else if (JSON.stringify(Object.assign({}, ex, { updatedAt: 0 })) === JSON.stringify(Object.assign({}, x, { updatedAt: 0 }))) plan.sameReview++; else plan.diffReview++;
    });
    // 최종 대본 이전 버전: 같은 번호가 있으면 건너뜀
    var svs = SV.read(false) || SV.data;
    (parsed.scripts || []).forEach(function (x) { if (svs.list.some(function (k) { return k.id === x.id; })) plan.sameScripts++; else plan.newScripts.push(x); });
    // 주제 추천 기록: 지금 그 채널에 추천 기록이 없을 때만 더함 (있으면 지금 것을 그대로 둠)
    var rcNow = readReco().byCh;
    Object.keys(parsed.reco || {}).forEach(function (ch) {
      var cur = rcNow[ch], has = cur && recoHas(normRecoRec(cur));
      if (!has) plan.newReco.push({ ch: ch, r: parsed.reco[ch] });
      else if (recoSame(cur, parsed.reco[ch])) plan.sameReco++;
      else plan.keepReco++;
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
    var hasTopics = plan.newTopics.length || plan.dupTopics.length || plan.delTopics.length;
    var tpTotal = Object.keys(parsed.topics || {}).reduce(function (n, k) { return n + parsed.topics[k].length; }, 0);
    if (tpTotal) {
      var ts = el('div', 'modal-sec');
      ts.appendChild(el('h3', null, '🗂️ 주제 목록 ' + tpTotal + '개'));
      ts.appendChild(infoList([
        '새 주제: ' + plan.newTopics.length + '개 (제작 상태 포함)',
        plan.sameTopics ? '이미 있는 주제: ' + plan.sameTopics + '개 (건너뜀)' : '',
        plan.diffTopics ? '같은 주제인데 내용·상태가 다른 것: ' + plan.diffTopics + '개 (지금 내용 유지, 건너뜀)' : '',
        plan.dupTopics.length ? '같은 채널에 제목이 같은 주제가 이미 있는 것: ' + plan.dupTopics.length + '개 (기본: 건너뜀)' : '',
        plan.delTopics.length ? '이 브라우저에서 직접 지운 주제: ' + plan.delTopics.length + '개 (기본: 다시 넣지 않음)' : ''
      ]));
      if (plan.newTopics.length) ts.appendChild(check('impTopics', '새 주제 불러오기', true));
      if (plan.dupTopics.length) ts.appendChild(check('impTopicDups', '제목이 같은 주제도 추가', false));
      if (plan.delTopics.length) ts.appendChild(check('impTopicDel', '직접 지운 주제도 다시 넣기', false));
      ts.appendChild(el('p', 'hint small', '불러오지 않기로 고른 채널의 주제는 함께 건너뛰어요.'));
      body.push(ts);
    }
    var hasPj = plan.newProjects.length, hasPr = plan.newPrompts.length;
    if ((parsed.projects || []).length || (parsed.prompts || []).length) {
      var ps = el('div', 'modal-sec');
      ps.appendChild(el('h3', null, '📁 프로젝트 ' + parsed.projects.length + '개 · 🧩 내 프롬프트 ' + parsed.prompts.length + '개'));
      ps.appendChild(infoList([
        parsed.projects.length ? '새 프로젝트: ' + plan.newProjects.length + '개 (단계별 질문·답변 포함)' : '',
        plan.sameProjects ? '이미 있는 프로젝트: ' + plan.sameProjects + '개 (건너뜀)' : '',
        plan.diffProjects ? '같은 프로젝트인데 내용이 다른 것: ' + plan.diffProjects + '개 (지금 내용 유지, 건너뜀)' : '',
        parsed.prompts.length ? '새 프롬프트: ' + plan.newPrompts.length + '개' : '',
        plan.samePrompts ? '이미 있는 프롬프트: ' + plan.samePrompts + '개 (건너뜀)' : '',
        plan.diffPrompts ? '같은 프롬프트인데 내용이 다른 것: ' + plan.diffPrompts + '개 (지금 내용 유지, 건너뜀)' : ''
      ]));
      if (hasPj) ps.appendChild(check('impProjects', '새 프로젝트 불러오기', true));
      if (hasPr) ps.appendChild(check('impPrompts', '새 프롬프트 불러오기', true));
      body.push(ps);
    }
    var hasRv = plan.newReview.length;
    if ((parsed.review || []).length) {
      var rs = el('div', 'modal-sec');
      rs.appendChild(el('h3', null, '🔎 종합·검증·출처 ' + parsed.review.length + '개'));
      rs.appendChild(infoList([
        '새 항목: ' + plan.newReview.length + '개',
        plan.sameReview ? '이미 있는 항목: ' + plan.sameReview + '개 (건너뜀)' : '',
        plan.diffReview ? '같은 항목인데 내용이 다른 것: ' + plan.diffReview + '개 (지금 내용 유지, 건너뜀)' : ''
      ]));
      if (hasRv) rs.appendChild(check('impReview', '새 종합·검증·출처 불러오기', true));
      body.push(rs);
    }
    var hasSv = plan.newScripts.length;
    if ((parsed.scripts || []).length) {
      var vs = el('div', 'modal-sec');
      vs.appendChild(el('h3', null, '🕘 최종 대본 이전 버전 ' + parsed.scripts.length + '개'));
      vs.appendChild(infoList(['새 버전: ' + plan.newScripts.length + '개', plan.sameScripts ? '이미 있는 버전: ' + plan.sameScripts + '개 (건너뜀)' : '']));
      if (hasSv) vs.appendChild(check('impScripts', '새 이전 버전 불러오기', true));
      body.push(vs);
    }
    var hasRc = plan.newReco.length, rcTotal = Object.keys(parsed.reco || {}).length;
    // 2.1.3: 이전 추천 기록 (지금 없는 기록만)
    var curRh = recoHistMap(readReco()), newRh = 0;
    Object.keys(parsed.recoHist || {}).forEach(function (ch) { parsed.recoHist[ch].forEach(function (x) { if (!(curRh[ch] || []).some(function (k) { return k.id === x.id; })) newRh++; }); });
    if (rcTotal || newRh) {
      var rcs = el('div', 'modal-sec');
      rcs.appendChild(el('h3', null, '💡 주제 추천 질문·답변 ' + rcTotal + '개 채널'));
      rcs.appendChild(infoList([
        '새로 불러올 채널: ' + plan.newReco.length + '개',
        plan.sameReco ? '이미 같은 내용: ' + plan.sameReco + '개 (건너뜀)' : '',
        plan.keepReco ? '지금 추천 기록이 따로 있는 채널: ' + plan.keepReco + '개 (지금 것 유지, 건너뜀)' : '',
        newRh ? '새 이전 추천 기록: ' + newRh + '개' : ''
      ]));
      if (hasRc) rcs.appendChild(check('impReco', '주제 추천 질문·답변 불러오기', true));
      if (newRh) rcs.appendChild(check('impRecoHist', '이전 추천 기록 불러오기', true));
      body.push(rcs);
    }
    if (!hasItems && !hasChs && !hasTopics && !hasPj && !hasPr && !hasRv && !hasSv && !hasRc && !newRh) {
      var none = '새로 불러올 기록이 없습니다. (이미 모두 있음)';
      toast(none);
      setStatus(statusTarget(), 'info', 'ℹ️ ' + none + ' 바뀐 것은 없어요.');
      body.push(el('p', 'status-box info', 'ℹ️ 이 파일의 내용은 이미 모두 있어요. 바뀐 것은 없어요.'));
      showModal({ title: '새로 불러올 내용이 없어요', body: body, actions: [{ id: 'modalOk', label: '확인', cls: 'btn primary' }] });
      return;
    }
    body.push(el('p', 'hint small', '🛡️ 지금 있는 기록·채널·주제·프로젝트·프롬프트·대본은 지우거나 바꾸지 않아요. 고른 새 항목만 더해요.'));
    showModal({
      title: '백업 불러오기 미리보기',
      body: body,
      actions: [
        { id: 'modalOk', label: '불러오기', cls: 'btn primary', onClick: function () {
          var choice = {
            items: opts.impItems ? opts.impItems.checked : false,
            itemCopies: opts.impItemCopies ? opts.impItemCopies.checked : false,
            chIds: plan.newChs.filter(function (c) { return opts['impCh-' + c.id] && opts['impCh-' + c.id].checked; }).map(function (c) { return c.id; }),
            chCopies: opts.impChCopies ? opts.impChCopies.checked : false,
            topics: opts.impTopics ? opts.impTopics.checked : false,
            topicDups: opts.impTopicDups ? opts.impTopicDups.checked : false,
            topicDel: opts.impTopicDel ? opts.impTopicDel.checked : false,
            projects: opts.impProjects ? opts.impProjects.checked : false,
            prompts: opts.impPrompts ? opts.impPrompts.checked : false,
            review: opts.impReview ? opts.impReview.checked : false,
            scripts: opts.impScripts ? opts.impScripts.checked : false,
            reco: opts.impReco ? opts.impReco.checked : false,
            recoHist: opts.impRecoHist ? opts.impRecoHist.checked : false,
            skipChIds: plan.newChs.filter(function (c) { return !(opts['impCh-' + c.id] && opts['impCh-' + c.id].checked); }).map(function (c) { return c.id; })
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
    var skipCh = {};
    (choice.skipChIds || []).forEach(function (id) { skipCh[id] = true; });
    var addTps = [];
    if (choice.topics) addTps = plan.newTopics.slice();
    if (choice.topicDups) addTps = addTps.concat(plan.dupTopics);
    if (choice.topicDel) addTps = addTps.concat(plan.delTopics);
    addTps = addTps.filter(function (x) { return !skipCh[x.ch]; });

    var addPj = choice.projects ? plan.newProjects : [], addPr = choice.prompts ? plan.newPrompts : [], addRv = choice.review ? plan.newReview : [], addSv = choice.scripts ? plan.newScripts : [];
    var addRc = choice.reco ? plan.newReco.filter(function (x) { return !skipCh[x.ch]; }) : [];
    // 실패하면 모두 원래대로 되돌리기 위한 원본
    var snap = {};
    [KEY_SAVED, KEY_CHANNELS, KEY_TOPICS, KEY_PROJECTS, KEY_PROMPTS, KEY_REVIEW, KEY_SCRIPTS, KEY_RECO].forEach(function (k) { try { snap[k] = localStorage.getItem(k); } catch (e) { snap[k] = null; } });
    var beforeSaved = readSaved();
    var beforeChRaw = null;
    try { beforeChRaw = localStorage.getItem(KEY_CHANNELS); } catch (e) { beforeChRaw = null; }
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
    var tpOk = true;
    if (savedOk && chOk && addTps.length) {
      tpOk = mutateTopics(function (st) {
        addTps.forEach(function (x) {
          if (!st.byCh[x.ch]) st.byCh[x.ch] = [];
          var l = st.byCh[x.ch];
          var t = JSON.parse(JSON.stringify(x.t));
          if (l.some(function (k) { return k.id === t.id; })) { if (!choice.topicDups) return; t.id = newTopicId(); }
          l.push(t);
        });
      });
      if (!tpOk) {
        // 주제 저장 실패 → 기록·채널도 원래대로
        if (addItems.length) saveJSON(KEY_SAVED, beforeSaved);
        if (beforeChRaw !== null) { try { localStorage.setItem(KEY_CHANNELS, beforeChRaw); } catch (e) { /* 무시 */ } chStore = readChannelStore(false) || chStore; }
      }
    }
    var pjOk = true;
    if (savedOk && chOk && tpOk && (addPj.length || addPr.length || addRv.length || addSv.length || addRc.length || choice.recoHist)) {
      if (addPj.length) pjOk = PJ.mutate(function (st) { addPj.forEach(function (x) { if (!st.list.some(function (k) { return k.id === x.id; })) st.list.push(JSON.parse(JSON.stringify(x))); }); });
      if (pjOk && addPr.length) pjOk = PR.mutate(function (st) { addPr.forEach(function (x) { if (!st.list.some(function (k) { return k.id === x.id; })) st.list.push(JSON.parse(JSON.stringify(x))); }); });
      if (pjOk && addRv.length) pjOk = RV.mutate(function (st) { addRv.forEach(function (x) { if (!st.list.some(function (k) { return k.id === x.id; })) st.list.push(JSON.parse(JSON.stringify(x))); }); });
      if (pjOk && addRc.length) {
        var rd = readReco(), rcAdded = 0;
        addRc.forEach(function (x) { var cur = rd.byCh[x.ch]; if (cur && recoHas(normRecoRec(cur))) return; rd.byCh[x.ch] = JSON.parse(JSON.stringify(x.r)); rd.byCh[x.ch].open = false; rcAdded++; });
        rd.v = 1;
        if (rcAdded) pjOk = saveJSON(KEY_RECO, rd);
      }
      if (pjOk && choice.recoHist) {
        // 2.1.3: 이전 추천 기록은 없는 기록만 더함 (같은 기록은 건너뜀 · 지금 기록은 지우지 않음)
        var hsrc = parsed.recoHist || {}, rdh = readReco(), hcur = recoHistMap(rdh), hAdded = 0;
        Object.keys(hsrc).forEach(function (ch) {
          if (skipCh[ch]) return;
          var have = hcur[ch] || [];
          hsrc[ch].forEach(function (x) { if (!have.some(function (k) { return k.id === x.id; })) { have.push(JSON.parse(JSON.stringify(x))); hAdded++; } });
          have.sort(function (a, b) { return b.at - a.at; });
          if (have.length) hcur[ch] = have.slice(0, RECO_HIST_MAX);
        });
        if (hAdded) { rdh.hist = hcur; rdh.v = 1; pjOk = saveJSON(KEY_RECO, rdh); }
      }
      if (pjOk && addSv.length) pjOk = SV.mutate(function (st) { addSv.forEach(function (x) { if (!st.list.some(function (k) { return k.id === x.id; })) st.list.push(JSON.parse(JSON.stringify(x))); }); });
      if (!pjOk) {
        // 원래 없던 키는 다시 없는 상태로, 있던 키는 원래 값으로 (불러오기 전과 똑같이)
        Object.keys(snap).forEach(function (k) { try { if (snap[k] === null) localStorage.removeItem(k); else localStorage.setItem(k, snap[k]); } catch (e) { /* 무시 */ } });
        chStore = readChannelStore(false) || chStore; tpStore = readTopicStore(false) || tpStore; PJ.reload(); PR.reload(); RV.reload(); SV.reload();
      }
    }
    refreshSaved();
    renderSaved();
    refreshChannelViews();
    afterTopicChange();
    afterProjectChange();
    if (!savedOk || !chOk || !tpOk || !pjOk) {
      importFail('저장 공간이 부족하거나 저장이 막혀 있어 불러오지 못했어요.');
      return;
    }
    var parts = [];
    if (addItems.length) parts.push('기록 ' + addItems.length + '개');
    if (addChs.length) parts.push('채널 ' + addChs.length + '개');
    if (copyChs.length) parts.push('채널 사본 ' + copyChs.length + '개(보관됨)');
    if (addTps.length) parts.push('주제 ' + addTps.length + '개');
    if (addPj.length) parts.push('프로젝트 ' + addPj.length + '개');
    if (addPr.length) parts.push('내 프롬프트 ' + addPr.length + '개');
    if (addRv.length) parts.push('종합·검증·출처 ' + addRv.length + '개');
    if (addSv.length) parts.push('최종 대본 이전 버전 ' + addSv.length + '개');
    if (addRc.length) parts.push('주제 추천 기록 ' + addRc.length + '개 채널');
    var tpAll = Object.keys(parsed.topics || {}).reduce(function (n, k) { return n + parsed.topics[k].length; }, 0);
    var skipped = plan.sameItems + plan.sameChs + (choice.itemCopies ? 0 : plan.diffItems.length) + (choice.chCopies ? 0 : plan.diffChs.length) + (tpAll - addTps.length) + ((parsed.projects || []).length - addPj.length) + ((parsed.prompts || []).length - addPr.length) + ((parsed.review || []).length - addRv.length) + ((parsed.scripts || []).length - addSv.length) + (Object.keys(parsed.reco || {}).length - addRc.length);
    var msg = parts.length ? '⬆️ ' + parts.join(', ') + '를 불러왔습니다.' : '선택한 항목이 없어 아무것도 불러오지 않았어요.';
    toast(msg);
    setStatus(statusTarget(), parts.length ? 'ok' : 'info', (parts.length ? '✅ ' : 'ℹ️ ') + msg.replace(/^⬆️ /, '') + (skipped ? ' 이미 있거나 고르지 않은 항목 ' + skipped + '개는 건너뛰었어요.' : ''));
    showModal({
      title: parts.length ? '✅ 불러오기 완료' : 'ℹ️ 불러온 항목 없음',
      body: [infoList([
        addItems.length ? '저장 기록 ' + addItems.length + '개를 더했어요.' : '',
        addChs.length ? '채널 ' + addChs.length + '개를 더했어요.' + (renamed ? ' (이름이 같은 ' + renamed + '개는 ‘(가져옴)’을 붙였어요)' : '') : '',
        copyChs.length ? '설정이 다른 채널 ' + copyChs.length + '개를 사본으로 보관했어요.' : '',
        addTps.length ? '주제 ' + addTps.length + '개를 제작 상태와 함께 더했어요.' : '',
        addPj.length ? '프로젝트 ' + addPj.length + '개를 더했어요.' : '',
        addPr.length ? '내 프롬프트 ' + addPr.length + '개를 더했어요.' : '',
        addRv.length ? '종합·검증·출처 ' + addRv.length + '개를 더했어요. (출처 확인 상태는 백업 그대로)' : '',
        addSv.length ? '최종 대본 이전 버전 ' + addSv.length + '개를 더했어요.' : '',
        addRc.length ? '주제 추천 질문·답변 ' + addRc.length + '개 채널을 더했어요.' : '',
        skipped ? '이미 있거나 고르지 않은 항목 ' + skipped + '개는 건너뛰었어요.' : '',
        '원래 있던 기록·채널·주제·프로젝트·프롬프트·대본은 그대로예요.'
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
  $('#moveHintOpen').addEventListener('click', function () {
    showTab('saved');
    var mb = $('#moveBody'); if (mb && mb.classList.contains('hidden')) $('#moveToggle').click();
    setTimeout(function () { var t = $('#moveToggle'); if (t && t.scrollIntoView) t.scrollIntoView({ block: 'start' }); }, 50);
  });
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

  // =========================================================
  // 2-2단계: 채널별 주제 목록 · 제작 진행 상황
  //  · 이 브라우저의 ats.topics.v1 에 채널마다 따로 저장 (채널 설정·저장 기록과 별도)
  //  · 제작 완료는 사용자가 ‘완료’ 버튼을 누를 때만 (대본 생성·답변 저장으로 자동 완료 안 함)
  //  · 채널을 보관하거나 삭제해도 주제 목록은 지우지 않음
  // =========================================================
  var KEY_TOPICS = 'ats.topics.v1';
  var KEY_TOPICS_BAD = 'ats.topics.corrupt.v1';
  var TOPIC_MAX = 200, MEMO_MAX = 2000;
  var ST_LABEL = { todo: '제작 예정', doing: '제작 중', done: '제작 완료' };

  function newTopicId() { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function normTopic(t) {
    if (!t || typeof t !== 'object' || !SAFE_ID.test(String(t.id || ''))) return null;
    var title = clip(t.title, TOPIC_MAX).replace(/\s+/g, ' ').trim();
    if (!title) return null;
    var n = { id: String(t.id), title: title, memo: clip(t.memo, MEMO_MAX), status: ST_LABEL[t.status] ? t.status : 'todo' };
    n.prev = n.status === 'done' && (t.prev === 'todo' || t.prev === 'doing') ? t.prev : '';
    n.createdAt = toTime(t.createdAt) || Date.now();
    n.updatedAt = toTime(t.updatedAt) || n.createdAt;
    n.doneAt = n.status === 'done' ? (toTime(t.doneAt) || n.updatedAt) : 0;
    return n;
  }
  function normTopicStore(d) {
    if (!d || typeof d !== 'object' || !d.byCh || typeof d.byCh !== 'object') return null;
    var st = { v: 1, _rev: typeof d._rev === 'number' && isFinite(d._rev) ? d._rev : 0, byCh: {}, cur: {} };
    Object.keys(d.byCh).forEach(function (ch) {
      if (!SAFE_ID.test(ch) || !Array.isArray(d.byCh[ch])) return;
      var seen = {}, list = [];
      d.byCh[ch].forEach(function (t) { var n = normTopic(t); if (n && !seen[n.id]) { seen[n.id] = true; list.push(n); } });
      if (list.length) st.byCh[ch] = list;
    });
    if (d.cur && typeof d.cur === 'object') {
      Object.keys(d.cur).forEach(function (ch) {
        var id = d.cur[ch];
        if (st.byCh[ch] && st.byCh[ch].some(function (t) { return t.id === id; })) st.cur[ch] = id;
      });
    }
    // 사용자가 지운 주제 기록 (백업·복구 때 자동으로 다시 넣지 않기 위해서만 씀)
    if (d.deleted && typeof d.deleted === 'object') {
      Object.keys(d.deleted).forEach(function (ch) {
        if (!SAFE_ID.test(ch) || !Array.isArray(d.deleted[ch])) return;
        var l = d.deleted[ch].filter(function (x) { return x && typeof x === 'object' && typeof x.title === 'string'; }).map(function (x) {
          return { id: typeof x.id === 'string' ? x.id.slice(0, 60) : '', title: x.title.slice(0, TOPIC_MAX), at: toTime(x.at) };
        }).slice(-DELETED_MAX);
        if (l.length) { if (!st.deleted) st.deleted = {}; st.deleted[ch] = l; }
      });
    }
    return st;
  }
  var DELETED_MAX = 3000;
  // 지운 주제인지 (번호 또는 같은 제목)
  function deletedMatch(st, ch, t) {
    var l = (st.deleted && st.deleted[ch]) || [], k = normTitle(t.title);
    return l.some(function (x) { return (x.id && x.id === t.id) || normTitle(x.title) === k; });
  }
  var tpBroken = false;
  function readTopicStore(init) {
    var raw = null;
    try { raw = localStorage.getItem(KEY_TOPICS); } catch (e) { raw = null; }
    if (raw === null) return { v: 1, _rev: 0, byCh: {}, cur: {} }; // 처음에는 아무것도 쓰지 않음
    var parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
    var st = normTopicStore(parsed);
    if (st) return st;
    if (!init) return null;
    // 읽을 수 없는 주제 목록: 원본을 따로 보관 (덮어쓰지 않음)
    try { if (localStorage.getItem(KEY_TOPICS_BAD) === null) localStorage.setItem(KEY_TOPICS_BAD, raw); } catch (e) { /* 무시 */ }
    tpBroken = true;
    return { v: 1, _rev: 0, byCh: {}, cur: {} };
  }
  var tpStore = readTopicStore(true);

  // 주제 목록 바꾸기: 매번 새로 읽은 뒤 바꿔서 기록 (다른 탭이 더한 주제를 지우지 않음). 실패하면 그대로
  function mutateTopics(fn) {
    var fresh = readTopicStore(false) || tpStore;
    var next = JSON.parse(JSON.stringify(fresh));
    if (fn(next) === false) return false;
    Object.keys(next.byCh).forEach(function (ch) { if (!next.byCh[ch].length) { delete next.byCh[ch]; delete next.cur[ch]; } });
    next._rev = (fresh._rev || 0) + 1;
    next._tab = TAB_ID;
    next._at = Date.now();
    if (!saveJSON(KEY_TOPICS, next)) { tpStore = fresh; return false; }
    tpStore = normTopicStore(next);
    return true;
  }
  // 아직 제작 완료가 아닌 주제 (읽기만 함)
  function openTopicsOf(ch) { return topicsOf(ch).filter(function (t) { return t.status !== 'done'; }); }
  function topicsOf(ch) { return tpStore.byCh[ch] || []; }
  function findTopic(ch, id) { return topicsOf(ch).find(function (t) { return t.id === id; }) || null; }
  function curTopic(ch) { return findTopic(ch, tpStore.cur[ch]); }

  // ---- 중복 확인 (같은 채널 안에서만, 등록을 막지는 않음) ----
  function normTitle(s) {
    var t = String(s || '').toLowerCase();
    if (t.normalize) t = t.normalize('NFC');
    return t.replace(/[\s.,!?·…~'"“”‘’`()\[\]{}<>:;\-_\/\\|+=*&^%$#@，。！？、「」『』《》〈〉]+/g, '');
  }
  function bigrams(s) { var m = {}; for (var i = 0; i < s.length - 1; i++) { var g = s.slice(i, i + 2); m[g] = (m[g] || 0) + 1; } return m; }
  function similarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.length >= 4 && b.length >= 4 && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0)) return 0.9;
    if (a.length < 2 || b.length < 2) return 0;
    var A = bigrams(a), B = bigrams(b), inter = 0, total = 0;
    Object.keys(A).forEach(function (g) { total += A[g]; if (B[g]) inter += Math.min(A[g], B[g]); });
    Object.keys(B).forEach(function (g) { total += B[g]; });
    return total ? (2 * inter) / total : 0;
  }
  var SIMILAR_MIN = 0.7; // 앞부분만 같은 다른 주제(예: 에어프라이어 감자 / 고구마)는 경고하지 않을 정도
  // title 을 list 와 비교 → { same: [주제], similar: [주제] }
  function dupCheck(title, list, exceptId) {
    var n = normTitle(title), r = { same: [], similar: [] };
    if (!n) return r;
    list.forEach(function (t) {
      if (t.id === exceptId) return;
      var m = normTitle(t.title);
      if (m === n) r.same.push(t);
      else if (similarity(n, m) >= SIMILAR_MIN) r.similar.push(t);
    });
    return r;
  }
  // 등록할 때 비교할 목록: 이 채널 주제 + 주제 목록에는 없고 저장된 프로젝트에만 있는 주제 (pid 표시)
  function regTopics(ch) {
    var list = topicsOf(ch), seen = {}, out = list.slice();
    list.forEach(function (t) { seen[normTitle(t.title)] = true; });
    if (typeof PJ !== 'undefined' && PJ) PJ.data.list.forEach(function (p) {
      if (p.channel !== ch) return;
      var title = projTopic(p).title, k = normTitle(title);
      if (!title || !k || seen[k]) return;
      seen[k] = true;
      out.push({ id: 'pj:' + p.id, pid: p.id, title: title, status: p.scriptDoneAt ? 'done' : 'doing' });
    });
    return out;
  }
  function dupLabel(t) { return t.pid ? '저장된 프로젝트에만 있음' : ST_LABEL[t.status]; }
  function dupLines(d) {
    var lines = [];
    d.same.slice(0, 5).forEach(function (t) { lines.push('같은 주제: ‘' + t.title + '’ (' + dupLabel(t) + ')'); });
    d.similar.slice(0, 5).forEach(function (t) { lines.push('비슷한 주제: ‘' + t.title + '’ (' + dupLabel(t) + ')'); });
    var more = d.same.length + d.similar.length - lines.length;
    if (more > 0) lines.push('그 밖에 ' + more + '개');
    return lines;
  }

  // 붙여넣은 글을 줄 단위로 주제로 나눔 (앞의 번호·글머리표는 떼어 냄)
  function splitTopics(text) {
    return String(text || '').replace(/\r\n?/g, '\n').split('\n').map(function (l) {
      return l.replace(/^\s*(?:[-*•·▪◦●○■□✔✅☐☑]+|\(?\d{1,3}[.)]|\d{1,3}\s*번[.)]?)\s+/, '').replace(/\s+/g, ' ').trim().slice(0, TOPIC_MAX);
    }).filter(Boolean);
  }

  // ---- 진행 상황 ----
  function topicStats(ch) {
    var list = topicsOf(ch), s = { total: list.length, todo: 0, doing: 0, done: 0 };
    list.forEach(function (t) { s[t.status]++; });
    s.left = s.todo + s.doing;
    s.rate = s.total ? Math.round((s.done / s.total) * 100) : 0;
    return s;
  }
  // 다음 제작 주제: 등록된 순서대로 첫 '제작 예정' 주제 (제작 중인 주제는 '이어하기'에서 관리)
  function nextTopic(ch) {
    return topicsOf(ch).find(function (t) { return t.status === 'todo'; }) || null;
  }

  // ---- 화면 ----
  var topicQuery = '';
  function renderTopics() {
    var ch = currentChannel;
    if (!findCh(ch)) return;
    var list = topicsOf(ch);
    var s = topicStats(ch);
    // 진행 상황
    $('#pgTotal').textContent = s.total;
    $('#pgTodo').textContent = s.todo;
    $('#pgDoing').textContent = s.doing;
    $('#pgDone').textContent = s.done;
    $('#pgLeft').textContent = s.left;
    $('#pgRate').textContent = '완료율 ' + s.rate + '%';
    $('#pgFill').style.width = s.rate + '%';
    var bar = $('#pgBar');
    bar.value = s.rate;
    bar.setAttribute('aria-valuenow', String(s.rate));
    bar.setAttribute('aria-valuetext', '완료 ' + s.done + '편 / 전체 ' + s.total + '편 (' + s.rate + '%)');
    var nx = nextTopic(ch);
    var cur = curTopic(ch);
    // 다음 주제 제작 버튼은 ‘제작 예정’ 주제가 있을 때만 (주제 추천은 채널 맨 위 버튼 하나만)
    $('#pgNext').textContent = nx ? nx.title : (!s.total ? '아직 주제가 없어요. 맨 위 ‘💡 새로운 주제 10개 추천’을 눌러 보세요.' : (s.doing ? '제작 예정 주제가 없어요. 제작 중인 작업은 위 ‘이어하기’에서 계속하세요.' : '남은 주제가 없어요. 맨 위 ‘💡 새로운 주제 10개 추천’을 눌러 보세요.'));
    $('#pgNext').classList.toggle('muted', !nx);
    $('#nextTopic').classList.toggle('hidden', !nx);
    $('#nextTopic').disabled = !nx;
    renderResume($('#chResumeList'), $('#chResume'), ch);
    renderResumeTop($('#chResumeTop'), ch);

    // 지금 만드는 주제
    var box = $('#curTopic');
    box.classList.toggle('hidden', !cur);
    if (cur) {
      $('#curTitle').textContent = cur.title;
      var badge = $('#curStatus');
      badge.className = 'st-badge st-' + cur.status;
      badge.textContent = ST_LABEL[cur.status];
      $('#curStart').classList.toggle('hidden', cur.status !== 'todo');
      $('#curDone').classList.toggle('hidden', cur.status === 'done');
      $('#curUndo').classList.toggle('hidden', cur.status !== 'done');
      $('#curMemo').textContent = cur.memo ? '📝 ' + shorten(cur.memo, 80) : '';
      $('#curMemo').classList.toggle('hidden', !cur.memo);
      var hasPj = sameTopicProjects(ch, cur.id).length > 0;
      $('#curMake').textContent = hasPj ? '↪ 대본 제작 이어하기' : '🎬 대본 제작 시작';
    }
    // 주제를 이미 골랐으면 주제를 다시 입력하지 않음 (입력칸은 숨김, 값은 그대로)
    ['#chTopicLabel', '#chTopic', '#chTopicHint'].forEach(function (sel) { $(sel).classList.toggle('hidden', !!cur); });

    // 주제 목록
    $('#topicCount').textContent = s.total + '개';
    var q = normTitle(topicQuery);
    var shown = q ? list.filter(function (t) { return normTitle(t.title + t.memo).indexOf(q) >= 0; }) : list;
    var ol = $('#topicList');
    ol.innerHTML = '';
    shown.forEach(function (t) {
      var i = list.indexOf(t);
      var li = el('li', 'topic-item st-' + t.status + (cur && cur.id === t.id ? ' current' : ''));
      li.dataset.topic = t.id;
      var main = el('button', 'tp-main');
      main.type = 'button';
      main.setAttribute('aria-label', (i + 1) + '번 ' + t.title + ', ' + ST_LABEL[t.status] + '. 이 주제로 제작하기');
      main.appendChild(el('span', 'tp-num', String(i + 1)));
      var body = el('span', 'tp-body');
      body.appendChild(el('span', 'tp-title', t.title));
      var meta = el('span', 'tp-meta');
      meta.appendChild(el('span', 'st-badge st-' + t.status, ST_LABEL[t.status]));
      if (cur && cur.id === t.id) meta.appendChild(el('span', 'tp-cur', '🎯 지금 주제'));
      body.appendChild(meta);
      if (t.memo) body.appendChild(el('span', 'tp-memo', '📝 ' + shorten(t.memo, 60)));
      main.appendChild(body);
      main.addEventListener('click', function () { selectTopic(ch, t.id); });
      var side = el('div', 'tp-side');
      var up = makeBtn('▲', 'btn sm tp-up', function () { moveTopic(ch, t.id, -1); });
      up.setAttribute('aria-label', t.title + ' 위로');
      up.disabled = !!q || i === 0;
      var dn = makeBtn('▼', 'btn sm tp-down', function () { moveTopic(ch, t.id, 1); });
      dn.setAttribute('aria-label', t.title + ' 아래로');
      dn.disabled = !!q || i === list.length - 1;
      var ed = makeBtn('✏️', 'btn sm tp-edit', function () { editTopic(ch, t.id); });
      ed.setAttribute('aria-label', t.title + ' 수정·상태 변경');
      var hasPj = sameTopicProjects(ch, t.id).length > 0;
      var mk = makeBtn(hasPj ? '↪' : '🎬', 'btn sm tp-make', function () { makeTopic(ch, t.id); });
      mk.setAttribute('aria-label', t.title + (hasPj ? ' 대본 제작 이어하기' : ' 대본 제작 시작'));
      mk.title = hasPj ? '대본 제작 이어하기' : '대본 제작 시작';
      side.appendChild(up); side.appendChild(dn); side.appendChild(ed); side.appendChild(mk);
      li.appendChild(main); li.appendChild(side);
      ol.appendChild(li);
    });
    var empty = $('#topicEmpty');
    empty.classList.toggle('hidden', shown.length > 0);
    empty.textContent = list.length ? '‘' + topicQuery.trim() + '’ 검색 결과가 없어요.' : '아직 주제가 없어요. ‘💡 새로운 주제 10개 추천’이나 위 칸으로 추가하세요.';
    $('#topicSearchHint').classList.toggle('hidden', !q);
  }

  function afterTopicChange() { if (currentTab === 'channel') renderTopics(); else if (currentTab === 'home') renderHome(); }
  // 아직 영상 제작 완료가 아닌 주제인지 (읽기만 함)
  function isOpenTopic(t) { return !!t && t.status !== 'done'; }
  // 대본 제작 시작 / 이어하기: 이 주제의 프로젝트가 있으면 가장 최근 것을 열고, 없으면 새로 만들어 엶
  function makeTopic(ch, id) { startProduction(ch, id); }
  // 제작 시작·이어하기: 고른 주제로 표시하고, '제작 예정'이면 '제작 중'으로 바꾼 뒤 프로젝트를 열거나 새로 만듦
  //  (완료 처리는 하지 않음)
  function markTopicDoing(ch, id) {
    var t = findTopic(ch, id); if (!t) return false;
    if (t.status !== 'todo' && tpStore.cur[ch] === id) return true;
    return mutateTopics(function (st) {
      var x = (st.byCh[ch] || []).find(function (k) { return k.id === id; }); if (!x) return false;
      st.cur[ch] = id;
      if (x.status === 'todo') { x.status = 'doing'; x.prev = ''; x.updatedAt = Date.now(); }
    });
  }
  // ask: 같은 주제의 프로젝트가 있으면 새로 만들기 전에 기존 프로젝트를 먼저 보여 줌 (주제를 다시 입력한 경우)
  function startProduction(ch, id, ask) {
    if (!findTopic(ch, id)) { afterTopicChange(); return; }
    markTopicDoing(ch, id);
    var same = sameTopicProjects(ch, id);
    if (same.length && !ask) { openProject(same[0].id); return; }
    startTopicProject(ch, id);
  }
  // 사용자가 '✅ 제작 완료'를 눌렀을 때만 (프로젝트 마지막 화면의 버튼) → 채널 주제도 제작 완료
  function completeTopicByUser(ch, id) {
    var t = id ? findTopic(ch, id) : null;
    if (!t) return false;
    if (t.status === 'done') return true;
    return mutateTopics(function (st) {
      var x = (st.byCh[ch] || []).find(function (k) { return k.id === id; }); if (!x || x.status === 'done') return false;
      x.prev = x.status; x.status = 'done'; x.doneAt = Date.now(); x.updatedAt = Date.now();
    });
  }
  // 사용자가 완료를 취소했을 때 (프로젝트의 완료 취소 · 완료 대본의 포멧 변경)
  function reopenTopicByUser(ch, id) {
    var t = id ? findTopic(ch, id) : null;
    if (!t || t.status !== 'done') return false;
    return mutateTopics(function (st) {
      var x = (st.byCh[ch] || []).find(function (k) { return k.id === id; }); if (!x || x.status !== 'done') return false;
      x.status = x.prev === 'todo' ? 'todo' : 'doing'; x.prev = ''; x.doneAt = 0; x.updatedAt = Date.now();
    });
  }
  // 주제를 '제작 완료'에서 다른 상태로 되돌리면, 그 주제 프로젝트의 완료 표시도 함께 풀어 상태를 맞춤 (대본은 그대로)
  function syncProjectsUndone(ch, id) {
    if (typeof PJ === 'undefined' || !PJ) return;
    var ids = sameTopicProjects(ch, id).filter(function (p) { return p.scriptDoneAt; }).map(function (p) { return p.id; });
    if (!ids.length) return;
    PJ.mutate(function (st) { st.list.forEach(function (x) { if (ids.indexOf(x.id) >= 0) x.scriptDoneAt = 0; }); });
  }
  // 예전에 '대본 제작 완료'로 표시한 대본(저장된 최종 대본 있음 · 지금 포멧과 맞음)은 채널 주제도 제작 완료로 맞춤
  //  · 이미 제작 완료인 주제는 그대로 · 포멧이 바뀌어 다시 받아야 하는 대본은 맞추지 않음 · 주제가 없으면 건너뜀
  function syncDoneTopics() {
    if (typeof PJ === 'undefined' || !PJ) return 0;
    var todo = [];
    PJ.data.list.forEach(function (p) {
      if (!scriptDone(p) || !p.steps.final.finalText.trim() || !p.topicId) return;
      var t = findTopic(p.channel, p.topicId);
      if (t && t.status !== 'done') todo.push([p.channel, p.topicId]);
    });
    if (!todo.length) return 0;
    var n = 0;
    mutateTopics(function (st) {
      todo.forEach(function (x) {
        var t = (st.byCh[x[0]] || []).find(function (k) { return k.id === x[1]; });
        if (t && t.status !== 'done') { t.prev = t.status; t.status = 'done'; t.doneAt = Date.now(); t.updatedAt = Date.now(); n++; }
      });
      if (!n) return false;
    });
    return n;
  }

  // 주제 고르기 → 작업 메뉴의 주제 칸에 넣음 (상태는 바꾸지 않음)
  function selectTopic(ch, id, msg) {
    var t = findTopic(ch, id);
    if (!t) { afterTopicChange(); return; }
    if (tpStore.cur[ch] !== id && !mutateTopics(function (st) {
      if (!(st.byCh[ch] || []).some(function (x) { return x.id === id; })) return false;
      st.cur[ch] = id;
    })) { toast('저장하지 못했어요. 지금 내용은 그대로예요.'); afterTopicChange(); return; }
    $('#chTopic').value = t.title;
    afterTopicChange();
    $('#chTools').open = true;
    var card = $('#chTaskCard');
    if (card && card.scrollIntoView) { try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { card.scrollIntoView(); } }
    toast(msg || '🎯 ‘' + shorten(t.title, 24) + '’ 주제를 골랐어요. 아래 작업을 누르세요.');
  }

  function setTopicStatus(ch, id, status) {
    var t0 = findTopic(ch, id);
    if (!t0 || !ST_LABEL[status]) return false;
    var ok = mutateTopics(function (st) {
      var t = (st.byCh[ch] || []).find(function (x) { return x.id === id; });
      if (!t || t.status === status) return false;
      if (status === 'done') { t.prev = t.status; t.doneAt = Date.now(); }
      else { t.prev = ''; t.doneAt = 0; }
      t.status = status;
      t.updatedAt = Date.now();
    });
    if (ok && t0.status === 'done' && status !== 'done') syncProjectsUndone(ch, id);
    afterTopicChange();
    return ok;
  }

  $('#nextTopic').addEventListener('click', function () {
    var ch = currentChannel;
    var nx = nextTopic(ch);
    if (!nx) { openReco(); return; }
    toast('⏭️ 다음 주제: ‘' + shorten(nx.title, 20) + '’ 제작을 시작해요.');
    startProduction(ch, nx.id);
  });
  $('#curStart').addEventListener('click', function () {
    var c = curTopic(currentChannel);
    if (c && setTopicStatus(currentChannel, c.id, 'doing')) toast('▶ ‘' + shorten(c.title, 20) + '’ 제작 중으로 바꿨어요.');
  });
  $('#curDone').addEventListener('click', function () {
    var c = curTopic(currentChannel);
    if (c && setTopicStatus(currentChannel, c.id, 'done')) toast('✅ ‘' + shorten(c.title, 20) + '’ 제작 완료! 잘못 눌렀다면 ‘완료 취소’를 누르세요.');
  });
  $('#curUndo').addEventListener('click', function () {
    var c = curTopic(currentChannel);
    if (!c) return;
    var back = c.prev || 'doing';
    if (setTopicStatus(currentChannel, c.id, back)) toast('↩️ ‘' + shorten(c.title, 20) + '’ 을(를) ' + ST_LABEL[back] + '(으)로 되돌렸어요.');
  });
  $('#curClear').addEventListener('click', function () {
    var ch = currentChannel;
    if (!tpStore.cur[ch]) return;
    if (mutateTopics(function (st) { delete st.cur[ch]; })) { $('#chTopic').value = ''; toast('주제 선택을 해제했어요. 상태는 그대로예요.'); }
    afterTopicChange();
  });
  $('#curEdit').addEventListener('click', function () { var c = curTopic(currentChannel); if (c) editTopic(currentChannel, c.id); });

  function moveTopic(ch, id, dir) {
    var ok = mutateTopics(function (st) {
      var l = st.byCh[ch] || [];
      var i = l.findIndex(function (t) { return t.id === id; }), j = i + dir;
      if (i < 0 || j < 0 || j >= l.length) return false;
      var tmp = l[i]; l[i] = l[j]; l[j] = tmp;
    });
    afterTopicChange();
    if (ok) {
      var btn = $('#topicList [data-topic="' + id + '"] ' + (dir < 0 ? '.tp-up' : '.tp-down'));
      if (btn && !btn.disabled) { try { btn.focus({ preventScroll: true }); } catch (e) { /* 무시 */ } }
    }
  }

  // ---- 하나씩 추가 ----
  function addTopics(ch, titles, status) {
    var added = [];
    var ok = mutateTopics(function (st) {
      if (!st.byCh[ch]) st.byCh[ch] = [];
      titles.forEach(function (title) {
        var now = Date.now();
        var t = { id: newTopicId(), title: title, memo: '', status: status || 'todo', prev: '', createdAt: now, updatedAt: now, doneAt: status === 'done' ? now : 0 };
        st.byCh[ch].push(t);
        added.push(t);
      });
    });
    afterTopicChange();
    return ok ? added : null;
  }
  // 2.1.3: 같은 제목(띄어쓰기·문장부호 무시)이 없을 때만 '제작 예정'으로 하나 등록. 저장된 최신 목록을 다시 읽어 그 안에서 확인
  //  → { added: 새 주제 } 또는 { exist: 이미 있던 주제 } 또는 {} (저장 실패)
  function addTopicOnce(ch, title) {
    var added = null, exist = null;
    var ok = mutateTopics(function (st) {
      if (!st.byCh[ch]) st.byCh[ch] = [];
      exist = st.byCh[ch].find(function (x) { return normTitle(x.title) === normTitle(title); }) || null;
      if (exist) return false;
      var now = Date.now();
      added = { id: newTopicId(), title: title, memo: '', status: 'todo', prev: '', createdAt: now, updatedAt: now, doneAt: 0 };
      st.byCh[ch].push(added);
    });
    if (exist) { var fr = readTopicStore(false); if (fr) tpStore = fr; }
    afterTopicChange();
    if (exist) return { exist: findTopic(ch, exist.id) || exist };
    return ok && added ? { added: added } : {};
  }
  function addOne() {
    var ch = currentChannel;
    var input = $('#topicInput');
    var title = input.value.replace(/\s+/g, ' ').trim().slice(0, TOPIC_MAX);
    if (!title) { toast('주제를 입력하세요.'); showField(input); return; }
    function doAdd() {
      if (addTopics(ch, [title], 'todo')) { input.value = ''; toast('➕ 주제를 추가했어요. (제작 예정)'); }
      else toast('저장하지 못했어요. 지금 목록은 그대로예요.');
    }
    var d = dupCheck(title, regTopics(ch));
    if (!d.same.length && !d.similar.length) { doAdd(); return; }
    if (d.same.length) {
      // 같은 주제는 다시 등록하지 않음 (기존 주제를 고르도록 안내)
      var t0 = d.same[0];
      showModal({
        title: '⚠️ 같은 주제가 이미 있어요',
        body: [el('p', null, '‘' + title + '’'), infoList(dupLines(d)), el('p', 'hint small', '띄어쓰기·문장부호만 다른 경우도 같은 주제로 봐요. 같은 주제는 다시 등록하지 않아요. 기존 주제는 그대로예요.')],
        actions: [
          t0.pid ? { id: 'dupPick', label: '저장된 프로젝트 열기', cls: 'btn primary', onClick: function () { setTimeout(function () { input.value = ''; openProject(t0.pid); }, 0); } }
            : { id: 'dupPick', label: '기존 주제 고르기', cls: 'btn primary', onClick: function () { setTimeout(function () { input.value = ''; selectTopic(ch, t0.id); }, 0); } },
          { id: 'dupCancel', label: '등록 안 함', cls: 'btn ghost' }
        ]
      });
      return;
    }
    showModal({
      title: d.same.length ? '⚠️ 같은 주제가 이미 있어요' : 'ℹ️ 비슷한 주제가 있어요',
      body: [el('p', null, '‘' + title + '’'), infoList(dupLines(d)),
        el('p', 'hint small', d.same.length ? '띄어쓰기·문장부호만 다른 경우도 같은 주제로 봐요. 그래도 등록할지 정해 주세요.' : '참고용 안내예요. 등록할지 정해 주세요.')],
      actions: [
        { id: 'dupAdd', label: '그래도 등록', cls: 'btn primary', onClick: doAdd },
        { id: 'dupCancel', label: '등록 안 함', cls: 'btn ghost' }
      ]
    });
  }
  $('#topicAddBtn').addEventListener('click', addOne);
  $('#curMake').addEventListener('click', function () { var c = curTopic(currentChannel); if (c) makeTopic(currentChannel, c.id); });
  $('#topicInput').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addOne(); } });
  $('#topicSearch').addEventListener('input', function () { topicQuery = this.value; renderTopics(); });

  // ---- 여러 개 한꺼번에 (기존 제작 주제 등록 포함) ----
  function openBulk(asDone) {
    var ch = currentChannel;
    var ta = el('textarea', 'bulk-input');
    ta.id = 'bulkText';
    ta.rows = 6;
    ta.placeholder = '한 줄에 주제 하나씩 붙여넣으세요.\n예)\n1. 기초연금 신청 방법\n2. 노인 일자리 지원금';
    var stBox = el('div', 'check-list');
    function radio(val, label, on) {
      var lab = el('label', 'check-row');
      var r = el('input'); r.type = 'radio'; r.name = 'bulkStatus'; r.value = val; r.checked = on; r.id = 'bulkSt-' + val;
      lab.appendChild(r); lab.appendChild(el('span', null, label));
      stBox.appendChild(lab);
    }
    radio('todo', '앞으로 만들 주제 (제작 예정)', !asDone);
    radio('done', '이미 만든 주제 (기존 제작 주제 → 제작 완료로 등록)', !!asDone);
    showModal({
      title: asDone ? '✅ 기존 제작 주제 등록' : '📋 여러 주제 한꺼번에 추가',
      body: [ta, el('p', 'hint small', '줄마다 주제 하나로 나눠요. 앞의 번호(1. 2.)나 글머리표(-, •)는 빼고 등록해요. 빈 줄은 건너뛰어요.'), el('p', 'field-label', '등록할 상태'), stBox],
      actions: [
        { id: 'bulkNext', label: '확인하기', cls: 'btn primary', onClick: function () {
          var titles = splitTopics(ta.value);
          if (!titles.length) { toast('붙여넣은 주제가 없어요.'); return false; }
          var status = ($('input[name="bulkStatus"]:checked', stBox) || {}).value === 'done' ? 'done' : 'todo';
          setTimeout(function () { previewBulk(ch, titles, status); }, 0);
        } },
        { id: 'bulkCancel', label: '취소', cls: 'btn ghost' }
      ]
    });
  }
  $('#topicBulkBtn').addEventListener('click', function () { openBulk(false); });
  $('#topicDoneBtn').addEventListener('click', function () { openBulk(true); });

  // 붙여넣은 주제마다 중복 확인 결과를 보여 주고, 사용자가 고른 것만 등록
  function previewBulk(ch, titles, status) {
    var existing = regTopics(ch);
    var rows = [], sameN = 0, simN = 0;
    var box = el('div', 'check-list bulk-list');
    titles.forEach(function (title, i) {
      var earlier = titles.slice(0, i).map(function (x, k) { return { id: 'new' + k, title: x, status: 'new' }; });
      var d = dupCheck(title, existing);
      var inPaste = earlier.some(function (x) { return normTitle(x.title) === normTitle(title); });
      var kind = d.same.length || inPaste ? 'same' : (d.similar.length ? 'similar' : 'new');
      if (kind === 'same') sameN++; else if (kind === 'similar') simN++;
      var lab = el('label', 'check-row bulk-row k-' + kind);
      var cb = el('input'); cb.type = 'checkbox'; cb.checked = kind !== 'same'; cb.disabled = kind === 'same'; cb.id = 'bulk-' + i;
      var tx = el('span', 'bulk-text');
      tx.appendChild(el('span', 'bulk-title', title));
      var why = kind === 'same' ? (d.same.length ? '⚠️ 같은 주제 있음: ‘' + d.same[0].title + '’' : '⚠️ 붙여넣은 목록 안에서 겹침') : (kind === 'similar' ? 'ℹ️ 비슷한 주제: ‘' + d.similar[0].title + '’' : '');
      if (why) tx.appendChild(el('span', 'bulk-why', why));
      lab.appendChild(cb); lab.appendChild(tx);
      box.appendChild(lab);
      rows.push({ title: title, cb: cb });
    });
    var summary = ['붙여넣은 주제 ' + titles.length + '개 · 등록 상태: ' + ST_LABEL[status],
      sameN ? '⚠️ 같은 주제 ' + sameN + '개는 이미 있어서 다시 등록하지 않아요. (기존 주제는 그대로)' : '',
      simN ? 'ℹ️ 비슷한 주제 ' + simN + '개는 참고용이에요. 그대로 등록돼요.' : ''];
    showModal({
      title: '등록할 주제 확인',
      body: [infoList(summary), box],
      actions: [
        { id: 'bulkAdd', label: '고른 주제 등록', cls: 'btn primary', onClick: function () {
          var pickTitles = rows.filter(function (r) { return r.cb.checked; }).map(function (r) { return r.title; });
          if (!pickTitles.length) { toast('고른 주제가 없어요.'); return false; }
          var added = addTopics(ch, pickTitles, status);
          if (added) toast('➕ 주제 ' + added.length + '개를 등록했어요. (' + ST_LABEL[status] + ')');
          else toast('저장하지 못했어요. 지금 목록은 그대로예요.');
        } },
        { id: 'bulkBack', label: '취소', cls: 'btn ghost' }
      ]
    });
  }

  // =========================================================
  // 2.1.1: 새로운 주제 10개 추천
  //  · 이 채널의 기존 주제(제작 완료·제작 중·제작 예정) + 저장된 프로젝트 주제를 질문에 자동으로 넣음
  //    (시니어 두 채널은 서로의 주제도 함께 참고 · 관련 없는 다른 채널은 넣지 않음)
  //  · 앱은 제목 글자만 비교함. 뜻이 같은지는 외부 AI에게 맡기고, 등록은 사용자가 고른 주제만
  //  · 질문·답변은 ats.reco.v1 에 채널별로 자동 저장 (화면 복구용, 주제 목록과 별도)
  // =========================================================
  var KEY_RECO = 'ats.reco.v1';
  var SENIOR_PAIR = { 'senior-tips': 'senior-policy', 'senior-policy': 'senior-tips' };
  // 2.1.2: AI별 추천 답변 칸 (ChatGPT → Claude → Gemini) · 한 곳만 써도 됨
  var RECO_AIS = ['chatgpt', 'claude', 'gemini'];
  var RECO_NAME = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };
  function readReco() { var d = loadJSON(KEY_RECO, null); return d && typeof d === 'object' && d.byCh && typeof d.byCh === 'object' ? d : { v: 1, byCh: {} }; }
  // 채널 하나의 추천 기록 정리. 2.1.1까지의 답변(ans 한 칸)은 ChatGPT 칸으로 읽음 (원래 값은 지우지 않고 그대로 둠)
  function normRecoRec(r) {
    r = r && typeof r === 'object' ? r : {};
    var hasA = r.answers && typeof r.answers === 'object', a = {}, aa = {};
    RECO_AIS.forEach(function (k) {
      a[k] = str(hasA ? r.answers[k] : (k === 'chatgpt' ? r.ans : '')).slice(0, 60000);
      aa[k] = toTime(r.aat && r.aat[k]) || (!hasA && k === 'chatgpt' && a[k] ? toTime(r.at) : 0);
    });
    var out = {
      q: str(r.q).slice(0, 60000), qAuto: str(r.qAuto).slice(0, 60000), qSig: str(r.qSig).slice(0, 80),
      answers: a, aat: aa,
      mq: str(r.mq).slice(0, 60000), mqAuto: str(r.mqAuto).slice(0, 60000), mqSig: str(r.mqSig).slice(0, 80),
      mans: str(r.mans).slice(0, 60000), mai: RECO_AIS.indexOf(r.mai) >= 0 ? r.mai : '', mat: toTime(r.mat),
      pick: str(r.pick).slice(0, 300), at: toTime(r.at), open: !!r.open
    };
    if (typeof r.ans === 'string' && r.ans) out.ans = r.ans.slice(0, 60000); // 예전 형식 값 보존
    return out;
  }
  function recoHas(r) { return !!(r.q.trim() || r.mans.trim() || RECO_AIS.some(function (k) { return r.answers[k].trim(); })); }
  function recoOf(ch) { return normRecoRec(readReco().byCh[ch]); }
  function setReco(ch, patch) {
    var d = readReco(), cur = recoOf(ch);
    Object.keys(patch).forEach(function (k) { cur[k] = patch[k]; });
    d.byCh[ch] = cur; d.v = 1;
    return saveJSON(KEY_RECO, d);
  }
  function pairChannel(c) {
    var key = SENIOR_PAIR[c.builtin] || SENIOR_PAIR[c.id];
    if (!key) return null;
    return chStore.list.find(function (x) { return x.id !== c.id && (x.builtin === key || x.id === key); }) || null;
  }
  // 질문에 넣을 기존 기록 (앱에 있는 기록만 · 없는 기록은 만들지 않음)
  function recoGroups(c) {
    var list = topicsOf(c.id), seen = {};
    list.forEach(function (t) { seen[normTitle(t.title)] = true; });
    var pj = [];
    PJ.data.list.forEach(function (p) {
      if (p.channel !== c.id) return;
      var t = projTopic(p).title, k = normTitle(t);
      if (t && k && !seen[k]) { seen[k] = true; pj.push({ title: t, status: p.scriptDoneAt ? 'done' : 'doing' }); }
    });
    var g = [{ name: c.name, items: list.map(function (t) { return { title: t.title, status: t.status }; }) }];
    if (pj.length) g.push({ name: c.name + ' · 저장된 프로젝트 주제', items: pj });
    var pc = pairChannel(c);
    if (pc && topicsOf(pc.id).length) g.push({ name: pc.name + ' (같은 시청자 채널 · 함께 참고)', items: topicsOf(pc.id).map(function (t) { return { title: t.title, status: t.status }; }) });
    return { groups: g, own: list.length, pj: pj.length, pair: pc ? topicsOf(pc.id).length : 0, pairName: pc ? pc.name : '' };
  }
  function recoSig(c) { var r = recoGroups(c); return textSig(JSON.stringify(r.groups) + '|' + chSig(c)); }
  function recoQuestion(c) { return CHX.buildRecoPrompt(c, recoGroups(c).groups, 10); }
  function openReco() {
    var c = findCh(currentChannel); if (!c) return;
    var r = recoOf(c.id);
    if (!r.open) setReco(c.id, { open: true });
    renderReco(c);
    var card = $('#recoCard');
    try { card.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { /* 무시 */ }
  }
  function filledAis(r) { return RECO_AIS.filter(function (k) { return r.answers[k].trim(); }); }
  // 세 AI 답변의 후보 (AI마다 10개까지 · 최대 30개). 같은 제목은 하나로 합치고, 이미 있는 주제는 앱이 먼저 뺌
  function recoCands(c, r) {
    var own = regTopics(c.id), idx = {}, out = [], dropped = [];
    RECO_AIS.forEach(function (k) {
      CHX.parseRecoRanked(r.answers[k]).slice(0, 10).forEach(function (x) {
        var key = normTitle(x.title); if (!key) return;
        if (idx[key]) { if (idx[key].from.indexOf(RECO_NAME[k]) < 0) idx[key].from.push(RECO_NAME[k]); return; }
        var d = dupCheck(x.title, own), row = { title: x.title, key: key, from: [RECO_NAME[k]] };
        idx[key] = row;
        if (d.same.length) { row.same = d.same[0]; dropped.push(row); } else out.push(row);
      });
    });
    return { list: out, dropped: dropped };
  }
  function mergeSig(c, r) { return textSig(JSON.stringify(recoCands(c, r).list.map(function (x) { return [x.title, x.from]; })) + '|' + recoSig(c)); }
  function mergeQuestion(c, r) { return CHX.buildRecoMergePrompt(c, recoGroups(c).groups, recoCands(c, r).list, 10); }
  // 최종 추천 목록 (하나만): 통합 결과가 있으면 그것, AI 답변이 하나뿐이면 그 답변. 이미 있는 주제는 빼고 10개까지
  function recoFinal(c, r) {
    var src, mode, f = filledAis(r);
    if (r.mans.trim()) { src = CHX.parseRecoRanked(r.mans); mode = 'merge'; }
    else if (f.length === 1) { src = CHX.parseRecoRanked(r.answers[f[0]]).slice(0, 10); mode = f[0]; }
    else return { mode: f.length ? 'need' : 'none', rows: [], dropped: 0 };
    var own = regTopics(c.id), pc = pairChannel(c), pairList = pc ? topicsOf(pc.id) : [], seen = {}, rows = [], dropped = 0, outside = 0;
    // 통합 결과: AI 후보(앱이 뺀 같은 제목 포함)에 없던 주제는 고를 수 없게 표시 (통합 AI가 새로 지어낸 주제)
    var cand = null; // (dupCheck는 id가 같은 항목을 건너뛰므로 후보마다 id를 붙임)
    if (mode === 'merge') { var cc = recoCands(c, r); cand = cc.list.concat(cc.dropped).map(function (x, i) { return { id: 'cand' + i, title: x.title }; }); }
    src.forEach(function (x) {
      var key = normTitle(x.title); if (!key || seen[key]) return;
      seen[key] = true;
      var d = dupCheck(x.title, own);
      if (d.same.length) { dropped++; return; }
      var pairSame = pairList.find(function (t) { return normTitle(t.title) === key; });
      var row = { rank: 0, title: x.title, key: key, reason: x.reason, similar: d.similar[0] || null, pair: pairSame ? (pc.name + '에 같은 주제: ‘' + pairSame.title + '’') : '', outside: false, from: '' };
      if (cand) {
        var cd = dupCheck(x.title, cand);
        if (!cd.same.length) {
          if (cd.similar.length) row.from = cd.similar[0].title; // 후보 제목을 조금 고쳐 쓴 경우 (참고 표시)
          else { row.outside = true; outside++; rows.push(row); return; }
        }
      }
      if (rows.filter(function (k) { return !k.outside; }).length >= 10) return;
      row.rank = rows.filter(function (k) { return !k.outside; }).length + 1;
      rows.push(row);
    });
    // 통합한 뒤에 AI 답변이 바뀌었으면(고치거나 지움) 이 통합 결과로는 고를 수 없음 (결과는 그대로 보관)
    var stale = mode === 'merge' && RECO_AIS.some(function (k) { return (r.aat[k] || 0) > r.mat; });
    return { mode: mode, rows: rows, dropped: dropped, outside: outside, stale: stale };
  }
  var recoTimer = {};
  function renderReco(c) {
    c = c || findCh(currentChannel); if (!c) return;
    renderRecoHist(c);
    var r = recoOf(c.id), card = $('#recoCard');
    var show = r.open || recoHas(r) && !!(r.mans.trim() || filledAis(r).length);
    card.classList.toggle('hidden', !show);
    $('#recoOpen').classList.toggle('hidden', show);
    paint(card, c.id);
    if (!show) return;
    var info = recoGroups(c), sig = recoSig(c), qa = $('#recoQ');
    // 기존 주제가 바뀌었고 질문을 직접 고치지 않았으면 질문을 새로 만듦
    if (document.activeElement !== qa) {
      if (!r.q.trim() || (r.qSig !== sig && r.q === r.qAuto)) qa.value = recoQuestion(c);
      else if (qa.value !== r.q) qa.value = r.q;
    }
    $('#recoQCount').textContent = countText(qa.value);
    var stats = topicStats(c.id);
    $('#recoMeta').textContent = '질문에 넣은 기존 기록: 이 채널 주제 ' + info.own + '개 (완료 ' + stats.done + ' · 제작 중 ' + stats.doing + ' · 예정 ' + stats.todo + ')' +
      (info.pj ? ' · 프로젝트 주제 ' + info.pj + '개' : '') + (info.pairName ? ' · ' + info.pairName + ' ' + info.pair + '개' : '') + ' · 질문 ' + countText(qa.value);
    // AI별 답변 칸
    RECO_AIS.forEach(function (k) {
      var box = $('[data-reco-ai="' + k + '"]'), ta = $('#recoAns-' + k), v = r.answers[k];
      if (document.activeElement !== ta && !recoTimer[k] && ta.value !== v) ta.value = v; // 저장 대기 중인 칸은 덮어쓰지 않음
      var n = v.trim() ? CHX.parseRecoRanked(v).slice(0, 10).length : 0;
      $('[data-reco-cnt]', box).textContent = v.trim() ? '주제 ' + n + '개' : '';
      $('[data-reco-saved]', box).textContent = v.trim() ? '✅ 자동 저장됨 · ' + countText(v) + ' · ' + formatDate(r.aat[k] || r.at) : '';
    });
    var f = filledAis(r), cand = recoCands(c, r);
    // 통합 비교: AI 답변이 두 곳 이상이거나, 이미 통합 결과가 있을 때
    var showMerge = f.length >= 2 || !!r.mans.trim();
    $('#recoMerge').classList.toggle('hidden', !showMerge);
    if (showMerge) {
      var mq = $('#recoMQ'), msig = mergeSig(c, r);
      if (document.activeElement !== mq) {
        if (!r.mq.trim() || (r.mqSig !== msig && r.mq === r.mqAuto)) mq.value = mergeQuestion(c, r);
        else if (mq.value !== r.mq) mq.value = r.mq;
      }
      $('#recoMQCount').textContent = countText(mq.value);
      $('#recoMergeMeta').textContent = '후보 ' + cand.list.length + '개 (' + f.map(function (k) { return RECO_NAME[k]; }).join(' · ') + ')' +
        (cand.dropped.length ? ' · 이미 있는 주제와 제목이 같은 ' + cand.dropped.length + '개는 앱이 뺐어요' : '') + ' · 뜻이 같은 주제는 AI가 비교해요';
      var ma = $('#recoMAns');
      if (document.activeElement !== ma && !recoTimer.m && ma.value !== r.mans) ma.value = r.mans;
      var stale = r.mans.trim() && RECO_AIS.some(function (k) { return (r.aat[k] || 0) > r.mat; });
      $('#recoMSaved').textContent = r.mans.trim() ? '✅ 자동 저장됨 · ' + (r.mai ? RECO_NAME[r.mai] + ' · ' : '') + formatDate(r.mat || r.at) + (stale ? ' · ⚠️ 통합 뒤에 AI 답변이 바뀌었어요. 통합 질문을 다시 보내고 새 결과를 붙여넣어 주세요.' : '') : '';
    }
    // 최종 추천 (목록 하나 · 하나만 고름)
    var fin = recoFinal(c, r), rows = fin.rows;
    $('#recoPick').classList.toggle('hidden', fin.mode === 'none' || fin.mode === 'need');
    var box = $('#recoList'); box.innerHTML = '';
    var blocked = !!fin.stale;
    var pick = !blocked && rows.some(function (x) { return x.key === r.pick && !x.outside; }) ? r.pick : '';
    rows.forEach(function (row, i) {
      var lab = el('label', 'check-row bulk-row k-' + (row.outside ? 'same' : (row.similar || row.pair ? 'similar' : 'new')));
      var rb = el('input'); rb.type = 'radio'; rb.name = 'recoPick'; rb.id = 'reco-' + i; rb.value = row.key; rb.checked = row.key === pick;
      rb.disabled = blocked || row.outside;
      rb.addEventListener('change', function () { if (rb.checked) { setReco(c.id, { pick: row.key }); $('#recoStart').disabled = false; } });
      var tx = el('span', 'bulk-text'), tt = el('span', 'bulk-title');
      tt.appendChild(el('span', 'reco-rank', row.outside ? '제외' : row.rank + '위')); tt.appendChild(document.createTextNode(row.title));
      tx.appendChild(tt);
      if (row.outside) tx.appendChild(el('span', 'bulk-why', '⚠️ AI 추천 후보에 없던 주제예요. 통합 AI가 새로 만든 주제라 고를 수 없어요.'));
      if (row.from) tx.appendChild(el('span', 'bulk-why', 'ℹ️ 후보 ‘' + row.from + '’의 제목을 고쳐 쓴 것 같아요.'));
      if (row.reason) tx.appendChild(el('span', 'bulk-why', row.reason));
      if (row.similar) tx.appendChild(el('span', 'bulk-why', 'ℹ️ 비슷한 주제(참고): ‘' + row.similar.title + '’'));
      if (row.pair) tx.appendChild(el('span', 'bulk-why', 'ℹ️ ' + row.pair));
      lab.appendChild(rb); lab.appendChild(tx); box.appendChild(lab);
    });
    var srcName = fin.mode === 'merge' ? '통합 결과' : (RECO_NAME[fin.mode] ? RECO_NAME[fin.mode] + ' 답변' : '');
    var valid = rows.filter(function (x) { return !x.outside; }).length;
    $('#recoPickCount').textContent = valid ? valid + '개' : '';
    $('#recoPickNote').textContent = (blocked ? '⚠️ 통합한 뒤에 AI 답변이 바뀌었어요. 이전 통합 결과는 그대로 보관하지만 고를 수 없어요. ‘🔀 통합 비교’에서 통합 질문을 다시 보내고 새 결과를 붙여넣어 주세요. ' : '') +
      (srcName ? srcName + '에서 뽑은 목록이에요.' + (fin.dropped ? ' 이미 있는 주제 ' + fin.dropped + '개는 뺐어요.' : '') + (fin.outside ? ' AI 추천 후보에 없던 주제 ' + fin.outside + '개는 고를 수 없어요.' : '') + (valid && valid < 10 ? ' 쓸 만한 주제가 ' + valid + '개뿐이라 그만큼만 보여 줘요.' : '') + ' 고른 주제 하나만 등록돼요.' : '');
    $('#recoPick').classList.toggle('reco-blocked', blocked);
    if (srcName && !rows.length) box.appendChild(el('p', 'hint small', fin.dropped ? '추천 주제가 모두 이미 있는 주제예요. 질문을 다시 보내 새 추천을 받아 보세요.' : '답변에서 주제를 찾지 못했어요. ‘1. 주제’처럼 번호가 붙은 줄이 있는지 확인하세요.'));
    $('#recoStart').disabled = !pick;
    var now = $('#recoNow');
    if (!f.length && !r.mans.trim()) now.textContent = '지금 할 일: ChatGPT·Claude·Gemini 중 한 곳 이상에서 ‘질문 복사하고 열기’ → 받은 답변을 그 AI 칸에 붙여넣으세요.';
    else if (fin.mode === 'need') now.textContent = '지금 할 일: 아래 ‘🔀 통합 비교’에서 통합 질문을 복사해 AI 한 곳에 보내고, 결과를 붙여넣으세요.';
    else if (blocked) now.textContent = '지금 할 일: AI 답변이 바뀌었어요. 아래 ‘🔀 통합 비교’에서 통합 질문을 다시 보내고 새 결과를 붙여넣으세요.';
    else if (valid) now.textContent = pick ? '지금 할 일: ‘▶ 고른 주제로 제작 시작’을 누르세요.' : '지금 할 일: 맨 아래 최종 추천에서 제작할 주제 하나를 고르세요.';
    else now.textContent = '';
  }
  function saveRecoAns(k) {
    clearTimeout(recoTimer[k]); recoTimer[k] = 0;
    var c = findCh(currentChannel); if (!c) return;
    var r = recoOf(c.id), v = $('#recoAns-' + k).value;
    if (v === r.answers[k]) { renderReco(c); return; } // 다른 탭이 같은 답변을 먼저 저장했어도 이 화면 목록은 다시 그림
    var a = Object.assign({}, r.answers), aa = Object.assign({}, r.aat), now = Date.now();
    a[k] = v; aa[k] = now;
    if (!setReco(c.id, { answers: a, aat: aa, at: now, open: true })) { toast('⚠️ 저장 공간이 부족해 추천 답변을 저장하지 못했어요. 화면의 내용은 그대로예요.'); return; }
    renderReco(c);
  }
  // 2.1.3: 앱을 닫거나 AI 앱으로 넘어갈 때, 저장 대기 중인 추천 답변을 바로 저장
  function flushReco() {
    RECO_AIS.forEach(function (k) { if (recoTimer[k]) saveRecoAns(k); });
    if (recoTimer.m) saveRecoMerge();
  }
  // force: ‘붙여넣기’ 버튼으로 다시 받은 결과 (내용이 같아도 새로 받은 통합 결과로 봄)
  function saveRecoMerge(force) {
    clearTimeout(recoTimer.m); recoTimer.m = 0;
    var c = findCh(currentChannel); if (!c) return;
    var v = $('#recoMAns').value;
    if (v === recoOf(c.id).mans && !(force === true && v.trim())) { renderReco(c); return; }
    if (!setReco(c.id, { mans: v, mat: Date.now(), pick: '', open: true })) /* 새 통합 결과는 다시 고름 */ { toast('⚠️ 저장 공간이 부족해 통합 결과를 저장하지 못했어요. 화면의 내용은 그대로예요.'); return; }
    renderReco(c);
  }
  $('#recoOpen').addEventListener('click', openReco);
  $('#recoClose').addEventListener('click', function () {
    var c = findCh(currentChannel); if (!c) return;
    RECO_AIS.forEach(saveRecoAns); saveRecoMerge();
    setReco(c.id, { open: false });
    var r = recoOf(c.id);
    if (filledAis(r).length || r.mans.trim()) { $('#recoCard').classList.add('hidden'); $('#recoOpen').classList.remove('hidden'); } else renderReco(c);
  });
  $('#recoQ').addEventListener('input', function () {
    var c = findCh(currentChannel); if (!c) return;
    $('#recoQCount').textContent = countText(this.value);
    setReco(c.id, { q: this.value });
  });
  $('#recoRebuild').addEventListener('click', function () {
    var c = findCh(currentChannel); if (!c) return;
    var q = recoQuestion(c);
    $('#recoQ').value = q; setReco(c.id, { q: q, qAuto: q, qSig: recoSig(c) });
    renderReco(c); toast('↻ 지금 주제 목록으로 질문을 다시 만들었어요.');
  });
  $$('[data-reco-name]').forEach(function (b) {
    b.addEventListener('click', function () { var o = $('[data-reco-open="' + b.dataset.recoName + '"]'); if (o) o.click(); });
  });
  $$('[data-reco-open]').forEach(function (b) {
    b.addEventListener('click', function () {
      var c = findCh(currentChannel); if (!c) return;
      var q = $('#recoQ').value.trim() ? $('#recoQ').value : recoQuestion(c);
      var r = recoOf(c.id);
      setReco(c.id, { q: q, qAuto: r.q === r.qAuto || !r.q ? q : r.qAuto, qSig: recoSig(c), open: true });
      saveUi();
      openAI(b.dataset.recoOpen, q, '주제 추천 질문');
    });
  });
  RECO_AIS.forEach(function (k) {
    var ta = $('#recoAns-' + k);
    ta.addEventListener('input', function () { clearTimeout(recoTimer[k]); recoTimer[k] = setTimeout(function () { saveRecoAns(k); }, 400); });
    ta.addEventListener('blur', function () { saveRecoAns(k); });
    $('[data-reco-paste="' + k + '"]').addEventListener('click', function () {
      if (ta.value.trim() && !confirm('이미 붙여넣은 ' + RECO_NAME[k] + ' 답변이 있어요.\n새 답변으로 바꿀까요? (등록한 주제는 그대로예요)')) return;
      pasteInto(ta, function () { saveRecoAns(k); });
    });
  });
  $('#recoMQ').addEventListener('input', function () {
    var c = findCh(currentChannel); if (!c) return;
    $('#recoMQCount').textContent = countText(this.value);
    setReco(c.id, { mq: this.value });
  });
  $('#recoMRebuild').addEventListener('click', function () {
    var c = findCh(currentChannel); if (!c) return;
    var r = recoOf(c.id), q = mergeQuestion(c, r);
    $('#recoMQ').value = q; setReco(c.id, { mq: q, mqAuto: q, mqSig: mergeSig(c, r) });
    renderReco(c); toast('↻ 지금 후보로 통합 질문을 다시 만들었어요.');
  });
  $$('[data-reco-mopen]').forEach(function (b) {
    b.addEventListener('click', function () {
      var c = findCh(currentChannel); if (!c) return;
      var r = recoOf(c.id), q = $('#recoMQ').value.trim() ? $('#recoMQ').value : mergeQuestion(c, r);
      setReco(c.id, { mq: q, mqAuto: r.mq === r.mqAuto || !r.mq ? q : r.mqAuto, mqSig: mergeSig(c, r), mai: b.dataset.recoMopen, open: true });
      saveUi();
      openAI(b.dataset.recoMopen, q, '추천 통합 비교 질문');
    });
  });
  $('#recoMAns').addEventListener('input', function () { clearTimeout(recoTimer.m); recoTimer.m = setTimeout(saveRecoMerge, 400); });
  $('#recoMAns').addEventListener('blur', saveRecoMerge);
  $('#recoMPaste').addEventListener('click', function () {
    var ta = $('#recoMAns');
    if (ta.value.trim() && !confirm('이미 붙여넣은 통합 결과가 있어요.\n새 결과로 바꿀까요?')) return;
    pasteInto(ta, function () { saveRecoMerge(true); });
  });
  // 고른 주제 하나만 등록하고 바로 제작 시작. 등록 직전에 지금 저장된 목록과 다시 비교 (다른 탭에서 더한 주제 · 프로젝트에만 있는 주제 포함)
  $('#recoStart').addEventListener('click', function () {
    var c = findCh(currentChannel); if (!c) return;
    RECO_AIS.forEach(saveRecoAns); saveRecoMerge();
    var r = recoOf(c.id), fin = recoFinal(c, r);
    if (fin.stale) { toast('⚠️ 통합한 뒤에 AI 답변이 바뀌었어요. 통합 결과를 다시 받아 주세요.'); renderReco(c); return; }
    var row = fin.rows.find(function (x) { return x.key === r.pick && !x.outside; });
    if (!row) { toast('제작할 주제를 하나 골라 주세요.'); return; }
    var added = null, exist = null, projOnly = null;
    var ok = mutateTopics(function (st) {
      if (!st.byCh[c.id]) st.byCh[c.id] = [];
      exist = st.byCh[c.id].find(function (t) { return normTitle(t.title) === row.key; }) || null;
      if (exist) return false;
      projOnly = regTopics(c.id).find(function (t) { return t.pid && normTitle(t.title) === row.key; }) || null;
      if (projOnly) return false;
      var now = Date.now();
      added = { id: newTopicId(), title: row.title.slice(0, TOPIC_MAX), memo: '', status: 'todo', prev: '', createdAt: now, updatedAt: now, doneAt: 0 };
      st.byCh[c.id].push(added);
    });
    if (exist || projOnly) {
      var t0 = exist || projOnly;
      showModal({
        title: '⚠️ 같은 주제가 이미 있어요',
        body: [el('p', null, '‘' + row.title + '’'), el('p', 'hint small', '방금 다른 곳에서 같은 주제가 등록됐어요. 같은 주제는 다시 등록하지 않아요. 기존 주제는 그대로예요.')],
        actions: [
          projOnly ? { id: 'recoDupOpen', label: '저장된 프로젝트 열기', cls: 'btn primary', onClick: function () { setTimeout(function () { openProject(projOnly.pid); }, 0); } }
            : { id: 'recoDupOpen', label: '기존 주제로 진행', cls: 'btn primary', onClick: function () { setTimeout(function () { startProduction(c.id, t0.id); }, 0); } },
          { id: 'recoDupCancel', label: '닫기', cls: 'btn ghost' }
        ]
      });
      renderReco(c);
      return;
    }
    if (!ok || !added) { setStatus('#recoStatus', 'error', '⚠️ 저장하지 못했어요. 지금 주제 목록은 그대로예요.'); return; }
    setReco(c.id, { pick: '' });
    var recoSig0 = JSON.stringify(readReco().byCh[c.id] || null);
    toast('➕ ‘' + added.title + '’을 등록하고 제작을 시작해요.');
    afterTopicChange();
    startProduction(c.id, added.id);
    recoAfterStart(c, added, recoSig0);
  });
  // 2.1.3: 주제를 골라 제작을 시작한 뒤, 그 채널의 추천 작업만 비움 (다른 채널 추천·주제·프로젝트·대본은 그대로)
  //  · 저장된 주제 목록과 프로젝트를 다시 읽어 둘 다 저장된 것을 확인한 뒤에만 비움
  //  · 비우기 전 추천 질문·답변은 ‘이전 추천 기록’에 보관 (다시 불러올 수 있음)
  //  · 그사이 다른 탭이 이 채널 추천을 바꿨거나 저장에 실패하면 비우지 않음
  var RECO_HIST_MAX = 10;
  function recoAfterStart(c, added, sig0) {
    var tps = readTopicStore(false);
    var tOk = !!(tps && (tps.byCh[c.id] || []).some(function (t) { return t.id === added.id; }));
    var pj = loadJSON(KEY_PROJECTS, null);
    var pOk = !!(pj && Array.isArray(pj.list) && pj.list.some(function (x) { return x && x.topicId === added.id && x.channel === c.id; }));
    if (!tOk || !pOk) return false;
    var d = readReco(), cur = d.byCh[c.id];
    if (!cur || JSON.stringify(cur) !== sig0) return false; // 다른 탭이 바꿈 → 그대로 둠
    var rec = normRecoRec(cur);
    if (!recoHas(rec)) return false;
    rec.open = false; rec.pick = '';
    var hist = recoHistMap(d);
    hist[c.id] = [{ id: 'rh' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), title: added.title, r: rec }].concat(hist[c.id] || []).slice(0, RECO_HIST_MAX);
    d.hist = hist; delete d.byCh[c.id]; d.v = 1;
    if (!saveJSON(KEY_RECO, d)) return false;
    setTimeout(function () { toast('💡 추천 목록은 비우고 ‘이전 추천 기록’에 보관했어요.'); }, 2300);
    return true;
  }
  function recoHistMap(d) {
    var h = d && d.hist && typeof d.hist === 'object' && !Array.isArray(d.hist) ? d.hist : {}, out = {};
    Object.keys(h).forEach(function (ch) {
      if (!SAFE_ID.test(ch) || !Array.isArray(h[ch])) return;
      var list = h[ch].filter(function (x) { return x && typeof x === 'object' && typeof x.id === 'string' && x.r && typeof x.r === 'object'; })
        .map(function (x) { return { id: x.id.slice(0, 40), at: toTime(x.at), title: str(x.title).slice(0, TOPIC_MAX), r: normRecoRec(x.r) }; })
        .filter(function (x) { return recoHas(x.r); });
      if (list.length) out[ch] = list.slice(0, RECO_HIST_MAX);
    });
    return out;
  }
  function renderRecoHist(c) {
    var list = recoHistMap(readReco())[c.id] || [];
    var box = $('#recoHist'), ul = $('#recoHistList');
    box.classList.toggle('hidden', !list.length);
    $('#recoHistCount').textContent = list.length ? list.length + '개' : '';
    ul.innerHTML = '';
    list.forEach(function (h) {
      var li = el('li', 'reco-hist-item');
      var n = filledAis(h.r).length;
      li.appendChild(el('span', 'r-title', '🎯 ‘' + (h.title || '(주제 없음)') + '’ 고르기 전 추천'));
      li.appendChild(el('span', 'r-meta', [formatDate(h.at), 'AI 답변 ' + n + '개', h.r.mans.trim() ? '통합 결과 있음' : ''].filter(Boolean).join(' · ')));
      var b = makeBtn('↩️ 다시 불러오기', 'btn sm', function () { restoreRecoHist(c, h.id); });
      b.dataset.recoHist = h.id;
      li.appendChild(b);
      ul.appendChild(li);
    });
  }
  function restoreRecoHist(c, hid) {
    flushReco();
    var d = readReco(), hist = recoHistMap(d), list = hist[c.id] || [];
    var h = list.find(function (x) { return x.id === hid; });
    if (!h) { renderReco(c); return; }
    var cur = normRecoRec(d.byCh[c.id]);
    if (recoHas(cur) && !confirm('지금 추천 화면에 쓴 내용이 있어요.\n지금 내용은 ‘이전 추천 기록’에 보관하고, 고른 기록을 불러올까요?')) return;
    list = list.filter(function (x) { return x.id !== hid; });
    if (recoHas(cur)) { cur.open = false; cur.pick = ''; list.unshift({ id: 'rh' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), title: '', r: cur }); }
    if (list.length) hist[c.id] = list.slice(0, RECO_HIST_MAX); else delete hist[c.id];
    var r = JSON.parse(JSON.stringify(h.r)); r.open = true; r.pick = '';
    d.byCh[c.id] = r; d.hist = hist; d.v = 1;
    if (!saveJSON(KEY_RECO, d)) { toast('⚠️ 저장하지 못했어요. 추천 기록은 그대로예요.'); return; }
    toast('↩️ 이전 추천을 다시 불러왔어요. 이미 등록한 주제는 목록에서 빠져요.');
    renderReco(c);
  }

  // ---- 수정 · 상태 · 메모 · 삭제 ----
  function editTopic(ch, id) {
    var t = findTopic(ch, id);
    if (!t) { afterTopicChange(); return; }
    var openedAt = t.updatedAt;
    var ti = el('input', 'text-input'); ti.id = 'tpTitle'; ti.type = 'text'; ti.maxLength = TOPIC_MAX; ti.value = t.title;
    var memo = el('textarea', 'tp-memo-input'); memo.id = 'tpMemo'; memo.rows = 3; memo.maxLength = MEMO_MAX; memo.value = t.memo; memo.placeholder = '간단한 메모 (예: 참고 자료, 촬영 아이디어)';
    var stBox = el('div', 'st-pick');
    ['todo', 'doing', 'done'].forEach(function (s) {
      var lab = el('label', 'st-opt st-' + s);
      var r = el('input'); r.type = 'radio'; r.name = 'tpStatus'; r.value = s; r.checked = t.status === s; r.id = 'tpSt-' + s;
      lab.appendChild(r); lab.appendChild(el('span', null, ST_LABEL[s]));
      stBox.appendChild(lab);
    });
    function lab(text, forId) { var l = el('label', 'field-label', text); l.htmlFor = forId; return l; }
    showModal({
      title: '✏️ 주제 수정',
      body: [lab('주제', 'tpTitle'), ti, lab('메모 (선택)', 'tpMemo'), memo, el('p', 'field-label', '제작 상태'), stBox,
        el('p', 'hint small', '‘제작 완료’는 여기서 직접 고르거나 ‘완료’ 버튼을 눌러야만 바뀌어요. 잘못 고르면 다시 바꾸면 돼요.')],
      actions: [
        { id: 'tpSave', label: '저장', cls: 'btn primary', onClick: function () {
          var title = ti.value.replace(/\s+/g, ' ').trim().slice(0, TOPIC_MAX);
          if (!title) { toast('주제는 비워 둘 수 없어요.'); return false; }
          var status = ($('input[name="tpStatus"]:checked', stBox) || {}).value || t.status;
          var fresh = readTopicStore(false) || tpStore;
          var ft = (fresh.byCh[ch] || []).find(function (x) { return x.id === id; });
          if (!ft) { toast('다른 탭에서 지운 주제예요. 다시 추가해 주세요.'); tpStore = fresh; afterTopicChange(); return; }
          if (ft.updatedAt !== openedAt && !confirm('다른 탭에서 이 주제가 바뀌었어요.\n내 수정으로 저장할까요?')) return false;
          function save() {
            var ok = mutateTopics(function (st) {
              var x = (st.byCh[ch] || []).find(function (k) { return k.id === id; });
              if (!x) return false;
              x.title = title; x.memo = clip(memo.value, MEMO_MAX);
              if (x.status !== status) {
                if (status === 'done') { x.prev = x.status; x.doneAt = Date.now(); } else { x.prev = ''; x.doneAt = 0; }
                x.status = status;
              }
              x.updatedAt = Date.now();
            });
            if (ok && t.status === 'done' && status !== 'done') syncProjectsUndone(ch, id);
            if (ok && tpStore.cur[ch] === id && currentTab === 'channel') $('#chTopic').value = title;
            afterTopicChange();
            toast(ok ? '✅ 주제를 저장했어요.' : '저장하지 못했어요. 지금 내용은 그대로예요.');
          }
          var d = normTitle(title) !== normTitle(t.title) ? dupCheck(title, topicsOf(ch), id) : { same: [], similar: [] };
          if (!d.same.length && !d.similar.length) { save(); return; }
          setTimeout(function () {
            showModal({
              title: d.same.length ? '⚠️ 같은 주제가 이미 있어요' : 'ℹ️ 비슷한 주제가 있어요',
              body: [el('p', null, '‘' + title + '’'), infoList(dupLines(d))],
              actions: [{ id: 'dupAdd', label: '그래도 저장', cls: 'btn primary', onClick: save }, { id: 'dupCancel', label: '저장 안 함', cls: 'btn ghost' }]
            });
          }, 0);
        } },
        { id: 'tpDelete', label: '🗑️ 삭제', cls: 'btn danger', onClick: function () {
          if (!confirm('‘' + t.title + '’ 주제를 목록에서 지울까요?\n(저장함의 기록은 지워지지 않아요)')) return false;
          var ok = mutateTopics(function (st) {
            var l = st.byCh[ch] || [];
            var i = l.findIndex(function (k) { return k.id === id; });
            if (i < 0) return false;
            var gone = l.splice(i, 1)[0];
            if (st.cur[ch] === id) delete st.cur[ch];
            if (!st.deleted) st.deleted = {};
            st.deleted[ch] = (st.deleted[ch] || []).concat([{ id: gone.id, title: gone.title, at: Date.now() }]).slice(-DELETED_MAX);
          });
          afterTopicChange();
          toast(ok ? '🗑️ 주제를 지웠어요.' : '이미 지워졌거나 저장하지 못했어요.');
        } },
        { id: 'tpCancel', label: '취소', cls: 'btn ghost' }
      ]
    });
  }

  // =========================================================
  // 3단계: 프로젝트 관리 · 작업 단계 · 맞춤 질문 · 내 프롬프트
  //  · 프로젝트: ats.projects.v1 / 내 프롬프트: ats.prompts.v1 (기존 저장 키와 별도)
  //  · 프로젝트를 열면 ‘작성 중 내용’이 그 프로젝트의 그 단계에 연결되어 자동 저장됨
  //    (질문·AI 열기·복사·답변 붙여넣기·비교 화면은 그대로 사용)
  //  · 단계 이동·프로젝트 저장으로 주제의 제작 완료 상태는 바뀌지 않음
  // =========================================================
  var KEY_PROJECTS = 'ats.projects.v1';
  var KEY_PROMPTS = 'ats.prompts.v1';
  var STEPS = CHX.STEPS;
  var STEP_IDS = STEPS.map(function (x) { return x.id; });
  var BIG = 500000;
  function stepInfo(id) { return CHX.stepById(id) || STEPS[0]; }
  function stepLabel(id) { var x = stepInfo(id); return x.no + ' ' + x.title; }
  function newProjId() { return 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function newPromptId() { return 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function emptySlot() { return { question: '', answers: { claude: '', chatgpt: '', gemini: '' }, best: null, memo: '', extra: '', must: '', no: '', refs: [], finalText: '', savedId: '', updatedAt: 0, notes: { claude: '', chatgpt: '', gemini: '' }, unpick: [], fnPick: [], fnExtra: '', qSig: '', cmpId: '', ckId: '' }; }
  function normSlot(x) {
    var n = emptySlot();
    if (!x || typeof x !== 'object') return n;
    n.question = clip(x.question, BIG);
    AI_KEYS.forEach(function (k) { n.answers[k] = clip(x.answers && x.answers[k], BIG); });
    n.best = AIS[x.best] ? x.best : null;
    n.memo = clip(x.memo, BIG);
    n.extra = clip(x.extra, 3000); n.must = clip(x.must, 1000); n.no = clip(x.no, 1000);
    n.refs = Array.isArray(x.refs) ? x.refs.filter(function (r) { return r && STEP_IDS.indexOf(r.step) >= 0 && typeof r.src === 'string'; }).map(function (r) { return { step: r.step, src: r.src.slice(0, 10) }; }) : [];
    n.finalText = clip(x.finalText, BIG);
    n.savedId = clip(x.savedId, 80);
    n.updatedAt = toTime(x.updatedAt);
    n.notes = normNotes(x.notes);
    n.unpick = normUnpick(x.unpick);
    n.qSig = clip(x.qSig, 40); n.cmpId = clip(x.cmpId, 80); n.ckId = clip(x.ckId, 80);
    n.fnPick = Array.isArray(x.fnPick) ? x.fnPick.filter(function (v) { return typeof v === 'string' && /^[a-z]{2,10}$/.test(v); }).slice(0, 20) : [];
    n.fnExtra = clip(x.fnExtra, 3000);
    n.ansAt = {}; AI_KEYS.forEach(function (k) { n.ansAt[k] = toTime(x.ansAt && x.ansAt[k]); });
    return n;
  }
  function normProject(p) {
    if (!p || typeof p !== 'object' || !SAFE_ID.test(String(p.id || ''))) return null;
    var n = { id: String(p.id) };
    n.name = clip(p.name, 80).replace(/\s+/g, ' ').trim() || '이름 없는 프로젝트';
    n.channel = SAFE_ID.test(String(p.channel || '')) ? String(p.channel) : '';
    n.channelName = clip(p.channelName, 60); n.channelEmoji = clip(p.channelEmoji, 8);
    n.topicId = SAFE_ID.test(String(p.topicId || '')) ? String(p.topicId) : '';
    n.topicTitle = clip(p.topicTitle, 200);
    n.rules = clip(p.rules, 4000);
    n.step = STEP_IDS.indexOf(p.step) >= 0 ? p.step : 'plan';
    n.archived = p.archived === true;
    n.createdAt = toTime(p.createdAt) || Date.now();
    n.updatedAt = toTime(p.updatedAt) || n.createdAt;
    n.steps = {};
    STEP_IDS.forEach(function (id) { n.steps[id] = normSlot(p.steps && p.steps[id]); });
    // 2.1: 제작 모드(간편·정밀·자유)와 안내 단계. 없으면 기존 방식 그대로 (기존 프로젝트 호환)
    n.mode = CHX.MODES[p.mode] ? p.mode : '';
    n.stage = typeof p.stage === 'string' && /^[a-z]{2,12}$/.test(p.stage) ? p.stage : '';
    n.roles = {};
    if (p.roles && typeof p.roles === 'object') CHX.ROLE_IDS.forEach(function (r) { if (AI_KEYS.indexOf(p.roles[r]) >= 0) n.roles[r] = p.roles[r]; });
    n.txtAt = toTime(p.txtAt);
    n.dupOther = p.dupOther === true;
    n.scriptDoneAt = toTime(p.scriptDoneAt);
    var pf = normFmt(p.fmt); if (pf) n.fmt = pf; // 이번 영상에만 적용한 포멧 (없으면 채널 기본 포멧)
    if (typeof p.finalFmt === 'string' && p.finalFmt.trim()) n.finalFmt = clip(p.finalFmt, 40); // 최종 대본을 저장할 때의 포멧 이름
    if (typeof p.finalFmtSig === 'string' && /^[cp]\d+:-?\d+$/.test(p.finalFmtSig)) n.finalFmtSig = p.finalFmtSig; // 그때 포멧의 세부 설정 식별값
    return n;
  }
  function normPrompt(u) {
    if (!u || typeof u !== 'object' || !SAFE_ID.test(String(u.id || ''))) return null;
    var name = clip(u.name, 60).trim(), content = clip(u.content, 20000);
    if (!name || !content.trim()) return null;
    return { id: String(u.id), name: name, content: content,
      channels: Array.isArray(u.channels) ? u.channels.filter(function (c) { return typeof c === 'string' && SAFE_ID.test(c); }) : [],
      steps: Array.isArray(u.steps) ? u.steps.filter(function (x) { return STEP_IDS.indexOf(x) >= 0; }) : [],
      createdAt: toTime(u.createdAt) || Date.now(), updatedAt: toTime(u.updatedAt) || toTime(u.createdAt) || Date.now() };
  }
  function normListStore(d, fn) {
    if (!d || typeof d !== 'object' || !Array.isArray(d.list)) return null;
    var st = { v: 1, _rev: typeof d._rev === 'number' && isFinite(d._rev) ? d._rev : 0, list: [] }, seen = {};
    d.list.forEach(function (x) { var n = fn(x); if (n && !seen[n.id]) { seen[n.id] = true; st.list.push(n); } });
    return st;
  }
  var listBroken = [];
  function makeStore(key, fn, label) {
    var o = { key: key, fn: fn, data: null };
    o.read = function (init) {
      var raw = null;
      try { raw = localStorage.getItem(key); } catch (e) { raw = null; }
      if (raw === null) return { v: 1, _rev: 0, list: [] }; // 처음에는 아무것도 쓰지 않음
      var parsed = null;
      try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
      var st = normListStore(parsed, fn);
      if (st) return st;
      if (!init) return null;
      try { if (localStorage.getItem(key.replace('.v1', '.corrupt.v1')) === null) localStorage.setItem(key.replace('.v1', '.corrupt.v1'), raw); } catch (e) { /* 무시 */ }
      listBroken.push(label);
      return { v: 1, _rev: 0, list: [] };
    };
    // 매번 새로 읽은 뒤 바꿔서 기록 (다른 탭이 바꾼 내용을 덮어쓰지 않음). 실패하면 그대로
    o.mutate = function (f) {
      var fresh = o.read(false) || o.data;
      var next = JSON.parse(JSON.stringify(fresh));
      if (f(next) === false) return false;
      next._rev = (fresh._rev || 0) + 1; next._tab = TAB_ID; next._at = Date.now();
      if (!saveJSON(key, next)) { o.data = fresh; return false; }
      o.data = normListStore(next, fn);
      return true;
    };
    o.reload = function () { o.data = o.read(false) || o.data; };
    o.find = function (id) { return o.data.list.find(function (x) { return x.id === id; }) || null; };
    o.data = o.read(true);
    return o;
  }
  var PJ = makeStore(KEY_PROJECTS, normProject, '프로젝트');
  var PR = makeStore(KEY_PROMPTS, normPrompt, '내 프롬프트');
  function findProject(id) { return id ? PJ.find(id) : null; }

  function projChannelInfo(p) {
    var info = channelInfo(p.channel, { channelName: p.channelName, channelEmoji: p.channelEmoji });
    return info || { id: p.channel, name: p.channelName || '채널 없음', emoji: p.channelEmoji || '📁', color: '', state: 'deleted', ch: null };
  }
  function projTopic(p) {
    var t = p.topicId ? findTopic(p.channel, p.topicId) : null;
    return { title: t ? t.title : p.topicTitle, topic: t };
  }
  function slotHas(sl) { return !!(sl.question.trim() || AI_KEYS.some(function (k) { return sl.answers[k].trim(); }) || sl.memo.trim() || sl.finalText.trim()); }
  function slotAnswers(sl) { return AI_KEYS.filter(function (k) { return sl.answers[k].trim(); }).length; }
  function slotSig(o) { return JSON.stringify([o.question || '', o.answers.claude || '', o.answers.chatgpt || '', o.answers.gemini || '', o.memo || '', o.best || null, o.notes || null, o.unpick || []]); }

  // ---- 작성 중 내용 → 연결된 프로젝트 단계로 자동 저장 (writeDraft 가 성공한 뒤 호출) ----
  function pushDraftToProject() {
    if (!state.project) return true;
    if (syncingTabs) return true; // 다른 탭이 이미 저장한 내용을 받는 중 → 되돌려 쓰지 않음
    var fresh = PJ.read(false) || PJ.data;
    var p = fresh.list.find(function (x) { return x.id === state.project; });
    if (!p) { state.project = null; state.step = null; renderTaskLabel(); return true; } // 지워진 프로젝트: 내용은 작성 중으로 남김
    var stepId = STEP_IDS.indexOf(state.step) >= 0 ? state.step : p.step;
    if (slotSig(p.steps[stepId]) === slotSig(state) && p.step === stepId) { PJ.data = fresh; return true; }
    return PJ.mutate(function (st) {
      var x = st.list.find(function (k) { return k.id === state.project; });
      if (!x) return false;
      var sl = x.steps[stepId];
      AI_KEYS.forEach(function (k) { if ((sl.answers[k] || '') !== (state.answers[k] || '')) sl.ansAt[k] = (state.answers[k] || '').trim() ? Date.now() : 0; });
      sl.question = state.question; sl.answers = { claude: state.answers.claude, chatgpt: state.answers.chatgpt, gemini: state.answers.gemini };
      sl.best = state.best; sl.memo = state.memo; sl.updatedAt = Date.now();
      sl.notes = normNotes(state.notes); sl.unpick = normUnpick(state.unpick);
      x.step = stepId; x.updatedAt = Date.now();
    });
  }

  // ---- 프로젝트·단계 열기 (지금 작업을 먼저 저장한 뒤 바꿈 → 어느 쪽도 사라지지 않음) ----
  function bindProjectStep(pid, stepId, quiet) {
    var p = findProject(pid);
    if (!p) { toast('프로젝트를 찾을 수 없어요.'); return false; }
    stepId = STEP_IDS.indexOf(stepId) >= 0 ? stepId : p.step;
    if (state.project === pid && state.step === stepId) return true;
    if (typeof finSave === 'function') finSave(); // 고치던 최종 대본 저장
    writeDraft(); // 지금 단계(또는 다른 프로젝트) 내용 저장
    if (!state.project && hasContent(state)) {
      // 프로젝트가 아닌 작성 중 내용은 복구함에 보관 (지워지지 않음)
      addRecovery(state, 'before-project');
      if (!quiet) toast('작성 중이던 내용은 저장함 > 복구함에 보관했어요.');
    }
    p = findProject(pid) || p;
    var sl = p.steps[stepId];
    state = newDraft();
    state.question = sl.question; state.memo = sl.memo; state.best = sl.best;
    AI_KEYS.forEach(function (k) { state.answers[k] = sl.answers[k]; });
    state.notes = normNotes(sl.notes); state.unpick = normUnpick(sl.unpick);
    state.channel = findCh(p.channel) || CHX.defaultById(p.channel) ? p.channel : null;
    state.task = state.channel ? stepInfo(stepId).task : null;
    state.project = pid; state.step = stepId;
    state.id = sl.savedId && readSaved().some(function (s) { return s.id === sl.savedId; }) ? sl.savedId : null;
    fillForm();
    commitDraft();
    if (p.step !== stepId) PJ.mutate(function (st) { var x = st.list.find(function (k) { return k.id === pid; }); if (!x) return false; x.step = stepId; x.updatedAt = Date.now(); });
    return true;
  }
  var currentProject = null;
  function openProject(pid, stepId, push) {
    if (!bindProjectStep(pid, stepId)) return;
    currentProject = pid;
    projComposerFor = null;
    showTab('project', push !== false);
  }
  // 프로젝트에서 나와 빠른 질문으로 (프로젝트 내용은 이미 저장되어 있음)
  function leaveProject() {
    if (!state.project) return;
    writeDraft();
    state = newDraft();
    fillForm();
    commitDraft();
  }

  // ---- 홈: 최근 프로젝트 ----
  function sortedProjects(archived) {
    return PJ.data.list.filter(function (p) { return !!p.archived === !!archived; }).sort(function (a, b) { return b.updatedAt - a.updatedAt; });
  }
  function projItemButton(p, onClick) {
    var b = el('button', 'recent-item proj-item');
    b.type = 'button';
    b.dataset.project = p.id;
    var ci = projChannelInfo(p);
    paint(b, p.channel);
    b.appendChild(el('span', 'r-title', (ci.emoji ? ci.emoji + ' ' : '📁 ') + p.name));
    var t = projTopic(p).title;
    var stg = projMode(p) ? stageOf(p) : null;
    b.appendChild(el('span', 'r-meta', [projFinished(p) ? '✅ 제작 완료' : (stg ? stg.no + ' ' + stg.title : stepLabel(p.step)), ci.name + (ci.state === 'deleted' ? ' (삭제된 채널)' : ''), t ? '주제: ' + shorten(t, 24) : '', formatDate(p.updatedAt)].filter(Boolean).join(' · ')));
    b.addEventListener('click', onClick);
    return b;
  }
  function renderHomeProjects() {
    var ul = $('#projRecent');
    ul.innerHTML = '';
    var list = sortedProjects(false).slice(0, 3);
    list.forEach(function (p) {
      var li = document.createElement('li');
      li.appendChild(projItemButton(p, function () { openProject(p.id); }));
      ul.appendChild(li);
    });
    $('#projEmpty').classList.toggle('hidden', list.length > 0);
  }

  // ---- 프로젝트 목록 화면 ----
  var projQuery = '';
  function renderProjects() {
    var act = sortedProjects(false), arch = sortedProjects(true);
    $('#projCount').textContent = '진행 ' + act.length + '개 · 보관 ' + arch.length + '개';
    var q = normTitle(projQuery);
    function match(p) {
      if (!q) return true;
      var ci = projChannelInfo(p);
      return normTitle([p.name, ci.name, projTopic(p).title].join(' ')).indexOf(q) >= 0;
    }
    function fill(ul, list, archived) {
      ul.innerHTML = '';
      list.filter(match).forEach(function (p) {
        var li = el('li', 'pj-row');
        li.dataset.project = p.id;
        li.appendChild(projItemButton(p, function () { openProject(p.id); }));
        var more = makeBtn('⋯', 'btn sm pj-more', function () { projectMenu(p.id); });
        more.setAttribute('aria-label', p.name + ' 관리 (이름 수정·복제·보관·삭제)');
        li.appendChild(more);
        ul.appendChild(li);
      });
      return ul.children.length;
    }
    var n1 = fill($('#projList'), act, false);
    var n2 = fill($('#projArchList'), arch, true);
    $('#projListEmpty').textContent = act.length ? '‘' + projQuery.trim() + '’ 검색 결과가 없어요.' : '아직 프로젝트가 없어요. ‘＋ 새 프로젝트’를 눌러 시작하세요.';
    $('#projListEmpty').classList.toggle('hidden', n1 > 0);
    $('#projArchCount').textContent = arch.length + '개';
    $('#projArchEmpty').classList.toggle('hidden', n2 > 0);
  }
  $('#projSearch').addEventListener('input', function () { projQuery = this.value; renderProjects(); });

  function projectMenu(pid) {
    var p = findProject(pid);
    if (!p) { renderProjects(); return; }
    var acts = [{ id: 'pmOpen', label: '▶ 이어서 작업', cls: 'btn primary', onClick: function () { openProject(pid); } },
      { id: 'pmRename', label: '✏️ 이름 수정', cls: 'btn', onClick: function () { setTimeout(function () { renameProject(pid); }, 0); } },
      { id: 'pmCopy', label: '📄 복제', cls: 'btn', onClick: function () { duplicateProject(pid); } }];
    if (p.archived) acts.push({ id: 'pmRestore', label: '↩️ 복원', cls: 'btn', onClick: function () { setArchived(pid, false); } });
    else acts.push({ id: 'pmArchive', label: '📦 보관', cls: 'btn', onClick: function () { setArchived(pid, true); } });
    acts.push({ id: 'pmDelete', label: '🗑️ 삭제', cls: 'btn danger', onClick: function () { setTimeout(function () { deleteProject(pid); }, 0); } });
    acts.push({ id: 'pmCancel', label: '닫기', cls: 'btn ghost' });
    showModal({ title: (projChannelInfo(p).emoji || '📁') + ' ' + p.name, body: [infoList([stepLabel(p.step) + ' 단계', '마지막 수정: ' + formatDate(p.updatedAt)])], actions: acts });
  }
  function afterProjectChange() {
    if (currentTab === 'projects') renderProjects();
    if (currentTab === 'project') renderProject();
    if (currentTab === 'home') renderHomeProjects();
    renderTaskLabel();
  }
  function renameProject(pid) {
    var p = findProject(pid);
    if (!p) return;
    var inp = el('input', 'text-input'); inp.id = 'pjNameInput'; inp.type = 'text'; inp.maxLength = 80; inp.value = p.name;
    showModal({ title: '✏️ 프로젝트 이름 수정', body: [inp], actions: [
      { id: 'pjNameSave', label: '저장', cls: 'btn primary', onClick: function () {
        var name = inp.value.replace(/\s+/g, ' ').trim();
        if (!name) { toast('이름을 입력하세요.'); return false; }
        var ok = PJ.mutate(function (st) { var x = st.list.find(function (k) { return k.id === pid; }); if (!x) return false; x.name = name; x.updatedAt = Date.now(); });
        toast(ok ? '✅ 이름을 바꿨어요.' : '저장하지 못했어요. 지금 내용은 그대로예요.');
        afterProjectChange();
      } },
      { id: 'pjNameCancel', label: '취소', cls: 'btn ghost' }] });
  }
  function duplicateProject(pid) {
    writeDraft();
    var copyId = newProjId();
    var ok = PJ.mutate(function (st) {
      var x = st.list.find(function (k) { return k.id === pid; });
      if (!x) return false;
      var c = JSON.parse(JSON.stringify(x));
      c.id = copyId; c.name = clip(x.name + ' (복사본)', 80); c.archived = false; c.createdAt = c.updatedAt = Date.now();
      STEP_IDS.forEach(function (s) { c.steps[s].savedId = ''; });
      st.list.push(c);
    });
    if (ok) RV.mutate(function (st) {
      var pre = 'p:' + pid + ':', add = [];
      st.list.forEach(function (r) { if (r.scope.indexOf(pre) === 0) { var c = JSON.parse(JSON.stringify(r)); c.id = newRvId(r.kind); c.scope = 'p:' + copyId + ':' + r.scope.slice(pre.length); add.push(c); } });
      if (!add.length) return false;
      st.list = st.list.concat(add);
    });
    toast(ok ? '📄 프로젝트를 복제했어요. (질문·답변·종합·검증 포함)' : '저장하지 못했어요.');
    afterProjectChange();
  }
  function setArchived(pid, on) {
    var ok = PJ.mutate(function (st) { var x = st.list.find(function (k) { return k.id === pid; }); if (!x) return false; x.archived = on; x.updatedAt = Date.now(); });
    if (ok) toast(on ? '📦 프로젝트를 보관했어요. 프로젝트 목록 아래에서 복원할 수 있어요.' : '↩️ 프로젝트를 복원했어요.');
    afterProjectChange();
  }
  function deleteProject(pid) {
    var p = findProject(pid);
    if (!p) return;
    var acts = [];
    if (!p.archived) acts.push({ id: 'pdArchive', label: '📦 보관하기', cls: 'btn primary', onClick: function () { setArchived(pid, true); } });
    acts.push({ id: 'pdConfirm', label: '🗑️ 삭제', cls: 'btn danger', onClick: function () {
      if (state.project === pid) writeDraft();
      if (fin.pid === pid) finSave();
      var cur = findProject(pid);
      // 최종 대본은 지우지 않고 기록 보관함(이전 버전)에 남김. 보관하지 못하면 삭제를 멈춤
      if (cur && cur.steps.final.finalText.trim() && !addVersion(cur, cur.steps.final.finalText, 'project-deleted')) { toast('최종 대본을 보관하지 못해 삭제를 멈췄어요. 저장 공간을 확인하세요.'); return; }
      var ok = PJ.mutate(function (st) { var i = st.list.findIndex(function (k) { return k.id === pid; }); if (i < 0) return false; st.list.splice(i, 1); });
      if (ok) {
        if (state.project === pid) { state.project = null; state.step = null; commitDraft(); }
        if (currentProject === pid) { currentProject = null; if (currentTab === 'project') showTab('projects'); }
        if (fin.pid === pid) { fin.pid = null; fin.dirty = false; }
        toast('🗑️ 프로젝트를 삭제했어요. 채널·주제·저장함 기록은 그대로이고, 종합·검증·출처와 최종 대본은 기록 보관함에 남아 있어요.');
      } else toast('삭제하지 못했어요.');
      afterProjectChange();
    } });
    acts.push({ id: 'pdCancel', label: '취소', cls: 'btn ghost' });
    showModal({ title: '프로젝트 ' + (p.archived ? '삭제' : '보관 또는 삭제'), body: [el('p', null, '‘' + p.name + '’'), infoList([
      p.archived ? '' : '보관하면 목록에서만 숨겨지고 언제든 복원할 수 있어요. (추천)',
      '삭제하면 이 프로젝트의 단계별 질문·답변이 지워지고 되돌릴 수 없어요.',
      '종합·검증·출처 기록과 최종 대본(이전 버전 포함)은 지우지 않고 저장함 › 🗄️ 기록 보관함에 ‘삭제된 프로젝트’로 남겨요.',
      '채널, 주제 목록과 제작 상태, 저장함 기록은 지워지지 않아요.'])], actions: acts });
  }

  // ---- 새 프로젝트 ----
  function newProject(chId, topicId) {
    var chans = activeChannels();
    if (!chans.length) { toast('먼저 채널을 추가하세요.'); return; }
    if (!findCh(chId) || findCh(chId).archived) chId = chans[0].id;
    var chSel = el('select', 'text-input'); chSel.id = 'npChannel';
    chans.forEach(function (c) { var o = el('option', null, (c.emoji ? c.emoji + ' ' : '') + c.name); o.value = c.id; chSel.appendChild(o); });
    chSel.value = chId;
    var tpSel = el('select', 'text-input'); tpSel.id = 'npTopic';
    var tpIn = el('input', 'text-input'); tpIn.id = 'npTopicText'; tpIn.type = 'text'; tpIn.maxLength = 200; tpIn.placeholder = '주제를 직접 입력 (선택)';
    var nmIn = el('input', 'text-input'); nmIn.id = 'npName'; nmIn.type = 'text'; nmIn.maxLength = 80; nmIn.placeholder = '비워 두면 ‘채널 이름 · 주제’로 지어요';
    var mdSel = el('select', 'text-input'); mdSel.id = 'npMode';
    Object.keys(CHX.MODES).forEach(function (k) { var m = CHX.MODES[k]; var o = el('option', null, m.icon + ' ' + m.name + ' — ' + m.desc); o.value = k; mdSel.appendChild(o); });
    function syncMode() { var c = findCh(chSel.value); mdSel.value = CHX.channelMode(c); }
    var note = el('p', 'hint small');
    function fillTopics() {
      tpSel.innerHTML = '';
      var o0 = el('option', null, '— 주제 목록에서 고르기 (선택) —'); o0.value = ''; tpSel.appendChild(o0);
      topicsOf(chSel.value).forEach(function (t) { var o = el('option', null, t.title + ' (' + ST_LABEL[t.status] + ')'); o.value = t.id; tpSel.appendChild(o); });
      var oc = el('option', null, '✏️ 직접 입력'); oc.value = '__custom'; tpSel.appendChild(oc);
      syncTopic();
    }
    function syncTopic() {
      tpIn.classList.toggle('hidden', tpSel.value !== '__custom');
      var same = tpSel.value && tpSel.value !== '__custom' ? PJ.data.list.filter(function (p) { return p.channel === chSel.value && p.topicId === tpSel.value; }).length : 0;
      note.textContent = same ? 'ℹ️ 이 주제로 만든 프로젝트가 이미 ' + same + '개 있어요. 그래도 새로 만들 수 있어요.' : '';
    }
    chSel.addEventListener('change', function () { fillTopics(); syncMode(); });
    tpSel.addEventListener('change', syncTopic);
    fillTopics(); syncMode();
    if (topicId && findTopic(chId, topicId)) { tpSel.value = topicId; syncTopic(); }
    function lab(t, f) { var l = el('label', 'field-label', t); l.htmlFor = f; return l; }
    showModal({ title: '📁 새 프로젝트', body: [lab('채널', 'npChannel'), chSel, lab('주제', 'npTopic'), tpSel, tpIn, note, lab('제작 모드', 'npMode'), mdSel, lab('프로젝트 이름', 'npName'), nmIn,
      el('p', 'hint small', '간편·정밀 제작은 화면의 ‘지금 할 일’ 안내를 따라 단계별로 진행해요. 단계별 질문·답변은 따로 저장되고, 주제의 제작 완료 상태는 바뀌지 않아요.')],
      actions: [
        { id: 'npCreate', label: '만들기', cls: 'btn primary', onClick: function () {
          var ch = findCh(chSel.value);
          if (!ch) { toast('채널을 고르세요.'); return false; }
          var t = tpSel.value && tpSel.value !== '__custom' ? findTopic(ch.id, tpSel.value) : null;
          var title = t ? t.title : (tpSel.value === '__custom' ? tpIn.value.replace(/\s+/g, ' ').trim().slice(0, 200) : '');
          var name = nmIn.value.replace(/\s+/g, ' ').trim().slice(0, 80) || autoProjectName(ch, title);
          var same = t ? sameTopicProjects(ch.id, t.id) : [];
          function create() { createProject(ch, t, title, name, mdSel.value); }
          if (same.length) { setTimeout(function () { askSameTopic(same, create); }, 0); return; }
          create();
        } },
        { id: 'npCancel', label: '취소', cls: 'btn ghost' }
      ] });
  }

  // ---- 프로젝트 화면 ----
  var projComposerFor = null; // 맞춤 질문 입력칸을 채운 단계 (다른 탭 변경으로 입력 중인 내용을 지우지 않기 위해)
  function renderProject() {
    var p = findProject(currentProject);
    if (!p) { showTab('projects'); return; }
    // 다른 탭이 작성 중 내용을 다른 프로젝트로 바꿨다면 이 프로젝트로 다시 연결
    if (state.project !== p.id) bindProjectStep(p.id, p.step, true);
    var stepId = state.step;
    var ci = projChannelInfo(p);
    var hero = $('#pjHero');
    paint(hero, p.channel);
    $('#pjEmoji').textContent = ci.emoji || '📁';
    $('#pjChannel').textContent = ci.name + (ci.state === 'deleted' ? ' (삭제된 채널)' : ci.state === 'archived' ? ' (보관된 채널)' : '');
    $('#pjName').textContent = p.name;
    var tp = projTopic(p);
    $('#pjTopic').textContent = tp.title ? '주제: ' + tp.title + (tp.topic ? ' · ' + ST_LABEL[tp.topic.status] : '') : '주제: (정하지 않음)';
    $('#pjDates').textContent = '만든 날 ' + formatDate(p.createdAt) + ' · 마지막 수정 ' + formatDate(p.updatedAt);
    $('#pjArchived').classList.toggle('hidden', !p.archived);
    var rules = $('#pjRules'); rules.innerHTML = '';
    (ci.ch ? CHX.ruleChips(ci.ch) : (p.rules ? p.rules.split('\n') : [])).filter(Boolean).forEach(function (r) { rules.appendChild(el('li', null, r)); });
    // 단계 버튼
    var nav = $('#pjSteps'); nav.innerHTML = '';
    STEPS.forEach(function (x) {
      var sl = p.steps[x.id];
      var b = el('button', 'step-btn' + (x.id === stepId ? ' active' : '') + (slotAnswers(sl) || sl.finalText.trim() ? ' has' : ''));
      b.type = 'button'; b.dataset.step = x.id;
      b.setAttribute('aria-pressed', x.id === stepId ? 'true' : 'false');
      b.appendChild(el('span', 'step-no', x.no));
      b.appendChild(el('span', 'step-title', x.title));
      b.appendChild(el('span', 'step-mark', slotAnswers(sl) || sl.finalText.trim() ? '✓' : ''));
      b.addEventListener('click', function () { if (bindProjectStep(p.id, x.id)) { projComposerFor = null; if (typeof flow === 'object') flow.key = ''; renderProject(); } });
      nav.appendChild(b);
    });
    // 지금 단계 요약 (작성 중 내용이 곧 이 단계 내용)
    var sl = p.steps[stepId];
    $('#pjStepTitle').textContent = stepLabel(stepId);
    var n = AI_KEYS.filter(function (k) { return (state.answers[k] || '').trim(); }).length;
    $('#pjStepInfo').textContent = '질문 ' + countText(state.question) + ' · 답변 ' + n + '/3' + (state.best ? ' · ⭐ ' + AIS[state.best].name : '') + (sl.updatedAt ? ' · 저장 ' + formatDate(sl.updatedAt) : '');
    var rc = reviewCount('p:' + p.id + ':' + stepId);
    $('#pjReviewInfo').textContent = '이 단계: 종합 결과 ' + rc.synth + '개 · 검증 결과 ' + rc.check + '개 · 출처 ' + rc.source + '개' + (rc.source ? ' (직접 확인 완료 ' + rc.verified + '개)' : '');
    var isFinal = stepId === 'final';
    $('#pjFinalBox').classList.toggle('hidden', !isFinal);
    if (isFinal) renderFinalStep(p, ci); else finSave();
    renderComposer(p, stepId, ci);
    renderFlow();
  }

  // ---- 맞춤 질문 만들기 ----
  // 주제가 비어 질문에 [주제]가 남아 있으면 알려 주고 확인 (그대로 써도 됨)
  function placeholderOk(text) {
    if (text.indexOf('[주제]') < 0) return true;
    return confirm('질문에 ‘[주제]’가 그대로 남아 있어요.\n실제 주제로 바꾸지 않고 그대로 쓸까요?');
  }
  var REF_SRC = [['best', '⭐ 최고 답변'], ['claude', 'Claude 답변'], ['chatgpt', 'ChatGPT 답변'], ['gemini', 'Gemini 답변'], ['memo', '나의 결론 메모'], ['final', '최종 대본'],
    ['synth', '최근 종합 결과'], ['check', '최근 검증 결과'], ['sources', '출처 목록']];
  function refText(sl, src, scope) {
    if (src === 'synth' || src === 'check' || src === 'sources') return scope ? reviewRefText(scope, src) : '';
    if (src === 'best') return sl.best && sl.answers[sl.best].trim() ? sl.answers[sl.best] : '';
    if (src === 'memo') return sl.memo;
    if (src === 'final') return sl.finalText;
    return sl.answers[src] || '';
  }
  function applicablePrompts(chId, stepId) {
    return PR.data.list.filter(function (u) { return (!u.channels.length || u.channels.indexOf(chId) >= 0) && (!u.steps.length || u.steps.indexOf(stepId) >= 0); });
  }
  function renderComposer(p, stepId, ci) {
    var box = $('#pjComposer');
    var ok = !!ci.ch;
    $('#cpNoChannel').classList.toggle('hidden', ok);
    $('#cpBody').classList.toggle('hidden', !ok);
    if (!ok) return;
    var sl = p.steps[stepId];
    // 내 프롬프트 목록 (적용 채널·단계에 맞는 것)
    var sel = $('#cpPrompt'), keep = sel.value;
    sel.innerHTML = '';
    var o0 = el('option', null, '사용 안 함'); o0.value = ''; sel.appendChild(o0);
    applicablePrompts(p.channel, stepId).forEach(function (u) { var o = el('option', null, u.name); o.value = u.id; sel.appendChild(o); });
    if (projComposerFor === p.id + '/' + stepId) { if ($('option[value="' + keep + '"]', sel)) sel.value = keep; return; }
    projComposerFor = p.id + '/' + stepId;
    $('#cpExtra').value = sl.extra; $('#cpMust').value = sl.must; $('#cpNo').value = sl.no;
    $('#cpPreviewBox').classList.add('hidden');
    $('#cpPreview').value = '';
    // 참고할 이전 작업 결과
    var refs = $('#cpRefs'); refs.innerHTML = '';
    var any = 0;
    STEPS.forEach(function (x) {
      if (x.id === stepId) return;
      var other = p.steps[x.id];
      var avail = REF_SRC.filter(function (r) { return refText(other, r[0], 'p:' + p.id + ':' + x.id).trim(); });
      if (!avail.length) return;
      any++;
      var saved = sl.refs.find(function (r) { return r.step === x.id; });
      var row = el('div', 'ref-row');
      var lab = el('label', 'check-row');
      var cb = el('input'); cb.type = 'checkbox'; cb.id = 'cpRef-' + x.id; cb.dataset.step = x.id; cb.checked = !!saved;
      lab.appendChild(cb); lab.appendChild(el('span', null, x.no + ' ' + x.title));
      var src = el('select', 'text-input ref-src'); src.id = 'cpRefSrc-' + x.id; src.setAttribute('aria-label', x.title + ' 중 참고할 내용');
      avail.forEach(function (r) { var o = el('option', null, r[1]); o.value = r[0]; src.appendChild(o); });
      if (saved && avail.some(function (r) { return r[0] === saved.src; })) src.value = saved.src;
      row.appendChild(lab); row.appendChild(src);
      refs.appendChild(row);
    });
    $('#cpRefsEmpty').classList.toggle('hidden', any > 0);
  }
  function composerInput() {
    var refs = $$('#cpRefs input[type=checkbox]').filter(function (c) { return c.checked; }).map(function (c) { return { step: c.dataset.step, src: $('#cpRefSrc-' + c.dataset.step).value }; });
    return { extra: $('#cpExtra').value, must: $('#cpMust').value, no: $('#cpNo').value, refs: refs, promptId: $('#cpPrompt').value };
  }
  $('#cpBuild').addEventListener('click', function () {
    var p = findProject(currentProject);
    if (!p) return;
    var ci = projChannelInfo(p);
    if (!ci.ch) return;
    var stepId = state.step;
    var inp = composerInput();
    var u = inp.promptId ? PR.find(inp.promptId) : null;
    var tp = projTopic(p);
    var text = CHX.buildProjectPrompt(ci.ch, {
      step: stepId, topic: tp.title, extra: inp.extra, mustInclude: inp.must, forbidden: inp.no,
      custom: u ? { name: u.name, content: u.content } : null,
      refs: inp.refs.map(function (r) { return { label: stepLabel(r.step) + ' (' + REF_SRC.find(function (x) { return x[0] === r.src; })[1] + ')', text: refText(p.steps[r.step], r.src, 'p:' + p.id + ':' + r.step) }; })
    });
    // 입력한 요청은 이 단계에 저장 (다음에 다시 열어도 그대로)
    PJ.mutate(function (st) {
      var x = st.list.find(function (k) { return k.id === p.id; }); if (!x) return false;
      var sl = x.steps[stepId]; sl.extra = inp.extra; sl.must = inp.must; sl.no = inp.no; sl.refs = inp.refs;
      x.rules = CHX.ruleChips(ci.ch).join('\n'); x.channelName = ci.ch.name; x.channelEmoji = ci.ch.emoji; if (tp.topic) x.topicTitle = tp.topic.title;
    });
    $('#cpPreview').value = text;
    $('#cpPreviewCount').textContent = countText(text);
    var noTopic = text.indexOf('[주제]') >= 0;
    $('#cpWarn').textContent = noTopic ? '⚠️ 이 프로젝트에 주제가 없어 질문에 ‘[주제]’가 그대로 들어갔어요. 미리보기에서 [주제]를 실제 주제로 바꾸거나, 주제를 정한 뒤 다시 만드세요.' : '';
    $('#cpWarn').classList.toggle('hidden', !noTopic);
    $('#cpPreviewBox').classList.remove('hidden');
    try { $('#cpPreviewBox').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* 무시 */ }
    toast('🧩 질문을 만들었어요. 확인하고 고친 뒤 ‘이 질문으로 작업’을 누르세요.');
  });
  $('#cpPreview').addEventListener('input', function () { $('#cpPreviewCount').textContent = countText(this.value); });
  $('#cpUse').addEventListener('click', function () {
    var text = $('#cpPreview').value;
    if (!text.trim()) { toast('질문이 비어 있어요.'); return; }
    if (!state.project) return;
    if (!placeholderOk(text)) return;
    if (state.question.trim() && state.question !== text && !confirm('이 단계에 이미 질문이 있어요.\n새 질문으로 바꿀까요? (받아 둔 답변은 그대로 남아요)')) return;
    state.question = text;
    fillForm();
    commitDraft();
    showTab('ask', true);
    toast('✅ 질문을 채웠어요. AI 열기를 누르면 복사된 뒤 열려요.');
  });
  $('#cpCopy').addEventListener('click', function () {
    var text = $('#cpPreview').value;
    if (!text.trim()) return;
    if (!placeholderOk(text)) return;
    copyText(text).then(function (ok) { toast(ok ? '✅ 질문을 복사했어요.' : '복사에 실패했어요. 길게 눌러 복사하세요.'); });
  });
  $('#pjAsk').addEventListener('click', function () { showTab('ask', true); });
  $('#pjCompare').addEventListener('click', function () { showTab('compare', true); });
  $('#pjBack').addEventListener('click', function () { finSave(); goBackOr('projects'); });
  $('#pjMenu').addEventListener('click', function () { projectMenu(currentProject); });
  $('#pjRename').addEventListener('click', function () { renameProject(currentProject); });
  $('#pjUnarchive').addEventListener('click', function () { setArchived(currentProject, false); });
  function openProjChannel() { var p = findProject(currentProject); if (p && findCh(p.channel)) openChannel(p.channel); else toast('채널이 삭제되어 열 수 없어요.'); }
  $('#pjChannelOpen').addEventListener('click', openProjChannel);
  $('#pjChannel').addEventListener('click', openProjChannel);
  function goProjBar() { if (state.project && findProject(state.project)) { currentProject = state.project; projComposerFor = null; showTab('project', true); } }
  $('#projBarAsk').addEventListener('click', goProjBar);
  $('#projBarCmp').addEventListener('click', goProjBar);
  function renderProjBars() {
    if (typeof renderFlowMini === 'function') renderFlowMini();
    var p = state.project ? findProject(state.project) : null;
    ['#projBarAsk', '#projBarCmp'].forEach(function (sel) {
      var b = $(sel);
      b.classList.toggle('hidden', !p);
      if (p) { b.textContent = '📁 ' + p.name + ' · ' + stepLabel(state.step) + '  ›'; paint(b, p.channel); }
    });
  }
  $('#projAll').addEventListener('click', function () { showTab('projects', true); });
  $('#projNewHome').addEventListener('click', function () { newProject(null); });
  $('#projNew').addEventListener('click', function () { newProject(null); });
  $('#projsBack').addEventListener('click', function () { goBackOr('home'); });
  $('#curProject').addEventListener('click', function () {
    var ch = currentChannel, c = curTopic(ch);
    if (!c) return;
    var mine = PJ.data.list.filter(function (p) { return p.channel === ch && p.topicId === c.id && !p.archived; }).sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    if (mine.length) openProject(mine[0].id);
    else newProject(ch, c.id);
  });

  // ---- 내 프롬프트 ----
  function renderPrompts() {
    var ul = $('#promptList'); ul.innerHTML = '';
    PR.data.list.forEach(function (u) {
      var li = el('li', 'pr-item'); li.dataset.prompt = u.id;
      li.appendChild(el('b', 'pr-name', u.name));
      var chs = u.channels.length ? u.channels.map(function (id) { var c = channelInfo(id); return c ? c.name : '(삭제된 채널)'; }).join(', ') : '모든 채널';
      var sts = u.steps.length ? u.steps.map(function (s) { return stepInfo(s).title; }).join(', ') : '모든 단계';
      li.appendChild(el('span', 'pr-scope', '채널: ' + chs + ' · 단계: ' + sts));
      li.appendChild(el('span', 'pr-preview', shorten(u.content, 90)));
      var row = el('div', 'row');
      row.appendChild(makeBtn('✏️ 수정', 'btn sm pr-edit', function () { editPrompt(u.id); }));
      row.appendChild(makeBtn('📄 복제', 'btn sm pr-copy', function () { copyPrompt(u.id); }));
      row.appendChild(makeBtn('🗑️ 삭제', 'btn sm danger pr-delete', function () { removePrompt(u.id); }));
      li.appendChild(row);
      ul.appendChild(li);
    });
    $('#promptEmpty').classList.toggle('hidden', PR.data.list.length > 0);
  }
  function editPrompt(id) {
    var u = id ? PR.find(id) : null;
    var openedAt = u ? u.updatedAt : 0;
    var nm = el('input', 'text-input'); nm.id = 'prName'; nm.type = 'text'; nm.maxLength = 60; nm.value = u ? u.name : ''; nm.placeholder = '예) 친근한 말투로 다듬기';
    var ct = el('textarea', 'pr-content'); ct.id = 'prContent'; ct.rows = 6; ct.maxLength = 20000; ct.value = u ? u.content : ''; ct.placeholder = '예) {주제}를 처음 듣는 사람도 이해하게 비유를 하나 넣어 줘.';
    function checks(id, items, picked) {
      var box = el('div', 'check-list'); box.id = id;
      var all = el('label', 'check-row'); var ca = el('input'); ca.type = 'checkbox'; ca.value = ''; ca.className = 'all'; ca.checked = !picked.length;
      all.appendChild(ca); all.appendChild(el('span', null, id === 'prChs' ? '모든 채널' : '모든 단계')); box.appendChild(all);
      items.forEach(function (it) {
        var l = el('label', 'check-row'); var c = el('input'); c.type = 'checkbox'; c.value = it[0]; c.checked = picked.indexOf(it[0]) >= 0;
        l.appendChild(c); l.appendChild(el('span', null, it[1])); box.appendChild(l);
        c.addEventListener('change', function () { if (c.checked) ca.checked = false; });
      });
      ca.addEventListener('change', function () { if (ca.checked) $$('input:not(.all)', box).forEach(function (x) { x.checked = false; }); });
      return box;
    }
    var chBox = checks('prChs', chStore.list.map(function (c) { return [c.id, (c.emoji ? c.emoji + ' ' : '') + c.name + (c.archived ? ' (보관됨)' : '')]; }), u ? u.channels : []);
    var stBox = checks('prSts', STEPS.map(function (x) { return [x.id, x.no + ' ' + x.title]; }), u ? u.steps : []);
    function lab(t, f) { var l = el('label', 'field-label', t); l.htmlFor = f; return l; }
    showModal({ title: u ? '✏️ 프롬프트 수정' : '🧩 새 프롬프트', body: [lab('프롬프트 이름', 'prName'), nm, lab('프롬프트 내용', 'prContent'), ct,
      el('p', 'hint small', '{주제}, {채널}이라고 쓰면 맞춤 질문을 만들 때 실제 주제·채널 이름으로 바뀌어요. 채널 제작 규칙과 함께 질문에 들어가요.'),
      el('p', 'field-label', '적용 채널'), chBox, el('p', 'field-label', '적용 작업 단계'), stBox],
      actions: [
        { id: 'prSave', label: '저장', cls: 'btn primary', onClick: function () {
          var name = nm.value.replace(/\s+/g, ' ').trim(), content = ct.value;
          if (!name || !content.trim()) { toast('이름과 내용을 모두 입력하세요.'); return false; }
          var chs = $$('input:not(.all)', chBox).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
          var sts = $$('input:not(.all)', stBox).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
          if (u) {
            var fresh = (PR.read(false) || PR.data).list.find(function (x) { return x.id === id; });
            if (!fresh) { toast('다른 탭에서 지운 프롬프트예요.'); PR.reload(); renderPrompts(); return; }
            if (fresh.updatedAt !== openedAt && !confirm('다른 탭에서 이 프롬프트가 바뀌었어요.\n내 수정으로 저장할까요?')) return false;
          }
          var ok = PR.mutate(function (st) {
            var now = Date.now();
            if (u) { var x = st.list.find(function (k) { return k.id === id; }); if (!x) return false; x.name = name; x.content = content; x.channels = chs; x.steps = sts; x.updatedAt = now; }
            else st.list.push({ id: newPromptId(), name: name, content: content, channels: chs, steps: sts, createdAt: now, updatedAt: now });
          });
          toast(ok ? '✅ 프롬프트를 저장했어요.' : '저장하지 못했어요. 지금 내용은 그대로예요.');
          afterPromptChange();
        } },
        { id: 'prCancel', label: '취소', cls: 'btn ghost' }
      ] });
  }
  function copyPrompt(id) {
    var ok = PR.mutate(function (st) {
      var i = st.list.findIndex(function (k) { return k.id === id; }); if (i < 0) return false;
      var c = JSON.parse(JSON.stringify(st.list[i])); c.id = newPromptId(); c.name = clip(c.name + ' (복사본)', 60); c.createdAt = c.updatedAt = Date.now();
      st.list.splice(i + 1, 0, c);
    });
    toast(ok ? '📄 프롬프트를 복제했어요.' : '저장하지 못했어요.');
    afterPromptChange();
  }
  function removePrompt(id) {
    var u = PR.find(id); if (!u) return;
    if (!confirm('‘' + u.name + '’ 프롬프트를 지울까요?\n(이미 만든 질문·답변과 채널 규칙은 그대로예요)')) return;
    var ok = PR.mutate(function (st) { var i = st.list.findIndex(function (k) { return k.id === id; }); if (i < 0) return false; st.list.splice(i, 1); });
    toast(ok ? '🗑️ 프롬프트를 지웠어요.' : '이미 지워졌거나 저장하지 못했어요.');
    afterPromptChange();
  }
  function afterPromptChange() {
    if (currentTab === 'prompts') renderPrompts();
    if (currentTab === 'project') renderProject();
  }
  $('#promptAdd').addEventListener('click', function () { editPrompt(null); });
  $('#promptsBack').addEventListener('click', function () { goBackOr('home'); });
  $('#promptsHome').addEventListener('click', function () { showTab('prompts', true); });
  $('#cpManage').addEventListener('click', function () { showTab('prompts', true); });
  $('#projPrompts').addEventListener('click', function () { showTab('prompts', true); });

  // =========================================================
  // 4단계: 답변 비교 강화 · 답변 종합 · 사실 검증 요청 · 출처 관리
  //  · 앱은 직접 분석·조사·검증하지 않음. AI에 보낼 요청 질문을 만들고, 받은 결과를 사용자가 붙여넣어 보관
  //  · 종합·검증·출처는 별도 저장 키(ats.review.v1)에 보관 → 원본 AI 답변을 덮어쓰지 않음
  //  · 프로젝트의 단계별(p:프로젝트:단계), 빠른 질문별(q:묶음 번호)로 따로 관리
  //  · ‘출처 확인 완료’는 사용자가 직접 고르고 확인했을 때만
  // =========================================================
  var KEY_REVIEW = 'ats.review.v1';
  var SRC_ST = { unchecked: '미확인', needs: '확인 필요', verified: '출처 확인 완료', fix: '수정 필요' };
  var SRC_ST_IDS = ['unchecked', 'needs', 'verified', 'fix'];
  var SRC_TYPE = { official: '공식 기관·정부', law: '법령·공문', news: '언론 보도', paper: '논문·연구', dict: '백과·사전', blog: '블로그·개인', other: '기타' };
  var RV_AI = { claude: 'Claude', chatgpt: 'ChatGPT', gemini: 'Gemini', other: '기타' };
  var SCOPE_RE = /^(p:[a-z0-9][a-z0-9-]{0,47}:(plan|research|script|title|final)|q:[a-z0-9][a-z0-9-]{0,47})$/;
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  function newRvId(kind) { return kind.charAt(0) + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function synthTitle(id, n) { return CHX.synthTitle(id, n); }
  function normReview(x) {
    if (!x || typeof x !== 'object' || !SAFE_ID.test(String(x.id || ''))) return null;
    if (['synth', 'check', 'source'].indexOf(x.kind) < 0 || typeof x.scope !== 'string' || !SCOPE_RE.test(x.scope)) return null;
    var n = { id: String(x.id), kind: x.kind, scope: x.scope, memo: clip(x.memo, 20000),
      createdAt: toTime(x.createdAt) || Date.now(), updatedAt: toTime(x.updatedAt) || toTime(x.createdAt) || Date.now(),
      projectName: clip(x.projectName, 80), channel: SAFE_ID.test(String(x.channel || '')) ? String(x.channel) : '' };
    if (n.kind === 'source') {
      n.claim = clip(x.claim, 2000); n.title = clip(x.title, 300); n.org = clip(x.org, 200);
      n.url = clip(x.url, 2000).trim();
      n.published = DATE_RE.test(String(x.published || '')) ? String(x.published) : '';
      n.checkedAt = DATE_RE.test(String(x.checkedAt || '')) ? String(x.checkedAt) : '';
      n.content = clip(x.content, 20000);
      n.stype = SRC_TYPE[x.stype] ? x.stype : '';
      Object.assign(n, { status: SRC_ST_IDS.indexOf(x.status) >= 0 ? x.status : 'unchecked' }); // 상태는 저장된 값 그대로 (자동으로 확인 완료로 바꾸지 않음)
      if (!(n.claim.trim() || n.title.trim() || n.url)) return null;
      return n;
    }
    n.ai = RV_AI[x.ai] ? x.ai : 'other';
    n.question = clip(x.question, BIG); n.prompt = clip(x.prompt, BIG); n.answer = clip(x.answer, BIG);
    if (n.kind === 'synth') {
      n.mode = CHX.SYNTH_MODES.some(function (m) { return m.id === x.mode; }) ? x.mode : CHX.SYNTH_MODES[0].id;
      n.refs = normUnpick(x.refs);
      n.refAnswers = {};
      n.refs.forEach(function (k) { n.refAnswers[k] = clip(x.refAnswers && x.refAnswers[k], BIG); });
    } else {
      n.target = clip(x.target, 40); n.targetLabel = clip(x.targetLabel, 120); n.targetText = clip(x.targetText, BIG);
    }
    if (!n.answer.trim()) return null;
    return n;
  }
  var RV = makeStore(KEY_REVIEW, normReview, '종합·검증·출처');
  function rvScope() { return state.project && state.step ? 'p:' + state.project + ':' + state.step : 'q:' + state.rid; }
  // 빠른 질문 묶음 번호를 작성 중 내용에 확실히 기록 (기록을 다시 찾을 수 있게)
  function ensureRid() { var st = loadJSON(KEY_DRAFT, null); if (!state.project && (!st || st.rid !== state.rid)) commitDraft(); }
  function rvList(kind, scope) {
    return RV.data.list.filter(function (r) { return r.kind === kind && r.scope === (scope || rvScope()); })
      .sort(function (a, b) { return kind === 'source' ? a.createdAt - b.createdAt : b.createdAt - a.createdAt; });
  }
  function rvChannel() { var c = state.channel ? findCh(state.channel) : null; return c || null; }
  function rvTopic() { var p = state.project ? findProject(state.project) : null; return p ? projTopic(p).title : ''; }
  function rvMeta() { var p = state.project ? findProject(state.project) : null; return { projectName: p ? p.name : '', channel: state.channel || '' }; }

  // ---- 비교: 선택한 답변 ----
  function pickedKeys() { return enabledKeys().filter(function (k) { return (state.answers[k] || '').trim() && state.unpick.indexOf(k) < 0; }); }
  function setPick(k, on) {
    var i = state.unpick.indexOf(k);
    if (on && i >= 0) state.unpick.splice(i, 1);
    if (!on && i < 0) state.unpick.push(k);
    $$('.answer-card[data-ai="' + k + '"] .pick, #syPick-' + k).forEach(function (c) { c.checked = on; });
    saveDraft();
    renderPickInfo();
  }
  function renderPickInfo() {
    var has = enabledKeys().filter(function (k) { return (state.answers[k] || '').trim(); });
    var pk = pickedKeys();
    $('#pickInfo').textContent = has.length ? '답변 ' + has.length + '개 중 ' + pk.length + '개 선택됨' + (pk.length ? ' (' + pk.map(function (k) { return AIS[k].name; }).join(', ') + ')' : '') : '아직 붙여넣은 답변이 없어요. 답변이 1~2개만 있어도 비교·종합할 수 있어요.';
    if (rvPanel === 'synth') renderSynthPick();
  }
  $('#copyPicked').addEventListener('click', function () {
    var pk = pickedKeys();
    if (!pk.length) { toast('선택한 답변이 없어요. 답변 카드의 ‘비교·종합에 포함’을 체크하세요.'); return; }
    var r = currentResult();
    AI_KEYS.forEach(function (k) { if (pk.indexOf(k) < 0) { r.answers[k] = ''; r.notes[k] = ''; } });
    r.memo = '';
    copyText(buildResultText(Object.assign({ createdAt: Date.now() }, r))).then(function (ok) { toast(ok ? '✅ 선택한 답변 ' + pk.length + '개를 복사했어요.' : '복사에 실패했어요.'); });
  });
  $('#goSynth').addEventListener('click', function () { showRv('synth'); });

  // ---- 비교 화면 안의 메뉴 (답변 비교 · 답변 종합 · 사실 검증 · 출처 관리) ----
  var rvPanel = 'compare';
  function showRv(name) {
    if (currentTab !== 'compare') showTab('compare', true);
    rvPanel = name;
    $$('.rv-tab').forEach(function (b) { var on = b.dataset.rv === name; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    $$('.rv-panel').forEach(function (p) { p.classList.toggle('hidden', p.id !== 'rvPanel-' + name); });
    renderReview();
  }
  $$('.rv-tab').forEach(function (b) { b.addEventListener('click', function () { showRv(b.dataset.rv); }); });
  var rvScopeShown = null;
  function renderReview() {
    if (rvScopeShown !== rvScope()) { rvScopeShown = rvScope(); resetSynth(); resetCheck(); }
    renderPickInfo();
    if (rvPanel === 'synth') renderSynth();
    if (rvPanel === 'check') renderCheck();
    if (rvPanel === 'sources') renderSources();
  }
  function rvItem(r, title, onOpen, onCopy, onDel) {
    var li = el('li', 'rv-item'); li.dataset.rv = r.id;
    li.appendChild(el('b', 'rv-title', title));
    li.appendChild(el('span', 'rv-meta', [RV_AI[r.ai] ? RV_AI[r.ai] + ' 답변' : '', '저장 ' + formatDate(r.createdAt), r.updatedAt > r.createdAt + 1000 ? '수정 ' + formatDate(r.updatedAt) : ''].filter(Boolean).join(' · ')));
    li.appendChild(el('span', 'rv-preview', shorten(r.answer, 110)));
    var row = el('div', 'row');
    row.appendChild(makeBtn('열기', 'btn sm primary rv-open-btn', onOpen));
    row.appendChild(makeBtn('📋 복사', 'btn sm rv-copy', onCopy));
    row.appendChild(makeBtn('🗑️ 삭제', 'btn sm danger rv-del', onDel));
    li.appendChild(row);
    return li;
  }
  function removeRv(id, label) {
    if (!confirm(label + '을(를) 지울까요?\n(원본 AI 답변과 다른 기록은 그대로예요)')) return false;
    var ok = RV.mutate(function (st) { var i = st.list.findIndex(function (k) { return k.id === id; }); if (i < 0) return false; st.list.splice(i, 1); });
    toast(ok ? '🗑️ 지웠어요.' : '이미 지워졌거나 저장하지 못했어요.');
    return ok;
  }
  // 저장(새로 또는 수정). 다른 탭이 그사이 고쳤으면 확인
  function saveRv(edit, rec) {
    if (edit.id) {
      var fresh = (RV.read(false) || RV.data).list.find(function (x) { return x.id === edit.id; });
      if (!fresh) { if (!confirm('다른 탭에서 이 기록을 지웠어요.\n새 기록으로 저장할까요?')) return null; edit.id = null; }
      else if (fresh.updatedAt !== edit.openedAt && !confirm('다른 탭에서 이 기록이 바뀌었어요.\n내 수정으로 저장할까요?')) return null;
    }
    var now = Date.now(), id = edit.id || newRvId(rec.kind);
    var ok = RV.mutate(function (st) {
      var x = st.list.find(function (k) { return k.id === id; });
      if (x) { Object.keys(rec).forEach(function (k) { x[k] = rec[k]; }); x.updatedAt = now; }
      else st.list.push(Object.assign({ id: id, createdAt: now, updatedAt: now }, rec));
    });
    if (!ok) { toast('저장하지 못했어요. 입력한 내용과 기존 기록은 그대로예요.'); return null; }
    edit.id = id; edit.openedAt = now;
    return id;
  }

  // ---- 답변 종합 ----
  var sy = { id: null, openedAt: 0, refs: [], refAnswers: {}, question: '', built: false };
  CHX.SYNTH_MODES.forEach(function (m) { var o = el('option', null, m.title); o.value = m.id; $('#syMode').appendChild(o); });
  function resetSynth() {
    sy = { id: null, openedAt: 0, refs: [], refAnswers: {}, question: '', built: false };
    $('#syPrompt').value = ''; $('#syPreviewBox').classList.add('hidden'); $('#syAnswer').value = ''; $('#syMemo').value = ''; $('#syExtra').value = '';
    $('#syAi').value = 'claude'; $('#syMode').value = CHX.SYNTH_MODES[0].id;
    $('#syEditing').classList.add('hidden');
  }
  function renderSynthPick() {
    var box = $('#syPick'); box.innerHTML = '';
    var has = enabledKeys().filter(function (k) { return (state.answers[k] || '').trim(); });
    has.forEach(function (k) {
      var l = el('label', 'check-row'); var c = el('input'); c.type = 'checkbox'; c.id = 'syPick-' + k; c.checked = state.unpick.indexOf(k) < 0;
      c.addEventListener('change', function () { setPick(k, c.checked); });
      l.appendChild(c); l.appendChild(el('span', null, AIS[k].name + ' 답변 (' + countText(state.answers[k]) + ')')); box.appendChild(l);
    });
    $('#syEmpty').classList.toggle('hidden', has.length > 0);
    $('#syBuild').disabled = !has.length;
    // 고른 답변 수에 맞게 종합 방식 이름 표시 (답변 1~2개인데 "세 AI"라고 쓰지 않음)
    var n = pickedKeys().length || has.length;
    $$('#syMode option').forEach(function (o) { o.textContent = synthTitle(o.value, n); });
  }
  function renderSynth() {
    renderSynthPick();
    var list = rvList('synth'), ul = $('#syList'); ul.innerHTML = '';
    list.forEach(function (r, i) {
      ul.appendChild(rvItem(r, '#' + (list.length - i) + ' ' + synthTitle(r.mode, r.refs.length),
        function () { openSynth(r.id); },
        function () { copyText(r.answer).then(function (ok) { toast(ok ? '✅ 종합 답변을 복사했어요.' : '복사에 실패했어요.'); }); },
        function () { if (removeRv(r.id, '이 종합 결과')) { if (sy.id === r.id) resetSynth(); renderSynth(); } }));
    });
    $('#syCount').textContent = list.length + '개';
    $('#syListEmpty').classList.toggle('hidden', list.length > 0);
  }
  $('#syBuild').addEventListener('click', function () {
    var pk = pickedKeys();
    if (!pk.length) { toast('종합할 답변을 1개 이상 고르세요.'); return; }
    var text = CHX.buildSynthPrompt(rvChannel(), { mode: $('#syMode').value, question: state.question, topic: rvTopic(), extra: $('#syExtra').value,
      answers: pk.map(function (k) { return { name: AIS[k].name, text: state.answers[k] }; }) });
    sy.refs = pk.slice(); sy.refAnswers = {}; pk.forEach(function (k) { sy.refAnswers[k] = state.answers[k]; });
    sy.question = state.question; sy.built = true;
    sy.id = null; sy.openedAt = 0; $('#syEditing').classList.add('hidden'); $('#syAnswer').value = ''; $('#syMemo').value = '';
    $('#syPrompt').value = text; $('#syPromptCount').textContent = countText(text);
    $('#syPreviewBox').classList.remove('hidden');
    toast('🧩 종합 요청 질문을 만들었어요. 확인·수정한 뒤 보낼 AI를 고르세요.');
  });
  $('#syPrompt').addEventListener('input', function () { $('#syPromptCount').textContent = countText(this.value); });
  $$('[data-sy-open]').forEach(function (b) { b.addEventListener('click', function () {
    var t = $('#syPrompt').value; if (!t.trim()) { toast('종합 요청 질문이 비어 있어요.'); return; }
    $('#syAi').value = b.dataset.syOpen; openAI(b.dataset.syOpen, t);
  }); });
  $('#syCopy').addEventListener('click', function () { var t = $('#syPrompt').value; if (t.trim()) copyText(t).then(function (ok) { toast(ok ? '✅ 종합 요청 질문을 복사했어요.' : '복사에 실패했어요.'); }); });
  $('#syPaste').addEventListener('click', function () { pasteInto($('#syAnswer')); });
  $('#syNew').addEventListener('click', function () { resetSynth(); toast('새 종합 결과를 작성해요.'); });
  $('#sySave').addEventListener('click', function () {
    var answer = $('#syAnswer').value;
    if (!answer.trim()) { toast('AI에서 받은 종합 답변을 붙여넣으세요.'); return; }
    if (!sy.built && !sy.id) { // 질문을 만들지 않고 붙여넣은 경우: 지금 고른 답변을 참고 답변으로 기록
      sy.refs = pickedKeys(); sy.refAnswers = {}; sy.refs.forEach(function (k) { sy.refAnswers[k] = state.answers[k]; }); sy.question = state.question;
    }
    ensureRid();
    var id = saveRv(sy, Object.assign({ kind: 'synth', scope: rvScope(), ai: $('#syAi').value, mode: $('#syMode').value, question: sy.question,
      refs: sy.refs, refAnswers: sy.refAnswers, prompt: $('#syPrompt').value, answer: answer, memo: $('#syMemo').value }, rvMeta()));
    if (!id) return;
    toast('💾 종합 결과를 저장했어요. 원본 AI 답변은 그대로예요.');
    showEditing('#syEditing', '종합 결과를 저장했어요. 고친 뒤 다시 저장하면 이 기록이 수정돼요.');
    renderSynth(); afterReviewChange();
  });
  function showEditing(sel, msg) { $(sel).textContent = 'ℹ️ ' + msg; $(sel).classList.remove('hidden'); }
  function openSynth(id) {
    var r = RV.find(id); if (!r) return;
    sy = { id: r.id, openedAt: r.updatedAt, refs: r.refs.slice(), refAnswers: JSON.parse(JSON.stringify(r.refAnswers)), question: r.question, built: true };
    $('#syMode').value = r.mode; $('#syAi').value = r.ai; $('#syAnswer').value = r.answer; $('#syMemo').value = r.memo;
    $('#syPrompt').value = r.prompt; $('#syPromptCount').textContent = countText(r.prompt);
    $('#syPreviewBox').classList.toggle('hidden', !r.prompt);
    showEditing('#syEditing', '저장된 종합 결과(' + synthTitle(r.mode, r.refs.length) + ', ' + formatDate(r.createdAt) + ')를 열었어요. 참고한 답변: ' + (r.refs.map(function (k) { return AIS[k].name; }).join(', ') || '없음') + '. 고친 뒤 저장하면 이 기록만 바뀌어요.');
    try { $('#syAnswer').scrollIntoView({ block: 'center' }); } catch (e) { /* 무시 */ }
  }

  // ---- 사실 검증 요청 ----
  var ck = { id: null, openedAt: 0, target: '', label: '', text: '', question: '', built: false };
  function resetCheck() {
    ck = { id: null, openedAt: 0, target: '', label: '', text: '', question: '', built: false };
    $('#ckPrompt').value = ''; $('#ckPreviewBox').classList.add('hidden'); $('#ckAnswer').value = ''; $('#ckMemo').value = ''; $('#ckExtra').value = ''; $('#ckCustom').value = '';
    $('#ckAi').value = 'claude'; $('#ckEditing').classList.add('hidden');
  }
  function checkTargets() {
    var out = [];
    if ((state.question || '').trim()) out.push({ id: 'question', label: '원래 질문', text: state.question });
    enabledKeys().forEach(function (k) { if ((state.answers[k] || '').trim()) out.push({ id: 'ans-' + k, label: AIS[k].name + ' 답변', text: state.answers[k] }); });
    rvList('synth').forEach(function (r) { out.push({ id: 'synth-' + r.id, label: '종합 결과: ' + synthTitle(r.mode, r.refs.length) + ' (' + formatDate(r.createdAt) + ')', text: r.answer, at: r.updatedAt, kind: state.step === 'script' ? 'script' : '' }); });
    // 프로젝트: 다른 단계의 종합 결과와 최종 대본도 검증 대상으로 (예: ③단계에서 만든 통합 대본을 다른 단계에서 검증)
    var p = state.project ? findProject(state.project) : null;
    if (p) {
      STEP_IDS.forEach(function (sid) {
        if (sid === state.step) return;
        rvList('synth', 'p:' + p.id + ':' + sid).forEach(function (r) { out.push({ id: 'synth-' + r.id, label: stepLabel(sid) + ' 종합 결과 (' + formatDate(r.createdAt) + ')', text: r.answer, at: r.updatedAt, kind: sid === 'script' || sid === 'final' ? 'script' : '' }); });
      });
      if (p.steps.final.finalText.trim()) out.push({ id: 'final-text', label: '📜 최종 대본 (' + formatDate(p.steps.final.updatedAt || p.updatedAt) + ')', text: p.steps.final.finalText, at: p.steps.final.updatedAt, kind: 'script' });
    }
    out.push({ id: 'custom', label: '직접 입력', text: '' });
    return out;
  }
  function renderCheck() {
    var sel = $('#ckTarget'), keep = sel.value;
    sel.innerHTML = '';
    checkTargets().forEach(function (t) { var o = el('option', null, t.label); o.value = t.id; sel.appendChild(o); });
    if ($('option[value="' + keep + '"]', sel)) sel.value = keep;
    $('#ckCustom').classList.toggle('hidden', sel.value !== 'custom');
    renderCkTargetInfo();
    var list = rvList('check'), ul = $('#ckList'); ul.innerHTML = '';
    list.forEach(function (r, i) {
      ul.appendChild(rvItem(r, '#' + (list.length - i) + ' ' + (r.targetLabel || '검증 결과'),
        function () { openCheck(r.id); },
        function () { copyText(r.answer).then(function (ok) { toast(ok ? '✅ 검증 결과를 복사했어요.' : '복사에 실패했어요.'); }); },
        function () { if (removeRv(r.id, '이 검증 결과')) { if (ck.id === r.id) resetCheck(); renderCheck(); } }));
    });
    $('#ckCount').textContent = list.length + '개';
    $('#ckListEmpty').classList.toggle('hidden', list.length > 0);
  }
  function ckTargetNow() { return checkTargets().find(function (x) { return x.id === $('#ckTarget').value; }) || null; }
  function renderCkTargetInfo() {
    var t = ckTargetNow(), box = $('#ckTargetInfo');
    if (!t || t.id === 'custom') { box.textContent = ''; box.classList.add('hidden'); return; }
    box.textContent = t.text.trim() ? '검증 대상: ' + t.label + ' · 본문 ' + countText(t.text) + (t.at ? ' · 저장 ' + formatDate(t.at) : '') : '⚠️ 검증 대상 본문이 비어 있어요. 다른 대상을 고르세요.';
    box.classList.remove('hidden');
  }
  $('#ckTarget').addEventListener('change', function () {
    $('#ckCustom').classList.toggle('hidden', this.value !== 'custom');
    // 대상을 바꾸면 이전에 만든 질문은 맞지 않으므로 지움 (오래된 질문이 복사되는 것 막기)
    if (!ck.id && $('#ckPrompt').value) { $('#ckPrompt').value = ''; $('#ckPreviewBox').classList.add('hidden'); ck.built = false; toast('검증 대상이 바뀌어 질문을 다시 만들어야 해요.'); }
    renderCkTargetInfo();
  });
  $('#ckCopyTarget').addEventListener('click', function () {
    var t = ckTargetNow(); var text = t ? (t.id === 'custom' ? $('#ckCustom').value : t.text) : '';
    if (!text.trim()) { toast('검증 대상 본문이 비어 있어요.'); return; }
    copyText(text).then(function (ok) { if (ok) toast('📋 검증 대상 본문만 복사했어요 (' + countText(text) + ')'); else showManualCopy(text, '검증 대상 본문'); });
  });
  $('#ckBuild').addEventListener('click', function () {
    var t = checkTargets().find(function (x) { return x.id === $('#ckTarget').value; });
    if (!t) return;
    var text = t.id === 'custom' ? $('#ckCustom').value : t.text;
    if (!text.trim()) { toast(t.id === 'custom' ? '검증할 내용을 입력하세요.' : '검증할 내용이 비어 있어요. 질문을 만들지 않았어요.'); return; }
    var prompt = CHX.buildCheckPrompt(rvChannel(), { label: t.label, text: text, kind: t.kind || '', question: t.id === 'question' || t.id === 'final-text' || /^synth-/.test(t.id) && t.kind === 'script' ? '' : state.question, extra: $('#ckExtra').value });
    ck = { id: null, openedAt: 0, target: t.id.replace(/^synth-.*/, 'synth').replace('final-text', 'final'), label: t.label, text: text, question: state.question, built: true };
    $('#ckEditing').classList.add('hidden'); $('#ckAnswer').value = ''; $('#ckMemo').value = '';
    $('#ckPrompt').value = prompt; $('#ckPromptCount').textContent = countText(prompt);
    $('#ckPreviewBox').classList.remove('hidden');
    toast('✅ 검증 요청 질문을 만들었어요. 확인·수정한 뒤 보낼 AI를 고르세요.');
  });
  $('#ckPrompt').addEventListener('input', function () { $('#ckPromptCount').textContent = countText(this.value); });
  $$('[data-ck-open]').forEach(function (b) { b.addEventListener('click', function () {
    var t = $('#ckPrompt').value; if (!t.trim()) { toast('검증 요청 질문이 비어 있어요.'); return; }
    $('#ckAi').value = b.dataset.ckOpen; openAI(b.dataset.ckOpen, t);
  }); });
  $('#ckCopy').addEventListener('click', function () { var t = $('#ckPrompt').value; if (t.trim()) copyText(t).then(function (ok) { toast(ok ? '✅ 검증 요청 질문을 복사했어요.' : '복사에 실패했어요.'); }); });
  $('#ckPaste').addEventListener('click', function () { pasteInto($('#ckAnswer')); });
  $('#ckNew').addEventListener('click', function () { resetCheck(); toast('새 검증 결과를 작성해요.'); });
  $('#ckToSources').addEventListener('click', function () { showRv('sources'); });
  $('#ckSave').addEventListener('click', function () {
    var answer = $('#ckAnswer').value;
    if (!answer.trim()) { toast('AI에서 받은 검증 결과를 붙여넣으세요.'); return; }
    if (!ck.built && !ck.id) {
      var t = checkTargets().find(function (x) { return x.id === $('#ckTarget').value; }) || { id: 'custom', label: '직접 입력', text: '' };
      ck.target = t.id.replace(/^synth-.*/, 'synth').replace('final-text', 'final'); ck.label = t.label; ck.text = t.id === 'custom' ? $('#ckCustom').value : t.text; ck.question = state.question;
    }
    ensureRid();
    var id = saveRv(ck, Object.assign({ kind: 'check', scope: rvScope(), ai: $('#ckAi').value, target: ck.target, targetLabel: ck.label, targetText: ck.text,
      question: ck.question, prompt: $('#ckPrompt').value, answer: answer, memo: $('#ckMemo').value }, rvMeta()));
    if (!id) return;
    toast('💾 검증 결과를 저장했어요. (참고용 · 사실로 확정되지 않아요)');
    showEditing('#ckEditing', '검증 결과를 저장했어요. 고친 뒤 다시 저장하면 이 기록이 수정돼요.');
    renderCheck(); afterReviewChange();
  });
  function openCheck(id) {
    var r = RV.find(id); if (!r) return;
    ck = { id: r.id, openedAt: r.updatedAt, target: r.target, label: r.targetLabel, text: r.targetText, question: r.question, built: true };
    $('#ckAi').value = r.ai; $('#ckAnswer').value = r.answer; $('#ckMemo').value = r.memo;
    $('#ckPrompt').value = r.prompt; $('#ckPromptCount').textContent = countText(r.prompt);
    $('#ckPreviewBox').classList.toggle('hidden', !r.prompt);
    showEditing('#ckEditing', '저장된 검증 결과(' + (r.targetLabel || '검증') + ', ' + formatDate(r.createdAt) + ')를 열었어요. 고친 뒤 저장하면 이 기록만 바뀌어요.');
    try { $('#ckAnswer').scrollIntoView({ block: 'center' }); } catch (e) { /* 무시 */ }
  }

  // ---- 출처 관리 (모두 사용자가 직접 입력·확인) ----
  function safeUrl(u) { return /^https?:\/\/[^\s]+$/i.test(u || '') ? u : ''; }
  function renderSources() {
    var list = rvList('source'), ul = $('#srcList'); ul.innerHTML = '';
    var cnt = { unchecked: 0, needs: 0, verified: 0, fix: 0 };
    list.forEach(function (r) {
      cnt[r.status]++;
      var li = el('li', 'rv-item src-item'); li.dataset.rv = r.id;
      var head = el('div', 'src-head');
      head.appendChild(el('span', 'src-st st-' + r.status, SRC_ST[r.status]));
      head.appendChild(el('b', 'rv-title', r.claim.trim() || r.title.trim() || '(주장 없음)'));
      li.appendChild(head);
      var info = [r.title.trim() ? '자료: ' + r.title.trim() : '', r.stype ? '유형: ' + SRC_TYPE[r.stype] : '', r.org.trim() ? '기관: ' + r.org.trim() : '', r.published ? '발표 ' + r.published : '', r.checkedAt ? '확인 ' + r.checkedAt : ''].filter(Boolean).join(' · ');
      if (info) li.appendChild(el('span', 'rv-meta', info));
      if (r.url) {
        var u = safeUrl(r.url);
        if (u) { var a = el('a', 'src-url', r.url); a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; li.appendChild(a); }
        else li.appendChild(el('span', 'src-url bad', r.url + ' (주소 형식 확인 필요)'));
      }
      if (r.content.trim()) li.appendChild(el('span', 'rv-preview', '검증 내용: ' + shorten(r.content, 120)));
      if (r.memo.trim()) li.appendChild(el('span', 'rv-preview', '메모: ' + shorten(r.memo, 80)));
      var row = el('div', 'row');
      row.appendChild(makeBtn('✏️ 수정', 'btn sm src-edit', function () { editSource(r.id); }));
      row.appendChild(makeBtn('🗑️ 삭제', 'btn sm danger src-del', function () { if (removeRv(r.id, '이 출처')) { renderSources(); afterReviewChange(); } }));
      li.appendChild(row);
      ul.appendChild(li);
    });
    $('#srcCount').textContent = list.length + '개';
    $('#srcStats').textContent = list.length ? SRC_ST_IDS.map(function (k) { return SRC_ST[k] + ' ' + cnt[k]; }).join(' · ') : '';
    $('#srcEmpty').classList.toggle('hidden', list.length > 0);
  }
  function todayStr() { var d = new Date(); function p(n) { return n < 10 ? '0' + n : '' + n; } return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  function editSource(id) {
    var r = id ? RV.find(id) : null;
    var edit = { id: r ? r.id : null, openedAt: r ? r.updatedAt : 0 };
    var body = [], f = {};
    function field(key, label, type, val, extra) {
      var l = el('label', 'field-label', label); l.htmlFor = 'src-' + key; body.push(l);
      var inp = el(type === 'area' ? 'textarea' : 'input', 'text-input');
      inp.id = 'src-' + key;
      if (type === 'area') inp.rows = 3; else inp.type = type;
      inp.value = val || '';
      if (extra) Object.keys(extra).forEach(function (k) { inp.setAttribute(k, extra[k]); });
      body.push(inp); f[key] = inp;
    }
    field('claim', '확인할 주장', 'area', r && r.claim, { maxlength: '2000', placeholder: '예) 기초연금은 만 65세 이상이 받을 수 있다' });
    field('title', '출처 이름 (자료 제목)', 'text', r && r.title, { maxlength: '300' });
    field('org', '출처 기관', 'text', r && r.org, { maxlength: '200', placeholder: '예) 보건복지부' });
    field('url', '출처 URL', 'url', r && r.url, { maxlength: '2000', placeholder: 'https://', inputmode: 'url' });
    var tl = el('label', 'field-label', '출처 유형'); tl.htmlFor = 'src-stype'; body.push(tl);
    var tsel = el('select', 'text-input'); tsel.id = 'src-stype';
    [['', '지정 안 함']].concat(Object.keys(SRC_TYPE).map(function (k) { return [k, SRC_TYPE[k]]; })).forEach(function (o) { var op = el('option', null, o[1]); op.value = o[0]; tsel.appendChild(op); });
    tsel.value = r && r.stype || ''; body.push(tsel); f.stype = tsel;
    field('published', '자료 발표 날짜', 'date', r && r.published);
    field('checkedAt', '확인 날짜', 'date', r && r.checkedAt);
    field('content', '검증 내용', 'area', r && r.content, { maxlength: '20000', placeholder: '자료에서 직접 확인한 내용' });
    field('memo', '메모', 'area', r && r.memo, { maxlength: '20000' });
    body.push(el('p', 'field-label', '검증 상태'));
    var stBox = el('div', 'check-list'); stBox.id = 'srcStatus';
    var cur = r ? r.status : 'unchecked';
    SRC_ST_IDS.forEach(function (k) {
      var l = el('label', 'check-row'); var c = el('input'); c.type = 'radio'; c.name = 'srcSt'; c.id = 'srcSt-' + k; c.value = k; c.checked = k === cur;
      l.appendChild(c); l.appendChild(el('span', null, SRC_ST[k] + (k === 'verified' ? ' (직접 확인한 경우에만)' : ''))); stBox.appendChild(l);
    });
    body.push(stBox);
    body.push(el('p', 'hint small', '⚠️ AI가 알려 준 출처나 URL은 그대로 믿지 말고, 직접 열어 내용을 확인하세요. 앱은 출처를 자동으로 확인하지 않아요.'));
    showModal({ title: r ? '✏️ 출처 수정' : '📚 출처 추가', body: body, actions: [
      { id: 'srcSave', label: '저장', cls: 'btn primary', onClick: function () {
        var v = {}; Object.keys(f).forEach(function (k) { v[k] = f[k].value; });
        v.url = v.url.trim();
        if (!(v.claim.trim() || v.title.trim() || v.url)) { toast('확인할 주장, 자료 제목, URL 중 하나는 입력하세요.'); return false; }
        if (v.url && !safeUrl(v.url)) { toast('URL은 http:// 또는 https://로 시작해야 해요.'); return false; }
        var stEl = $('#srcStatus input:checked'); var status = stEl ? stEl.value : 'unchecked';
        if (status === 'verified' && cur !== 'verified') {
          if (!confirm('출처를 직접 열어 내용을 확인했나요?\nAI가 알려 준 출처는 틀리거나 없는 자료일 수 있어요.\n직접 확인한 경우에만 ‘출처 확인 완료’로 저장하세요.')) return false;
          if (!v.checkedAt) v.checkedAt = todayStr();
        }
        ensureRid();
        var rec = Object.assign({ kind: 'source', scope: r ? r.scope : rvScope(), claim: v.claim, title: v.title, org: v.org, url: v.url, stype: v.stype, published: v.published, checkedAt: v.checkedAt, content: v.content, memo: v.memo, status: status }, r ? { projectName: r.projectName, channel: r.channel } : rvMeta());
        var saved = saveRv(edit, rec);
        if (!saved) return false;
        toast('💾 출처를 저장했어요. (상태: ' + SRC_ST[status] + ')');
        renderSources(); afterReviewChange();
      } },
      { id: 'srcCancel', label: '취소', cls: 'btn ghost' }] });
  }
  $('#srcAdd').addEventListener('click', function () { editSource(null); });

  function afterReviewChange() {
    if (currentTab === 'compare') renderReview();
    if (currentTab === 'project') renderProject();
  }
  // 프로젝트 화면: 이 단계의 종합·검증·출처 수
  function reviewCount(scope) {
    var n = { synth: 0, check: 0, source: 0, verified: 0 };
    RV.data.list.forEach(function (r) { if (r.scope === scope) { n[r.kind]++; if (r.kind === 'source' && r.status === 'verified') n.verified++; } });
    return n;
  }
  // 맞춤 질문에 넣을 이전 단계의 종합·검증·출처
  function reviewRefText(scope, src) {
    if (src === 'synth' || src === 'check') { var l = rvList(src, scope); return l.length ? l[0].answer : ''; }
    if (src === 'sources') {
      return rvList('source', scope).map(function (r) {
        return '- [' + SRC_ST[r.status] + '] ' + [r.claim.trim(), r.title.trim(), r.org.trim(), r.url, r.published ? '발표 ' + r.published : ''].filter(Boolean).join(' / ') + (r.content.trim() ? '\n  확인 내용: ' + r.content.trim().replace(/\n/g, ' ') : '');
      }).join('\n');
    }
    return '';
  }
  $('#pjSynth').addEventListener('click', function () { showRv('synth'); });
  $('#pjCheck').addEventListener('click', function () { showRv('check'); });
  $('#pjSources').addEventListener('click', function () { showRv('sources'); });

  // =========================================================
  // 5단계: 최종 대본 제작 지원 · 이전 버전 · 기록 보관함
  //  · 앱은 대본을 직접 만들지 않음. 고른 자료로 "요청 질문"만 만들고, 받은 대본은 사용자가 붙여넣어 저장
  //  · 최종 대본은 프로젝트(ats.projects.v1)의 ⑤단계에, 이전 버전은 따로 ats.scripts.v1 에 보관
  //  · 저장·복사·다운로드해도 주제의 제작 완료는 바뀌지 않음 (완료는 주제 목록에서 사용자가 직접)
  // =========================================================
  var KEY_SCRIPTS = 'ats.scripts.v1';
  var VER_REASON = {
    manual: '직접 보관', 'before-edit': '고치기 전 자동 보관', 'before-paste': '붙여넣기 전 자동 보관',
    'before-restore': '복원 전 자동 보관', 'other-tab': '다른 탭에서 바뀐 내용 보관', 'project-deleted': '프로젝트 삭제 전 보관',
    'before-format': '포멧 바꾸기 전 자동 보관'
  };
  function normVersion(x) {
    if (!x || typeof x !== 'object' || !SAFE_ID.test(String(x.id || '')) || !SAFE_ID.test(String(x.pid || ''))) return null;
    var text = clip(x.text, BIG);
    if (!text.trim()) return null;
    var at = toTime(x.createdAt) || Date.now();
    return { id: String(x.id), pid: String(x.pid), text: text, reason: VER_REASON[x.reason] ? x.reason : 'manual', createdAt: at, updatedAt: at,
      projectName: clip(x.projectName, 80), channel: SAFE_ID.test(String(x.channel || '')) ? String(x.channel) : '', topic: clip(x.topic, 200) };
  }
  var SV = makeStore(KEY_SCRIPTS, normVersion, '최종 대본 이전 버전');
  function versionsOf(pid) { return SV.data.list.filter(function (v) { return v.pid === pid; }).sort(function (a, b) { return b.createdAt - a.createdAt; }); }
  // 이전 버전 보관 (가장 최근 버전과 같으면 다시 만들지 않음). 성공하면 true
  function addVersion(p, text, reason) {
    if (!p || !(text || '').trim()) return true;
    SV.reload();
    var last = versionsOf(p.id)[0];
    if (last && last.text === text) return true;
    var v = normVersion({ id: 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), pid: p.id, text: text, reason: reason, createdAt: Date.now(),
      projectName: p.name, channel: p.channel, topic: projTopic(p).title });
    return SV.mutate(function (st) { st.list.push(v); });
  }

  // ---- 최종 대본 편집 (자동 저장 · 다른 탭 보호) ----
  var fin = { pid: null, base: '', dirty: false, timer: null, snapDone: false, metaTimer: null };
  function finProject() { return fin.pid ? findProject(fin.pid) : null; }
  function finStatus(kind, text) { setStatus('#pjFinalStatus', kind, text); }
  function finLoad(p) {
    fin.pid = p.id; fin.base = p.steps.final.finalText; fin.dirty = false; fin.snapDone = false;
    $('#pjFinal').value = fin.base;
    $('#pjFinalStatus').className = 'status-box hidden';
    finMeta();
  }
  // 지금 화면의 대본을 저장. 그사이 다른 탭이 저장한 대본이 있으면 이전 버전에 먼저 보관
  function finSave() {
    clearTimeout(fin.timer);
    if (!fin.dirty || !fin.pid) return true;
    var v = $('#pjFinal').value, pid = fin.pid;
    var fresh = PJ.read(false) || PJ.data;
    var x = fresh.list.find(function (k) { return k.id === pid; });
    if (!x) { finStatus('error', '⚠️ 이 프로젝트가 삭제되어 저장하지 못했어요. 화면의 대본은 그대로 있으니 ‘전체 복사’나 ‘TXT 다운로드’로 보관하세요.'); return false; }
    var remote = x.steps.final.finalText, other = false;
    if (remote !== fin.base && remote !== v && remote.trim()) {
      if (!addVersion(x, remote, 'other-tab')) { finStatus('error', '⚠️ 다른 탭에서 바뀐 대본을 보관하지 못해 저장을 멈췄어요. 화면의 대본은 그대로 있어요. 저장 공간을 확인하세요.'); return false; }
      other = true;
    }
    var ok = PJ.mutate(function (st) {
      var k = st.list.find(function (z) { return z.id === pid; }); if (!k) return false;
      k.steps.final.finalText = v; k.steps.final.updatedAt = Date.now(); k.updatedAt = Date.now();
      if (v.trim()) { k.finalFmt = projFmtName(k); k.finalFmtSig = fmtSig(k); } // 이 대본을 만든 포멧 (이름 + 세부 설정)
    });
    if (ok) {
      fin.base = v; fin.dirty = false;
      finStatus(other ? 'warn' : 'ok', other ? '⚠️ 다른 탭에서 바뀐 대본은 ‘이전 버전’에 보관하고, 이 화면의 대본을 저장했어요.' : '✅ 자동 저장됨');
    } else {
      finStatus('error', '⚠️ 저장 공간이 부족하거나 저장이 막혀 자동 저장하지 못했어요. 화면의 대본은 그대로 있어요. ‘전체 복사’나 ‘TXT 다운로드’로 따로 보관한 뒤, 백업 파일을 받고 필요 없는 이전 버전·기록을 지워 주세요.');
    }
    renderVersions();
    return ok;
  }
  function finMeta() {
    var v = $('#pjFinal').value;
    $('#pjFinalCount').textContent = countText(v);
    var p = finProject(), ci = p ? projChannelInfo(p) : null;
    var fiction = !!(ci && ci.ch && CHX.isFiction(ci.ch)) || (p && p.channel === 'audio-drama');
    var rt = CHX.readTime(v, fiction, prefs.readCps || CHX.READ_CPS);
    var tg = finTarget(p, ci);
    var gap = '';
    if (v.trim() && tg) {
      if (rt.seconds > tg.max * 1.2) gap = ' ⚠️ 목표(' + tg.text + ')보다 많이 길어요. 내레이션을 줄여 보세요.';
      else if (rt.seconds < tg.min * 0.8) gap = ' ⚠️ 목표(' + tg.text + ')보다 많이 짧아요.';
      else gap = ' ✅ 목표(' + tg.text + ') 범위에 가까워요.';
    }
    var basis = rt.basis === 'dialogue' ? '대사·내레이션만, 지문 제외' : rt.basis === 'narration' ? '내레이션만' : '내레이션 표시가 없어 대략 추정';
    if (rt.uncertain && gap) gap = gap.replace('✅ ', 'ℹ️ ');
    $('#pjFinalTime').textContent = v.trim() ? '⏱️ 예상 낭독 시간 ' + rt.label + ' (' + basis + ' · 약 ' + rt.chars.toLocaleString('ko-KR') + '음절 · 참고용 추정치, 실제 음성 재생 시간이 아닌 예상)' + gap : '';
    finGuard(v);
    var parts = CHX.parseScript(v), any = false;
    $$('#fnParts [data-part]').forEach(function (b) { var on = !!parts[b.dataset.part]; any = any || on; b.classList.toggle('hidden', !on); });
    var note = $('#fnPartsNote');
    note.textContent = v.trim() && !any ? 'ℹ️ 제목·내레이션·자막 같은 항목이 구분되지 않아 전체 복사만 할 수 있어요. 대본은 원본 그대로 보관돼요.' : (any ? '항목이 구분된 부분만 따로 복사할 수 있어요.' : '');
    note.classList.toggle('hidden', !note.textContent);
  }
  $('#pjFinal').addEventListener('input', function () {
    var p = finProject();
    if (!p) return;
    if (!fin.snapDone) {
      fin.snapDone = true;
      if (fin.base.trim() && !addVersion(p, fin.base, 'before-edit')) finStatus('warn', '⚠️ 고치기 전 대본을 이전 버전에 보관하지 못했어요. 저장 공간을 확인하세요.');
      renderVersions();
    }
    fin.dirty = true;
    $('#pjFinalCount').textContent = countText(this.value);
    clearTimeout(fin.metaTimer); fin.metaTimer = setTimeout(finMeta, 150);
    clearTimeout(fin.timer); fin.timer = setTimeout(finSave, 400);
  });
  $('#pjFinal').addEventListener('blur', function () { finSave(); });
  $('#pjFinalPaste').addEventListener('click', function () {
    var p = finProject(); if (!p) return;
    var cur = $('#pjFinal').value;
    if (cur.trim()) {
      finSave();
      if (!addVersion(p, cur, 'before-paste')) { toast('지금 대본을 보관하지 못해 붙여넣기를 멈췄어요. 지금 대본은 그대로예요.'); return; }
      fin.snapDone = true;
      renderVersions();
    }
    pasteInto($('#pjFinal'), function () { finSave(); finMeta(); });
  });
  $('#pjFinalKeep').addEventListener('click', function () {
    var p = finProject(); if (!p) return;
    var v = $('#pjFinal').value;
    if (!v.trim()) { toast('보관할 대본이 없어요.'); return; }
    finSave();
    var before = versionsOf(p.id).length;
    if (!addVersion(p, v, 'manual')) { toast('보관하지 못했어요. 저장 공간을 확인하세요. 지금 대본은 그대로예요.'); return; }
    renderVersions();
    toast(versionsOf(p.id).length > before ? '🕘 지금 대본을 이전 버전에 보관했어요.' : '이미 같은 내용의 버전이 보관되어 있어요.');
  });
  function finCopy(text, what) {
    if (!text.trim()) { toast(what + '이(가) 비어 있어요.'); return; }
    copyText(text).then(function (ok) { toast(ok ? '✅ ' + what + '을(를) 복사했어요.' : '복사에 실패했어요. 길게 눌러 복사하세요.'); });
  }
  $('#pjFinalCopy').addEventListener('click', function () {
    var v = $('#pjFinal').value;
    if (!v.trim()) { toast('최종 대본이 비어 있어요.'); return; }
    finSave();
    copyText(v).then(function (ok) { toast(ok ? '✅ 최종 대본 전체를 복사했어요.' : '복사에 실패했어요.'); });
  });
  var PART_NAME = { title: '제목', narration: '내레이션', subtitles: '자막', desc: '설명란', hashtags: '해시태그' };
  $$('#fnParts [data-part]').forEach(function (b) {
    b.addEventListener('click', function () { finCopy(CHX.parseScript($('#pjFinal').value)[b.dataset.part] || '', PART_NAME[b.dataset.part]); });
  });
  function downloadText(text, filename) {
    // UTF-8 (BOM 포함) → 메모장·한글 등 어떤 프로그램에서도 한국어가 깨지지 않음
    var blob = new Blob(['﻿' + text], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function txtName(p) {
    var base = (p.name || projTopic(p).title || '최종대본').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || '최종대본';
    return base + '_최종대본_' + stamp() + '.txt';
  }
  $('#pjFinalTxt').addEventListener('click', function () {
    var p = finProject(); if (!p) return;
    var v = $('#pjFinal').value;
    if (!v.trim()) { toast('최종 대본이 비어 있어요.'); return; }
    finSave();
    var name = txtName(p);
    downloadText(v, name);
    PJ.mutate(function (st) { var x = st.list.find(function (k) { return k.id === p.id; }); if (!x) return false; x.txtAt = Date.now(); });
    if (typeof renderFlow === 'function') renderFlow();
    var msg = '⬇️ ‘' + name + '’ 파일을 받았어요. (내 파일 > 다운로드 · UTF-8) 네이버 앱에서 받기가 안 되면 ‘전체 복사’를 쓰거나 삼성 인터넷·크롬에서 여세요.';
    toast('⬇️ TXT 파일을 받았어요.');
    finStatus('ok', msg);
  });

  // ---- 저장함: 완성 대본 바로 보기·복사 ----
  function renderFinals() {
    var card = $('#finalsCard'); if (!card || !PJ) return;
    var list = PJ.data.list.filter(function (p) { return p.steps.final.finalText.trim(); }).sort(function (a, b) { return (b.steps.final.updatedAt || b.updatedAt) - (a.steps.final.updatedAt || a.updatedAt); });
    card.classList.toggle('hidden', !list.length);
    $('#finalsCount').textContent = list.length + '개';
    var ul = $('#finalsList'); ul.innerHTML = '';
    list.forEach(function (p) {
      var li = el('li', 'final-item'); li.dataset.pid = p.id;
      var ci = projChannelInfo(p), t = p.steps.final.finalText;
      li.appendChild(el('b', 'fi-title', projTopic(p).title || p.name));
      li.appendChild(el('span', 'fi-meta', (ci.ch ? ci.ch.name : (p.channelName || '삭제된 채널')) + ' · ' + countText(t) + ' · ' + formatDate(p.steps.final.updatedAt || p.updatedAt) + (scriptDone(p) ? ' · ✅ 제작 완료' : (!scriptFmtOk(p) ? ' · 🎞️ 포멧 변경 · 다시 받기 필요' : ''))));
      var row = el('div', 'row wrap');
      row.appendChild(makeBtn('👀 전체 보기', 'btn sm fi-view', function () { showFinal(findProject(p.id) || p); }));
      row.appendChild(makeBtn('📋 전체 복사', 'btn sm primary fi-copy', function () { copyOrManual((findProject(p.id) || p).steps.final.finalText, '최종 대본'); }));
      row.appendChild(makeBtn('⬇️ TXT', 'btn sm fi-txt', function () { finTxt(p); }));
      row.appendChild(makeBtn('📁 프로젝트 열기', 'btn sm ghost fi-open', function () { openProject(p.id); }));
      li.appendChild(row);
      ul.appendChild(li);
    });
  }

  // ---- 이전 버전 목록 ----
  function renderVersions() {
    var p = finProject();
    var ul = $('#fnVerList'); ul.innerHTML = '';
    var list = p ? versionsOf(p.id) : [];
    list.forEach(function (v) {
      var li = el('li', 'rv-item'); li.dataset.ver = v.id;
      li.appendChild(el('b', 'rv-title', formatDate(v.createdAt) + ' · ' + VER_REASON[v.reason]));
      li.appendChild(el('span', 'rv-meta', countText(v.text)));
      li.appendChild(el('span', 'rv-preview', shorten(v.text, 100)));
      var row = el('div', 'row');
      row.appendChild(makeBtn('보기', 'btn sm ver-view', function () { viewText('🕘 이전 버전 (' + formatDate(v.createdAt) + ')', v.text, '이전 버전'); }));
      row.appendChild(makeBtn('↩️ 복원', 'btn sm primary ver-restore', function () { restoreVersion(v.id); }));
      row.appendChild(makeBtn('🗑️ 삭제', 'btn sm danger ver-del', function () { removeVersion(v.id); }));
      li.appendChild(row);
      ul.appendChild(li);
    });
    $('#fnVerCount').textContent = list.length + '개';
    $('#fnVerEmpty').classList.toggle('hidden', list.length > 0);
  }
  function restoreVersion(id) {
    var p = finProject(), v = SV.find(id);
    if (!p || !v) return;
    if (!confirm('이 버전으로 되돌릴까요?\n지금 대본은 ‘이전 버전’에 먼저 보관돼요.')) return;
    finSave();
    var cur = $('#pjFinal').value;
    if (cur.trim() && !addVersion(p, cur, 'before-restore')) { toast('지금 대본을 보관하지 못해 복원을 멈췄어요. 지금 대본은 그대로예요.'); return; }
    $('#pjFinal').value = v.text;
    fin.dirty = true; fin.snapDone = true;
    if (!finSave()) { $('#pjFinal').value = cur; fin.dirty = false; finMeta(); return; }
    finMeta();
    toast('↩️ 이전 버전으로 되돌렸어요. 되돌리기 전 대본은 이전 버전에 있어요.');
  }
  function removeVersion(id) {
    if (!confirm('이 이전 버전을 지울까요?\n(지금 대본과 다른 버전은 그대로예요)')) return false;
    var ok = SV.mutate(function (st) { var i = st.list.findIndex(function (k) { return k.id === id; }); if (i < 0) return false; st.list.splice(i, 1); });
    toast(ok ? '🗑️ 지웠어요.' : '이미 지워졌거나 저장하지 못했어요.');
    renderVersions();
    if (currentTab === 'records') renderRecords();
    return ok;
  }
  function viewText(title, text, what) {
    var pre = el('div', 'view-text', text);
    pre.tabIndex = 0;
    showModal({ title: title, body: [el('p', 'hint small', countText(text)), pre], actions: [
      { id: 'viewCopy', label: '📋 복사', cls: 'btn primary', onClick: function () { finCopy(text, what); return false; } },
      { id: 'viewClose', label: '닫기', cls: 'btn ghost' }] });
  }
  // 최종 대본 전체 보기 (프로젝트 마지막 화면·저장함 공통): 넓은 화면 · 적용 포멧 · 전체 복사·TXT (눌러도 창이 닫히지 않음)
  function showFinal(p) {
    var t = p.steps.final.finalText;
    if (!t.trim()) { toast('아직 최종 대본이 없어요.'); return; }
    var pre = el('div', 'view-text view-wide', t); pre.id = 'finalView'; pre.tabIndex = 0;
    var meta = [countText(t), '🎞️ ' + (p.finalFmt || projFmtName(p)) + (t.trim() && !scriptFmtOk(p) ? ' (포멧 변경 전 대본)' : ''), scriptDone(p) ? '✅ 제작 완료' : ''].filter(Boolean).join(' · ');
    showModal({ title: '📜 ' + (projTopic(p).title || p.name) + ' · 🎞️ ' + (p.finalFmt || projFmtName(p)), wide: true, body: [el('p', 'hint small', meta), pre], actions: [
      { id: 'viewCopy', label: '📋 전체 복사', cls: 'btn primary', onClick: function () { copyOrManual((findProject(p.id) || p).steps.final.finalText, '최종 대본 전체'); return false; } },
      { id: 'viewTxt', label: '⬇️ TXT', cls: 'btn', onClick: function () { finTxt(findProject(p.id) || p); return false; } },
      { id: 'viewClose', label: '닫기', cls: 'btn ghost' }] });
  }
  function finTxt(p) {
    var pp = findProject(p.id) || p, txt = pp.steps.final.finalText;
    if (!txt.trim()) { toast('최종 대본이 비어 있어요.'); return ''; }
    var name = txtName(pp);
    downloadText(txt, name);
    PJ.mutate(function (st) { var x = st.list.find(function (k) { return k.id === pp.id; }); if (!x) return false; x.txtAt = Date.now(); });
    toast('⬇️ ‘' + name + '’ 파일을 받았어요.');
    return name;
  }

  // ---- 최종 대본 제작 요청 질문 ----
  var FN_SRC = [
    ['rules', '채널 제작 규칙'], ['topic', '콘텐츠 주제'], ['plan', '주제 기획 결과'], ['research', '자료 조사 결과'],
    ['claude', 'Claude 답변'], ['chatgpt', 'ChatGPT 답변'], ['gemini', 'Gemini 답변'],
    ['synth', '종합 답변'], ['check', '사실 검증 결과'], ['sources', '출처 목록'],
    ['draft', '대본 초안'], ['title', '제목 및 썸네일 문구']
  ];
  var FN_DEFAULT = ['rules', 'topic', 'research', 'synth', 'check', 'sources', 'draft', 'title'];
  // 단계 대표 결과: 최근 종합 결과 → ⭐ 최고 답변 → 나의 결론 메모 → 처음 있는 답변
  function stepResult(p, stepId, draftFirst) {
    var sl = p.steps[stepId], scope = 'p:' + p.id + ':' + stepId;
    var sy = rvList('synth', scope).find(function (r) { return (r.answer || '').trim(); });
    var best = sl.best && sl.answers[sl.best].trim() ? { text: sl.answers[sl.best], from: '⭐ ' + AIS[sl.best].name + ' 답변' } : null;
    var syn = sy ? { text: sy.answer, from: '종합 결과' } : null;
    var order = draftFirst ? [best, syn] : [syn, best];
    for (var i = 0; i < order.length; i++) if (order[i]) return order[i];
    if (sl.memo.trim()) return { text: sl.memo, from: '나의 결론 메모' };
    var k = AI_KEYS.find(function (a) { return sl.answers[a].trim(); });
    return k ? { text: sl.answers[k], from: AIS[k].name + ' 답변' } : null;
  }
  // 프로젝트 안에서 가장 알맞은 단계의 기록 (⑤ → ③ → ② → ① → ④ 순서로 찾음)
  var FN_ORDER = ['final', 'script', 'research', 'plan', 'title'];
  function latestReview(p, kind) {
    for (var i = 0; i < FN_ORDER.length; i++) { var r = rvList(kind, 'p:' + p.id + ':' + FN_ORDER[i])[0]; if (r) return { text: r.answer, from: stepLabel(FN_ORDER[i]) }; }
    return null;
  }
  function fnSource(p, id, ci) {
    if (id === 'rules') return ci.ch ? { text: '(채널 설정)', from: ci.ch.name } : null;
    if (id === 'topic') { var t = projTopic(p).title; return t ? { text: t, from: '' } : null; }
    if (id === 'plan' || id === 'research') { var r = stepResult(p, id); return r ? { text: r.text, from: stepLabel(id) + ' · ' + r.from } : null; }
    if (id === 'title') { var tt = stepResult(p, 'title'); return tt ? { text: tt.text, from: stepLabel('title') + ' · ' + tt.from } : null; }
    if (id === 'draft') { var d = stepResult(p, 'script', true); return d ? { text: d.text, from: stepLabel('script') + ' · ' + d.from } : null; }
    if (AIS[id]) {
      var st = p.steps.final.answers[id].trim() ? 'final' : 'script';
      return p.steps[st].answers[id].trim() ? { text: p.steps[st].answers[id], from: stepLabel(st) } : null;
    }
    if (id === 'synth' || id === 'check') return latestReview(p, id);
    if (id === 'sources') {
      var lines = [];
      FN_ORDER.forEach(function (sid) { var t2 = reviewRefText('p:' + p.id + ':' + sid, 'sources'); if (t2) lines.push(t2); });
      return lines.length ? { text: lines.join('\n'), from: '모든 단계' } : null;
    }
    return null;
  }
  var fnFor = null; // 자료 선택을 채운 프로젝트 (입력 중인 선택을 지우지 않기 위해)
  // 요청 질문을 만들 때의 자료(이전 단계 결과·비교·검증·출처·포멧) 식별값 → 자료가 바뀌면 오래된 질문을 쓰지 않게
  var fnBuiltSig = '', fnEdited = false;
  function fnSourcesSig(p) {
    var ci = projChannelInfo(p);
    return p.id + '|' + textSig(JSON.stringify(FN_SRC.map(function (x) { var s = fnSource(p, x[0], ci); return s ? s.text : ''; }).concat([fmtSig(p), projTopic(p).title || ''])));
  }
  function renderFinalBuilder(p, ci) {
    var box = $('#fnSrc');
    var sl = p.steps.final;
    var keep = fnFor === p.id ? $$('#fnSrc input').filter(function (c) { return c.checked; }).map(function (c) { return c.value; }) : (sl.fnPick.length ? sl.fnPick : FN_DEFAULT);
    if (fnFor !== p.id) { $('#fnExtra').value = sl.fnExtra; $('#fnPreviewBox').classList.add('hidden'); $('#fnPrompt').value = ''; $('#fnWarn').classList.add('hidden'); }
    fnFor = p.id;
    box.innerHTML = '';
    FN_SRC.forEach(function (x) {
      var src = fnSource(p, x[0], ci);
      var l = el('label', 'check-row' + (src ? '' : ' off'));
      var c = el('input'); c.type = 'checkbox'; c.id = 'fnSrc-' + x[0]; c.value = x[0];
      c.checked = !!src && keep.indexOf(x[0]) >= 0; c.disabled = !src;
      l.appendChild(c);
      l.appendChild(el('span', null, x[1] + (src ? (src.from ? ' (' + src.from + ')' : '') : ' (없음)')));
      box.appendChild(l);
    });
    $('#fnBuild').disabled = !ci.ch;
  }
  $('#fnBuild').addEventListener('click', function () {
    var p = findProject(currentProject); if (!p) return;
    var ci = projChannelInfo(p);
    if (!ci.ch) { toast('채널이 삭제되어 요청 질문을 만들 수 없어요.'); return; }
    var pick = $$('#fnSrc input').filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
    var extra = $('#fnExtra').value;
    var items = [], seen = {};
    FN_SRC.forEach(function (x) {
      if (pick.indexOf(x[0]) < 0 || x[0] === 'rules' || x[0] === 'topic') return;
      var src = fnSource(p, x[0], ci);
      if (!src || !src.text.trim() || seen[src.text]) return; // 같은 내용은 한 번만
      seen[src.text] = true;
      items.push({ label: x[1] + (src.from ? ' (' + src.from + ')' : ''), text: src.text });
    });
    var topic = pick.indexOf('topic') >= 0 ? projTopic(p).title : '';
    // 이번 영상 포멧을 바꿨으면 그 포멧으로 (채널 설정은 그대로). 안 바꿨으면 예전과 똑같은 질문
    var fch = p.fmt ? CHX.applyFormat(ci.ch, p.fmt) : ci.ch;
    var text = CHX.buildFinalPrompt(fch, { topic: topic, rules: pick.indexOf('rules') >= 0, items: items, extra: extra, format: p.fmt ? { name: p.fmt.name, note: p.fmt.note } : null });
    PJ.mutate(function (st) { var x = st.list.find(function (k) { return k.id === p.id; }); if (!x) return false; x.steps.final.fnPick = pick; x.steps.final.fnExtra = extra; });
    var warn = [];
    if (!topic) warn.push(projTopic(p).title ? '‘콘텐츠 주제’를 빼서 질문에 주제가 없어요.' : '이 프로젝트에 주제가 없어 질문에 주제가 들어가지 않았어요. 미리보기에 주제를 직접 적어 주세요.');
    if (!items.length) warn.push('참고 자료를 하나도 넣지 않았어요. 이전 단계의 답변·종합 결과가 있으면 골라 주세요.');
    if (pick.indexOf('rules') < 0) warn.push('채널 제작 규칙을 뺐어요. (마지막 줄 고정 문구·촬영 표기는 그대로 넣었어요)');
    $('#fnWarn').textContent = warn.length ? '⚠️ ' + warn.join(' ') : '';
    $('#fnWarn').classList.toggle('hidden', !warn.length);
    $('#fnPrompt').value = text; $('#fnPromptCount').textContent = countText(text);
    fmtPromptSig = p.id + '|' + fmtSig(p);
    fnBuiltSig = fnSourcesSig(findProject(p.id) || p); fnEdited = false;
    renderFmtLine(p);
    $('#fnPreviewBox').classList.remove('hidden');
    try { $('#fnPreviewBox').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* 무시 */ }
    toast('🎬 요청 질문을 만들었어요. 확인·수정한 뒤 보낼 AI를 고르세요.');
  });
  $('#fnPrompt').addEventListener('input', function () { fnEdited = true; $('#fnPromptCount').textContent = countText(this.value); });
  $$('[data-fn-open]').forEach(function (b) { b.addEventListener('click', function () {
    var t = $('#fnPrompt').value; if (!t.trim()) { toast('요청 질문이 비어 있어요.'); return; }
    openAI(b.dataset.fnOpen, t);
  }); });
  $('#fnCopy').addEventListener('click', function () { var t = $('#fnPrompt').value; if (t.trim()) copyText(t).then(function (ok) { toast(ok ? '✅ 요청 질문을 복사했어요.' : '복사에 실패했어요.'); }); });

  // ---- 영상 포멧 확인·변경 (2.1) ----
  //  · 포멧을 바꾸지 않으면 예전과 똑같이 진행 (질문도 그대로)
  //  · 이번 영상에만 적용: 프로젝트에만 저장 (채널 설정·다른 영상은 그대로)
  //  · 채널 기본 포멧으로 저장: 확인 후 채널 설정을 바꾸고, 예전 기본 포멧은 포멧 목록에 보관
  //  · 저장된 최종 대본은 바꾸지 않음. 포멧을 바꿀 때 지금 대본을 '이전 버전'에 보관
  var fmtPromptSig = '', fmtEditFor = null;
  function projFmt(p) { var ci = projChannelInfo(p); return p.fmt || CHX.channelFormat(ci.ch); }
  function projFmtName(p) { return p && p.fmt ? p.fmt.name : '채널 기본 포멧'; }
  // 포멧 식별값: 이름이 같아도 세부 설정이 다르면 다른 값 (채널 기본 포멧은 지금 채널 설정 값으로 계산)
  function fmtSigOf(f) { return f ? textSig(JSON.stringify(CHX.FMT_FIELDS.map(function (k) { return (f[k] || '').trim(); }).concat([(f.name || '').trim(), (f.note || '').trim()]))) : ''; }
  function fmtSig(p) { var ci = projChannelInfo(p); return (p.fmt ? 'p' : 'c') + fmtSigOf(p.fmt || CHX.channelFormat(ci.ch)); }
  // 저장된 최종 대본이 지금 포멧으로 만든 대본인지 (기록이 없는 예전 대본은 맞는 것으로 봄)
  function scriptFmtOk(p) { return !p.steps.final.finalText.trim() || !p.finalFmtSig || p.finalFmtSig === fmtSig(p); }
  function scriptDone(p) { return p.scriptDoneAt && scriptFmtOk(p) ? p.scriptDoneAt : 0; }
  function chFormats(ci) { return (ci && ci.ch && ci.ch.formats) || []; }
  function renderFmtLine(p) {
    var line = $('#fnFmtLine'); if (!line || !p) return;
    var ci = projChannelInfo(p);
    var sum = ci.ch ? CHX.formatSummary(projFmt(p), ci.ch) : '';
    line.textContent = '🎞️ 적용 포멧: ' + projFmtName(p) + (sum ? ' · ' + sum : '');
  }
  function fmtFields() {
    return { name: $('#fmName').value, format: $('#fmType').value, formatOther: $('#fmTypeOther').value, length: $('#fmLength').value,
      structure: $('#fmStructure').value, shooting: $('#fmShoot').value, lastLine: $('#fmLast').value, finalFormat: $('#fmItems').value, note: $('#fmNote').value };
  }
  function fillFmtFields(f, nameOverride) {
    $('#fmName').value = nameOverride !== undefined ? nameOverride : (f.name || '');
    $('#fmType').value = CHX.FORMATS[f.format] ? f.format : '';
    $('#fmTypeOther').value = f.formatOther || '';
    $('#fmLength').value = f.length || ''; $('#fmStructure').value = f.structure || ''; $('#fmShoot').value = f.shooting || '';
    $('#fmLast').value = f.lastLine || ''; $('#fmItems').value = f.finalFormat || ''; $('#fmNote').value = f.note || '';
    $('#fmTypeOtherWrap').classList.toggle('hidden', $('#fmType').value !== 'other');
  }
  function fillFmtPicker(p, ci) {
    var sel = $('#fmPick'); sel.innerHTML = '';
    var add = function (v, label) { var o = el('option', null, label); o.value = v; sel.appendChild(o); };
    add('cur', '지금 적용 중: ' + projFmtName(p));
    if (p.fmt) add('ch', '채널 기본 포멧');
    chFormats(ci).forEach(function (f) { if (!p.fmt || f.name !== p.fmt.name) add('f:' + f.id, '저장한 포멧: ' + f.name); });
    CHX.formatPresets().forEach(function (f, i) { add('pre:' + f.id, '기본 포멧 ' + (i + 1) + '. ' + f.name); });
    add('new', '기본 포멧 8. 사용자 지정 포멧 (직접 만들기)');
    sel.value = 'cur';
    fillFmtFields(projFmt(p));
  }
  function renderFmtBox(p, ci) {
    var box = $('#fnFmtBox'); if (!box) return;
    box.classList.toggle('hidden', !ci.ch);
    if (!ci.ch) return;
    var f = projFmt(p);
    $('#fnFmtName').textContent = projFmtName(p) + (p.fmt ? ' (이번 영상만)' : '');
    $('#fnFmtSum').textContent = CHX.formatSummary(f, ci.ch) || '채널 설정에 영상 유형·길이가 없어요. 필요하면 아래에서 정해 주세요.';
    $('#fmReset').classList.toggle('hidden', !p.fmt);
    var chg = p.fmt ? CHX.formatChange(ci.ch, p.fmt) : null, fiction = CHX.isFiction(ci.ch);
    var hint = $('#fmHint');
    if (!chg || !chg.changed) hint.textContent = '';
    else if (!chg.content) hint.textContent = '✅ 구성·표기만 바뀌었어요. 자료 조사·답변 비교·' + (fiction ? '최종 검토' : '사실 검증') + '을 다시 할 필요 없어요.';
    else hint.textContent = '⚠️ 영상 유형이나 길이가 바뀌었어요. 같은 내용을 형식만 바꿔 쓰면 다시 할 필요 없어요. 길이가 늘어 ' + (fiction ? '새 장면·설정이 생기면 그 부분만 최종 검토' : '새 사실·수치가 들어가면 그 부분만 사실 검증') + '를 한 번 더 받으세요.';
    hint.className = 'hint small' + (chg && chg.content ? ' fmt-warn' : '');
    if (fmtEditFor !== p.id + '|' + fmtSig(p) + '|' + chFormats(ci).length) { fillFmtPicker(p, ci); fmtEditFor = p.id + '|' + fmtSig(p) + '|' + chFormats(ci).length; }
    // 최종 대본 칸 위: 이 대본의 포멧
    var ff = $('#pjFinalFmt'), txt = p.steps.final.finalText.trim();
    if (!txt) { ff.textContent = '🎞️ 이번 대본 포멧: ' + projFmtName(p); ff.className = 'hint small'; }
    else if (!scriptFmtOk(p)) {
      var same = (p.finalFmt || '채널 기본 포멧') === projFmtName(p);
      ff.textContent = '⚠️ 지금 대본은 ' + (same ? '세부 설정을 바꾸기 전의 ‘' + (p.finalFmt || '채널 기본 포멧') + '’' : '‘' + (p.finalFmt || '채널 기본 포멧') + '’') + ' 포멧으로 만든 대본이에요. 지금 포멧은 ‘' + projFmtName(p) + '’' + (same ? '(세부 설정 바뀜)' : '') + '이에요. 새 포멧 대본을 받아 붙여넣으세요. 바꾸기 전 대본은 ‘이전 버전’에 있어요. 새 대본을 저장하기 전에는 ‘제작 완료’를 누를 수 없어요.';
      ff.className = 'status-box warn';
    } else { ff.textContent = '🎞️ 이 대본의 포멧: ' + (p.finalFmt || projFmtName(p)); ff.className = 'hint small'; }
    // 다른 탭에서 포멧이 바뀌었으면 질문도 새 포멧으로
    if (fmtPromptSig && fmtPromptSig.split('|')[0] === p.id && fmtPromptSig !== p.id + '|' + fmtSig(p) && $('#fnPrompt').value.trim() && document.activeElement !== $('#fnPrompt')) {
      fmtPromptSig = p.id + '|' + fmtSig(p);
      try { $('#fnBuild').click(); } catch (e) { /* 무시 */ }
    }
    renderFmtLine(p);
  }
  // 포멧을 바꾸기 전에 지금 대본을 이전 버전으로 보관 (대본 자체는 그대로)
  function keepBeforeFormat(p) {
    finSave();
    p = findProject(p.id) || p;
    if (!p.steps.final.finalText.trim()) return true;
    var ok = addVersion(p, p.steps.final.finalText, 'before-format');
    if (!ok) { toast('⚠️ 지금 대본을 이전 버전에 보관하지 못해 포멧을 바꾸지 않았어요. 저장 공간을 확인하세요.'); return false; }
    if (!p.finalFmtSig) {
      var sig = fmtSig(p), name = projFmtName(p);
      if (!setProj(p.id, function (x) { if (!x.finalFmtSig) { x.finalFmtSig = sig; x.finalFmt = name; } })) { toast('⚠️ 저장 공간이 부족해 포멧을 바꾸지 않았어요.'); return false; }
    }
    return true;
  }
  function afterFmtChange(msg) {
    var p = findProject(currentProject); if (!p) return;
    fmtEditFor = null;
    renderProject();
    try { $('#fnBuild').click(); } catch (e) { /* 무시 */ }
    toast(msg);
  }
  var fmtDoneOk = false; // 채널 기본 포멧 저장처럼 이미 확인 창을 거친 경우
  function applyFmtToProject(f) {
    var p = findProject(currentProject); if (!p) return false;
    var ci = projChannelInfo(p); if (!ci.ch) return false;
    var nf = f ? normFmt(f) : null;
    if (nf && !CHX.formatChange(ci.ch, nf).changed) nf = null; // 채널 기본 포멧과 같으면 기본 포멧 그대로
    if (!!p.fmt === !!nf && fmtSig(p) === (nf ? 'p' + fmtSigOf(nf) : 'c' + fmtSigOf(CHX.channelFormat(ci.ch)))) return 'same';
    var wasDone = !!scriptDone(p);
    if (wasDone && !fmtDoneOk && !confirm('제작 완료한 대본이에요.\n포멧을 바꾸면 새 포멧 대본을 다시 받아야 해서 ‘제작 완료’가 풀리고 주제는 ‘제작 중’으로 돌아가요.\n지금 대본은 ‘이전 버전’에 보관돼요. 바꿀까요?')) return false;
    if (!keepBeforeFormat(p)) return false;
    // 포멧이 바뀌면 예전 포멧 대본의 '대본 제작 완료' 표시를 풀어 둠 (대본은 그대로)
    var ok = setProj(p.id, function (x) { if (nf) x.fmt = nf; else delete x.fmt; if (x.steps.final.finalText.trim()) x.scriptDoneAt = 0; x.updatedAt = Date.now(); });
    if (!ok) { toast('⚠️ 저장 공간이 부족해 포멧을 저장하지 못했어요. 지금 포멧은 그대로예요.'); return false; }
    if (wasDone) reopenTopicByUser(p.channel, p.topicId);
    return nf ? 'set' : 'reset';
  }
  $('#fmPick').addEventListener('change', function () {
    var p = findProject(currentProject); if (!p) return;
    var ci = projChannelInfo(p), v = this.value;
    if (v === 'cur') fillFmtFields(projFmt(p));
    else if (v === 'ch') fillFmtFields(CHX.channelFormat(ci.ch));
    else if (v === 'new') { fillFmtFields(projFmt(p), ''); $('#fmEdit').open = true; showField($('#fmName')); }
    else if (v.indexOf('pre:') === 0) { var pf = CHX.presetFormat(ci.ch, v.slice(4)); if (pf) { fillFmtFields(pf); toast('🎞️ ‘' + pf.name + '’ 규칙을 불러왔어요. ‘이번 영상에만 적용’이나 ‘채널 기본 포멧으로 저장’을 누르세요.'); } }
    else { var f = chFormats(ci).find(function (x) { return 'f:' + x.id === v; }); if (f) fillFmtFields(f); }
  });
  // AI가 분석한 영상 포멧을 붙여넣어 새 포멧으로 (채널의 유형·길이·고정 문구는 그대로, 분석 내용은 '추가 규칙'으로)
  $('#fmFromPaste').addEventListener('click', function () {
    var p = findProject(currentProject); if (!p) return;
    var ci = projChannelInfo(p), txt = $('#fmPasteText').value.trim();
    if (!txt) { toast('AI 포멧 분석 결과를 먼저 붙여넣으세요.'); showField($('#fmPasteText')); return; }
    var f = projFmt(p);
    var first = txt.split('\n').map(function (l) { return l.replace(/^[#*\s\-•\d.)]+/, '').replace(/\*\*/g, '').trim(); }).find(function (l) { return l && l.length <= 30; });
    fillFmtFields(Object.assign({}, f, { name: (first || 'AI 분석 포멧').slice(0, 40), note: txt.slice(0, 4000) }));
    $('#fmPick').value = 'new';
    toast('📝 붙여넣은 분석을 ‘추가 규칙’에 넣었어요. 이름을 확인하고 ‘새 포멧으로 저장’이나 ‘이번 영상에만 적용’을 누르세요.' + (txt.length > 4000 ? ' (4,000자까지만 넣었어요)' : ''));
  });
  $('#fmType').addEventListener('change', function () { $('#fmTypeOtherWrap').classList.toggle('hidden', this.value !== 'other'); });
  $('#fmApply').addEventListener('click', function () {
    var f = fmtFields();
    if (!f.name.trim() || f.name.trim() === '채널 기본 포멧') f.name = '이번 영상 포멧'; // 채널 기본 포멧과 같으면 아래에서 기본 포멧으로 처리
    var r = applyFmtToProject(f);
    if (r === 'same') { toast('지금 포멧과 같아요. 바뀐 것이 없어요.'); return; }
    if (r) afterFmtChange(r === 'set' ? '🎞️ ‘' + f.name.trim() + '’ 포멧을 이번 영상에만 적용하고, 요청 질문을 새 포멧으로 다시 만들었어요. 저장된 대본은 그대로예요.' : '🎞️ 채널 기본 포멧으로 진행해요. 요청 질문을 다시 만들었어요.');
  });
  $('#fmReset').addEventListener('click', function () {
    var r = applyFmtToProject(null);
    if (r && r !== 'same') afterFmtChange('🎞️ 채널 기본 포멧으로 되돌리고 요청 질문을 다시 만들었어요. 저장된 대본은 그대로예요.');
  });
  $('#fmSaveNew').addEventListener('click', function () {
    var p = findProject(currentProject); if (!p) return;
    var ci = projChannelInfo(p); if (!ci.ch) return;
    var f = normFmt(fmtFields());
    if (!f) { toast('새 포멧의 이름을 적어 주세요.'); showField($('#fmName')); return; }
    var same = chFormats(ci).find(function (x) { return x.name === f.name; });
    if (same && !confirm('‘' + f.name + '’ 포멧이 이미 있어요. 새 내용으로 바꿔 저장할까요?\n(취소하면 아무것도 바뀌지 않아요)')) return;
    var ok = mutateChannels(function (st) {
      var c = st.list.find(function (k) { return k.id === ci.ch.id; }); if (!c) return false;
      var list = Array.isArray(c.formats) ? c.formats : [];
      var i = list.findIndex(function (x) { return x.name === f.name; });
      if (i >= 0) { f.id = list[i].id; list[i] = f; } else list.push(f);
      c.formats = list;
    });
    if (!ok) { toast('⚠️ 저장 공간이 부족해 포멧을 저장하지 못했어요.'); return; }
    var r = applyFmtToProject(f);
    afterFmtChange('💾 ‘' + f.name + '’ 포멧을 이 채널의 포멧 목록에 저장했어요.' + (r === 'set' ? ' 이번 영상에도 적용했어요.' : ''));
  });
  $('#fmSaveDefault').addEventListener('click', function () {
    var p = findProject(currentProject); if (!p) return;
    var ci = projChannelInfo(p); if (!ci.ch) return;
    var f = fmtFields();
    if (!CHX.formatChange(ci.ch, f).changed) { toast('채널 기본 포멧과 같아요. 바뀐 것이 없어요.'); return; }
    var wasDone = !!scriptDone(p);
    if (!confirm('‘' + ci.ch.name + '’ 채널의 기본 포멧(영상 유형·길이·구성·촬영·마지막 줄·최종 대본 구성)을 이 내용으로 바꿀까요?\n앞으로 이 채널의 다른 영상에도 적용돼요.\n지금 기본 포멧은 포멧 목록에 ‘이전 기본 포멧’으로 보관해요.' + (wasDone ? '\n이 영상은 제작 완료한 대본이라, 새 포멧 대본을 다시 받을 때까지 ‘제작 완료’가 풀려요.' : ''))) return;
    if (!keepBeforeFormat(p)) return;
    // 이 채널의 다른 영상 중 기본 포멧으로 만든 대본에 '바꾸기 전 포멧'을 기록 (대본·완료 표시는 그대로, 화면에서만 구분)
    var oldSig = 'c' + fmtSigOf(CHX.channelFormat(ci.ch));
    if (!PJ.mutate(function (st) { st.list.forEach(function (x) { if (x.channel === ci.ch.id && !x.fmt && !x.finalFmtSig && x.steps.final.finalText.trim()) { x.finalFmtSig = oldSig; x.finalFmt = '채널 기본 포멧'; } }); })) { toast('⚠️ 저장 공간이 부족해 채널 기본 포멧을 바꾸지 못했어요.'); return; }
    var old = normFmt(Object.assign(CHX.channelFormat(ci.ch), { id: '', name: '이전 기본 포멧 (' + formatDate(Date.now()).slice(0, 10) + ')' }));
    var ok = mutateChannels(function (st) {
      var c = st.list.find(function (k) { return k.id === ci.ch.id; }); if (!c) return false;
      var list = Array.isArray(c.formats) ? c.formats : [];
      if (old) list.push(old);
      c.formats = list.slice(-50);
      CHX.FMT_FIELDS.forEach(function (k) { c[k] = f[k] || ''; }); // 최종 대본 구성이 비어 있으면 기본 구성 사용
      if (!CHX.FORMATS[c.format]) c.format = ci.ch.format;
      c.updatedAt = Date.now();
    });
    if (!ok) { toast('⚠️ 저장 공간이 부족해 채널 기본 포멧을 바꾸지 못했어요. 채널 설정은 그대로예요.'); return; }
    fmtDoneOk = true; applyFmtToProject(null); fmtDoneOk = false;
    setProj(p.id, function (x) { if (x.steps.final.finalText.trim()) x.scriptDoneAt = 0; });
    if (wasDone) reopenTopicByUser(p.channel, p.topicId);
    afterFmtChange('💾 채널 기본 포멧을 바꿨어요. 예전 기본 포멧은 포멧 목록에 보관했어요. 저장된 대본은 그대로예요.');
  });

  // 프로젝트 화면의 ⑤단계 표시 (renderProject 에서 호출)
  function renderFinalStep(p, ci) {
    if (fin.pid !== p.id) { finSave(); finLoad(p); }
    else if (!fin.dirty && document.activeElement !== $('#pjFinal') && p.steps.final.finalText !== $('#pjFinal').value) {
      // 다른 탭이 저장한 대본 (이 탭에서 고치는 중이 아닐 때만 화면에 반영)
      fin.base = p.steps.final.finalText; $('#pjFinal').value = fin.base; finMeta();
    }
    renderFinalBuilder(p, ci);
    renderFmtBox(p, ci);
    renderVersions();
  }

  // =========================================================
  // 기록 보관함: 빠른 질문을 새로 시작했거나 프로젝트를 삭제해도 남은 기록을 모두 다시 볼 수 있게
  // =========================================================
  var REC_KIND = { synth: '🧩 종합 결과', check: '✅ 검증 결과', source: '📚 출처', version: '🕘 최종 대본 버전' };
  function recOrigin(scope, item) {
    var m = /^p:([^:]+):(.+)$/.exec(scope || '');
    if (m) {
      var p = findProject(m[1]);
      if (p) return { type: 'project', pid: m[1], step: m[2], label: '📁 ' + p.name + ' · ' + stepLabel(m[2]) };
      return { type: 'deleted', pid: m[1], step: m[2], label: '🗑️ 삭제된 프로젝트: ' + (item.projectName || '(이름 없음)') + ' · ' + stepLabel(m[2]) };
    }
    var rid = (scope || '').slice(2);
    var sv = readSaved().find(function (x) { return x.rid === rid; });
    var q = item.question || (sv ? sv.question : '') || (state.rid === rid ? state.question : '');
    return { type: 'quick', rid: rid, saved: sv || null, label: '⚡ 빠른 질문: ' + (shorten(q, 40) || '(질문 없음)') + (state.rid === rid && !state.project ? ' (지금 작업)' : '') };
  }
  function recEntries() {
    RV.reload(); SV.reload();
    var out = RV.data.list.map(function (r) {
      return { id: r.id, kind: r.kind, at: r.updatedAt || r.createdAt, rec: r, origin: recOrigin(r.scope, r),
        title: r.kind === 'synth' ? synthTitle(r.mode, r.refs.length) : r.kind === 'check' ? (r.targetLabel || '검증 결과') : (r.claim.trim() || r.title.trim() || r.url || '출처'),
        text: r.kind === 'source' ? [r.claim, r.title, r.org, r.url, r.content, r.memo].filter(function (x) { return (x || '').trim(); }).join('\n') : r.answer };
    });
    SV.data.list.forEach(function (v) {
      out.push({ id: v.id, kind: 'version', at: v.createdAt, rec: v, origin: recOrigin('p:' + v.pid + ':final', v), title: VER_REASON[v.reason] + ' · ' + countText(v.text), text: v.text });
    });
    return out.sort(function (a, b) { return b.at - a.at; });
  }
  function renderRecords() {
    var f = $('#recFilter').value, k = $('#recKind').value, q = $('#recSearch').value.trim().toLowerCase();
    var all = recEntries();
    var list = all.filter(function (e) {
      if (f && e.origin.type !== f) return false;
      if (k && e.kind !== k) return false;
      if (q && (e.title + '\n' + e.origin.label + '\n' + e.text).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var cnt = { quick: 0, project: 0, deleted: 0 };
    all.forEach(function (e) { cnt[e.origin.type]++; });
    $('#recCount').textContent = all.length + '개';
    $('#recStats').textContent = all.length ? '빠른 질문 ' + cnt.quick + ' · 프로젝트 ' + cnt.project + ' · 삭제된 프로젝트 ' + cnt.deleted : '';
    var ul = $('#recList'); ul.innerHTML = '';
    list.forEach(function (e) {
      var li = el('li', 'rv-item rec-item' + (e.origin.type === 'deleted' ? ' rec-deleted' : '')); li.dataset.rec = e.id; li.dataset.kind = e.kind;
      li.appendChild(el('span', 'rec-origin', e.origin.label));
      li.appendChild(el('b', 'rv-title', REC_KIND[e.kind] + ' · ' + e.title));
      li.appendChild(el('span', 'rv-meta', formatDate(e.at) + (e.kind === 'source' ? ' · ' + SRC_ST[e.rec.status] : (RV_AI[e.rec.ai] ? ' · ' + RV_AI[e.rec.ai] : ''))));
      li.appendChild(el('span', 'rv-preview', shorten(e.text, 110)));
      var row = el('div', 'row wrap');
      row.appendChild(makeBtn('보기', 'btn sm rec-view', function () { viewText(REC_KIND[e.kind], e.text + (e.rec.memo && e.rec.memo.trim() ? '\n\n(메모) ' + e.rec.memo : ''), REC_KIND[e.kind].replace(/^\S+\s/, '')); }));
      var go = recOpenFn(e);
      if (go) row.appendChild(makeBtn('원래 작업 열기', 'btn sm primary rec-open', go));
      row.appendChild(makeBtn('🗑️ 삭제', 'btn sm danger rec-del', function () {
        var ok = e.kind === 'version' ? removeVersion(e.id) : removeRv(e.id, REC_KIND[e.kind].replace(/^\S+\s/, ''));
        if (ok) { renderRecords(); afterReviewChange(); }
      }));
      li.appendChild(row);
      ul.appendChild(li);
    });
    $('#recEmpty').classList.toggle('hidden', list.length > 0);
    $('#recEmpty').textContent = all.length ? '조건에 맞는 기록이 없어요.' : '아직 보관된 종합·검증·출처 기록이나 대본 이전 버전이 없어요.';
  }
  var RV_PANEL = { synth: 'synth', check: 'check', source: 'sources' };
  function recOpenFn(e) {
    var o = e.origin;
    if (o.type === 'project') return function () { openProject(o.pid, o.step); if (e.kind !== 'version') showRv(RV_PANEL[e.kind]); };
    if (o.type === 'quick' && !state.project && state.rid === o.rid) return function () { showRv(RV_PANEL[e.kind]); };
    if (o.type === 'quick' && o.saved) return function () {
      loadItem(o.saved);
      if (state.rid === o.rid) showRv(RV_PANEL[e.kind]);
    };
    return null;
  }
  function openRecords() { showTab('records', true); }
  $('#recFilter').addEventListener('change', renderRecords);
  $('#recKind').addEventListener('change', renderRecords);
  $('#recSearch').addEventListener('input', renderRecords);
  $('#recordsBack').addEventListener('click', function () { goBackOr('saved'); });
  $('#openRecords').addEventListener('click', openRecords);
  $$('.open-records').forEach(function (b) { b.addEventListener('click', openRecords); });
  function renderRecordsCard() {
    var n = RV.data.list.length + SV.data.list.length;
    $('#recordsInfo').textContent = n ? '종합·검증·출처 ' + RV.data.list.length + '개 · 최종 대본 이전 버전 ' + SV.data.list.length + '개' : '아직 보관된 기록이 없어요.';
  }

  // ---------- 2.1: 제작 안내 (간편 제작 · 정밀 제작) ----------
  //  · 프로젝트 화면 안에서 ‘지금 할 일’을 따라 주제 선정부터 최종 대본 다운로드까지 진행
  //  · 저장은 기존 그대로: 질문·답변 = 프로젝트의 단계 칸, 종합·검증·출처 = ats.review.v1, 최종 대본 = 단계 ⑤ 칸
  //  · 앱은 AI에 직접 접속하지 않음. 질문 복사 → AI 열기 → 사용자가 답변을 붙여넣음
  function projMode(p) { return p && (p.mode === 'simple' || p.mode === 'precise') ? p.mode : ''; }
  function stagesOf(p) { return CHX.flowStages(projMode(p), projChannelInfo(p).ch || null); }
  function stageOf(p) {
    var list = stagesOf(p);
    if (!list.length) return null;
    var st = list.find(function (x) { return x.id === p.stage && x.slot === p.step; }) || (p.stage ? list.find(function (x) { return x.id === p.stage; }) : null);
    // 처음 열 때: 이미 끝난 단계(예: 주제가 정해진 ① 주제 선정)는 건너뛰고 할 일이 남은 첫 단계로
    //  (예전에 작업하던 단계가 있으면 그 단계에서 이어서)
    if (!st && !p.stage) {
      var was = p.step !== 'plan' && p.steps[p.step] && (p.steps[p.step].question.trim() || slotAnswers(p.steps[p.step]) || p.steps[p.step].finalText.trim());
      st = (was && list.find(function (x) { return x.slot === p.step && (x.kind === 'ask' || x.kind === 'final'); })) || list.find(function (x) { return !stageDone(p, x); }) || list[list.length - 1];
    }
    if (!st) st = list.find(function (x) { return x.slot === p.step && x.kind === 'ask'; }) || list.find(function (x) { return x.slot === p.step; }) || list[0];
    return st;
  }
  function projRoleAI(p, role) { var ci = projChannelInfo(p); return CHX.roleAI(ci.ch || null, role, p.roles); }
  function setProj(pid, fn) { return PJ.mutate(function (st) { var x = st.list.find(function (k) { return k.id === pid; }); if (!x) return false; return fn(x); }); }

  // ---- 기존 제작 주제 목록 (중복 방지) ----
  function topicGroups(chId, others) {
    var c = findCh(chId), g = [{ name: c ? c.name : '이 채널', items: topicsOf(chId) }];
    if (others) Object.keys(tpStore.byCh).forEach(function (id) {
      if (id === chId || !topicsOf(id).length) return;
      var ci = channelInfo(id); g.push({ name: (ci && ci.name) || '다른 채널', items: topicsOf(id) });
    });
    return g;
  }
  function topicCount(groups) { return groups.reduce(function (n, g) { return n + g.items.length; }, 0); }
  function withExistingTopics(text, chId, others) {
    var g = topicGroups(chId, others);
    if (!topicCount(g)) return text;
    return text + '\n\n' + CHX.existingTopicsBlock(g).join('\n');
  }

  // ---- 새 프로젝트 만들기 도우미 ----
  function autoProjectName(ch, title) {
    var nm = (ch && ch.name) || '프로젝트';
    return (title ? nm + ' · ' + title : nm + ' 프로젝트 ' + formatDate(Date.now()).slice(5, 10)).slice(0, 80);
  }
  function sameTopicProjects(chId, topicId) {
    if (!topicId) return [];
    return PJ.data.list.filter(function (p) { return p.channel === chId && p.topicId === topicId; }).sort(function (a, b) { return b.updatedAt - a.updatedAt; });
  }
  function askSameTopic(list, create) {
    var box = el('div', 'recent-list');
    list.slice(0, 5).forEach(function (p) {
      box.appendChild(projItemButton(p, function () { closeModal(true); openProject(p.id); }));
    });
    showModal({ title: 'ℹ️ 이 주제로 만든 프로젝트가 이미 있어요', body: [el('p', null, '새로 만들기 전에 기존 프로젝트를 확인하세요. 눌러서 이어서 작업할 수 있어요.'), box],
      actions: [{ id: 'sameNew', label: '그래도 새로 만들기', cls: 'btn', onClick: function () { setTimeout(create, 0); } }, { id: 'sameCancel', label: '취소', cls: 'btn ghost' }] });
  }
  function createProject(ch, t, title, name, mode) {
    var now = Date.now(), id = newProjId();
    var proj = normProject({ id: id, name: name || autoProjectName(ch, title), channel: ch.id, channelName: ch.name, channelEmoji: ch.emoji, topicId: t ? t.id : '', topicTitle: title || '',
      rules: CHX.ruleChips(ch).join('\n'), step: 'plan', mode: CHX.MODES[mode] ? mode : '', stage: '', createdAt: now, updatedAt: now });
    var ok = PJ.mutate(function (st) { st.list.push(proj); });
    if (!ok) { toast('저장하지 못했어요. 저장 공간을 확인하세요.'); return null; }
    toast('📁 ‘' + proj.name + '’ 프로젝트를 만들었어요.');
    setTimeout(function () { openProject(id, 'plan'); }, 0);
    return id;
  }
  // 주제 등록 후 바로 제작 시작 (채널의 기본 제작 모드로 프로젝트를 만들어 엶)
  function startTopicProject(chId, topicId) {
    var ch = findCh(chId), t = findTopic(chId, topicId);
    if (!ch || !t) return;
    var same = sameTopicProjects(chId, topicId);
    function create() { createProject(ch, t, t.title, autoProjectName(ch, t.title), CHX.channelMode(ch)); }
    if (same.length) askSameTopic(same, create); else create();
  }

  // ---- 복사가 막혔을 때: 직접 복사 안내 ----
  function showManualCopy(text, what) {
    var ta = el('textarea', 'text-input manual-copy'); ta.id = 'manualCopyText'; ta.rows = 8; ta.readOnly = true; ta.value = text;
    showModal({ title: '📋 ' + (what || '내용') + '을 직접 복사해 주세요',
      body: [el('p', null, '이 브라우저에서 자동 복사가 막혔어요. 아래 칸을 길게 눌러 ‘전체 선택’ → ‘복사’를 누른 뒤 AI 입력칸에 붙여넣으세요.'), ta,
        el('p', 'hint small', '글자 수: ' + countText(text) + ' · 네이버 앱처럼 앱 안의 브라우저에서 자주 생겨요. 크롬·삼성 인터넷에서는 대부분 자동으로 복사돼요.')],
      actions: [{ id: 'manualSelect', label: '전체 선택', cls: 'btn primary', onClick: function () { try { ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); } catch (e) { /* 무시 */ } return false; } },
        { id: 'manualClose', label: '닫기', cls: 'btn ghost' }] });
  }
  function copyOrManual(text, what) {
    return copyText(text).then(function (ok) { if (ok) toast('📋 ' + what + '을 복사했어요 (' + countText(text) + ')'); else showManualCopy(text, what); return ok; });
  }

  // ---- 인터넷 주소 찾기 → 출처 후보 ----
  var TRACK_RE = /^(utm_[a-z0-9_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|igshid|mc_cid|mc_eid|yclid|_hsenc|_hsmi|ref_src)$/i;
  function cleanUrl(u) {
    u = String(u || '').replace(/[.,;:!?。，、」』'"]+$/, '');
    while (/\)$/.test(u) && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) u = u.slice(0, -1);
    u = u.replace(/[.,;:!?]+$/, '');
    if (!safeUrl(u)) return '';
    try {
      var x = new URL(u), drop = [];
      x.searchParams.forEach(function (v, k) { if (TRACK_RE.test(k)) drop.push(k); });
      if (!drop.length) return u; // 추적용 값이 없으면 원래 주소 그대로 (주소가 바뀌지 않게)
      drop.forEach(function (k) { x.searchParams.delete(k); });
      return x.toString();
    } catch (e) { return u; }
  }
  function urlKey(u) {
    try { var x = new URL(u); return (x.host.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + x.search + x.hash).toLowerCase(); } catch (e) { return u.toLowerCase(); }
  }
  function extractUrls(text) {
    var out = [], seen = {};
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var m, re = /https?:\/\/[^\s<>"'`「」『』\[\]{}가-힣，。]+/g;
      while ((m = re.exec(line))) {
        var u = cleanUrl(m[0]); if (!u) continue;
        var key = urlKey(u); if (seen[key]) continue; seen[key] = true;
        var md = /\[([^\]]{1,120})\]\(\s*$/.exec(line.slice(0, m.index));
        var ctx = line.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/^[\s\-*•\d.)]+/, '').replace(/[:：\-–—\s]+$/, '').trim();
        var host = ''; try { host = new URL(u).host.replace(/^www\./, ''); } catch (e) { /* 무시 */ }
        out.push({ url: u, key: key, title: md ? md[1].trim() : host, claim: ctx.slice(0, 300) });
      }
    });
    return out;
  }
  function projectSourceKeys(pid) {
    var keys = {};
    RV.data.list.forEach(function (r) { if (r.kind === 'source' && r.url && r.scope.indexOf('p:' + pid + ':') === 0) keys[urlKey(r.url)] = true; });
    return keys;
  }
  // texts: 주소를 찾을 글 목록, scope: 출처를 넣을 단계
  function importUrls(texts, scope, meta) {
    var all = [], seen = {};
    texts.forEach(function (t) { extractUrls(t).forEach(function (c) { if (!seen[c.key]) { seen[c.key] = true; all.push(c); } }); });
    if (!all.length) { toast('글 안에서 인터넷 주소(http로 시작)를 찾지 못했어요.'); return; }
    var pid = scope.indexOf('p:') === 0 ? scope.split(':')[1] : '';
    var have = pid ? projectSourceKeys(pid) : {};
    RV.data.list.forEach(function (r) { if (r.kind === 'source' && r.url && r.scope === scope) have[urlKey(r.url)] = true; });
    var box = el('div', 'check-list url-list');
    all.forEach(function (c, i) {
      var l = el('label', 'check-row'); var cb = el('input'); cb.type = 'checkbox'; cb.id = 'urlPick-' + i; cb.value = String(i);
      var dup = !!have[c.key]; cb.checked = !dup; cb.disabled = dup;
      var sp = el('span', 'url-cand');
      sp.appendChild(el('b', null, c.title || c.url));
      sp.appendChild(el('span', 'src-url', c.url));
      if (c.claim) sp.appendChild(el('span', 'rv-meta', '관련 내용: ' + shorten(c.claim, 80)));
      if (dup) sp.appendChild(el('span', 'rv-meta', '이미 출처 목록에 있어요'));
      l.appendChild(cb); l.appendChild(sp); box.appendChild(l);
    });
    showModal({ title: '🔗 찾은 인터넷 주소 ' + all.length + '개', body: [box,
      el('p', 'hint small', '고른 주소를 출처 관리에 ‘미확인’ 상태로 넣어요. 앱은 주소에 접속하거나 내용을 확인하지 않아요. AI가 알려 준 주소는 없는 페이지일 수 있으니 직접 열어 확인한 뒤 상태를 바꾸세요. 같은 주소는 한 번만 넣고, 광고 추적용 값(utm 등)만 지워요.')],
      actions: [{ id: 'urlAdd', label: '고른 주소 출처에 넣기', cls: 'btn primary', onClick: function () {
        var picks = $$('input:checked', box).map(function (cb) { return all[+cb.value]; });
        if (!picks.length) { toast('넣을 주소를 고르세요.'); return false; }
        var now = Date.now(), added = 0;
        var ok = RV.mutate(function (st) {
          picks.forEach(function (c, i) {
            if (st.list.some(function (r) { return r.kind === 'source' && r.scope === scope && r.url && urlKey(r.url) === c.key; })) return;
            st.list.push(Object.assign({ id: newRvId('source') + i, kind: 'source', scope: scope, claim: c.claim, title: c.title, org: '', url: c.url, stype: '', published: '', checkedAt: '', content: '',
              memo: 'AI 답변·종합 결과에서 찾은 주소 (직접 확인 전)', status: 'unchecked', createdAt: now, updatedAt: now }, meta || {}));
            added++;
          });
        });
        if (!ok) { toast('저장하지 못했어요. 기존 출처는 그대로예요.'); return false; }
        toast('📚 출처 ' + added + '개를 ‘미확인’으로 넣었어요. 직접 열어 확인한 뒤 상태를 바꾸세요.');
        afterReviewChange(); renderFlow(true);
      } }, { id: 'urlCancel', label: '취소', cls: 'btn ghost' }] });
  }

  // ---- 최종 대본 도우미 ----
  function finTarget(p, ci) {
    var ch = ci && ci.ch;
    if (!ch) return null;
    var tg = CHX.targetSeconds(ch.length);
    if (!tg && !CHX.isFiction(ch) && (ch.format === 'shorts' || !ch.format)) tg = { min: 50, max: 50, text: '50초' };
    return tg;
  }
  // 최종 대본 칸에 ‘요청 질문’을 붙여넣은 것 같으면 알림 (지우지 않음)
  function finGuard(v) {
    var box = $('#fnGuard'), t = (v || '').trim(), q = ($('#fnPrompt').value || '').trim();
    var marks = ['[최종 대본 구성]', '[작성 형식]', '[참고 자료]', '[마지막 확인]', '[채널 제작 규칙]'].filter(function (m) { return t.indexOf(m) >= 0; }).length;
    var same = q && t && (t === q || (t.length > 80 && q.indexOf(t.slice(0, 80)) === 0));
    var bad = !!t && (same || marks >= 2);
    box.textContent = bad ? '⚠️ 이 칸에 넣은 내용이 ‘A. AI에 보낼 질문’처럼 보여요. AI가 써 준 실제 최종 대본을 붙여넣었는지 확인하세요. (잘못 판단했을 수 있어 내용은 지우지 않았어요)' : '';
    box.classList.toggle('hidden', !bad);
  }
  $('#fnSpeed').addEventListener('change', function () {
    var v = parseFloat(this.value);
    prefs.readCps = v >= 3 && v <= 9 ? v : 0; savePrefs(); finMeta();
  });

  // ---- 진행 상황 ----
  function slotSynths(p, slot) { return rvList('synth', 'p:' + p.id + ':' + slot).filter(function (r) { return (r.answer || '').trim(); }); }
  function projChecks(p) { return rvList('check', 'p:' + p.id + ':script').concat(rvList('check', 'p:' + p.id + ':final')).filter(function (r) { return (r.answer || '').trim(); }); }
  function stageDone(p, st) {
    if (!st) return false;
    if (st.kind === 'ask') return st.slot === 'plan' ? !!projTopic(p).title : slotAnswers(p.steps[st.slot]) > 0;
    if (st.kind === 'synth') return slotSynths(p, st.slot).length > 0;
    if (st.kind === 'check') return projChecks(p).length > 0;
    return !!p.steps.final.finalText.trim() && scriptFmtOk(p); // 포멧을 바꾼 뒤 새 대본이 없으면 아직 안 끝남
  }
  // 진행률 = 실제 제작 단계 (숫자와 단계가 같음)
  function flowProgress(p) {
    return stagesOf(p).map(function (st) { return [st.no + ' ' + st.title, stageDone(p, st)]; });
  }

  // ---- 화면 상태 ----
  var flow = { key: '', classic: {}, more: {}, refs: {}, lastAuto: {}, ck: null, cmp: null, timer: 0, ckTimer: 0, cmpTimer: 0, changeTopic: {} };
  function flowSave() {
    clearTimeout(flow.timer);
    flow.timer = setTimeout(function () { writeDraft(); fillForm(); flowUpdate(); }, 500);
  }
  function flushFlow() {
    clearTimeout(flow.timer); writeDraft();
    if (flow.cmpTimer) { clearTimeout(flow.cmpTimer); flow.cmpTimer = 0; saveCmpNow(); }
    if (flow.ckTimer) { clearTimeout(flow.ckTimer); flow.ckTimer = 0; saveCkNow(); }
  }
  function goStage(p, id, msg) {
    var st = stagesOf(p).find(function (x) { return x.id === id; });
    if (!st) return;
    finSave();
    flushFlow();
    if (!bindProjectStep(p.id, st.slot, true)) return;
    setProj(p.id, function (x) { x.stage = st.id; x.step = st.slot; x.updatedAt = Date.now(); });
    flow.key = ''; flow.ck = null; flow.cmp = null;
    projComposerFor = null;
    if (currentTab !== 'project') { currentProject = p.id; showTab('project', true); } else renderProject();
    try { $('#flowCard').scrollIntoView({ block: 'start' }); } catch (e) { /* 무시 */ }
    if (msg) toast(msg);
    saveUi();
  }
  function stepStage(dir) {
    var p = findProject(state.project || currentProject); if (!p) return;
    var list = stagesOf(p), st = stageOf(p);
    var i = list.indexOf(list.find(function (x) { return x.id === st.id; })) + dir;
    if (i < 0) { toast('첫 단계예요.'); return; }
    if (i >= list.length) { toast('🎉 마지막 단계예요. 최종 대본을 저장하고 복사하거나 TXT로 받으세요.'); return; }
    goStage(p, list[i].id, dir > 0 ? '💾 저장했어요 → ' + list[i].no + ' ' + list[i].title : '‹ ' + list[i].no + ' ' + list[i].title);
  }
  function setMode(p, mode) {
    var had = projMode(p);
    if (had && mode !== had && !confirm('제작 모드를 바꿀까요?\n저장된 질문·답변·비교·검증·최종 대본은 그대로 남아요. 안내 순서만 바뀌어요.')) return;
    flushFlow();
    setProj(p.id, function (x) { x.mode = mode; x.stage = ''; x.updatedAt = Date.now(); });
    flow.key = '';
    renderProject();
    toast(CHX.MODES[mode].icon + ' ' + CHX.MODES[mode].name + '로 진행해요.');
  }
  // 고정 순서: ChatGPT → Claude → Gemini
  var FLOW_AI = ['chatgpt', 'claude', 'gemini'];
  function stageLabel(st) { return st.no + ' ' + st.title; }

  // ---- 그리기 ----
  function renderFlow(force) {
    var p = findProject(currentProject);
    if (!p || currentTab !== 'project') return;
    if (force) flow.key = '';
    var mode = projMode(p);
    var card = $('#flowCard'); paint(card, p.channel);
    $('#flowChooser').classList.toggle('hidden', !!mode);
    $('#flowFree').classList.toggle('hidden', p.mode !== 'free');
    $('#flowChooseText').textContent = p.mode === 'free' ? '' : '이 프로젝트는 기존 방식(단계를 직접 골라 진행)이에요. 화면 안내를 따라 진행하려면 제작 모드를 고르세요. 저장된 내용은 그대로예요.';
    $('#flowChooseText').classList.toggle('hidden', p.mode === 'free');
    $('#flowChooseBtns').classList.toggle('hidden', p.mode === 'free');
    $('#flowBody').classList.toggle('hidden', !mode);
    var showClassic = !mode || !!flow.classic[p.id];
    $('#pjClassic').classList.toggle('hidden', !showClassic);
    $('#flowClassicBtn').textContent = flow.classic[p.id] ? '🔧 기존 단계 화면 닫기' : '🔧 기존 단계 화면';
    if (!mode) { $('#pjFinalHome').appendChild($('#pjFinalBox')); return; }
    var list = stagesOf(p), st = stageOf(p);
    if (syncingTabs && state.project === p.id && state.step !== st.slot) {
      // 다른 탭 변경을 받는 중: 쓰지 않고, 지금 작성 중인 칸과 같은 단계를 보여 줌
      st = list.find(function (x) { return x.slot === state.step && (x.kind === 'ask' || x.kind === 'final'); }) || list.find(function (x) { return x.slot === state.step; }) || st;
    }
    // 화면의 단계와 작성 중인 칸을 항상 맞춤 (다른 단계의 질문·답변이 섞이지 않게)
    if (!syncingTabs && (state.project !== p.id || state.step !== st.slot)) {
      if (!bindProjectStep(p.id, st.slot, true)) return;
      p = findProject(p.id) || p;
    }
    // 지금 단계 기록: 다른 탭이 그사이 단계를 바꿨다면 덮어쓰지 않음 (두 탭이 서로 단계를 되돌리는 문제 방지)
    if (p.stage !== st.id && !syncingTabs) {
      var was = p.stage;
      if (!setProj(p.id, function (x) { if ((x.stage || '') !== (was || '')) return false; x.stage = st.id; })) {
        var before = PJ.data; PJ.reload();
        if (PJ.data !== before && (findProject(p.id) || {}).stage !== was) return renderProject(); // 새 단계로 다시 그림
      }
      p = findProject(p.id) || p;
    }
    var idx = list.findIndex(function (x) { return x.id === st.id; });
    var M = CHX.MODES[mode];
    $('#flowMode').textContent = M.icon + ' ' + M.name;
    $('#flowNow').textContent = '지금 단계: ' + stageLabel(st) + ' (' + (idx + 1) + '/' + list.length + ')';
    $('#flowPrev').disabled = idx <= 0;
    $('#flowNext').textContent = '저장하고 다음 단계 ›';
    $('#flowNext').disabled = false;
    $('#flowNext').classList.toggle('hidden', idx >= list.length - 1); // 마지막 단계에서는 버튼을 숨김
    // 단계 칩
    var nav = $('#flowStages'); nav.innerHTML = '';
    list.forEach(function (x) {
      var done = stageDone(p, x);
      var b = el('button', 'flow-chip' + (x.id === st.id ? ' active' : '') + (done ? ' done' : ''));
      b.type = 'button'; b.dataset.stage = x.id;
      b.setAttribute('aria-current', x.id === st.id ? 'step' : 'false');
      b.title = x.title;
      b.setAttribute('aria-label', x.no + ' ' + x.title + (done ? ' (완료)' : ''));
      b.appendChild(el('span', 'fc-no', done && x.id !== st.id ? '✓' : x.no));
      b.appendChild(el('span', 'fc-title', x.title));
      b.addEventListener('click', function () { if (x.id !== st.id) goStage(p, x.id); });
      nav.appendChild(b);
    });
    // 진행 상황 (숫자 = 단계 수)
    var pr = $('#flowProgress'); pr.innerHTML = '';
    var prog = flowProgress(p);
    prog.forEach(function (it) { pr.appendChild(el('li', it[1] ? 'is-done' : '', (it[1] ? '✅ ' : '⬜ ') + it[0] + (it[1] ? ' 완료' : ''))); });
    pr.appendChild(el('li', 'pg-extra' + (p.txtAt ? ' is-done' : ''), (p.txtAt ? '✅' : '⬜') + ' TXT 다운로드 (선택)'));
    var sdn = scriptDone(p);
    pr.appendChild(el('li', 'pg-extra' + (sdn ? ' is-done' : ''), (sdn ? '✅ 제작 완료 · ' + formatDate(sdn) : '⬜ 제작 완료 (마지막 단계에서 눌러요)')));
    $('#flowProgSum').textContent = prog.filter(function (x) { return x[1]; }).length + '/' + prog.length + ' 단계';
    renderRoles(p);
    // 단계 내용 (같은 단계면 입력 중인 내용을 지우지 않도록 다시 만들지 않고 상태만 고침)
    var key = p.id + '/' + st.id;
    var box = $('#flowStage');
    if (st.kind === 'final') $('#flowFinalSlot').appendChild($('#pjFinalBox'));
    else $('#pjFinalHome').appendChild($('#pjFinalBox'));
    $('#flowFinalSlot').classList.toggle('hidden', st.kind !== 'final');
    $('#flowFinBar').classList.toggle('hidden', st.kind !== 'final');
    if (flow.key !== key) {
      flushFlow();
      flow.key = key; flow.ck = null; flow.cmp = null;
      box.innerHTML = '';
      if (st.kind === 'ask') buildAsk(p, st, box);
      else if (st.kind === 'synth') { box.appendChild(guideBox()); buildCompare(p, st, box); }
      else if (st.kind === 'check') buildCheck(p, st, box);
      else buildFinal(p, st, box);
    }
    flowUpdate();
  }
  function renderRoles(p) {
    var box = $('#flowRoles');
    if (box.dataset.pid === p.id && box.contains(document.activeElement)) return;
    box.dataset.pid = p.id; box.innerHTML = '';
    var ci = projChannelInfo(p);
    CHX.ROLE_IDS.forEach(function (r) {
      var row = el('div', 'role-row');
      var lab = el('label', 'field-label', CHX.ROLE_NAME[r]); lab.htmlFor = 'flRole-' + r;
      var sel = el('select', 'text-input'); sel.id = 'flRole-' + r;
      var chAI = CHX.roleAI(ci.ch || null, r, null);
      var o0 = el('option', null, '채널 설정 따름 (' + AIS[chAI].name + ')'); o0.value = ''; sel.appendChild(o0);
      FLOW_AI.forEach(function (k) { var o = el('option', null, AIS[k].name); o.value = k; sel.appendChild(o); });
      sel.value = p.roles[r] || '';
      sel.addEventListener('change', function () {
        var v = sel.value;
        setProj(p.id, function (x) { if (v) x.roles[r] = v; else delete x.roles[r]; x.updatedAt = Date.now(); });
        renderFlow(true);
      });
      row.appendChild(lab); row.appendChild(sel); box.appendChild(row);
    });
    var same = projRoleAI(p, 'script') === projRoleAI(p, 'check');
    box.appendChild(el('p', 'hint small', same ? '💡 대본 작성 AI와 사실 검증 AI가 같아요. 서로 다른 AI로 검증하면 실수를 찾기 더 좋아요.' : '대본 작성 AI와 사실 검증 AI가 달라요. 추천값일 뿐이니 자유롭게 바꾸세요.'));
  }

  // 공통: 안내 문구
  function guideBox() {
    var g = el('div', 'flow-guide');
    g.appendChild(el('p', 'fg-now'));
    g.appendChild(el('p', 'fg-next'));
    return g;
  }
  function setGuide(now, next) {
    var g = $('#flowStage .flow-guide'); if (!g) return;
    $('.fg-now', g).textContent = '👉 지금 할 일: ' + now;
    $('.fg-next', g).textContent = next ? '다음 할 일: ' + next : '';
  }
  // AI 이름을 누르면 바로 그 AI로 (작업은 먼저 저장)
  //  2.1.3: 이 단계 질문이 있으면 질문을 복사하고 엶 (‘질문 복사하고 열기’ 버튼과 같은 동작). 질문이 없으면 그냥 엶
  function aiNameLink(k, cls, ask) {
    var a = el('a', cls || 'aw-name', AIS[k].name + ' ↗');
    a.href = AIS[k].url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.setAttribute('aria-label', AIS[k].name + (ask ? ' 열기 (질문 복사)' : ' 열기 (새 창)'));
    a.addEventListener('click', function (ev) {
      flushFlow(); saveUi();
      var q = ask ? ask.text() : '';
      if (q && q.trim()) { ev.preventDefault(); if (placeholderOk(q)) openAI(k, q, ask.what); return; }
      // 여는 방식을 ‘앱으로 열기’로 고른 안드로이드: 다른 AI 버튼과 같은 방식으로 앱 열기
      if (prefs.openMode === 'app' && IS_ANDROID && AIS[k].pkg) { ev.preventDefault(); location.href = appIntentUrl(AIS[k], AIS[k].url); }
    });
    return a;
  }
  function aiCardBase(k, role, ask) {
    var card = el('section', 'ai-work'); card.dataset.ai = k;
    var head = el('div', 'aw-head');
    head.appendChild(aiNameLink(k, null, ask));
    if (role) head.appendChild(el('span', 'aw-role', role));
    card.appendChild(head);
    return card;
  }
  function savedLine(text, at) {
    if (!(text || '').trim()) return '아직 답변이 없어요.';
    return '💾 자동 저장됨 · ' + countText(text) + (at ? ' · ' + formatDate(at) : '');
  }
  function pasteSafe(ta, what, after) {
    if (ta.value.trim() && !confirm('이미 저장된 ' + what + '이 있어요.\n새로 붙여넣은 내용으로 바꿀까요?')) return;
    var before = ta.value;
    pasteInto(ta, function () { if (before.trim() && ta.value !== before) toast('기존 ' + what + '을 새 내용으로 바꿨어요.'); if (after) after(); });
  }
  // 질문 복사 + AI 열기 (어떤 단계의 질문인지와 글자 수를 함께 알림)
  function sendTo(k, text, what) {
    flushFlow(); saveUi();
    if (!text || !text.trim()) { toast('보낼 내용이 비어 있어요.'); return; }
    if (!placeholderOk(text)) return;
    openAI(k, text, what);
  }

  // ---- 질문 → 답변 단계 ----
  function prevResult(p, slot) {
    var r = stepResult(p, slot);
    return r ? { text: r.text, from: r.from } : null;
  }
  function askRefs(p, st) {
    var order = { plan: [], research: [], script: ['research'], title: ['script', 'check'] }[st.slot] || [];
    var all = [];
    ['research', 'script'].forEach(function (s2) {
      if (s2 === st.slot) return;
      if (st.slot === 'research' && s2 === 'script') return;
      var r = prevResult(p, s2);
      if (r) all.push({ id: s2, step: s2, label: stepLabel(s2).replace(/^\S+\s/, '') + ' 결과 (' + r.from + ')', text: r.text, def: order.indexOf(s2) >= 0 });
    });
    var ck = projChecks(p)[0];
    if (ck && st.slot !== 'plan' && st.slot !== 'research') all.push({ id: 'check', step: 'script', label: '사실 검증 결과 (' + formatDate(ck.updatedAt) + ')', text: ck.answer, def: st.slot === 'title' });
    return all;
  }
  function askRefPicked(p, st, all) {
    var key = p.id + '/' + st.id;
    if (flow.refs[key]) return flow.refs[key];
    var sl = p.steps[st.slot];
    var saved = sl.refs.filter(function (r) { return r.src === 'flow' || r.src === 'flowck'; });
    var picked = saved.length ? saved.map(function (r) { return r.src === 'flowck' ? 'check' : r.step; }) : all.filter(function (r) { return r.def; }).map(function (r) { return r.id; });
    flow.refs[key] = picked;
    return picked;
  }
  function buildStageQuestion(p, st) {
    var ci = projChannelInfo(p); if (!ci.ch) return { text: '', used: [] };
    var all = askRefs(p, st), picked = askRefPicked(p, st, all);
    var refs = [], seen = {}, used = ['채널 제작 규칙'];
    var tp = projTopic(p).title;
    if (tp) used.push('콘텐츠 주제');
    var groups = st.slot === 'plan' ? topicGroups(p.channel, p.dupOther).map(function (g) { return { name: g.name, items: g.items.filter(function (x) { return x.id !== p.topicId; }) }; }) : [];
    if (st.slot === 'plan' && topicCount(groups)) used.push('기존 제작 목록 ' + topicCount(groups) + '개');
    all.forEach(function (r) {
      if (picked.indexOf(r.id) < 0) return;
      var k = r.text.trim();
      if (!k || seen[k] || k === tp) return; // 같은 자료는 한 번만
      seen[k] = true; refs.push({ label: r.label, text: r.text }); used.push(r.label);
    });
    var text = CHX.buildStagePrompt(ci.ch, { mode: projMode(p), stage: st.id, topic: tp, refs: refs, existing: groups });
    return { text: text, used: used };
  }
  function askMissing(p, st) {
    var w = [];
    if (st.slot !== 'plan' && !projTopic(p).title) w.push('콘텐츠 주제가 없어요. ① 주제 선정에서 주제를 정하면 질문에 들어가요.');
    var hasRs = stagesOf(p).some(function (x) { return x.slot === 'research'; });
    if (st.slot === 'script' && hasRs && !prevResult(p, 'research')) w.push('자료 조사 결과가 없어요. 대본이 사실과 다를 수 있어요.');
    if (st.slot === 'title' && !prevResult(p, 'script')) w.push('대본 결과가 없어요. 대본을 먼저 만들면 더 정확한 제목이 나와요.');
    var all = askRefs(p, st), picked = askRefPicked(p, st, all);
    all.forEach(function (r) { if (r.def && picked.indexOf(r.id) < 0) w.push('‘' + r.label + '’을 빼고 질문해요.'); });
    return w;
  }
  function saveAskRefs(p, st) {
    var picked = flow.refs[p.id + '/' + st.id] || [];
    setProj(p.id, function (x) {
      var sl = x.steps[st.slot];
      sl.refs = sl.refs.filter(function (r) { return r.src !== 'flow' && r.src !== 'flowck'; }).concat(picked.map(function (id) { return id === 'check' ? { step: 'script', src: 'flowck' } : { step: id, src: 'flow' }; }));
    });
  }
  function setStageQuestion(p, st, text) {
    flow.lastAuto[p.id + '/' + st.id] = text;
    state.question = text;
    commitDraft(); fillForm();
    var sig = textSig(text);
    setProj(p.id, function (x) { x.steps[st.slot].qSig = sig; });
    var ta = $('#flQ'); if (ta) ta.value = text;
  }
  // 단계에 들어올 때: 이 단계에 맞는 질문을 준비 (직접 고친 질문은 그대로 둠)
  function ensureStageQuestion(p, st) {
    var key = p.id + '/' + st.id;
    var fresh = buildStageQuestion(p, st).text; if (!fresh) return;
    var sl = p.steps[st.slot], cur = state.question;
    if (cur === fresh) { flow.lastAuto[key] = fresh; if (sl.qSig !== textSig(fresh)) setProj(p.id, function (x) { x.steps[st.slot].qSig = textSig(fresh); }); return; }
    if (!cur.trim() || (sl.qSig && textSig(cur) === sl.qSig)) { setStageQuestion(p, st, fresh); return; }
    // 예전 버전에서 만든 질문 (답변이 없을 때만 새 질문으로 바꾸고, 예전 질문은 복구함에 보관)
    if (!sl.qSig && !slotAnswers(sl)) {
      addRecovery(Object.assign(newDraft(), { question: cur }), 'old-question');
      setStageQuestion(p, st, fresh);
      toast('이 단계에 맞는 질문으로 새로 만들었어요. 예전 질문은 저장함 > 복구함에 있어요.');
    }
  }
  function rebuildQuestion(p, st, ask) {
    var q = buildStageQuestion(p, st);
    if (!q.text) { toast('채널이 삭제되어 질문을 만들 수 없어요.'); return; }
    var key = p.id + '/' + st.id;
    var cur = state.question;
    if (ask && cur.trim() && cur !== flow.lastAuto[key] && cur !== q.text && !confirm('질문을 직접 고친 내용이 있어요.\n이 단계에 맞는 질문으로 새로 만들까요? (받아 둔 답변은 그대로예요)')) return;
    setStageQuestion(p, st, q.text);
    flowUpdate();
  }
  function isCompareStage(st) { return st.kind === 'ask' && !!st.compare; }
  function buildAsk(p, st, box) {
    var key = p.id + '/' + st.id;
    box.appendChild(guideBox());
    if (st.slot === 'plan') box.appendChild(buildTopicPanel(p, st));
    var decided = st.slot === 'plan' && !!projTopic(p).title && !flow.changeTopic[p.id];
    var wrap = el('div', decided ? 'hidden' : ''); wrap.id = 'flAskWrap';
    box.appendChild(wrap);
    // ① 질문 (자동으로 준비됨)
    var qs = el('section', 'flow-sec');
    var qh = el('div', 'card-head'); var ql = el('label', 'field-label', '📨 ' + (st.slot === 'plan' ? '주제 추천 질문' : stageLabel(st) + ' 질문') + ' (자동으로 만들었어요)'); ql.htmlFor = 'flQ'; qh.appendChild(ql);
    var qc = el('span', 'counter'); qc.id = 'flQCount'; qh.appendChild(qc); qs.appendChild(qh);
    var fixed = el('ul', 'flow-fixed'); fixed.id = 'flFixed'; qs.appendChild(fixed);
    var all = askRefs(p, st), picked = askRefPicked(p, st, all);
    if (all.length) {
      var det = el('details', 'flow-opt'); det.id = 'flRefsBox';
      det.appendChild(el('summary', null, '📎 참고 자료 고르기 (기본값으로 충분해요)'));
      var cl = el('div', 'check-list'); cl.id = 'flRefs';
      all.forEach(function (r) {
        var l = el('label', 'check-row'); var cb = el('input'); cb.type = 'checkbox'; cb.id = 'flRef-' + r.id; cb.checked = picked.indexOf(r.id) >= 0;
        cb.addEventListener('change', function () {
          flow.refs[key] = all.filter(function (x) { var c = $('#flRef-' + x.id); return c && c.checked; }).map(function (x) { return x.id; });
          saveAskRefs(p, st);
          var autoOk = !state.question.trim() || state.question === flow.lastAuto[key];
          if (autoOk) rebuildQuestion(findProject(p.id) || p, st, false); else { toast('자료를 바꿨어요. ‘🔄 질문 다시 만들기’를 누르면 반영돼요.'); flowUpdate(); }
        });
        l.appendChild(cb); l.appendChild(el('span', null, r.label + ' · ' + countText(r.text))); cl.appendChild(l);
      });
      det.appendChild(cl); qs.appendChild(det);
    }
    var warn = el('p', 'status-box warn hidden'); warn.id = 'flWarn'; qs.appendChild(warn);
    var qd = el('details', 'flow-qview'); qd.id = 'flQBox';
    qd.appendChild(el('summary', null, '질문 내용 보기·고치기'));
    var qta = el('textarea', 'cp-preview flow-q'); qta.id = 'flQ'; qta.rows = 8; qta.value = state.question;
    qta.addEventListener('input', function () { state.question = qta.value; saveDraft(); $('#flQCount').textContent = countText(qta.value); flowSave(); });
    qd.appendChild(qta);
    var qr = el('div', 'row wrap');
    qr.appendChild(makeBtn('🔄 질문 다시 만들기', 'btn sm', function () { rebuildQuestion(findProject(p.id) || p, st, true); }));
    qr.appendChild(makeBtn('📋 질문만 복사', 'btn sm', function () { if (!state.question.trim()) { toast('질문이 비어 있어요.'); return; } if (!placeholderOk(state.question)) return; copyOrManual(state.question, stageLabel(st) + ' 질문'); }));
    qd.appendChild(qr);
    qs.appendChild(qd);
    var qm = el('p', 'hint small'); qm.id = 'flQMeta'; qs.appendChild(qm);
    wrap.appendChild(qs);
    // ②③④ AI 작업 칸 (비교 단계: ChatGPT → Claude → Gemini 고정 순서)
    var aiBox = el('div', 'flow-ais'); aiBox.id = 'flAIs';
    var main = projRoleAI(p, st.role);
    var order = st.ais === 'all' ? FLOW_AI.slice() : [main].concat(FLOW_AI.filter(function (k) { return k !== main; }));
    order.forEach(function (k, i) {
      var card = aiCardBase(k, st.ais === 'all' ? (i + 1) + '번째 답변' : (k === main ? '‘' + CHX.ROLE_NAME[st.role] + '’ 담당' : '추가 답변 (선택)'),
        { text: function () { return state.question; }, what: stageLabel(st) + ' 질문' });
      card.id = 'flCard-' + k;
      card.appendChild(makeBtn('📋 질문 복사하고 ' + AIS[k].name + ' 열기 ↗', 'btn primary aw-open', function () {
        var q = state.question;
        if (!q.trim()) { toast('질문이 비어 있어요. ‘🔄 질문 다시 만들기’를 누르세요.'); return; }
        sendTo(k, q, stageLabel(st) + ' 질문');
      }));
      var lab = el('label', 'field-label', AIS[k].name + '에서 받은 답변'); lab.htmlFor = 'flA-' + k; card.appendChild(lab);
      var ta = el('textarea', 'aw-answer'); ta.id = 'flA-' + k; ta.rows = 6; ta.placeholder = AIS[k].name + ' 답변을 복사해 여기에 붙여넣으세요. 자동 저장돼요.';
      ta.value = state.answers[k] || '';
      ta.addEventListener('input', function () { state.answers[k] = ta.value; saveDraft(); flowSave(); });
      card.appendChild(ta);
      var r2 = el('div', 'row wrap');
      r2.appendChild(makeBtn('📥 받은 답변 붙여넣기', 'btn', function () { pasteSafe(ta, AIS[k].name + ' 답변', function () { flushFlow(); fillForm(); flowUpdate(); }); }));
      card.appendChild(r2);
      var stl = el('p', 'aw-status'); stl.id = 'flS-' + k; stl.setAttribute('role', 'status'); card.appendChild(stl);
      aiBox.appendChild(card);
    });
    wrap.appendChild(aiBox);
    if (st.ais === 'one') {
      var more = makeBtn('＋ 다른 AI 답변도 받기 (선택)', 'btn ghost block', function () { flow.more[key] = !flow.more[key]; flowUpdate(); });
      more.id = 'flMore'; wrap.appendChild(more);
    }
    // ⑤ 비교·종합란: 핵심 단계에서만, 세 답변 바로 아래
    if (isCompareStage(st)) buildCompare(p, st, wrap);
    // 고쳐 달라고 하기 (대본 단계)
    if (st.slot === 'script') wrap.appendChild(reviseBox(p, st));
    if (!decided) ensureStageQuestion(p, st);
  }

  // ---- ① 주제 선정: 주제 입력칸 하나 · 앱의 제목 비교 · AI 의미 중복 검토 ----
  function buildTopicPanel(p, st) {
    var sec = el('section', 'flow-sec');
    sec.appendChild(el('h3', null, '🎯 콘텐츠 주제'));
    var cur = el('p', 'flow-topic'); cur.id = 'flTopicNow'; sec.appendChild(cur);
    var chg = makeBtn('✏️ 주제 바꾸기', 'btn sm ghost', function () { flow.changeTopic[p.id] = !flow.changeTopic[p.id]; flow.key = ''; renderFlow(); });
    chg.id = 'flTopicChange'; sec.appendChild(chg);
    var pick = el('div', ''); pick.id = 'flTopicPickBox';
    var lab = el('label', 'field-label', '주제 (직접 쓰거나, 칸을 눌러 주제 목록에서 고르세요)'); lab.htmlFor = 'flTopicIn'; pick.appendChild(lab);
    var inp = el('input', 'text-input'); inp.id = 'flTopicIn'; inp.type = 'text'; inp.maxLength = TOPIC_MAX; inp.placeholder = '예) 냉동실 성에 쉽게 없애는 법'; inp.autocomplete = 'off';
    var todo = openTopicsOf(p.channel).filter(function (t) { return t.id !== p.topicId; });
    if (todo.length) {
      var dl = el('datalist'); dl.id = 'flTopicList';
      todo.forEach(function (t) { var o = el('option'); o.value = t.title; dl.appendChild(o); });
      inp.setAttribute('list', 'flTopicList'); pick.appendChild(dl);
    }
    inp.addEventListener('input', function () { saveUiSoon(); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); pickTopic(findProject(p.id) || p, inp.value); } });
    pick.appendChild(inp);
    var row = el('div', 'row wrap');
    row.appendChild(makeBtn('📏 중복 확인하고 이 주제로 정하기', 'btn primary', function () { pickTopic(findProject(p.id) || p, inp.value); }));
    pick.appendChild(row);
    var dup = el('div', 'flow-dup hidden'); dup.id = 'flDup'; pick.appendChild(dup);
    var other = el('label', 'check-row'); var ocb = el('input'); ocb.type = 'checkbox'; ocb.id = 'flDupOther'; ocb.checked = p.dupOther;
    ocb.addEventListener('change', function () { setProj(p.id, function (x) { x.dupOther = ocb.checked; }); var q = state.question; if (!q.trim() || q === flow.lastAuto[p.id + '/' + st.id]) rebuildQuestion(findProject(p.id), st, false); flowUpdate(); });
    other.appendChild(ocb); other.appendChild(el('span', null, '다른 채널의 제작 목록도 중복 검사에 넣기 (기본: 이 채널만)')); pick.appendChild(other);
    var ai = el('details', 'flow-opt');
    ai.appendChild(el('summary', null, '🤖 AI에게 의미상 중복 검토 요청 (선택)'));
    ai.appendChild(el('p', 'hint small', '앱은 제목 글자만 비교해요. 물건·사건·원래 용도·핵심 내용까지 겹치는지는 AI에게 물어보세요. AI 판단도 참고용이에요.'));
    var ar = el('div', 'row wrap');
    FLOW_AI.forEach(function (k) {
      ar.appendChild(makeBtn('복사하고 ' + AIS[k].name + ' ↗', 'btn sm', function () {
        var pp = findProject(p.id) || p;
        var t = inp.value.trim() || projTopic(pp).title;
        if (!t) { toast('검토할 주제를 먼저 적으세요.'); return; }
        sendTo(k, CHX.buildDupCheckPrompt(projChannelInfo(pp).ch, t, topicGroups(pp.channel, pp.dupOther).map(function (g) { return { name: g.name, items: g.items.filter(function (x) { return x.id !== pp.topicId; }) }; })), '중복 검토 질문');
      }));
    });
    ai.appendChild(ar);
    pick.appendChild(ai);
    sec.appendChild(pick);
    return sec;
  }
  function pickTopic(p, title) {
    title = (title || '').replace(/\s+/g, ' ').trim().slice(0, TOPIC_MAX);
    if (!title) { toast('주제를 적거나 목록에서 고르세요.'); showField($('#flTopicIn')); return; }
    // 2.1.3: 비교 직전에 저장된 최신 주제 목록·프로젝트를 다시 읽음 (다른 탭에서 더한 주제 포함)
    flushFlow();
    var frTp = readTopicStore(false); if (frTp) tpStore = frTp;
    PJ.reload(); p = findProject(p.id) || p;
    var same = topicsOf(p.channel).filter(function (t) { return normTitle(t.title) === normTitle(title); });
    // 같은 채널에 같은 주제가 있으면 새로 등록하지 않고 그 주제를 씀 (중복 등록 방지)
    var picked = same.find(function (t) { return t.id === p.topicId; }) || same.find(isOpenTopic) || same[0] || null;
    var groups = topicGroups(p.channel, p.dupOther), rows = [];
    // 저장된 프로젝트에만 있는 주제도 비교 (지금 프로젝트는 빼고)
    var pjOnly = regTopics(p.channel).filter(function (t) { return t.pid && t.pid !== p.id; });
    if (pjOnly.length) groups = groups.concat([{ name: groups[0].name + ' · 저장된 프로젝트', items: pjOnly }]);
    var pjSame = !same.length ? pjOnly.find(function (t) { return normTitle(t.title) === normTitle(title); }) || null : null;
    groups.forEach(function (g) {
      g.items.forEach(function (t) {
        if (t.id === p.topicId) return; // 지금 만드는 주제는 비교하지 않음
        if (picked && t.id === picked.id && isOpenTopic(t)) return;
        var a = normTitle(title), b = normTitle(t.title), sim = a === b ? 1 : similarity(a, b);
        if (sim >= SIMILAR_MIN) rows.push({ t: t, ch: g.name, sim: sim });
      });
    });
    rows.sort(function (x, y) { return y.sim - x.sim; });
    var box = $('#flDup'); box.innerHTML = ''; box.classList.remove('hidden');
    function link() {
      var t = picked;
      if (!t) {
        // 등록 직전에 한 번 더: 그사이 다른 탭이 같은 제목을 넣었으면 새로 등록하지 않고 그 주제를 씀
        var once = addTopicOnce(p.channel, title);
        if (once.exist) { t = once.exist; picked = t; }
        else if (once.added) t = once.added;
        else { toast('주제를 저장하지 못했어요. 지금 주제 목록은 그대로예요.'); return; }
      }
      var pp = findProject(p.id) || p;
      var autoName = pp.name === autoProjectName(projChannelInfo(pp).ch || { name: pp.channelName }, pp.topicTitle) || /프로젝트 \d\d-\d\d$/.test(pp.name) || !pp.topicTitle;
      setProj(p.id, function (x) { x.topicId = t.id; x.topicTitle = t.title; if (autoName) x.name = autoProjectName(projChannelInfo(x).ch || { name: x.channelName }, t.title); x.updatedAt = Date.now(); });
      flow.changeTopic[p.id] = false;
      var msg = '🎯 주제를 ‘' + t.title + '’로 정했어요.' + (picked ? ' (이미 목록에 있는 주제라 새로 등록하지 않았어요)' : ' (주제 목록에 ‘제작 예정’으로 등록)');
      // 주제가 정해졌으니 추천 단계는 건너뛰고 다음 단계로
      var pp2 = findProject(p.id), list = stagesOf(pp2), i = list.findIndex(function (x) { return x.slot === 'plan'; });
      if (list[i + 1]) goStage(pp2, list[i + 1].id, msg + ' → ' + stageLabel(list[i + 1]));
      else { toast(msg); renderProject(); }
    }
    if (pjSame) {
      // 같은 제목의 주제가 다른 저장된 프로젝트에만 있음 → 새로 등록하지 않음 (그 프로젝트를 열거나 다른 주제를 고름)
      box.appendChild(el('p', 'status-box warn', '⚠️ 같은 제목의 주제로 저장된 프로젝트가 있어요: ‘' + pjSame.title + '’. 같은 주제는 다시 등록하지 않아요.'));
      var prow = el('div', 'row wrap');
      var po = makeBtn('저장된 프로젝트 열기', 'btn primary', function () { openProject(pjSame.pid); }); po.id = 'flDupOpen'; prow.appendChild(po);
      prow.appendChild(makeBtn('다시 고르기', 'btn ghost', function () { box.classList.add('hidden'); showField($('#flTopicIn')); }));
      box.appendChild(prow);
      return;
    }
    if (!rows.length) { link(); return; }
    box.appendChild(el('p', 'field-label', '📏 앱의 제목 비교 결과 (글자만 비교 · 뜻은 판단하지 않아요)'));
    var ul = el('ul', 'dup-list');
    rows.slice(0, 8).forEach(function (r) {
      var li = el('li', r.sim === 1 ? 'same' : 'similar');
      li.appendChild(el('span', 'dup-old', '기존: ‘' + r.t.title + '’ · ' + dupLabel(r.t) + (r.ch ? ' · ' + r.ch : '')));
      li.appendChild(el('span', 'dup-new', '새 주제: ‘' + title + '’'));
      li.appendChild(el('span', 'dup-sim', r.sim === 1 ? '같은 제목 (띄어쓰기·문장부호만 다름)' : '비슷한 제목 (글자 유사도 ' + Math.round(r.sim * 100) + '%)'));
      ul.appendChild(li);
    });
    box.appendChild(ul);
    box.appendChild(el('p', 'hint small', (picked ? '같은 채널에 같은 주제가 있어 새로 등록하지 않고 그 주제로 진행해요. ' : '') + '기존 주제는 지우거나 합치지 않아요. 진행할지는 직접 정하세요.'));
    var row = el('div', 'row wrap');
    row.appendChild(makeBtn(picked ? '이 주제로 진행 (새로 등록하지 않음)' : '그래도 이 주제로 진행', 'btn primary', link));
    row.appendChild(makeBtn('다시 고르기', 'btn ghost', function () { box.classList.add('hidden'); showField($('#flTopicIn')); }));
    box.appendChild(row);
  }

  // ---- 비교·종합 (핵심 단계의 세 답변 바로 아래, 또는 정밀 제작의 종합 단계) ----
  //  결과는 프로젝트·단계마다 기록 하나에 자동 저장 (여러 번 눌러도 늘어나지 않음)
  var SLOT_SYNTH_MODE = { plan: 'pick', research: 'diff', script: 'new', title: 'pick' };
  function slotAns(p, slot) {
    if (state.project === p.id && state.step === slot) return state.answers;
    return p.steps[slot].answers;
  }
  function cmpRecord(p, slot) {
    var id = p.steps[slot].cmpId; if (!id) return null;
    return RV.data.list.find(function (r) { return r.id === id && r.kind === 'synth'; }) || null;
  }
  function cmpPrompt(p, st) {
    var pp = findProject(p.id) || p, ci = projChannelInfo(pp), ans = slotAns(pp, st.slot);
    var ks = FLOW_AI.filter(function (k) { return (ans[k] || '').trim(); });
    if (!ks.length || !ci.ch) return { text: '', ks: ks };
    var q = pp.steps[st.slot].question;
    if (state.project === pp.id && state.step === st.slot) q = state.question;
    var text = CHX.buildSynthPrompt(ci.ch, { mode: SLOT_SYNTH_MODE[st.slot], question: q, topic: projTopic(pp).title,
      answers: ks.map(function (k) { return { name: AIS[k].name, text: ans[k] }; }), extra: CHX.stageSynthLines(st.slot).join('\n') });
    return { text: text, ks: ks };
  }
  function buildCompare(p, st, box) {
    var sec = el('section', 'flow-sec flow-cmp'); sec.id = 'flCmp';
    sec.appendChild(el('h3', null, st.kind === 'synth' ? '🧩 ' + st.title : '⚖️ AI 답변 비교 및 종합'));
    var info = el('p', 'hint small'); info.id = 'flCmpInfo'; sec.appendChild(info);
    var cw = el('div', ''); cw.id = 'flCmpWork';
    var al = el('label', 'field-label', '비교·종합을 맡길 AI'); al.htmlFor = 'flCmpAi'; cw.appendChild(al);
    var ai = el('select', 'text-input'); ai.id = 'flCmpAi';
    FLOW_AI.forEach(function (k) { var o = el('option', null, AIS[k].name); o.value = k; ai.appendChild(o); });
    var rec0 = cmpRecord(p, st.slot);
    ai.value = rec0 && AIS[rec0.ai] ? rec0.ai : projRoleAI(p, 'final');
    ai.addEventListener('change', function () { $('#flCmpSend').textContent = '📋 비교 질문 복사하고 ' + AIS[ai.value].name + ' 열기 ↗'; if (cmpRecord(findProject(p.id) || p, st.slot)) queueCmp(); });
    cw.appendChild(ai);
    var send = makeBtn('📋 비교 질문 복사하고 ' + AIS[ai.value].name + ' 열기 ↗', 'btn primary block', function () {
      var t = cmpText(p, st); if (!t) { toast('비교할 답변이 없어요.'); return; }
      sendTo(ai.value, t, '비교 질문');
    });
    send.id = 'flCmpSend'; cw.appendChild(send);
    var pd = el('details', 'flow-qview'); pd.id = 'flCmpPromptBox';
    pd.appendChild(el('summary', null, '비교 질문 내용 보기·고치기'));
    var pt = el('textarea', 'cp-preview'); pt.id = 'flCmpPrompt'; pt.rows = 6;
    pt.addEventListener('input', function () { flow.cmp = flow.cmp || {}; flow.cmp.edited = true; flowUpdate(); });
    pd.appendChild(pt);
    var pr = el('div', 'row wrap');
    pr.appendChild(makeBtn('📋 비교 질문만 복사', 'btn sm', function () { var t = cmpText(p, st); if (t) copyOrManual(t, '비교 질문'); }));
    pr.appendChild(makeBtn('🔄 다시 만들기', 'btn sm', function () { flow.cmp = { edited: false }; pt.value = ''; flowUpdate(); }));
    pd.appendChild(pr);
    cw.appendChild(pd);
    var rl = el('label', 'field-label', '비교·종합 결과 (AI에게 받은 결과를 붙여넣으세요)'); rl.htmlFor = 'flCmpAns'; cw.appendChild(rl);
    var ans = el('textarea', 'aw-answer'); ans.id = 'flCmpAns'; ans.rows = 6; ans.placeholder = '비교·종합 결과를 붙여넣으세요. 자동 저장되고 다음 단계 질문에 들어가요.';
    ans.value = rec0 ? rec0.answer : '';
    ans.addEventListener('input', queueCmp);
    cw.appendChild(ans);
    var r2 = el('div', 'row wrap');
    r2.appendChild(makeBtn('📥 받은 결과 붙여넣기', 'btn', function () { pasteSafe(ans, '비교·종합 결과', function () { queueCmp(); flushFlow(); }); }));
    cw.appendChild(r2);
    var stl = el('p', 'aw-status'); stl.id = 'flCmpStatus'; stl.setAttribute('role', 'status'); cw.appendChild(stl);
    sec.appendChild(cw);
    box.appendChild(sec);
    flow.cmp = { edited: false, p: p.id, st: st, base: rec0 ? rec0.updatedAt : 0 };
  }
  function cmpText(p, st) {
    var pt = $('#flCmpPrompt');
    if (flow.cmp && flow.cmp.edited && pt && pt.value.trim()) return pt.value;
    var t = cmpPrompt(p, st).text;
    if (pt) pt.value = t;
    return t;
  }
  function queueCmp() {
    clearTimeout(flow.cmpTimer);
    flow.cmpTimer = setTimeout(function () { flow.cmpTimer = 0; saveCmpNow(); flowUpdate(); }, 600);
  }
  function saveCmpNow() {
    var ans = $('#flCmpAns'); if (!ans || !flow.cmp || !flow.cmp.st) return;
    var p = findProject(flow.cmp.p); if (!p) return;
    var st = flow.cmp.st, sl = p.steps[st.slot], text = ans.value;
    RV.read(false);
    var cur = cmpRecord(p, st.slot);
    if (cur && cur.answer === text) return;
    if (!cur && !text.trim()) return;
    var c = cmpPrompt(p, st), aiKey = ($('#flCmpAi') || {}).value || projRoleAI(p, 'final');
    var a = slotAns(p, st.slot), now = Date.now();
    var rec = { kind: 'synth', scope: 'p:' + p.id + ':' + st.slot, ai: aiKey, mode: SLOT_SYNTH_MODE[st.slot], refs: c.ks,
      refAnswers: c.ks.reduce(function (o, k) { o[k] = a[k] || ''; return o; }, {}), question: sl.question, prompt: cmpText(p, st), answer: text, memo: '', projectName: p.name, channel: p.channel };
    // 다른 탭에서 같은 기록을 고쳤으면 덮어쓰지 않고 새 기록으로 저장
    var conflict = cur && flow.cmp.base && cur.updatedAt !== flow.cmp.base;
    var id = cur && !conflict ? cur.id : newRvId('synth');
    var ok = RV.mutate(function (s2) {
      var x = s2.list.find(function (k) { return k.id === id; });
      if (x) { Object.keys(rec).forEach(function (k) { x[k] = rec[k]; }); x.updatedAt = now; }
      else s2.list.push(Object.assign({ id: id, createdAt: now, updatedAt: now }, rec));
    });
    if (!ok) { flow.cmpFail = true; return; }
    flow.cmpFail = false;
    flow.cmp.base = now;
    if (sl.cmpId !== id) setProj(p.id, function (x) { x.steps[st.slot].cmpId = id; });
    if (conflict) toast('다른 탭에서 바뀐 비교 결과가 있어 내 결과를 새 기록으로 저장했어요.');
    afterReviewChange();
  }
  function updateCompare(p, st) {
    var info = $('#flCmpInfo'); if (!info) return { n: 0, saved: false };
    var ans = slotAns(p, st.slot), n = FLOW_AI.filter(function (k) { return (ans[k] || '').trim(); }).length;
    var rec = cmpRecord(p, st.slot), simple = projMode(p) === 'simple';
    info.textContent = !n ? (st.kind === 'synth' ? '⚠️ 아직 이 단계의 AI 답변이 없어요. ‘‹ 이전 단계’에서 답변을 받아 주세요.' : '위 AI 답변을 받으면 여기서 비교해요.')
      : n === 1 ? (simple ? 'ℹ️ 답변이 하나뿐이에요. 비교하지 않고 다음 단계로 가도 돼요.' : 'ℹ️ 답변이 하나뿐이에요. 다른 AI 답변을 더 받으면 비교가 정확해져요.')
      : '답변 ' + n + '개를 비교해요. 원래 답변은 바뀌지 않아요.';
    $('#flCmpWork').classList.toggle('hidden', !n && !rec);
    var pt = $('#flCmpPrompt');
    if (pt && document.activeElement !== pt && !(flow.cmp && flow.cmp.edited)) pt.value = cmpPrompt(p, st).text;
    var stl = $('#flCmpStatus'), ta = $('#flCmpAns');
    if (stl) {
      var pending = !!flow.cmpTimer;
      stl.textContent = rec && rec.answer.trim() ? '💾 자동 저장됨 · ' + countText(rec.answer) + ' · ' + formatDate(rec.updatedAt) + ' · 다음 단계 질문에 들어가요' + (pending ? ' · 저장 중…' : '') : (ta && ta.value.trim() ? '저장 중…' : '아직 비교 결과가 없어요.');
      stl.classList.toggle('ok', !!(rec && rec.answer.trim()));
      if (flow.cmpFail) { stl.textContent = '⚠️ 저장하지 못했어요 (저장 공간 부족). 입력한 내용은 화면에 그대로 있어요. 공간을 비운 뒤 다시 고치면 저장돼요.'; stl.classList.remove('ok'); }
    }
    return { n: n, saved: !!(rec && rec.answer.trim()) };
  }

  // ---- 고쳐 달라고 하기 (자동 문구) ----
  function reviseBox(p, st) {
    var det = el('details', 'flow-opt flow-revise'); det.id = 'flRevise';
    det.appendChild(el('summary', null, '✏️ 고쳐 달라고 하기 (문구 자동)'));
    det.appendChild(el('p', 'hint small', '대본을 받은 AI 대화창에 이어서 보내세요. 누르면 요청 문구가 복사되고 AI가 열려요.'));
    var row = el('div', 'row wrap');
    CHX.REVISE.forEach(function (r) {
      var b = makeBtn(r.label, 'btn sm', function () {
        var pp = findProject(p.id) || p, ck = projChecks(pp)[0];
        if (r.id === 'fix' && !ck) { toast('아직 저장된 검토 결과가 없어요.'); return; }
        var text = CHX.buildRevisePrompt(projChannelInfo(pp).ch, r.id, { review: ck ? ck.answer : '' });
        var k = st.kind === 'final' ? projRoleAI(pp, 'final') : projRoleAI(pp, 'script');
        sendTo(k, text, '수정 요청');
      });
      b.dataset.revise = r.id; row.appendChild(b);
    });
    det.appendChild(row);
    return det;
  }

  // ---- 사실 검증 ----
  function flowCheckTargets(p) {
    var out = [], sl = p.steps.script;
    var ans = state.project === p.id && state.step === 'script' ? state.answers : sl.answers;
    out.push({ id: 'final', label: '📜 최종 대본', text: p.steps.final.finalText, at: p.steps.final.updatedAt, kind: 'script' });
    slotSynths(p, 'script').forEach(function (r, i) { out.push({ id: 'syn:' + r.id, label: '🧩 대본 비교·종합 결과' + (i ? ' (' + (i + 1) + '번째 전)' : ' (최근)'), text: r.answer, at: r.updatedAt, kind: 'script', ai: r.ai }); });
    var main = projRoleAI(p, 'script');
    [main].concat(FLOW_AI.filter(function (k) { return k !== main; })).forEach(function (k) { out.push({ id: 'ans:' + k, label: '✍️ ' + AIS[k].name + ' 대본 답변', text: ans[k] || '', at: sl.ansAt[k] || sl.updatedAt, kind: 'script', ai: k }); });
    var rs = slotSynths(p, 'research')[0];
    if (rs) out.push({ id: 'syn:' + rs.id, label: '🧩 자료 조사 비교·종합 결과', text: rs.answer, at: rs.updatedAt, kind: '', ai: rs.ai });
    return out;
  }
  function textSig(t) { var h = 0; t = t || ''; for (var i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return t.length + ':' + h; }
  function ckRecord(p) {
    var id = p.steps.script.ckId; if (!id) return null;
    return RV.data.list.find(function (r) { return r.id === id && r.kind === 'check'; }) || null;
  }
  function buildCheck(p, st, box) {
    box.appendChild(guideBox());
    var sec = el('section', 'flow-sec');
    sec.appendChild(el('h3', null, '🎯 검증할 대본'));
    var tl = el('div', 'check-list flow-targets'); tl.id = 'flCkTargets'; sec.appendChild(tl);
    var ts = flowCheckTargets(p), rec0 = ckRecord(p);
    var def = (rec0 && ts.find(function (t) { return t.text.trim() && rec0.targetText === t.text; })) || ts.find(function (t) { return t.text.trim(); });
    ts.forEach(function (t, i) {
      var l = el('label', 'check-row' + (t.text.trim() ? '' : ' off')); var r = el('input'); r.type = 'radio'; r.name = 'flCkT'; r.value = t.id; r.id = 'flCkT-' + i;
      r.disabled = !t.text.trim(); r.checked = !!def && t.id === def.id;
      r.addEventListener('change', function () { flow.ck = null; flowUpdate(); });
      var sp = el('span', null, t.label + ' · ' + (t.text.trim() ? '본문 ' + countText(t.text) + (t.at ? ' · 저장 ' + formatDate(t.at) : '') : '(비어 있음)'));
      l.appendChild(r); l.appendChild(sp); tl.appendChild(l);
    });
    var tinfo = el('p', 'status-box'); tinfo.id = 'flCkInfo'; sec.appendChild(tinfo);
    var al = el('label', 'field-label', '검증을 맡길 AI'); al.htmlFor = 'flCkAi'; sec.appendChild(al);
    var ai = el('select', 'text-input'); ai.id = 'flCkAi';
    FLOW_AI.forEach(function (k) { var o = el('option', null, AIS[k].name); o.value = k; ai.appendChild(o); });
    ai.value = rec0 && AIS[rec0.ai] ? rec0.ai : projRoleAI(p, 'check');
    ai.addEventListener('change', function () { $('#flCkSend').textContent = '📋 검증 질문 복사하고 ' + AIS[ai.value].name + ' 열기 ↗'; if (ckRecord(findProject(p.id) || p)) queueCk(); flowUpdate(); });
    sec.appendChild(ai);
    var aw = el('p', 'hint small'); aw.id = 'flCkAiWarn'; sec.appendChild(aw);
    var send = makeBtn('📋 검증 질문 복사하고 ' + AIS[ai.value].name + ' 열기 ↗', 'btn primary block', function () { var q = ckReady(p); if (q) sendTo(ai.value, q, '검증 질문'); });
    send.id = 'flCkSend'; sec.appendChild(send);
    var pin = el('p', 'hint small'); pin.id = 'flCkPromptInfo'; sec.appendChild(pin);
    var pb = el('details', 'flow-qview'); pb.id = 'flCkPromptBox';
    pb.appendChild(el('summary', null, '검증 질문 내용 보기·고치기'));
    var pt = el('textarea', 'cp-preview'); pt.id = 'flCkPrompt'; pt.rows = 6; pb.appendChild(pt);
    pt.addEventListener('input', function () { if (flow.ck) flow.ck.edited = true; flowUpdate(); });
    var pr = el('div', 'row wrap');
    pr.appendChild(makeBtn('📋 검증 질문만 복사', 'btn sm', function () { var q = ckReady(p); if (q) copyOrManual(q, '검증 질문'); }));
    pr.appendChild(makeBtn('📋 검증 대상 본문만 복사', 'btn sm', function () { var t = curCkTarget(p); if (!t || !t.text.trim()) { toast('검증 대상 본문이 비어 있어요.'); return; } copyOrManual(t.text, '검증 대상 본문'); }));
    pb.appendChild(pr); sec.appendChild(pb);
    box.appendChild(sec);
    var rs = el('section', 'flow-sec');
    rs.appendChild(el('h3', null, '📥 검증 결과'));
    var rl = el('label', 'field-label', 'AI에게 받은 검증 결과 (자동 저장)'); rl.htmlFor = 'flCkAns'; rs.appendChild(rl);
    var ans = el('textarea', 'aw-answer'); ans.id = 'flCkAns'; ans.rows = 6; ans.placeholder = '검증 결과를 복사해 여기에 붙여넣으세요. 자동 저장돼요.';
    ans.value = rec0 ? rec0.answer : '';
    ans.addEventListener('input', queueCk);
    rs.appendChild(ans);
    var r2 = el('div', 'row wrap');
    r2.appendChild(makeBtn('📥 받은 결과 붙여넣기', 'btn', function () { pasteSafe(ans, '검증 결과', function () { queueCk(); flushFlow(); }); }));
    rs.appendChild(r2);
    var stl = el('p', 'aw-status'); stl.id = 'flCkStatus'; stl.setAttribute('role', 'status'); rs.appendChild(stl);
    var last = el('div', 'flow-last'); last.id = 'flCkLast'; rs.appendChild(last);
    rs.appendChild(reviseBox(p, st));
    box.appendChild(rs);
    flow.ckBase = { p: p.id, at: rec0 ? rec0.updatedAt : 0 };
  }
  function curCkTarget(p) {
    var r = $('#flCkTargets input:checked'); if (!r) return null;
    return flowCheckTargets(p).find(function (t) { return t.id === r.value; }) || null;
  }
  function buildCkPrompt(p) {
    var t = curCkTarget(p);
    if (!t || !t.text.trim()) return '';
    var pp = findProject(p.id) || p;
    var q = CHX.buildCheckPrompt(projChannelInfo(pp).ch, { label: t.label.replace(/^\S+\s/, ''), text: t.text, kind: t.kind });
    flow.ck = { sig: t.id + '|' + textSig(t.text), target: t, edited: false };
    var pt = $('#flCkPrompt'); if (pt) pt.value = q;
    return q;
  }
  // 보내기 전 확인: 대상이 바뀌었으면 새로 만들고, 본문이 빠졌으면 알림. 대상이 비면 질문을 만들지 않음
  function ckReady(p) {
    var t = curCkTarget(p);
    if (!t || !t.text.trim()) { toast('검증 대상 본문이 비어 있어요. 질문을 만들지 않았어요.'); return ''; }
    var q = $('#flCkPrompt').value;
    if (!flow.ck || flow.ck.sig !== t.id + '|' + textSig(t.text) || !q.trim()) q = buildCkPrompt(p);
    if (q.indexOf(t.text.trim()) < 0 && !confirm('질문에 검증 대상 본문이 빠져 있어요.\n(질문을 고치다 지운 것 같아요)\n그래도 보낼까요?')) return '';
    return q;
  }
  function queueCk() {
    clearTimeout(flow.ckTimer);
    flow.ckTimer = setTimeout(function () { flow.ckTimer = 0; saveCkNow(); flowUpdate(); }, 600);
  }
  function saveCkNow() {
    var ans = $('#flCkAns'); if (!ans || !flow.ckBase) return;
    var p = findProject(flow.ckBase.p); if (!p) return;
    var text = ans.value;
    RV.read(false);
    var cur = ckRecord(p);
    if (cur && cur.answer === text) return;
    if (!cur && !text.trim()) return;
    var t = (flow.ck && flow.ck.target) || curCkTarget(p);
    var aiKey = ($('#flCkAi') || {}).value || projRoleAI(p, 'check'), now = Date.now();
    var rec = { kind: 'check', scope: 'p:' + p.id + ':script', ai: aiKey,
      target: !t ? 'other' : t.id === 'final' ? 'final' : /^syn:/.test(t.id) ? 'synth' : t.id.replace(':', '-'), targetLabel: t ? t.label.replace(/^\S+\s/, '') : '', targetText: t ? t.text : '',
      question: '', prompt: ($('#flCkPrompt') || {}).value || '', answer: text, memo: '', projectName: p.name, channel: p.channel };
    var conflict = cur && flow.ckBase.at && cur.updatedAt !== flow.ckBase.at;
    var id = cur && !conflict ? cur.id : newRvId('check');
    var first = !cur || conflict;
    var ok = RV.mutate(function (s2) {
      var x = s2.list.find(function (k) { return k.id === id; });
      if (x) { Object.keys(rec).forEach(function (k) { x[k] = rec[k]; }); x.updatedAt = now; }
      else s2.list.push(Object.assign({ id: id, createdAt: now, updatedAt: now }, rec));
    });
    if (!ok) { flow.ckFail = true; return; }
    flow.ckFail = false;
    flow.ckBase.at = now;
    if (p.steps.script.ckId !== id) setProj(p.id, function (x) { x.steps.script.ckId = id; });
    if (conflict) toast('다른 탭에서 바뀐 검증 결과가 있어 내 결과를 새 기록으로 저장했어요.');
    else if (first) toast('💾 검증 결과를 받아 저장했어요. AI의 참고 의견이며 사실로 확정된 것은 아니에요.');
    afterReviewChange();
  }
  function updateCheck(p) {
    var t = curCkTarget(p), info = $('#flCkInfo');
    if (!info) return {};
    var has = !!(t && t.text.trim());
    info.className = 'status-box' + (has ? '' : ' warn');
    info.textContent = has ? '검증 대상: ' + t.label.replace(/^\S+\s/, '') + ' · 본문 ' + countText(t.text) + (t.at ? ' · 저장 ' + formatDate(t.at) : '') : '⚠️ 검증할 대본이 없어요. 대본 단계에서 답변을 받아 붙여넣은 뒤 다시 오세요. (본문이 없으면 검증 질문을 만들지 않아요)';
    $('#flCkSend').disabled = !has;
    var ai = $('#flCkAi').value, w = [];
    if (t && t.ai && t.ai === ai) w.push('💡 이 내용을 쓴 AI(' + AIS[ai].name + ')로 검증하고 있어요. 다른 AI로 교차 검증하면 실수를 찾기 더 좋아요.');
    else if (ai === projRoleAI(p, 'script')) w.push('💡 대본 작성 AI와 같은 AI예요. 다른 AI로 검증하면 더 좋아요.');
    $('#flCkAiWarn').textContent = w.join(' ');
    // 질문은 대상에 맞춰 자동으로 준비 (직접 고친 질문은 그대로)
    var pt = $('#flCkPrompt'), pin = $('#flCkPromptInfo');
    if (has && (!flow.ck || (!flow.ck.edited && flow.ck.sig !== t.id + '|' + textSig(t.text))) && document.activeElement !== pt) buildCkPrompt(p);
    if (!has && pt && document.activeElement !== pt) { pt.value = ''; flow.ck = null; }
    var q = pt.value;
    if (q && has) {
      var inc = q.indexOf(t.text.trim()) >= 0;
      var stale = !flow.ck || flow.ck.sig !== t.id + '|' + textSig(t.text);
      pin.textContent = stale ? '⚠️ 검증 대상이 바뀌었어요. 보낼 때 질문을 새로 만들어요.' : inc ? '✅ 질문에 검증 대상 본문(' + countText(t.text) + ')이 [검증 대상 시작]~[끝] 표시와 함께 들어 있어요. 질문 전체 ' + countText(q) + '.' : '⚠️ 질문에서 검증 대상 본문이 빠졌어요.';
    } else pin.textContent = '';
    var rec = ckRecord(p), stl = $('#flCkStatus'), ta = $('#flCkAns');
    stl.textContent = rec && rec.answer.trim() ? '💾 자동 저장됨 · ' + countText(rec.answer) + ' · ' + formatDate(rec.updatedAt) + (flow.ckTimer ? ' · 저장 중…' : '') : (ta.value.trim() ? '저장 중…' : '아직 검증 결과가 없어요.');
    stl.classList.toggle('ok', !!(rec && rec.answer.trim()));
    if (flow.ckFail) { stl.textContent = '⚠️ 저장하지 못했어요 (저장 공간 부족). 입력한 내용은 화면에 그대로 있어요. 공간을 비운 뒤 다시 고치면 저장돼요.'; stl.classList.remove('ok'); }
    var last = $('#flCkLast'); last.innerHTML = '';
    if (rec && rec.answer.trim()) {
      last.appendChild(el('p', 'status-box ok', '📥 검증 결과를 받아 저장했어요 (' + RV_AI[rec.ai] + ', 대상: ' + (rec.targetLabel || '') + '). AI의 참고 의견이며 사실이 확인된 것은 아니에요. 공식 자료로 직접 확인하고, 직접 확인한 출처만 ‘출처 확인 완료’로 바꾸세요.'));
      var row = el('div', 'row wrap');
      if (extractUrls(rec.answer).length) row.appendChild(makeBtn('🔗 결과 속 주소를 출처로', 'btn sm', function () { importUrls([rec.answer], rec.scope, { projectName: p.name, channel: p.channel }); }));
      row.appendChild(makeBtn('📚 출처 관리', 'btn sm', function () { flushFlow(); showTab('compare', true); showRv('sources'); }));
      last.appendChild(row);
    }
    return { has: has, built: !!q, saved: !!(rec && rec.answer.trim()) };
  }

  // ---- 최종 단계 ----
  function buildFinal(p, st, box) {
    box.appendChild(guideBox());
    var fin = $('#pjFinalBox');
    // 🅰️ 요청 질문은 자동으로 준비 (최종 대본이 있으면 접어 둠)
    if (!$('#fnPrompt').value.trim() && !p.steps.final.finalText.trim()) { try { $('#fnBuild').click(); } catch (e) { /* 무시 */ } }
    // 질문을 만든 뒤 비교·검증 결과 등 자료가 바뀌었으면: 직접 고치지 않은 질문은 새로 만들고, 고친 질문은 알려 줌
    else if ($('#fnPrompt').value.trim() && fnBuiltSig && fnBuiltSig !== fnSourcesSig(p)) {
      if (!fnEdited) { try { $('#fnBuild').click(); } catch (e) { /* 무시 */ } }
      else { $('#fnWarn').textContent = '⚠️ 질문을 만든 뒤 이전 단계의 결과(비교·검증 등)가 바뀌었어요. 직접 고친 질문이라 그대로 두었어요. 새 자료로 만들려면 ‘🎬 최종 대본 요청 질문 만들기’를 누르세요.'; $('#fnWarn').classList.remove('hidden'); }
    }
    fin.classList.toggle('fin-has-script', !!p.steps.final.finalText.trim());
  }
  // ✅ 제작 완료 (사용자가 누를 때만): 최종 대본이 저장돼 있고 지금 포멧으로 만든 대본이어야 함 → 채널 주제도 제작 완료
  function markScriptDone() {
    var p = findProject(currentProject); if (!p) return;
    if (!finSave()) { toast('최종 대본을 저장하지 못해 완료 처리를 멈췄어요. 화면의 대본은 그대로예요.'); return; }
    p = findProject(p.id) || p;
    if (!p.steps.final.finalText.trim()) { toast('최종 대본이 아직 저장되지 않았어요. 🅱️ 칸에 대본을 붙여넣은 뒤 눌러 주세요.'); showField($('#pjFinal')); return; }
    if (!scriptFmtOk(p)) { toast('포멧을 바꾼 뒤 새 포멧 대본이 아직 저장되지 않았어요. 새 대본을 붙여넣거나 포멧을 되돌린 뒤 눌러 주세요. (지금 대본은 그대로 있어요)'); return; }
    if (scriptDone(p)) {
      if (!confirm('제작 완료를 취소할까요?\n주제는 ‘제작 중’으로 돌아가요. (최종 대본은 그대로예요)')) return;
      setProj(p.id, function (x) { x.scriptDoneAt = 0; x.updatedAt = Date.now(); });
      reopenTopicByUser(p.channel, p.topicId);
      toast('제작 완료를 취소했어요.'); renderProject(); return;
    }
    if (!setProj(p.id, function (x) { x.scriptDoneAt = Date.now(); x.updatedAt = Date.now(); })) { toast('저장하지 못했어요.'); return; }
    var tok = completeTopicByUser(p.channel, p.topicId);
    toast(p.topicId && tok ? '✅ 제작 완료! 채널의 주제도 제작 완료로 바꿨어요.' : (p.topicId ? '✅ 제작 완료로 표시했어요. (주제 목록은 저장하지 못했어요)' : '✅ 제작 완료로 표시했어요.'));
    renderProject();
  }
  function nextTopicProject() {
    var p = findProject(currentProject); if (!p) return;
    finSave(); flushFlow();
    var ch = findCh(p.channel);
    if (!ch) { toast('채널을 찾을 수 없어요.'); return; }
    var next = openTopicsOf(p.channel).find(function (t) { return t.id !== p.topicId && !sameTopicProjects(p.channel, t.id).length; });
    if (!next) { toast('제작할 다음 주제가 없어요. 채널 화면에서 새 주제를 등록하세요.'); location.hash = '#channel/' + p.channel; return; }
    startTopicProject(p.channel, next.id);
  }
  function viewFinalWide() {
    var p = findProject(currentProject); if (!p) return;
    finSave();
    showFinal(findProject(p.id) || p);
  }

  // ---- 상태 고치기 (입력 중인 칸은 건드리지 않음) ----
  function flowUpdate() {
    var p = findProject(currentProject);
    if (!p || !projMode(p) || currentTab !== 'project') return;
    var st = stageOf(p), key = p.id + '/' + st.id;
    if (flow.key !== key) return;
    var list = stagesOf(p), idx = list.findIndex(function (x) { return x.id === st.id; }), nx = list[idx + 1];
    var nextTxt = nx ? '‘저장하고 다음 단계 ›’를 눌러 ' + stageLabel(nx) + '(으)로 가세요.' : '';
    if (st.kind === 'ask') {
      var tp = projTopic(p).title;
      var tn = $('#flTopicNow');
      var decided = st.slot === 'plan' && !!tp && !flow.changeTopic[p.id];
      if (tn) {
        tn.textContent = tp ? '🎯 지금 주제: ' + tp + (projTopic(p).topic ? ' (' + ST_LABEL[projTopic(p).topic.status] + ')' : '') : '아직 주제를 정하지 않았어요.';
        $('#flTopicChange').classList.toggle('hidden', !tp);
        $('#flTopicChange').textContent = flow.changeTopic[p.id] ? '주제 바꾸지 않기' : '✏️ 주제 바꾸기';
        $('#flTopicPickBox').classList.toggle('hidden', decided);
      }
      if (decided) { setGuide('주제가 정해져 있어요. 추천 단계는 건너뛰어도 돼요.', nextTxt); return; }
      var qta = $('#flQ');
      if (qta && document.activeElement !== qta && qta.value !== state.question) qta.value = state.question;
      $('#flQCount').textContent = countText(state.question);
      var b = buildStageQuestion(p, st);
      $('#flQMeta').textContent = '질문 ' + countText(state.question) + ' · 포함된 자료: ' + b.used.join(', ') + (state.question !== b.text && state.question.trim() ? ' (직접 고친 질문)' : '');
      var fx = $('#flFixed'); fx.innerHTML = '';
      fx.appendChild(el('li', null, '✅ 채널 제작 규칙 (고정 문구 포함)'));
      fx.appendChild(el('li', tp ? '' : 'miss', tp ? '✅ 콘텐츠 주제: ' + tp : (st.slot === 'plan' ? 'ℹ️ 콘텐츠 주제: 이 단계에서 정해요' : '⚠️ 콘텐츠 주제 없음')));
      if (st.slot === 'plan') { var g = topicGroups(p.channel, p.dupOther).map(function (x) { return { name: x.name, items: x.items.filter(function (y) { return y.id !== p.topicId; }) }; }), n = topicCount(g); fx.appendChild(el('li', null, n ? '✅ 기존 제작 목록 ' + n + '개 (제작 완료·제작 중·제작 예정) + 중복 제외 지시' : 'ℹ️ 기존 제작 목록 없음 (중복 제외 지시는 들어가요)')); }
      b.used.slice(tp ? 2 : 1).filter(function (u) { return !/^기존 제작 목록/.test(u); }).forEach(function (u) { fx.appendChild(el('li', null, '📎 참고 자료: ' + u)); });
      var miss = askMissing(p, st), w = $('#flWarn');
      w.textContent = miss.length ? '⚠️ ' + miss.join(' ') : ''; w.classList.toggle('hidden', !miss.length);
      var main = projRoleAI(p, st.role), showAll = st.ais === 'all' || !!flow.more[key];
      var firstEmpty = null, answered = 0, order = st.ais === 'all' ? FLOW_AI : [main].concat(FLOW_AI.filter(function (k) { return k !== main; }));
      order.forEach(function (k) {
        var card = $('#flCard-' + k); if (!card) return;
        var has = !!(state.answers[k] || '').trim();
        var vis = showAll || k === main || has;
        card.classList.toggle('hidden', !vis);
        if (vis) { if (has) answered++; else if (!firstEmpty) firstEmpty = k; }
        var ta = $('#flA-' + k);
        if (ta && document.activeElement !== ta && ta.value !== (state.answers[k] || '')) ta.value = state.answers[k] || '';
        var slNow = (findProject(p.id) || p).steps[st.slot];
        var stl = $('#flS-' + k);
        stl.textContent = savedLine(state.answers[k], has ? slNow.ansAt[k] || slNow.updatedAt : 0) + (has && slNow.answers[k] !== state.answers[k] ? ' · 저장 중…' : '');
        stl.classList.toggle('ok', has);
      });
      var more = $('#flMore'); if (more) more.textContent = flow.more[key] ? '－ 다른 AI 칸 접기' : '＋ 다른 AI 답변도 받기 (선택)';
      var cmp = isCompareStage(st) ? updateCompare(p, st) : null;
      if (st.slot === 'plan' && !tp) setGuide(answered ? '추천받은 주제 중 하나를 위 ‘주제’ 칸에 적고 ‘중복 확인하고 이 주제로 정하기’를 누르세요.' : '‘질문 복사하고 ' + AIS[firstEmpty || main].name + ' 열기’를 눌러 주제를 추천받고, 받은 답변을 아래 칸에 붙여넣으세요. (정해 둔 주제가 있으면 위 칸에 바로 적으세요)', answered ? '주제를 정하면 다음 단계로 자동으로 넘어가요.' : '답변을 붙여넣으면 자동 저장돼요.');
      else if (firstEmpty && !answered) setGuide('‘질문 복사하고 ' + AIS[firstEmpty].name + ' 열기’를 누르세요. ' + AIS[firstEmpty].name + '에 붙여넣어 보낸 뒤, 받은 답변을 복사해 아래 ' + AIS[firstEmpty].name + ' 칸에 붙여넣으세요.', '답변은 자동 저장돼요. ' + (st.ais === 'all' ? '다른 AI도 같은 방법으로 받아 주세요.' : nextTxt));
      else if (firstEmpty && st.ais === 'all') setGuide(AIS[firstEmpty].name + ' 답변도 받아 붙여넣으세요. (받지 않아도 다음 단계로 갈 수 있어요)', cmp ? '답변을 다 받으면 아래 ‘⚖️ AI 답변 비교 및 종합’에서 비교 질문을 보내세요.' : nextTxt);
      else if (cmp && cmp.n > 1 && !cmp.saved) setGuide('아래 ‘비교 질문 복사하고 열기’를 눌러 비교·종합을 부탁하고, 받은 결과를 ‘비교·종합 결과’ 칸에 붙여넣으세요.', '결과는 자동 저장되고 다음 단계 질문에 들어가요. 그다음 ' + nextTxt);
      else setGuide('답변이 저장됐어요.' + (cmp && cmp.saved ? ' 비교·종합 결과도 저장됐어요.' : ''), nextTxt || '‘저장하고 다음 단계 ›’를 누르세요.');
    } else if (st.kind === 'synth') {
      var r = updateCompare(p, st);
      if (!r.n) setGuide('이 단계에서 비교할 답변이 없어요. ‘‹ 이전 단계’로 가서 AI 답변을 받아 주세요.', '');
      else if (!r.saved) setGuide('‘비교 질문 복사하고 열기’를 눌러 비교·종합을 부탁한 뒤, 받은 결과를 아래 칸에 붙여넣으세요.' + (r.n === 1 ? ' (답변이 하나라 건너뛰어도 돼요)' : ''), '결과는 자동 저장돼요. 그다음 ' + nextTxt);
      else setGuide('비교·종합 결과가 저장됐어요.', nextTxt);
    } else if (st.kind === 'check') {
      var c = updateCheck(p);
      if (!c.has) setGuide('검증할 대본이 없어요. ‘‹ 이전 단계’에서 대본 답변을 받아 주세요.', '');
      else if (!c.saved) setGuide('‘검증 질문 복사하고 열기’를 누르고, 받은 검증 결과를 아래 칸에 붙여넣으세요.', '결과는 자동 저장돼요. 그다음 ' + nextTxt);
      else setGuide('검증 결과가 저장됐어요. 고칠 점이 있으면 ‘✏️ 고쳐 달라고 하기 → 검토 결과 반영’을 쓰세요.', nextTxt);
    } else {
      var fin = (findProject(p.id) || p);
      var hasFin = !!fin.steps.final.finalText.trim();
      var fdn = scriptDone(fin), fok = scriptFmtOk(fin);
      $('#pjFinalBox').classList.toggle('fin-has-script', hasFin);
      $('#fbDone').textContent = fdn ? '✅ 제작 완료됨 · 취소' : '✅ 제작 완료';
      $('#fbDone').classList.toggle('success', !fdn);
      $('#fbDoneNote').textContent = fdn ? '제작 완료 · ' + formatDate(fdn) : !hasFin ? '최종 대본을 저장하면 누를 수 있어요.' : !fok ? '🎞️ 포멧이 바뀌었어요. 새 포멧 대본을 저장하면 누를 수 있어요.' : '';
      $('#fbDoneNote').classList.toggle('hidden', !$('#fbDoneNote').textContent);
      if (hasFin && !fok) setGuide('포멧이 바뀌었어요. 🅰️ 새 포멧 질문을 AI에 보내고, 받은 새 대본을 🅱️ 칸에 붙여넣으세요.', '지금 대본은 그대로 있어요.');
      else if (!hasFin) setGuide('🅰️ 질문을 복사해 AI에 보내고, 받은 대본을 🅱️ 칸에 붙여넣으세요.', '자동 저장돼요.');
      else if (!fdn) setGuide('최종 대본이 저장됐어요. ‘📋 전체 복사’나 ‘⬇️ TXT’로 가져간 뒤 ‘✅ 제작 완료’를 누르세요.', '');
      else setGuide('제작을 마쳤어요.' + (fin.txtAt ? ' (TXT 받음 ' + formatDate(fin.txtAt) + ')' : ''), '다음 주제는 ‘▶ 다음 주제 제작하기’를 누르세요.');
    }
  }

  // ---- 버튼 ----
  $('#flowPrev').addEventListener('click', function () { stepStage(-1); });
  $('#flowNext').addEventListener('click', function () { stepStage(1); });
  $('#flowTop').addEventListener('click', function () { try { $('#pjHero').scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (e) { /* 무시 */ } });
  $('#flowClassicBtn').addEventListener('click', function () { var p = findProject(currentProject); if (!p) return; flow.classic[p.id] = !flow.classic[p.id]; renderFlow(); });
  $('#flowModeBtn').addEventListener('click', function () {
    var p = findProject(currentProject); if (!p) return;
    showModal({ title: '제작 모드 바꾸기', body: [el('p', null, '저장된 질문·답변·종합·검증·최종 대본은 그대로예요. 안내 순서만 바뀌어요.')],
      actions: Object.keys(CHX.MODES).map(function (k) { var m = CHX.MODES[k]; return { id: 'modeTo-' + k, label: m.icon + ' ' + m.name, cls: 'btn' + (p.mode === k ? ' primary' : ''), onClick: function () { setTimeout(function () { setMode(findProject(p.id), k); }, 0); } }; })
        .concat([{ id: 'modeCancel', label: '취소', cls: 'btn ghost' }]) });
  });
  $$('[data-flow-mode]').forEach(function (b) { b.addEventListener('click', function () { var p = findProject(currentProject); if (p) setMode(p, b.dataset.flowMode); }); });
  // 마지막 화면 버튼
  $('#fbView').addEventListener('click', viewFinalWide);
  $('#fbCopy').addEventListener('click', function () { $('#pjFinalCopy').click(); });
  $('#fbTxt').addEventListener('click', function () { $('#pjFinalTxt').click(); });
  $('#fbEdit').addEventListener('click', function () { var ta = $('#pjFinal'); try { ta.scrollIntoView({ block: 'center' }); ta.focus(); } catch (e) { /* 무시 */ } });
  $('#fbDone').addEventListener('click', markScriptDone);
  $('#fbNext').addEventListener('click', nextTopicProject);
  $('#fbChannel').addEventListener('click', function () { var p = findProject(currentProject); if (!p) return; finSave(); flushFlow(); location.hash = '#channel/' + p.channel; });
  $('#fnAToggle').addEventListener('click', function () { $('#pjFinalBox').classList.toggle('fin-open-a'); });
  // 질문·비교 탭의 단계 이동 막대
  function renderFlowMini() {
    var p = state.project ? findProject(state.project) : null;
    var on = !!(p && projMode(p));
    $$('.flow-mini').forEach(function (m) {
      m.classList.toggle('hidden', !on);
      if (!on) return;
      var st = stageOf(p);
      if (st && st.slot !== state.step) st = stagesOf(p).find(function (x) { return x.slot === state.step; }) || st;
      $('.fm-now', m).textContent = st ? '지금 단계: ' + st.no + ' ' + st.title : '';
    });
  }
  $$('.flow-mini [data-fm]').forEach(function (b) {
    b.addEventListener('click', function () {
      var p = state.project ? findProject(state.project) : null; if (!p) return;
      currentProject = p.id;
      if (b.dataset.fm === 'home') { goProjBar(); return; }
      stepStage(b.dataset.fm === 'next' ? 1 : -1);
    });
  });
  // 채널 화면: 주제 등록 후 바로 제작 / 프로젝트 만들기
  function addAndThen(next) {
    var ch = currentChannel, input = $('#topicInput');
    var title = input.value.replace(/\s+/g, ' ').trim().slice(0, TOPIC_MAX);
    if (!title) { toast('주제를 입력하세요.'); showField(input); return; }
    function open(t) { input.value = ''; if (t.pid) { openProject(t.pid); return; } if (next === 'start') startProduction(ch, t.id, true); else newProject(ch, t.id); }
    function go() {
      var add = addTopics(ch, [title], 'todo');
      if (!add) { toast('저장하지 못했어요. 지금 목록은 그대로예요.'); return; }
      open(add[0]);
    }
    var d = dupCheck(title, regTopics(ch));
    if (!d.same.length && !d.similar.length) { go(); return; }
    if (d.same.length) {
      // 같은 주제는 다시 등록하지 않고 기존 주제로 진행 (중복 등록 방지)
      var t0 = d.same[0];
      showModal({ title: '⚠️ 같은 주제가 이미 있어요', body: [el('p', null, '‘' + title + '’'), infoList(dupLines(d)), el('p', 'hint small', t0.pid ? '같은 주제는 다시 등록하지 않아요. 저장된 프로젝트에서 이어서 해요.' : '같은 주제는 다시 등록하지 않아요. 기존 주제로 ' + (next === 'start' ? '제작을 시작하거나 이어서 해요.' : '프로젝트를 만들어요.'))],
        actions: [{ id: 'dupUseOld', label: t0.pid ? '저장된 프로젝트 열기' : '기존 주제로 진행', cls: 'btn primary', onClick: function () { setTimeout(function () { open(t0); }, 0); } }, { id: 'dupCancel2', label: '취소', cls: 'btn ghost' }] });
      return;
    }
    showModal({ title: 'ℹ️ 비슷한 주제가 있어요', body: [el('p', null, '‘' + title + '’'), infoList(dupLines(d)), el('p', 'hint small', '앱은 제목 글자만 비교해요. 뜻이 같은지는 직접 판단해 주세요. 기존 주제는 지우거나 합치지 않아요.')],
      actions: [{ id: 'dupAddGo', label: '그래도 등록', cls: 'btn primary', onClick: function () { setTimeout(go, 0); } }, { id: 'dupCancel2', label: '등록 안 함', cls: 'btn ghost' }] });
  }
  $('#topicAddStart').addEventListener('click', function () { addAndThen('start'); });
  $('#topicAddProject').addEventListener('click', function () { addAndThen('project'); });

  // ---- 마지막 화면 기억 (바탕화면 아이콘으로 다시 열면 그 화면·스크롤 위치로) ----
  //  화면 위치만 기억하는 별도 키 · 작업 내용은 원래 저장 키에 그대로 저장됨
  var KEY_UI = 'ats.ui.v1', UI_KEEP = 30 * 24 * 3600 * 1000, uiTimer = 0, uiReady = false;
  function saveUi() {
    clearTimeout(uiTimer); uiTimer = 0;
    try {
      var ui = { hash: location.hash || '', y: Math.max(0, Math.round(window.scrollY || window.pageYOffset || 0)), at: Date.now() };
      var ti = $('#flTopicIn');
      if (ti && currentTab === 'project' && ti.value.trim()) ui.topicIn = { p: currentProject, v: ti.value.slice(0, TOPIC_MAX) };
      localStorage.setItem(KEY_UI, JSON.stringify(ui));
    } catch (e) { /* 저장 공간이 없으면 화면 위치만 기억하지 못함 */ }
  }
  function saveUiSoon() { clearTimeout(uiTimer); uiTimer = setTimeout(saveUi, 400); }
  function readUi() {
    var u = loadJSON(KEY_UI, null);
    return u && typeof u === 'object' && typeof u.hash === 'string' && Date.now() - (+u.at || 0) < UI_KEEP ? u : null;
  }
  function restoreUiScroll(u) {
    if (!u || u.hash !== location.hash) return;
    if (u.topicIn && u.topicIn.p === currentProject) { var ti = $('#flTopicIn'); if (ti && !ti.value) ti.value = String(u.topicIn.v || '').slice(0, TOPIC_MAX); }
    var y = +u.y || 0; if (!y) return;
    setTimeout(function () { try { window.scrollTo(0, y); } catch (e) { /* 무시 */ } }, 60);
  }
  // 주소 없이 열렸을 때(바탕화면 아이콘·바로가기) 마지막 채널·프로젝트 화면으로
  function startRoute() {
    var u = readUi();
    if (!location.hash && u && /^#(project|channel)\/[a-z0-9-]+$/.test(u.hash)) {
      var m = /^#(project|channel)\/([a-z0-9-]+)$/.exec(u.hash);
      if ((m[1] === 'project' && findProject(m[2])) || (m[1] === 'channel' && findCh(m[2]))) {
        try { history.replaceState({ d: 0 }, '', u.hash); } catch (e) { /* 무시 */ }
      }
    }
    return u;
  }

  // ‘지금 단계’ 줄이 상단 바 아래에 붙도록 상단 바 높이를 CSS에 알려 줌
  function syncTopH() { var t = $('.topbar'); if (t) document.documentElement.style.setProperty('--top-h', t.offsetHeight + 'px'); }
  syncTopH(); window.addEventListener('resize', syncTopH);
  // 키보드가 열려 화면이 줄어들면 입력 중인 칸이 가려지지 않게 보이는 곳으로
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', function () {
      var f = document.activeElement;
      if (!f || !/^(TEXTAREA|INPUT|SELECT)$/.test(f.tagName)) return;
      var r = f.getBoundingClientRect(), vh = window.visualViewport.height;
      if (r.bottom > vh - 8 || r.top < 0) { try { f.scrollIntoView({ block: 'center' }); } catch (e) { /* 무시 */ } }
    });
  }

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

  // 다른 탭의 변경을 받아 화면을 다시 그리는 동안에는 프로젝트에 쓰지 않음.
  //  (브라우저가 탭 사이 저장 내용을 조금 늦게 전달할 수 있어, 그 사이 예전 값으로 되돌려 쓰는 것을 막음)
  var syncingTabs = false;
  window.addEventListener('storage', function (e) {
    syncingTabs = true;
    try { onStorage(e); } finally { syncingTabs = false; }
  });
  function onStorage(e) {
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
    if (e.key === KEY_PROJECTS || e.key === null) { PJ.reload(); afterProjectChange(); }
    if (e.key === KEY_PROMPTS || e.key === null) { PR.reload(); afterPromptChange(); }
    if (e.key === KEY_SCRIPTS || e.key === null) { SV.reload(); if (currentTab === 'project') renderVersions(); if (currentTab === 'records') renderRecords(); if (currentTab === 'saved') renderRecordsCard(); }
    if (e.key === KEY_REVIEW || e.key === null) { RV.reload(); if (currentTab === 'records') renderRecords(); if (currentTab === 'saved') renderRecordsCard(); if (currentTab === 'compare' && rvPanel !== 'compare') { if (rvPanel === 'synth') renderSynth(); if (rvPanel === 'check') renderCheck(); if (rvPanel === 'sources') renderSources(); } if (currentTab === 'project') renderProject(); }
    if ((e.key === KEY_RECO || e.key === null) && currentTab === 'channel') renderReco();
    if (e.key === KEY_TOPICS || e.key === null) {
      // 다른 탭에서 주제를 추가·수정·완료함 → 이 탭 화면에도 반영
      tpStore = readTopicStore(false) || tpStore;
      afterTopicChange();
    }
    if (e.key === KEY_PREFS) {
      prefs = normalizePrefs(loadJSON(KEY_PREFS, null));
      applyTheme();
      prefillEl.checked = !!prefs.prefill;
      $$('.ai-select input').forEach(function (cb) { cb.checked = isEnabled(cb.value); });
      applyEnabled();
    }
  }

  // 앱 전환(AI 앱 갔다가 돌아오기) 직전: 이 탭에서 고친 내용만 즉시 저장
  // 다시 보일 때: 그사이 다른 탭이 저장한 내용이 있는지 확인
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { flushFlow(); finSave(); flushReco(); saveUi(); }
    else syncDraftFromStorage();
  });
  window.addEventListener('pagehide', function () { flushFlow(); finSave(); flushReco(); saveUi(); });
  window.addEventListener('blur', function () { flushFlow(); saveUi(); });
  window.addEventListener('scroll', function () { if (uiReady) saveUiSoon(); }, { passive: true });

  // ---------- 복구함 화면 (저장함 탭) ----------
  var RECOVER_REASON = {
    'other-tab': '다른 탭과 겹쳐서 보관',
    'this-tab': '다른 탭 내용을 불러오기 전 보관',
    'before-project': '프로젝트를 열기 전 작성 내용',
    'old-question': '예전 버전에서 만든 단계 질문',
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
  // 2.1.1: 예전에 완료한 대본의 주제를 채널 제작 완료로 맞춤 (바꿀 것이 있을 때만 저장)
  try { syncDoneTopics(); } catch (e) { /* 맞추지 못해도 기존 데이터는 그대로 */ }
  var bootUi = startRoute();
  showTab(routeFromHash());
  restoreUiScroll(bootUi);
  uiReady = true;
  if (chBroken) toast('⚠️ 채널 설정을 읽을 수 없어 기본 채널로 다시 시작했어요. (원본은 따로 보관했어요)');
  else if (listBroken.length) toast('⚠️ ' + listBroken.join('·') + ' 데이터를 읽을 수 없어 원본을 따로 보관했어요. 백업 파일로 다시 불러올 수 있어요.');
  else if (tpBroken) toast('⚠️ 주제 목록을 읽을 수 없어 원본을 따로 보관했어요. 백업 파일로 다시 불러올 수 있어요.');

  // 오프라인 지원 / 홈 화면 설치 (https 또는 localhost 에서만 동작)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
