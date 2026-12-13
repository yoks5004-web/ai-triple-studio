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

  // 콘텐츠 채널 (js/channels.js)
  var CHANNELS = Array.isArray(window.ATS_CHANNELS) ? window.ATS_CHANNELS : [];
  var CH = {};
  CHANNELS.forEach(function (c) { CH[c.id] = c; });
  function findTask(ch, taskId) {
    if (!ch) return null;
    for (var i = 0; i < ch.tasks.length; i++) if (ch.tasks[i].id === taskId) return ch.tasks[i];
    return null;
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
    n.channel = CH[d.channel] ? d.channel : null;
    n.task = n.channel && findTask(CH[n.channel], d.task) ? d.task : null;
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

  // name: home | ask | compare | saved | channel
  // push: true 이면 방문 기록을 남겨 휴대폰 '뒤로 가기'로 돌아올 수 있게 함 (채널 화면)
  function showTab(name, push) {
    if (name === 'channel' && !currentChannel) name = 'home';
    $$('.tab-panel').forEach(function (p) { p.classList.toggle('active', p.id === 'tab-' + name); });
    var navName = name === 'channel' ? 'home' : name;
    $$('.nav-btn').forEach(function (b) {
      var on = b.dataset.tab === navName;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (name === 'home') { refreshSaved(); renderHome(); }
    if (name === 'channel') renderChannel();
    if (name === 'compare') renderQuestionPreview();
    if (name === 'saved') { refreshSaved(); renderSaved(); renderRecovery(); }
    window.scrollTo(0, 0);
    var hash = name === 'channel' ? '#channel/' + currentChannel : '#' + name;
    if (location.hash !== hash) {
      if (push) history.pushState(null, '', hash);
      else history.replaceState(null, '', hash);
    }
  }
  $$('.nav-btn').forEach(function (b) {
    b.addEventListener('click', function () { showTab(b.dataset.tab); });
  });

  // 주소(#...)로 화면 결정: 기존 #ask #compare #saved 즐겨찾기도 그대로 동작
  function routeFromHash() {
    var h = (location.hash || '').replace('#', '');
    var m = /^channel\/([a-z0-9-]+)$/.exec(h);
    if (m && CH[m[1]]) { currentChannel = m[1]; return 'channel'; }
    return TABS.indexOf(h) >= 0 ? h : 'home';
  }
  window.addEventListener('popstate', function () { pushedChannel = false; showTab(routeFromHash()); });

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

  function channelLabel(item) {
    var ch = CH[item && item.channel];
    if (!ch) return '';
    var t = findTask(ch, item.task);
    return ch.emoji + ' ' + ch.short + (t ? ' · ' + t.title : '');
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
    if (r.channel) { item.channel = r.channel; if (r.task) item.task = r.task; }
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

  // 백업 파일 내려받기
  $('#exportJson').addEventListener('click', function () {
    refreshSaved();
    if (!saved.length) { toast('백업할 기록이 없습니다.'); return; }
    var data = JSON.stringify({ app: 'ai-triple-studio', version: 1, exportedAt: new Date().toISOString(), items: saved }, null, 2);
    var blob = new Blob([data], { type: 'application/json' });
    var a = document.createElement('a');
    var d = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = 'ai-studio-backup-' + d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('⬇️ 백업 파일을 내려받았습니다. (내 파일 > 다운로드)');
  });

  // 백업 불러오기 (중복 id는 건너뜀)
  $('#importBtn').addEventListener('click', function () { $('#importFile').click(); });
  $('#importFile').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      toast('파일이 너무 큽니다. (최대 10MB)');
      e.target.value = '';
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(reader.result);
        var items = Array.isArray(data) ? data : data.items;
        if (!Array.isArray(items)) throw new Error('형식 오류');
        refreshSaved();
        var before = saved.slice();
        var ids = {};
        saved.forEach(function (s) { ids[s.id] = true; });
        var added = 0;
        items.forEach(function (s) {
          if (!s || typeof s !== 'object' || !s.id || ids[String(s.id)]) return;
          var d = normalizeDraft(s);
          var item = {
            id: String(s.id),
            createdAt: toTime(s.createdAt) || Date.now(),
            question: d.question,
            answers: d.answers,
            best: d.best,
            memo: d.memo
          };
          if (d.channel) { item.channel = d.channel; if (d.task) item.task = d.task; }
          if (toTime(s.updatedAt)) item.updatedAt = toTime(s.updatedAt);
          saved.push(item);
          ids[item.id] = true;
          added++;
        });
        saved.sort(function (a, b) { return (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt); });
        if (!saveJSON(KEY_SAVED, saved)) { saved = before; renderSaved(); e.target.value = ''; return; }
        renderSaved();
        toast(added ? '⬆️ ' + added + '개 기록을 불러왔습니다.' : '새로 불러올 기록이 없습니다. (이미 모두 있음)');
      } catch (err) {
        toast('백업 파일을 읽을 수 없습니다.');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  });


  // =========================================================
  // 2.0 홈 화면 · 채널 화면
  // =========================================================
  function shorten(text, n) {
    var t = (text || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n) + '…' : t;
  }

  // 채널 카드 (한 번만 생성)
  (function buildChannelGrid() {
    var grid = $('#channelGrid');
    CHANNELS.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ch-card ch-' + c.id;
      b.dataset.channel = c.id;
      var em = document.createElement('span'); em.className = 'ch-emoji'; em.textContent = c.emoji; em.setAttribute('aria-hidden', 'true');
      var nm = document.createElement('span'); nm.className = 'ch-name'; nm.textContent = c.name;
      var ds = document.createElement('span'); ds.className = 'ch-desc'; ds.textContent = c.desc;
      if (c.verify) {
        var vb = document.createElement('span'); vb.className = 'verify-badge'; vb.textContent = '검증 필수';
        b.appendChild(vb);
      }
      b.appendChild(em); b.appendChild(nm); b.appendChild(ds);
      b.addEventListener('click', function () { openChannel(c.id); });
      grid.appendChild(b);
    });
  })();

  function renderHome() {
    // 이어하기
    var card = $('#resumeCard');
    if (hasContent(state)) {
      var n = enabledKeys().filter(function (k) { return (state.answers[k] || '').trim(); }).length;
      var parts = [];
      if (CH[state.channel]) parts.push(CH[state.channel].short);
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
      var ch = CH[s.channel];
      t.textContent = (ch ? ch.emoji + ' ' : '') + (shorten(s.question, 60) || '(질문 없음)');
      var m = document.createElement('span'); m.className = 'r-meta';
      var time = toTime(s.updatedAt) || toTime(s.createdAt);
      m.textContent = [time ? formatDate(time) : '', ch ? ch.short : '빠른 질문', s.best && AIS[s.best] ? '⭐ ' + AIS[s.best].name : '']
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
  var pushedChannel = false;
  function openChannel(id) {
    if (currentChannel !== id) $('#chTopic').value = '';
    currentChannel = id;
    pushedChannel = true;
    showTab('channel', true);
  }
  $('#chBack').addEventListener('click', function () {
    if (pushedChannel) { pushedChannel = false; history.back(); }
    else showTab('home'); // 채널 주소로 바로 들어온 경우: 앱 밖으로 나가지 않게
  });

  function renderChannel() {
    var c = CH[currentChannel];
    if (!c) return;
    $('#chHero').className = 'card ch-hero ch-' + c.id;
    $('#chEmoji').textContent = c.emoji;
    $('#chName').textContent = c.name;
    $('#chDesc').textContent = c.desc;
    var rules = $('#chRules');
    rules.innerHTML = '';
    c.rules.forEach(function (r) {
      var li = document.createElement('li');
      li.textContent = r;
      rules.appendChild(li);
    });
    var warn = $('#chWarn');
    warn.textContent = c.warning ? '⚠️ ' + c.warning : '';
    warn.classList.toggle('hidden', !c.warning);

    var box = $('#chTasks');
    box.innerHTML = '';
    box.className = 'task-list ch-' + c.id;
    c.tasks.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'task-btn';
      b.dataset.task = t.id;
      var ico = document.createElement('span'); ico.className = 't-ico'; ico.textContent = t.icon; ico.setAttribute('aria-hidden', 'true');
      var body = document.createElement('span'); body.className = 't-body';
      var tt = document.createElement('span'); tt.className = 't-title'; tt.textContent = t.title;
      var st = document.createElement('span'); st.className = 't-sub'; st.textContent = t.sub;
      body.appendChild(tt); body.appendChild(st);
      var ar = document.createElement('span'); ar.className = 't-arrow'; ar.textContent = '›'; ar.setAttribute('aria-hidden', 'true');
      b.appendChild(ico); b.appendChild(body); b.appendChild(ar);
      b.addEventListener('click', function () { applyTemplate(c.id, t.id); });
      box.appendChild(b);
    });
  }

  // ---------- 템플릿 적용 (기존 작성 내용 보호) ----------
  function applyTemplate(chId, taskId) {
    var c = CH[chId];
    var t = findTask(c, taskId);
    if (!t) return;
    var topic = $('#chTopic').value.trim();
    var text = t.prompt.replace(/\{주제\}/g, topic || '[주제]');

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
      $('#installGuide summary').textContent = '📲 앱으로 설치할 수 있어요';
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
    if (d.channel) { item.channel = d.channel; if (d.task) item.task = d.task; }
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

  // 오프라인 지원 / 홈 화면 설치 (https 또는 localhost 에서만 동작)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
