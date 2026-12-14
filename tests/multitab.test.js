/* 여러 탭 동시 사용 · 작성 내용과 저장 데이터 보호 테스트
 * 실행: node tests/run-all.js multitab  (README의 '테스트 실행 방법' 참고) */
const { chromium } = require('playwright');
const { BASE, ORIGIN, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_DRAFT = 'ats.draft.v1', KEY_SAVED = 'ats.saved.v1', KEY_RECOVER = 'ats.recover.v1';

async function newCtx(b, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true,
    permissions: ['clipboard-read', 'clipboard-write'], ...opts });
  await ctx.route(/^https:\/\/(claude\.ai|chatgpt\.com|gemini\.google\.com)\//, r => r.fulfill({ status: 200, body: 'stub' }));
  return ctx;
}
async function open(ctx, hash = '#ask') {
  const p = await ctx.newPage();
  p.errs = []; p.dialogs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('console', m => (m.type() === 'error' || /Content.Security.Policy|Refused to/i.test(m.text())) && p.errs.push(m.text()));
  p.on('dialog', d => { p.dialogs.push(d.message()); d.accept(); });
  await p.goto(BASE + hash); await p.waitForTimeout(300);
  return p;
}
const stored = (p, k) => p.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), k);
const q = p => p.inputValue('#question');
// 탭을 다른 앱으로 전환(숨김)했다가 돌아오는 상황 흉내
const hide = p => p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
const show = p => p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
// 이 탭의 0.3초 자동 저장을 붙잡아 둠 → "고쳤지만 아직 저장 안 된" 상태를 확실하게 만듦
const holdSave = p => p.evaluate(() => { window.__held = []; window.__st = window.setTimeout; window.setTimeout = (f, ms) => ms === 300 ? (window.__held.push(f), 0) : window.__st(f, ms); });
const releaseSave = p => p.evaluate(() => { window.setTimeout = window.__st; (window.__held || []).forEach(f => f()); window.__held = []; });

