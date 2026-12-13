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

  // ---------- 상태 ----------
  var state = normalizeDraft(loadJSON(KEY_DRAFT, null));
  var prefs = normalizePrefs(loadJSON(KEY_PREFS, null));
  var saved = loadJSON(KEY_SAVED, []);
  if (!Array.isArray(saved)) saved = [];
  saved = saved.filter(function (s) { return s && typeof s === 'object' && s.id; });

  function newDraft() {
    return { id: null, question: '', answers: { claude: '', chatgpt: '', gemini: '' }, best: null, memo: '' };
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
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () { saveJSON(KEY_DRAFT, state); }, 300);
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
  function showTab(name) {
    $$('.tab-panel').forEach(function (p) { p.classList.toggle('active', p.id === 'tab-' + name); });
    $$('.nav-btn').forEach(function (b) {
      var on = b.dataset.tab === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (name === 'compare') renderQuestionPreview();
    if (name === 'saved') renderSaved();
    window.scrollTo(0, 0);
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
  }
  $$('.nav-btn').forEach(function (b) {
    b.addEventListener('click', function () { showTab(b.dataset.tab); });
  });

  // ---------- 질문 ----------
  var qEl = $('#question');
  qEl.addEventListener('input', function () {
    state.question = qEl.value;
    $('#qCount').textContent = countText(qEl.value);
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
      $$('[data-open="' + k + '"].open-btn').forEach(function (b) { b.classList.toggle('hidden', !on); });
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

    // ② 임시 저장을 즉시 기록 (AI 앱으로 넘어가도 내용 유지)
    clearTimeout(draftTimer);
    saveJSON(KEY_DRAFT, state);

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
      memo: state.memo
    };
  }

  function buildResultText(item) {
    var lines = [];
    lines.push('■ AI 답변 비교 결과');
    if (item.createdAt) lines.push('일시: ' + formatDate(item.createdAt));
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
    fillForm();
    saveJSON(KEY_DRAFT, state);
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

      li.appendChild(meta); li.appendChild(title); li.appendChild(tags); li.appendChild(row);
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
    saveJSON(KEY_DRAFT, state);
    showTab('compare');
    toast('기록을 불러왔습니다.');
  }

  function deleteItem(id) {
    if (!confirm('이 기록을 삭제할까요?')) return;
    var before = saved;
    saved = saved.filter(function (s) { return s.id !== id; });
    if (!saveJSON(KEY_SAVED, saved)) { saved = before; return; }
    if (state.id === id) { state.id = null; saveDraft(); }
    renderSaved();
    toast('삭제했습니다.');
  }

  $('#deleteAll').addEventListener('click', function () {
    if (!saved.length) { toast('삭제할 기록이 없습니다.'); return; }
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

  // ---------- 다른 탭과 동기화 ----------
  window.addEventListener('storage', function (e) {
    if (e.key === KEY_SAVED) { saved = loadJSON(KEY_SAVED, []); renderSaved(); }
  });

  // 앱 전환(AI 앱 갔다가 돌아오기) 직전 즉시 저장
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { clearTimeout(draftTimer); saveJSON(KEY_DRAFT, state); }
  });

  // ---------- 초기화 ----------
  applyTheme();
  fillForm();
  applyEnabled();
  var startTab = (location.hash || '').replace('#', '');
  showTab(['ask', 'compare', 'saved'].indexOf(startTab) >= 0 ? startTab : 'ask');

  // 오프라인 지원 / 홈 화면 설치 (https 또는 localhost 에서만 동작)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }
})();
