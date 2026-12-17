/* 2.1.2 개선 테스트: 중복 추천 버튼 정리 · 다음 주제 버튼(예정 주제 있을 때만) · 지운 주제 자동 재등록 방지 · 기록 옮기기 안내
 *                     · 세 AI 주제 추천(AI별 칸·자동 저장) → 통합 비교 질문 → 최종 TOP 10 하나 → 하나만 등록·제작 시작
 *                     · AI 여는 방식(웹 새 창 / 앱) · 붙여넣기 버튼은 키보드를 띄우지 않음 + 바로 저장 · PWA 설정
 *                     · 백업·복원 · 예전 추천 기록 호환 · 기존 기록 보존 · 화면 344·360·412·884px 라이트·다크
 * 실행: node tests/run-all.js v212  (README의 '테스트 실행 방법' 참고)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터·실제 영상 제목 없음) */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { BASE, OUT, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_TP = 'ats.topics.v1', KEY_CH = 'ats.channels.v1', KEY_SAVED = 'ats.saved.v1', KEY_RECO = 'ats.reco.v1', KEY_PJ = 'ats.projects.v1', KEY_PREFS = 'ats.prefs.v1', KEY_DRAFT = 'ats.draft.v1';
const UA = 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Mobile Safari/537.36';
const UA_NAVER = UA + ' NAVER(inapp; search; 2000; 12.0.0)';

async function newCtx(b, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
    userAgent: UA, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true, ...opts });
  await ctx.route(/^https:\/\/(claude\.ai|chatgpt\.com|gemini\.google\.com)\//, r => r.fulfill({ status: 200, body: 'stub' }));
  return ctx;
}
async function open(ctx, hash = '') {
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.errs = []; p.dialogs = []; p.cons = [];
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('console', m => { p.cons.push(m.text()); if (m.type() === 'error' && !/intent:\/\//.test(m.text())) p.errs.push(m.text()); });
  p.on('dialog', d => { p.dialogs.push(d.message()); d.accept(); });
  await p.goto(BASE + hash); await p.waitForTimeout(300);
  return p;
}
const stored = (p, k) => p.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), k);
const raw = (p, k) => p.evaluate(key => localStorage.getItem(key), k);
const topics = async (p, ch) => ((await stored(p, KEY_TP)) || { byCh: {} }).byCh[ch] || [];
const clip = p => p.evaluate(() => navigator.clipboard.readText());
const setClip = (p, t) => p.evaluate(v => navigator.clipboard.writeText(v), t);
const curPid = p => p.evaluate(() => (location.hash.match(/#project\/(\w+)/) || [])[1] || '');
const focusedTextarea = p => p.evaluate(() => { const a = document.activeElement; return !!a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type === 'text')); });
// 2.1.3: 주제를 골라 제작을 시작하면 추천 화면은 비고 ‘이전 추천 기록’에 보관됨 → 남은 주제를 다시 고를 때는 기록을 불러옴
async function restoreReco(g) {
  if (await g.isVisible('#recoOpen')) { await g.click('#recoOpen'); await sleep(200); }
  await g.$eval('#recoHist', e => { e.open = true; }); await sleep(100);
  await g.click('#recoHistList [data-reco-hist]'); await sleep(400);
}
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }
async function setVal(p, sel, v) { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v); await sleep(120); }
const rowT = g => g.$$eval('#recoList label', a => a.map(e => e.querySelector('.bulk-title').lastChild.textContent));

// 가짜 기존 기록: 최초 139건 (시니어 두 채널 같은 62편 · 요리 8 · 유래 5 · 드라마 2) + 이후 기록
const SENIOR = Array.from({ length: 62 }, (_, i) => '시니어 예시 주제 ' + String(i + 1).padStart(2, '0'));
function seed(now) {
  let n = 0;
  const mk = (title, status) => ({ id: 's' + (n++).toString(36) + 'x', title, memo: '', status, prev: '', createdAt: now - 100000 + n, updatedAt: now - 100000 + n, doneAt: status === 'done' ? now - 50000 : 0 });
  return { v: 1, _rev: 2, cur: {}, byCh: {
    'senior-policy': SENIOR.map(t => mk(t, 'done')), 'senior-tips': SENIOR.map(t => mk(t, 'done')),
    'cooking-shorts': ['예시 김치볶음밥', '예시 계란말이', '예시 두부조림', '예시 어묵볶음', '예시 감자채볶음', '예시 콩나물국', '예시 멸치볶음', '예시 잔치국수'].map(t => mk(t, 'done')).concat([mk('참치 계란 덮밥', 'todo')]),
    'audio-drama': ['예시 드라마 하나', '예시 드라마 둘'].map(t => mk(t, 'done')),
    'history-shorts': ['예시 유래 지우개', '예시 유래 클립', '예시 유래 연필', '예시 유래 우산', '예시 유래 단추'].map(t => mk(t, 'done'))
  } };
}