async function openTools(p, sel) { // 2.1.1: 접어 둔 칸(채널 작업 메뉴·채널 정보·더 보기)을 사용자처럼 펼친 뒤 사용
  if (!sel) sel = '#chTools';
  for (let i = 0; i < 3; i++) {
    const s = await p.evaluate(q => { const e = document.querySelector(q); if (!e) return ''; const ds = []; for (let d = e.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) ds.unshift(d); if (e.tagName === 'DETAILS' && !e.open) ds.push(e); const d = ds[0]; if (!d || !d.id && !d.querySelector('summary')) return ''; if (!d.id) d.id = 'x-fold-' + Math.random().toString(36).slice(2, 8); return d.offsetParent !== null ? '#' + d.id + ' > summary' : ''; }, sel);
    if (!s) return; await p.click(s); await p.waitForTimeout(80);
  }
}
(async () => {
  const b = await chromium.launch();

  // ---- 1. 예전 문제 재현: 아무것도 안 고친 탭이 숨겨질 때 덮어쓰기 ----
  {
    const ctx = await newCtx(b);
    const A = await open(ctx), B = await open(ctx);
    await A.fill('#question', 'A 탭에서 쓴 질문'); await sleep(500);
    rec('A 탭 작성 → 저장소 기록', (await stored(A, KEY_DRAFT)).question === 'A 탭에서 쓴 질문');
    rec('B 탭(안 고침)이 A 내용을 자동으로 불러옴', (await q(B)) === 'A 탭에서 쓴 질문');
    // B 화면에는 반영되지 않은 저장소 변경(같은 탭 내 직접 기록은 알림이 오지 않음)을 만든 뒤 B를 숨김
    await B.evaluate(k => { const d = JSON.parse(localStorage.getItem(k)); d.question = '외부에서 바뀐 최신 내용'; d._rev += 1; localStorage.setItem(k, JSON.stringify(d)); }, KEY_DRAFT);
    await hide(B); await sleep(100);
    rec('안 고친 탭은 숨겨질 때 덮어쓰지 않음 (예전 문제 해결)', (await stored(B, KEY_DRAFT)).question === '외부에서 바뀐 최신 내용');
    await show(B); await sleep(100);
    rec('다시 보일 때 최신 내용으로 갱신', (await q(B)) === '외부에서 바뀐 최신 내용');
    const rev = (await stored(B, KEY_DRAFT))._rev;
    const [pop] = await Promise.all([ctx.waitForEvent('page'), B.click('.open-btn[data-open="claude"]')]); await pop.close();
    rec('안 고친 탭에서 AI 열기 → 작성 내용 다시 쓰지 않음', (await stored(B, KEY_DRAFT))._rev === rev);
    await B.reload(); await sleep(200);
    rec('새로고침해도 최신 내용 유지', (await q(B)) === '외부에서 바뀐 최신 내용' && (await q(A)) === '외부에서 바뀐 최신 내용');
    rec('콘솔 오류 없음(1)', A.errs.length + B.errs.length === 0, A.errs.concat(B.errs).join('/'));
    await ctx.close();
  }

  // ---- 2. 두 탭에서 동시에 고친 경우: 덮어쓰지 않고 선택 + 복구함 보관 ----
  {
    const ctx = await newCtx(b);
    const A = await open(ctx), B = await open(ctx);
    await A.fill('#question', '공통 시작'); await sleep(500);
    await holdSave(B);
    await B.fill('#question', 'B가 고친 내용');           // B: 고쳤지만 아직 저장 전
    await A.fill('#question', 'A가 고친 내용'); await sleep(500); // A: 저장 완료
    rec('동시 수정 → B 탭에 선택 안내 막대', await B.isVisible('#syncBar'));
    rec('B 탭 내용은 덮어써지지 않음', (await q(B)) === 'B가 고친 내용');
    await B.click('#syncKeep'); await sleep(200);
    rec('“이 탭 내용 유지” → B 내용 저장', (await stored(B, KEY_DRAFT)).question === 'B가 고친 내용' && !(await B.isVisible('#syncBar')));
    let rc = await stored(B, KEY_RECOVER);
    rec('A 내용은 복구함에 보관', rc.length === 1 && rc[0].draft.question === 'A가 고친 내용' && rc[0].reason === 'other-tab', rc.map(r => r.draft.question).join(','));
    rec('A 탭(안 고친 상태)은 B 내용으로 갱신', (await q(A)) === 'B가 고친 내용');
    await releaseSave(B); await sleep(100);

    // 반대로 "다른 탭 내용 불러오기"
    await holdSave(B);
    await B.fill('#question', 'B 두 번째 수정');
    await A.fill('#question', 'A 두 번째 수정'); await sleep(500);
    await B.click('#syncLoad'); await sleep(200);
    rc = await stored(B, KEY_RECOVER);
    rec('“다른 탭 내용 불러오기” → A 내용 표시, B 내용은 복구함', (await q(B)) === 'A 두 번째 수정' && rc.some(r => r.draft.question === 'B 두 번째 수정' && r.reason === 'this-tab'));
    await releaseSave(B); await sleep(400);
    rec('불러온 뒤 B가 다시 덮어쓰지 않음', (await stored(B, KEY_DRAFT)).question === 'A 두 번째 수정');

    // 안내를 무시하고 계속 쓴 경우에도 보호
    await holdSave(B);
    await B.fill('#question', 'B 세 번째 수정');
    await A.fill('#question', 'A 세 번째 수정'); await sleep(500);
    await releaseSave(B); await sleep(200);
    rc = await stored(B, KEY_RECOVER);
    rec('안내를 무시하고 저장돼도 A 내용은 복구함에 보관', (await stored(B, KEY_DRAFT)).question === 'B 세 번째 수정' && rc.some(r => r.draft.question === 'A 세 번째 수정'));

    // 복구함 화면
    await B.click('#nav-saved'); await sleep(150);
    const cnt = rc.length;
    rec('저장함 탭에 복구함 표시', (await B.isVisible('#recoverCard')) && (await B.textContent('#recoverCount')) === cnt + '개', cnt + '개');
    await B.click('.recover-item >> nth=0 >> text=불러오기'); await sleep(200);
    const after = await stored(B, KEY_RECOVER);
    rec('복구함 불러오기 → 작성 중이던 내용도 복구함에 보관', (await q(B)) === 'A 세 번째 수정' && after.some(r => r.draft.question === 'B 세 번째 수정' && r.reason === 'before-restore'));
    await B.click('#nav-saved'); await sleep(100);
    const savedBefore = ((await stored(B, KEY_SAVED)) || []).length;
    const recBefore = (await stored(B, KEY_RECOVER)).length;
    await B.click('.recover-item >> nth=0 >> text=저장함에 저장'); await sleep(150);
    rec('복구함 → 저장함에 저장', ((await stored(B, KEY_SAVED)) || []).length === savedBefore + 1 && (await stored(B, KEY_RECOVER)).length === recBefore - 1);
    await B.click('.recover-item >> nth=0 >> text=삭제'); await sleep(150);
    rec('복구함 삭제(확인 후)', (await stored(B, KEY_RECOVER)).length === recBefore - 2 && B.dialogs.some(d => d.includes('복구함에서')));
    rec('A 탭 복구함 화면도 함께 갱신', (await A.evaluate(() => document.querySelector('#recoverCount').textContent)) === (recBefore - 2) + '개');
    rec('콘솔 오류 없음(2)', A.errs.length + B.errs.length === 0, A.errs.concat(B.errs).join('/'));
    await ctx.close();
  }

  // ---- 3. 복구함 최대 10개 · 같은 내용 중복 보관 안 함 ----
  {
    const seed = Array.from({ length: 10 }, (_, i) => ({ id: 'old' + i, at: Date.now() - i * 1000, reason: 'other-tab', draft: { question: '예전 보관 ' + i, answers: {} } }));
    const ctx = await newCtx(b, { storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: KEY_RECOVER, value: JSON.stringify(seed) }] }] } });
    const A = await open(ctx), B = await open(ctx);
    for (let i = 0; i < 2; i++) {
      await holdSave(B);
      await B.fill('#question', 'B 수정 ' + i);
      await A.fill('#question', '같은 A 내용'); await sleep(500);
      await releaseSave(B); await sleep(200);
    }
    const rc = await stored(A, KEY_RECOVER);
    rec('복구함 최대 10개 유지', rc.length === 10, rc.length + '개');
    rec('같은 내용은 한 번만 보관', rc.filter(r => r.draft.question === '같은 A 내용').length === 1 && rc[0].draft.question === '같은 A 내용');
    await ctx.close();
  }

  // ---- 4. 저장함 데이터 보호: 화면이 오래된 상태여도 다른 탭 기록을 지우지 않음 ----
  {
    const ctx = await newCtx(b);
    const A = await open(ctx);
    // A 화면에 반영되지 않은 저장 기록(다른 탭이 저장했지만 알림을 못 받은 상황)
    const addHidden = (p, id, qq) => p.evaluate(([k, id, qq]) => { const l = JSON.parse(localStorage.getItem(k) || '[]'); l.unshift({ id, createdAt: Date.now(), question: qq, answers: { claude: 'x' } }); localStorage.setItem(k, JSON.stringify(l)); }, [KEY_SAVED, id, qq]);
    await addHidden(A, 'other1', '다른 탭 기록 1');
    await A.fill('#question', 'A 기록'); await A.click('#nav-compare'); await A.click('#saveResult'); await sleep(100);
    let list = await stored(A, KEY_SAVED);
    rec('저장 시 다른 탭 기록 유지', list.some(i => i.id === 'other1') && list.some(i => i.question === 'A 기록'), list.length + '개');
    await addHidden(A, 'other2', '다른 탭 기록 2');
    await A.click('#nav-saved'); await sleep(100);
    rec('저장함 탭을 열면 최신 기록 표시', (await A.textContent('#savedCount')) === '3개');
    await addHidden(A, 'other3', '다른 탭 기록 3');
    await A.click('.saved-item:has-text("A 기록") >> text=삭제'); await sleep(100);
    list = await stored(A, KEY_SAVED);
    rec('삭제 시 다른 탭 기록 유지', list.length === 3 && ['other1', 'other2', 'other3'].every(id => list.some(i => i.id === id)) && !list.some(i => i.question === 'A 기록'));
    await addHidden(A, 'other4', '다른 탭 기록 4');
    A.dialogs.length = 0;
    const [dl] = await Promise.all([A.waitForEvent('download'), A.click('#exportJson')]);
    const data = JSON.parse(require('fs').readFileSync(await dl.path(), 'utf8'));
    rec('백업 파일에 다른 탭 기록까지 포함', data.items.length === 4);
    await addHidden(A, 'other5', '다른 탭 기록 5');
    await A.click('#deleteAll'); await sleep(100);
    rec('전체 삭제 확인창에 실제 개수 표시', A.dialogs.some(d => d.includes('5개')), A.dialogs.join(' / '));
    rec('콘솔 오류 없음(4)', A.errs.length === 0, A.errs.join('/'));
    await ctx.close();
  }

  // ---- 5. 설정·되돌리기 탭 간 반영, 1.x 형식(버전 정보 없는) 작성 내용 ----
  {
    const ctx = await newCtx(b, { storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: KEY_DRAFT, value: JSON.stringify({ question: '1.x 형식 작성 내용', answers: { claude: '답' } }) }] }] } });
    const A = await open(ctx), B = await open(ctx);
    rec('버전 정보 없는 1.x 작성 내용 불러오기', (await q(A)) === '1.x 형식 작성 내용' && (await q(B)) === '1.x 형식 작성 내용');
    await A.click('#themeBtn'); await A.click('#themeBtn'); await sleep(150);
    rec('테마 변경이 다른 탭에도 반영', (await B.getAttribute('html', 'data-theme')) === 'dark');
    await A.click('.ai-toggle.gemini span'); await sleep(150);
    rec('AI 끄기가 다른 탭에도 반영', !(await B.isVisible('.open-btn.gemini')) && !(await B.isChecked('.ai-toggle.gemini input')));
    await A.click('.ai-toggle.gemini span');
    await A.goto(BASE + '#channel/senior-tips'); await sleep(150);
    await openTools(A); await A.click('.task-btn[data-task="idea"]'); await sleep(200);
    rec('템플릿 적용(확인 후)이 다른 탭에 반영 + 되돌리기 막대', (await q(B)).includes('시니어 생활꿀팁') && (await B.isVisible('#undoBar')));
    await B.click('#undoBtn'); await sleep(200);
    rec('다른 탭에서 되돌리기 → 두 탭 모두 이전 내용', (await q(B)) === '1.x 형식 작성 내용' && (await q(A)) === '1.x 형식 작성 내용' && !(await A.isVisible('#undoBar')));
    const rc = await stored(A, KEY_RECOVER);
    rec('정상적인 탭 간 동기화로는 복구함이 쌓이지 않음', !rc || rc.length === 0, rc ? rc.length + '개' : '없음');
    rec('콘솔 오류 없음(5)', A.errs.length + B.errs.length === 0, A.errs.concat(B.errs).join('/'));
    await ctx.close();
  }

  // ---- 갤럭시 화면 크기별: 안내 막대·복구함 ----
  for (const [name, w, h] of [['Z Fold 커버', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼침', 884, 1104]]) {
    const seed = [{ id: 'x1', at: Date.now(), reason: 'other-tab', draft: { question: '아주 긴 보관 질문 '.repeat(10), answers: { claude: 'a' }, memo: 'm', channel: 'senior-policy', task: 'script' } }];
    const ctx = await newCtx(b, { viewport: { width: w, height: h }, storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: KEY_RECOVER, value: JSON.stringify(seed) }] }] } });
    const A = await open(ctx), B = await open(ctx);
    await holdSave(B); await B.fill('#question', 'B'); await A.fill('#question', 'A'); await sleep(500);
    const issues = [];
    const check = async (sel, label) => {
      const ov = await B.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (ov > 0) issues.push(`${label} 가로넘침 ${ov}px`);
      const bad = await B.$$eval(sel + ' button', es => es.filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); return [e.textContent.trim(), Math.round(r.height), Math.round(r.width), e.scrollWidth > e.clientWidth + 1]; }).filter(([, h, w, t]) => h < 44 || w < 44 || t));
      if (bad.length) issues.push(`${label}: ${bad.map(x => x.join(':')).join(', ')}`);
    };
    await check('#syncBar', '안내 막대');
    if (w === 360) await B.screenshot({ path: require('path').join(require('./lib').OUT, 'multitab-360-syncbar.png') });
    await B.click('#syncKeep'); await releaseSave(B); await sleep(200);
    await B.click('#nav-saved'); await sleep(150);
    await check('#recoverCard', '복구함');
    if (w === 360) await B.screenshot({ path: require('path').join(require('./lib').OUT, 'multitab-360-recover.png') });
    rec(`화면 ${name} (${w}px): 안내 막대·복구함`, issues.length === 0, issues.join(' | ') || '이상 없음');
    await ctx.close();
  }

  // ---- 6. 서비스 워커: tests 폴더·README는 캐시하지 않음 ----
  {
    const ctx = await newCtx(b);
    const p = await open(ctx, '');
    await p.evaluate(() => navigator.serviceWorker.ready); await p.reload(); await sleep(400);
    const r = await p.evaluate(async () => {
      const a = await fetch('tests/lib.js'); const c = await fetch('README.md'); const d = await fetch('tests/package.json');
      await new Promise(res => setTimeout(res, 300));
      const keys = (await (await caches.open('ai-triple-studio-v14')).keys()).map(x => new URL(x.url).pathname);
      return { status: [a.status, c.status, d.status], keys, controlled: !!navigator.serviceWorker.controller };
    });
    rec('테스트 파일은 서버에서 정상 응답(서비스 워커 통과)', r.controlled && r.status.every(s => s === 200), r.status.join(','));
    rec('tests 폴더·README·package 파일은 캐시에 없음', !r.keys.some(k => /\/tests\/|README\.md$|package\.json$/.test(k)), r.keys.length + '개 캐시');
    rec('앱 파일은 그대로 캐시', ['index.html', 'js/app.js', 'js/channels.js', 'css/style.css'].every(f => r.keys.some(k => k.endsWith(f))));
    await ctx.close();
  }

  await b.close();
  finish(results, 'multitab');
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