(async () => {
  const b = await chromium.launch();
  try {
    // ===== 1. 기존 기록 보존 · 기록 옮기기 안내 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      rec('기록이 하나도 없는 브라우저: 홈에 ‘다른 브라우저 기록 옮기기’ 안내', await p.isVisible('#moveHint'));
      const hint = await p.textContent('#moveHint');
      rec('안내는 브라우저마다 따로 저장된다고 알리고, 자동으로 옮겨지거나 공유된다고 말하지 않음', hint.includes('자동으로 옮겨지거나 공유되지 않아요') && /백업/.test(hint) && !/자동으로 (옮겨|공유)(돼|됩니다)/.test(hint), hint.replace(/\s+/g, ' ').slice(0, 120));
      await p.click('#moveHintOpen'); await sleep(400);
      rec('‘옮기는 방법 보기’ → 저장함의 옮기는 방법이 펼쳐짐', (await p.evaluate(() => location.hash)) === '#saved' && (await p.$eval('#moveToggle', e => e.getAttribute('aria-expanded'))) === 'true');
      const now = Date.now();
      await p.evaluate(tp => localStorage.setItem('ats.topics.v1', JSON.stringify(tp)), seed(now));
      const before = await raw(p, KEY_TP), chB = await raw(p, KEY_CH);
      await p.goto(BASE + '#home'); await p.reload(); await sleep(400);
      const all = (await stored(p, KEY_TP)).byCh;
      const first = ['senior-policy', 'senior-tips', 'cooking-shorts', 'audio-drama', 'history-shorts'].reduce((n, c) => n + all[c].filter(t => t.status === 'done').length, 0);
      rec('최초 139건 + 이후 기록(참치 계란 덮밥) 그대로 · 앱을 열어도 저장 내용이 글자 하나까지 같음', first === 139 && all['cooking-shorts'].some(t => t.title === '참치 계란 덮밥') && (await raw(p, KEY_TP)) === before && (await raw(p, KEY_CH)) === chB, String(first));
      rec('기록이 있으면 옮기기 안내 숨김', !(await p.isVisible('#moveHint')));
      rec('앱을 열기만 하면 추천 키를 만들지 않음', (await raw(p, KEY_RECO)) === null);
      rec('없는 제목을 만들어 넣지 않음 (주제 수 그대로)', Object.values(all).reduce((n, l) => n + l.length, 0) === 140);

      // ===== 2. 채널 화면: 추천 버튼 하나 · 다음 주제 버튼은 예정 주제가 있을 때만 =====
      await p.goto(BASE + '#channel/senior-tips'); await sleep(400);
      const recoBtns = await p.$$eval('#tab-channel button', a => a.filter(e => e.offsetParent && /주제 10개 추천|새 주제 추천|주제 추천/.test(e.textContent)).length);
      rec('주제 추천 버튼은 채널 위쪽 하나만', recoBtns === 1, String(recoBtns));
      rec('예정 주제가 없으면 ‘다음 주제 제작’ 버튼 숨김 · 위쪽 추천 버튼으로 안내', !(await p.isVisible('#nextTopic')) && (await p.textContent('#pgNext')).includes('맨 위'));
      await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
      rec('예정 주제가 있으면 ‘다음 주제 제작’ 버튼 표시 (다음 주제: 참치 계란 덮밥)', await p.isVisible('#nextTopic') && (await p.textContent('#pgNext')) === '참치 계란 덮밥');

      // ===== 3. 지운 주제는 백업에서 자동으로 다시 넣지 않음 =====
      await p.click('#nav-saved'); await sleep(200);
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
      const bp = path.join(OUT, 'v212-backup-before-delete.json'); await dl.saveAs(bp);
      await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
      const del = (await topics(p, 'cooking-shorts')).find(t => t.title === '예시 계란말이');
      await p.click(`#topicList [data-topic="${del.id}"] .tp-edit`); await sleep(150);
      await p.click('#tpDelete'); await sleep(300);
      const tpd = await stored(p, KEY_TP);
      rec('주제를 지우면 ‘직접 지운 주제’로 기억 (주제 목록에서는 빠짐)', !tpd.byCh['cooking-shorts'].some(t => t.title === '예시 계란말이') && (tpd.deleted['cooking-shorts'] || []).some(x => x.title === '예시 계란말이'));
      await p.click('#nav-saved'); await sleep(200);
      await p.setInputFiles('#importFile', bp); await sleep(400);
      const pv = await p.textContent('#modalBody');
      rec('복원 미리보기: 직접 지운 주제 1개 · 기본은 다시 넣지 않음', pv.includes('직접 지운 주제: 1개') && !(await p.$eval('#impTopicDel', e => e.checked)), pv.replace(/\s+/g, ' ').slice(0, 160));
      await p.click('#modalOk'); await sleep(400); await closeModal(p);
      rec('복원해도 지운 주제가 되살아나지 않음 · 나머지는 그대로 (중복 없음)', !(await topics(p, 'cooking-shorts')).some(t => t.title === '예시 계란말이') && (await topics(p, 'cooking-shorts')).length === 8 && (await topics(p, 'senior-tips')).length === 62);
      await p.setInputFiles('#importFile', bp); await sleep(400);
      await p.check('#impTopicDel'); await p.click('#modalOk'); await sleep(400); await closeModal(p);
      rec('사용자가 고르면 지운 주제도 다시 넣을 수 있음 (한 번만)', (await topics(p, 'cooking-shorts')).filter(t => t.title === '예시 계란말이').length === 1);
      rec('페이지 오류 없음 (기록·배치·복원)', p.errs.length === 0, p.errs.join('|'));
      await ctx.close();
    }

    // ===== 4. 세 AI 주제 추천 → 통합 비교 → 최종 TOP 10 → 하나만 등록·제작 시작 =====
    let backupReco = null;
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await p.evaluate(tp => localStorage.setItem('ats.topics.v1', JSON.stringify(tp)), seed(Date.now()));
      await p.goto(BASE + '#channel/history-shorts'); await p.reload(); await sleep(400);
      await p.click('#recoOpen'); await sleep(300);
      const order = await p.evaluate(() => {
        const ids = ['recoAns-chatgpt', 'recoAns-claude', 'recoAns-gemini', 'recoMerge', 'recoPick'];
        const els = ids.map(id => document.getElementById(id));
        if (els.some(e => !e)) return 'missing';
        for (let i = 1; i < els.length; i++) if (!(els[i - 1].compareDocumentPosition(els[i]) & Node.DOCUMENT_POSITION_FOLLOWING)) return 'bad:' + ids[i];
        return 'ok';
      });
      rec('AI별 답변 칸이 따로 (ChatGPT → Claude → Gemini → 통합 비교 → 최종 추천 순)', order === 'ok', order);
      const colors = await p.$$eval('.reco-ai-box', a => a.map(e => getComputedStyle(e).borderLeftColor));
      rec('AI별 칸을 색으로 구분', new Set(colors).size === 3, colors.join(','));
      const q = await p.inputValue('#recoQ');
      rec('추천 질문에 기존 주제 자동 첨부 (다른 채널은 넣지 않음)', q.includes('- 예시 유래 지우개 (제작 완료)') && !q.includes('시니어 예시') && q.includes('10개'));
      await p.click('[data-reco-open="claude"]'); await sleep(400);
      rec('Claude 칸에서 질문 복사하고 열기 → 클립보드에 추천 질문', (await clip(p)) === q);

      // AI 한 곳만: 그 답변이 곧 최종 목록
      await setVal(p, '#recoAns-claude', '1. 예시 거북선의 비밀 | 다름\n2. 예시 유래 연필 | 겹침\n3. 예시 측우기 이야기 | 다름');
      await sleep(600);
      let rc = await stored(p, KEY_RECO);
      rec('AI별 답변 자동 저장 (Claude 칸)', rc.byCh['history-shorts'].answers.claude.includes('예시 거북선의 비밀') && !rc.byCh['history-shorts'].answers.chatgpt);
      rec('AI 한 곳만 써도 진행: 통합 비교 없이 바로 최종 목록 (이미 있는 주제는 뺌)', (await rowT(p)).join('/') === '예시 거북선의 비밀/예시 측우기 이야기' && !(await p.isVisible('#recoMerge')) && (await p.textContent('#recoPickNote')).includes('Claude 답변'), (await rowT(p)).join('/'));
      rec('저장 표시: 주제 수·저장됨', (await p.textContent('[data-reco-ai="claude"] [data-reco-cnt]')).includes('주제 3개') && (await p.textContent('[data-reco-ai="claude"] [data-reco-saved]')).includes('자동 저장됨'));

      // 두 곳 이상: 통합 비교 질문 자동 생성
      const GEM = Array.from({ length: 10 }, (_, i) => (i + 1) + '. 예시 제미나이 후보 ' + (i + 1) + ' | 이유').join('\n');
      const GPT = Array.from({ length: 12 }, (_, i) => (i + 1) + '. 예시 챗지피티 후보 ' + (i + 1) + ' | 이유').join('\n') + '\n13. 예시 거북선의 비밀 | 겹침';
      await setVal(p, '#recoAns-gemini', GEM); await setVal(p, '#recoAns-chatgpt', GPT); await sleep(700);
      rec('두 곳 이상 답하면 통합 비교 칸 표시 · 통합 전에는 최종 목록을 보이지 않음 (목록 하나만)', await p.isVisible('#recoMerge') && !(await p.isVisible('#recoPick')) && (await p.textContent('#recoNow')).includes('통합'));
      const meta = await p.textContent('#recoMergeMeta');
      rec('후보 수: AI마다 10개까지 · 같은 제목은 하나로 (10+3+10 → 22개)', meta.includes('후보 22개'), meta);
      const mq = await p.inputValue('#recoMQ');
      const cblk = mq.slice(mq.indexOf('[AI 추천 후보'), mq.indexOf('[통합 규칙]'));
      rec('통합 질문: 세 AI 후보 + 기존 주제 + 뜻이 같은 주제 제외 + 흥미도·실용성·난이도 비교 + 최종 10개 + 부족하면 그만큼만',
        cblk.includes('예시 제미나이 후보 10') && cblk.includes('예시 측우기 이야기 (Claude)') && cblk.includes('예시 거북선의 비밀 (Claude)') /* ChatGPT 답변의 13번째 줄이라 10개 제한으로 세지 않음 */ && !cblk.includes('예시 챗지피티 후보 11') &&
        mq.includes('예시 유래 지우개 (제작 완료)') && mq.includes('의미상 비슷한') && mq.includes('흥미도, 실용성, 제작 난이도') && mq.includes('최대 10개') && mq.includes('억지로 채우지 말고') && mq.includes('후보에 없는 새 주제를 지어내지 마'), cblk.slice(0, 200));
      rec('앱이 같은 제목으로 이미 뺀 후보는 통합 질문 후보에 넣지 않음 (기존 목록에만 있음)', !cblk.includes('예시 유래 연필') && mq.includes('- 예시 유래 연필 (제작 완료)'));
      await p.click('[data-reco-mopen="gemini"]'); await sleep(400);
      rec('통합 질문 복사하고 AI 열기 → 클립보드에 통합 질문', (await clip(p)) === mq);
      // 통합 결과 (12줄 · 이미 있는 주제 1개 포함) → 10개만 순위대로
      const MANS = ['1. 예시 측우기 이야기 | 흥미도 상 | 실용성 중 | 제작 난이도 보통 | 잘 알려지지 않은 이야기']
        .concat(Array.from({ length: 10 }, (_, i) => (i + 2) + '. 예시 제미나이 후보 ' + (i + 1) + ' | 흥미도 중 | 실용성 중 | 쉬움 | 이유 ' + (i + 1)))
        .concat(['12. 예시 유래 우산 | 겹침']).join('\n');
      await setVal(p, '#recoMAns', MANS); await sleep(700);
      const fin = await rowT(p);
      rec('통합 결과로 최종 추천 목록 하나 (순위대로 최대 10개 · 이미 있는 주제 제외)', fin.length === 10 && fin[0] === '예시 측우기 이야기' && !fin.includes('예시 유래 우산') && await p.isVisible('#recoPick') && (await p.textContent('#recoPickNote')).includes('통합 결과'), fin.join('/'));
      rec('순위와 선정 이유(흥미도·실용성·난이도) 표시', (await p.textContent('#recoList label:first-child')).includes('1위') && (await p.textContent('#recoList label:first-child')).includes('흥미도 상 · 실용성 중 · 제작 난이도 보통 · 잘 알려지지 않은 이야기'));
      rc = await stored(p, KEY_RECO);
      rec('통합 결과 자동 저장 (통합에 쓴 AI 포함)', rc.byCh['history-shorts'].mans === MANS && rc.byCh['history-shorts'].mai === 'gemini');
      // 화면 복구
      await p.goto(BASE); await sleep(500);
      rec('다시 열면 같은 채널 · AI별 답변·통합 결과 그대로', (await p.evaluate(() => location.hash)) === '#channel/history-shorts' && (await p.inputValue('#recoAns-gemini')) === GEM && (await p.inputValue('#recoMAns')) === MANS);
      // 통합한 뒤에 AI 답변이 바뀌면: 이전 통합 결과는 보관하지만 고를 수 없고 다시 통합하라고 안내
      await p.click('#recoList label:nth-child(2) input'); await sleep(120);
      const CLA2 = (await p.inputValue('#recoAns-claude')) + '\n4. 예시 새로 더한 후보 | 추가';
      await setVal(p, '#recoAns-claude', CLA2); await sleep(700);
      const rcS = (await stored(p, KEY_RECO)).byCh['history-shorts'];
      rec('통합 뒤 AI 답변이 바뀌어도 이전 통합 결과는 그대로 보관', rcS.mans === MANS && rcS.answers.claude === CLA2 && (await p.inputValue('#recoMAns')) === MANS);
      rec('통합 뒤 AI 답변이 바뀌면 최종 목록을 고를 수 없음 · 시작 버튼 꺼짐 (고른 것도 풀림)', await p.$$eval('#recoList input', a => a.length === 10 && a.every(e => e.disabled && !e.checked)) && await p.$eval('#recoStart', e => e.disabled));
      rec('다시 통합하라고 안내 (지금 할 일·최종 목록·통합 칸)', (await p.textContent('#recoNow')).includes('통합 질문을 다시') && (await p.textContent('#recoPickNote')).includes('고를 수 없어요') && (await p.textContent('#recoMSaved')).includes('다시 보내고'));
      rec('통합 질문은 바뀐 후보로 다시 만들어짐', (await p.inputValue('#recoMQ')).includes('예시 새로 더한 후보 (Claude)'));
      await p.$eval('#recoStart', e => { e.disabled = false; e.click(); }); await sleep(300);
      rec('버튼을 억지로 눌러도 바뀌기 전 통합 결과로는 등록하지 않음', (await topics(p, 'history-shorts')).length === 5);
      await setClip(p, MANS);
      await p.click('#recoMPaste'); await sleep(400);
      rec('통합 결과를 다시 붙여넣으면 (같은 내용이어도) 다시 고를 수 있음', await p.$$eval('#recoList input', a => a.length === 10 && a.every(e => !e.disabled)) && !(await p.textContent('#recoPickNote')).includes('고를 수 없어요'));
      // 하나만 고르기
      rec('처음에는 고른 주제 없음 · 시작 버튼 꺼짐', (await p.$$eval('#recoList input:checked', a => a.length)) === 0 && await p.$eval('#recoStart', e => e.disabled));
      await p.click('#recoList label:nth-child(3) input'); await p.click('#recoList label:nth-child(1) input'); await sleep(150);
      rec('주제는 하나만 고름 (라디오)', (await p.$$eval('#recoList input:checked', a => a.length)) === 1 && await p.$eval('#recoList label:nth-child(1) input', e => e.checked));
      const n0 = (await topics(p, 'history-shorts')).length;
      await p.click('#recoStart'); await sleep(800);
      const hl = await topics(p, 'history-shorts');
      const pid = await curPid(p);
      rec('고른 주제 하나만 등록하고 바로 제작 시작 (프로젝트 열림 · 제작 중)', hl.length === n0 + 1 && hl[hl.length - 1].title === '예시 측우기 이야기' && hl[hl.length - 1].status === 'doing' && !!pid, hl.length + ' ' + pid);
      rec('고르지 않은 9개는 등록하지 않음', !hl.some(t => /예시 제미나이 후보/.test(t.title)));
      rec('기존 주제는 그대로', hl.slice(0, 5).every(t => t.status === 'done'));
      // 같은 주제를 다시 골라 시작해도 두 번 등록하지 않음 (다른 탭이 등록한 경우 포함)
      await p.goto(BASE + '#channel/history-shorts'); await sleep(400);
      await restoreReco(p); // 2.1.3: 제작을 시작하면 추천 화면은 비고 이전 추천 기록에 보관됨 → 불러와서 남은 주제 확인
      rec('등록한 주제는 최종 목록에서 빠짐', !(await rowT(p)).includes('예시 측우기 이야기') && (await rowT(p)).length === 10 && (await rowT(p))[9] === '예시 제미나이 후보 10');
      await p.click('#recoList label:nth-child(1) input'); await sleep(100);
      await p.evaluate(() => { const d = JSON.parse(localStorage.getItem('ats.topics.v1')); d.byCh['history-shorts'].push({ id: 'oth1', title: '#예시  제미나이-후보 1!', memo: '', status: 'todo', prev: '', createdAt: Date.now(), updatedAt: Date.now(), doneAt: 0 }); d._rev++; localStorage.setItem('ats.topics.v1', JSON.stringify(d)); });
      await p.$eval('#recoStart', e => e.click()); await sleep(400);
      const hl2 = await topics(p, 'history-shorts');
      rec('등록 직전 다시 비교: 띄어쓰기·특수문자·해시태그만 다른 같은 제목은 등록하지 않음', hl2.length === hl.length + 1 && hl2.filter(t => t.title.replace(/[#\s!\-]/g, '') === '예시제미나이후보1').length === 1);
      await closeModal(p);
      // 백업에 AI별 답변·통합 결과 포함
      await p.click('#nav-saved'); await sleep(200);
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
      const bp = path.join(OUT, 'v212-backup.json'); await dl.saveAs(bp);
      backupReco = JSON.parse(fs.readFileSync(bp, 'utf8'));
      const br = backupReco.reco && backupReco.reco.byCh['history-shorts'];
      rec('전체 백업에 AI별 추천 답변·통합 질문·통합 결과 포함', !!br && br.answers.gemini === GEM && br.answers.claude.includes('예시 거북선의 비밀') && br.mans === MANS && br.mq.includes('통합 비교'));
      const c2 = await newCtx(b); const q2 = await open(c2, '#saved');
      await q2.setInputFiles('#importFile', bp); await sleep(400);
      await q2.click('#modalOk'); await sleep(400); await closeModal(q2);
      const r2 = (await stored(q2, KEY_RECO)).byCh['history-shorts'];
      rec('백업 복원 → AI별 답변·통합 결과 그대로', r2 && r2.answers.gemini === GEM && r2.answers.chatgpt === GPT && r2.mans === MANS);
      await q2.goto(BASE + '#channel/history-shorts'); await sleep(400);
      if (await q2.isVisible('#recoOpen')) { await q2.click('#recoOpen'); await sleep(200); }
      rec('복원한 추천이 화면에 그대로 (최종 목록 포함)', (await q2.inputValue('#recoAns-chatgpt')) === GPT && (await rowT(q2)).length >= 9);
      await c2.close();
      rec('페이지 오류 없음 (주제 추천)', p.errs.length === 0, p.errs.join('|'));
      await ctx.close();
    }

    // ===== 4-2. 통합 결과에 AI 후보에 없던 주제가 있는지 검사 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx, '#channel/salary-lab');
      await p.click('#recoOpen'); await sleep(300);
      await setVal(p, '#recoAns-chatgpt', '1. 예시 복리의 마법 | a\n2. 예시 연말정산 꿀팁 | b'); await setVal(p, '#recoAns-claude', '1. 예시 비상금 통장 | c'); await sleep(700);
      await setVal(p, '#recoMAns', '1. 예시 복리의 마법 | 흥미도 상 | 이유\n2. 예시 지어낸 코인 주제 | 흥미도 상 | 이유\n3. 예시 비상금 통장 | 흥미도 중 | 이유'); await sleep(700);
      const rows = await p.$$eval('#recoList label', a => a.map(e => ({ t: e.querySelector('.bulk-title').textContent, d: e.querySelector('input').disabled, w: e.textContent })));
      rec('통합 결과에 후보에 없던 주제가 있으면 찾아서 표시 · 고를 수 없음', rows.length === 3 && rows[1].t.includes('예시 지어낸 코인 주제') && rows[1].d && rows[1].w.includes('후보에 없던 주제') && !rows[0].d && !rows[2].d, JSON.stringify(rows));
      rec('후보에 있던 주제만 순위를 매김 (1위·2위) · 안내에 개수 표시', rows[0].t.startsWith('1위') && rows[2].t.startsWith('2위') && rows[1].t.startsWith('제외') && (await p.textContent('#recoPickNote')).includes('후보에 없던 주제 1개') && (await p.textContent('#recoPickCount')) === '2개');
      await p.$eval('#recoList label:nth-child(2) input', e => { e.disabled = false; e.click(); }); await sleep(100);
      await p.$eval('#recoStart', e => { e.disabled = false; e.click(); }); await sleep(400);
      rec('후보에 없던 주제는 억지로 골라도 등록하지 않음', !(await topics(p, 'salary-lab')).some(t => t.title.includes('지어낸')));
      rec('페이지 오류 없음 (후보 검사)', p.errs.length === 0, p.errs.join('|'));
      await ctx.close();
    }

    // ===== 5. 예전(2.1.1) 추천 기록 호환 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      const OLD = { v: 1, byCh: { 'cooking-shorts': { q: '예전 질문', qAuto: '예전 질문', qSig: '', ans: '1. 예시 예전 추천 | x\n2. 예시 또 다른 추천 | y', at: Date.now() - 5000, open: true } } };
      await p.evaluate(d => localStorage.setItem('ats.reco.v1', JSON.stringify(d)), OLD);
      const r0 = await raw(p, KEY_RECO);
      await p.goto(BASE + '#channel/cooking-shorts'); await p.reload(); await sleep(400);
      rec('예전 추천 답변(한 칸)은 ChatGPT 칸에 보임 · 최종 목록으로 바로 고를 수 있음', (await p.inputValue('#recoAns-chatgpt')) === OLD.byCh['cooking-shorts'].ans && (await rowT(p)).join('/') === '예시 예전 추천/예시 또 다른 추천');
      rec('열기만 해서는 예전 추천 기록을 바꾸지 않음', (await raw(p, KEY_RECO)) === r0);
      await setVal(p, '#recoAns-gemini', '1. 예시 새 추천 | z'); await sleep(600);
      const r1 = (await stored(p, KEY_RECO)).byCh['cooking-shorts'];
      rec('새 답변을 더해도 예전 답변은 남음', r1.answers.chatgpt === OLD.byCh['cooking-shorts'].ans && r1.answers.gemini === '1. 예시 새 추천 | z');
      await ctx.close();
    }

    // ===== 6. 붙여넣기: 키보드(입력 커서) 없이 바로 저장 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx, '#channel/cooking-shorts');
      await p.click('#recoOpen'); await sleep(300);
      await setClip(p, '1. 예시 붙여넣은 추천 | a');
      await p.click('[data-reco-paste="chatgpt"]'); await sleep(150);
      rec('추천 답변 붙여넣기 버튼: 입력칸에 커서를 두지 않음 (키보드 안 뜸)', !(await focusedTextarea(p)) && (await p.inputValue('#recoAns-chatgpt')) === '1. 예시 붙여넣은 추천 | a');
      rec('붙여넣은 답변은 바로 저장 (기다리지 않음)', ((await stored(p, KEY_RECO)).byCh['cooking-shorts'].answers.chatgpt) === '1. 예시 붙여넣은 추천 | a');
      // 빠른 질문 답변 칸 (비교 탭)
      await p.goto(BASE + '#compare'); await sleep(300);
      await setClip(p, '예시 붙여넣은 Claude 답변');
      await p.click('.answer-card[data-ai="claude"] .act-paste'); await sleep(120);
      const dr = await stored(p, KEY_DRAFT);
      rec('빠른 질문 답변 붙여넣기: 커서 없음 · 바로 저장', !(await focusedTextarea(p)) && dr && dr.answers && dr.answers.claude === '예시 붙여넣은 Claude 답변');
      // 프로젝트 제작 단계 (모든 채널 공통 화면)
      await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
      await p.fill('#topicInput', '예시 감자전'); await p.click('#topicAddStart'); await sleep(700);
      const pid = await curPid(p);
      await setClip(p, '예시 레시피 답변');
      const pb = await p.$('#flCard-chatgpt button:has-text("받은 답변 붙여넣기")');
      await pb.click(); await sleep(200);
      const pj = (await stored(p, KEY_PJ)).list.find(x => x.id === pid);
      rec('제작 단계 답변 붙여넣기: 커서 없음 · 바로 저장', !(await focusedTextarea(p)) && JSON.stringify(pj.steps).includes('예시 레시피 답변'));
      rec('제작 단계 질문은 단계에 맞는 질문 그대로 (추천 질문 아님)', !(await p.inputValue('#flQ').catch(() => '')).includes('새로운 주제 10개'));
      await ctx.close();
      // 클립보드 권한이 없는 앱 안 브라우저(네이버 앱): 수동 붙여넣기 안내 · 커서 없음
      const c2 = await newCtx(b, { userAgent: UA_NAVER, permissions: [] }); const g = await open(c2, '#channel/cooking-shorts');
      await g.click('#recoOpen'); await sleep(300);
      await g.click('[data-reco-paste="claude"]'); await sleep(200);
      rec('네이버 앱(클립보드 제한): ‘길게 눌러 붙여넣기’ 안내 · 커서를 두지 않음 · 내용 그대로', await g.isVisible('[data-reco-ai="claude"] .paste-guide') && (await g.textContent('[data-reco-ai="claude"] .paste-guide')).includes('길게 눌러') && !(await focusedTextarea(g)) && (await g.inputValue('#recoAns-claude')) === '');
      await g.fill('#recoAns-claude', '1. 예시 직접 붙여넣음 | b'); await sleep(600);
      rec('직접 붙여넣은 답변도 자동 저장', ((await stored(g, KEY_RECO)).byCh['cooking-shorts'].answers.claude) === '1. 예시 직접 붙여넣음 | b');
      await c2.close();
    }

    // ===== 7. AI 여는 방식: 웹 새 창(기본) / 앱으로 열기 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx, '#ask');
      rec('기본은 웹 새 창', (await p.inputValue('#optOpenMode')) === 'web');
      await p.fill('#question', '예시 질문');
      const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-open="gemini"]')]);
      rec('웹 새 창: 세 AI 같은 방식으로 새 창 (Gemini https://gemini.google.com/)', pop.url().startsWith('https://gemini.google.com/') && (await clip(p)) === '예시 질문');
      await pop.close();
      await p.selectOption('#optOpenMode', 'app'); await sleep(200);
      rec('여는 방식 저장 (모든 화면 공통)', ((await stored(p, KEY_PREFS)) || {}).openMode === 'app');
      const navs = [];
      p.on('request', r => navs.push(r.url()));
      const before = p.cons.length;
      await p.click('[data-open="chatgpt"]'); await sleep(500);
      const logs = p.cons.slice(before).join(' ') + ' ' + navs.join(' ');
      const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
      const intentFmt = src.includes("'#Intent;scheme=https;package=' + ai.pkg + ';S.browser_fallback_url=' + encodeURIComponent(webUrl) + ';end'") && ['com.openai.chatgpt', 'com.anthropic.claude', 'com.google.android.apps.bard'].every(k => src.includes(k));
      rec('앱으로 열기(안드로이드): 앱 주소(intent://chatgpt.com/…)로 이동 · 앱이 없으면 웹 주소로 열리게 지정 · 질문 복사 · 이 화면 유지', navs.some(u => u.startsWith('intent://chatgpt.com/')) && intentFmt && (await clip(p)) === '예시 질문' && (await p.evaluate(() => location.hash)) === '#ask', logs.slice(0, 200));
      await ctx.close();
      const c2 = await newCtx(b, { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36', isMobile: false, hasTouch: false });
      const g = await open(c2, '#ask');
      await g.selectOption('#optOpenMode', 'app'); await sleep(150);
      const [pop2] = await Promise.all([c2.waitForEvent('page'), g.click('[data-open="claude"]')]);
      rec('안드로이드가 아니면 앱 설정이어도 웹 새 창으로', pop2.url().startsWith('https://claude.ai/'));
      await c2.close();
    }

    // ===== 8. 설치형 웹앱(PWA) 설정 =====
    {
      const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.webmanifest'), 'utf8'));
      rec('PWA: 독립 앱 화면(standalone) · 폴드 접은·펼친 화면 회전 허용 · 시작 주소·범위 유지', m.display === 'standalone' && Array.isArray(m.display_override) && m.display_override[0] === 'standalone' && m.orientation === 'any' && m.start_url === './index.html' && m.scope === './' && m.id === './');
      const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
      rec('서비스 워커 캐시 v15 · 테스트 파일은 캐시하지 않음', /var CACHE = 'ai-triple-studio-v15';/.test(sw) && /tests\\\//.test(sw));
      const ctx = await newCtx(b); const p = await open(ctx);
      rec('설치 안내: 브라우저마다 기록이 따로라는 안내 유지', (await p.content()).includes('브라우저마다'));
      await ctx.close();
    }

    // ===== 9. 화면 (갤럭시 · 폴드 · 라이트/다크) =====
    {
      const sizes = [['Z Fold 접은 화면', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼친 화면', 884, 1104]];
      for (const [label, w, h] of sizes) for (const theme of ['light', 'dark']) {
        const c = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: theme });
        const g = await open(c, '#channel/history-shorts');
        await g.click('#recoOpen'); await sleep(200);
        await setVal(g, '#recoAns-chatgpt', '1. 아주 긴 추천 주제 제목이 화면을 넘지 않는지 확인하는 예시 주제입니다 | 이유'); await setVal(g, '#recoAns-claude', '1. 예시 짧은 주제 | x');
        await setVal(g, '#recoMAns', '1. 아주 긴 추천 주제 제목이 화면을 넘지 않는지 확인하는 예시 주제입니다 | 흥미도 상 | 실용성 상 | 쉬움 | 아주 긴 선정 이유 설명이 들어가도 화면이 넘치지 않아야 합니다'); await sleep(600);
        await g.evaluate(() => document.querySelectorAll('#recoCard details').forEach(d => { d.open = true; }));
        const bad = await g.evaluate(() => {
          const out = [];
          if (document.documentElement.scrollWidth > innerWidth + 1) out.push('가로넘침 ' + document.documentElement.scrollWidth);
          document.querySelectorAll('#tab-channel button, #tab-channel summary, #tab-channel input, #tab-channel select, #tab-channel textarea').forEach(e => {
            const r = e.getBoundingClientRect(); if (!r.width || e.offsetParent === null) return;
            if (r.right > innerWidth + 1) out.push('잘림 ' + (e.id || e.tagName));
            if ((e.tagName === 'BUTTON' || e.tagName === 'SUMMARY') && r.height < 44 && !e.classList.contains('link-btn')) out.push('44px 미만 ' + (e.id || e.className || e.tagName) + ' ' + Math.round(r.height));
            if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) out.push('글자잘림 ' + (e.id || e.textContent.slice(0, 12)));
          });
          return out;
        });
        if (w === 360 || w === 884) await g.screenshot({ path: path.join(OUT, `v212-reco-${w}-${theme}.png`), fullPage: false });
        rec(`화면 ${label} ${w}px ${theme === 'dark' ? '다크' : '라이트'}: 주제 추천(AI 칸 3개·통합·최종 목록) 가로 넘침·잘림 없음, 버튼 44px 이상`, bad.length === 0 && g.errs.length === 0, bad.concat(g.errs).join(' | ').slice(0, 300));
        await c.close();
      }
    }
  } catch (e) {
    rec('테스트 실행 중 예외', false, e.stack || String(e));
  } finally {
    await b.close();
    finish(results, 'v212');
  }
})();
