/* 1.x 기존 기능 회귀 테스트 (82개)
 * 실행: node tests/run-all.js regression  (README의 '테스트 실행 방법' 참고) */
const { chromium } = require('playwright');
const fs = require('fs');
const { BASE, ORIGIN, OUT, fileUrl, finish } = require('./lib');
const results = [];
function rec(name, ok, detail='') { results.push({name, ok, detail}); console.log((ok?'PASS':'FAIL')+' | '+name+(detail?' | '+detail:'')); }

async function newCtx(b, opts={}) {
  const ctx = await b.newContext({ viewport:{width:360,height:780}, isMobile:true, hasTouch:true, deviceScaleFactor:1,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
    permissions:['clipboard-read','clipboard-write'], acceptDownloads:true, ...opts });
  // 외부 AI 사이트는 이 환경에서 접속 불가 → 요청을 가로채 URL만 기록
  ctx.popups = [];
  await ctx.route(/^https:\/\/(claude\.ai|chatgpt\.com|gemini\.google\.com)\//, r => { ctx.popups.push(r.request().url()); r.fulfill({status:200, body:'stub'}); });
  return ctx;
}
async function open(ctx, hash='#ask') {
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('console', m => (m.type()==='error' || /Content.Security.Policy|Refused to/i.test(m.text())) && p.errs.push(m.text()));
  p.on('dialog', d => d.accept());
  await p.goto(BASE + hash); await p.waitForTimeout(300);
  return p;
}
const clip = p => p.evaluate(() => navigator.clipboard.readText());
// 백업 불러오기: 파일 선택 → 미리보기에서 '불러오기' → 결과 창 닫기 (2-1단계부터 미리보기 확인 단계가 있음)
async function importFile(p, file) {
  await p.setInputFiles('#importFile', file); await p.waitForTimeout(300);
  for (let i = 0; i < 2; i++) { if (await p.isVisible('#modal')) { await p.click('#modalOk'); await p.waitForTimeout(250); } }
}
const toast = p => p.textContent('#toast');

(async () => {
  const b = await chromium.launch();
  let ctx = await newCtx(b);
  let p = await open(ctx);

  // ---- 질문 / 복사 ----
  await p.fill('#question', '테스트 질문입니다');
  rec('질문 글자 수 표시', (await p.textContent('#qCount')) === '9자', await p.textContent('#qCount'));
  await p.click('#copyQ');
  rec('질문 복사 → 클립보드', (await clip(p)) === '테스트 질문입니다');
  await p.fill('#question', '');
  await p.click('#copyQ');
  rec('빈 질문 복사 시 안내', (await toast(p)).includes('복사할 내용이 없습니다'));
  await p.click('#templates .chip >> nth=0');
  rec('템플릿 칩 삽입', (await p.inputValue('#question')).startsWith('다음 내용을 핵심만 3줄로 요약해 줘:'));
  await p.evaluate(() => navigator.clipboard.writeText('붙여넣은 질문'));
  await p.click('#pasteQ'); await p.waitForTimeout(200);
  rec('질문 붙여넣기 버튼', (await p.inputValue('#question')) === '붙여넣은 질문');

  // ---- C: 복사 → 창 열기 순서 ----
  await p.evaluate(() => {
    window.__order = [];
    const ex = document.execCommand.bind(document);
    document.execCommand = (c, ...a) => { const r = ex(c, ...a); if (c === 'copy') window.__order.push('copy:' + r); return r; };
    const wo = window.open.bind(window);
    window.open = (...a) => { window.__order.push('open'); return wo(...a); };
  });
  {
    const [pp] = await Promise.all([ctx.waitForEvent('page'), p.click('.open-btn[data-open="claude"]')]);
    const order = await p.evaluate(() => window.__order);
    rec('C: 질문 복사가 창 열기보다 먼저 실행', order[0] === 'copy:true' && order[1] === 'open', JSON.stringify(order));
    rec('C: 창을 연 뒤 클립보드에 질문', (await clip(p)) === '붙여넣은 질문');
    rec('C: 열기 직후 임시저장 즉시 기록', (await p.evaluate(() => JSON.parse(localStorage.getItem('ats.draft.v1')).question)) === '붙여넣은 질문');
    await pp.close();
  }
  // ---- AI 열기 ----
  const expect = { claude:'https://claude.ai/new', chatgpt:'https://chatgpt.com/', gemini:'https://gemini.google.com/app' };
  for (const k of Object.keys(expect)) {
    await p.evaluate(() => navigator.clipboard.writeText('x'));
    const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click(`.open-btn[data-open="${k}"]`)]);
    await pop.waitForLoadState().catch(()=>{});
    const opener = await pop.evaluate(() => window.opener === null).catch(()=>'n/a');
    rec(`${k} 열기 → 새 탭 URL`, pop.url() === expect[k], pop.url());
    rec(`${k} 열기 → opener 차단`, opener === true, String(opener));
    rec(`${k} 열기 → 질문 자동 복사`, (await clip(p)) === '붙여넣은 질문');
    rec(`${k} 열기 → 원래 화면 유지`, p.url().startsWith(BASE), p.url());
    await pop.close();
  }
  await p.check('#optPrefill');
  let [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('.open-btn[data-open="chatgpt"]')]);
  rec('자동 입력 옵션 ON → ChatGPT ?q=', pop.url() === 'https://chatgpt.com/?q=' + encodeURIComponent('붙여넣은 질문'), pop.url()); await pop.close();
  [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('.open-btn[data-open="claude"]')]);
  rec('자동 입력 옵션 ON → Claude ?q=', pop.url().startsWith('https://claude.ai/new?q='), pop.url()); await pop.close();
  [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('.open-btn[data-open="gemini"]')]);
  rec('자동 입력 옵션 ON → Gemini는 기본 주소', pop.url() === expect.gemini, pop.url()); await pop.close();
  await p.fill('#question', '가'.repeat(1600));
  [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('.open-btn[data-open="chatgpt"]')]);
  rec('1500자 초과 질문은 주소에 안 넣음', pop.url() === expect.chatgpt, pop.url().slice(0,60)); await pop.close();
  await p.uncheck('#optPrefill');
  await p.fill('#question', '수도는?');

  // ---- AI 선택 ----
  await p.click('.ai-toggle.gemini span');
  rec('Gemini 끄기 → 열기 버튼 숨김', !(await p.isVisible('.open-btn.gemini')));
  rec('Gemini 끄기 → 답변 카드 숨김', await p.$eval('.answer-card[data-ai="gemini"]', e => e.classList.contains('off')));
  await p.click('.ai-toggle.chatgpt span'); await p.click('.ai-toggle.claude span');
  rec('마지막 AI는 끌 수 없음', await p.isChecked('.ai-toggle.claude input'), await toast(p));
  await p.click('.ai-toggle.chatgpt span'); await p.click('.ai-toggle.gemini span');

  // ---- 비교 ----
  await p.click('#nav-compare');
  rec('비교 탭 질문 미리보기', (await p.textContent('#qPreview')) === '수도는?');
  await p.evaluate(() => navigator.clipboard.writeText('서울입니다.'));
  await p.click('.answer-card[data-ai="claude"] .act-paste'); await p.waitForTimeout(200);
  rec('답변 붙여넣기 버튼', (await p.inputValue('.answer-card[data-ai="claude"] textarea')) === '서울입니다.');
  await p.fill('.answer-card[data-ai="chatgpt"] textarea', '서울<script>alert(1)</script><img src=x onerror=alert(2)>');
  await p.fill('.answer-card[data-ai="gemini"] textarea', '서울특별시');
  rec('답변 개수 배지', (await p.textContent('#ansBadge')) === '3');
  await p.click('.answer-card[data-ai="gemini"] .act-copy');
  rec('답변 개별 복사', (await clip(p)) === '서울특별시');
  await p.click('.answer-card[data-ai="gemini"] .star');
  rec('최고 답변 표시', await p.$eval('.answer-card[data-ai="gemini"]', e => e.classList.contains('best')));
  await p.click('.answer-card[data-ai="claude"] .star');
  rec('최고 답변은 하나만', (await p.$$eval('.answer-card.best', es => es.length)) === 1);
  await p.fill('#memo', '결론 메모');
  await p.click('#copyResult');
  const res = await clip(p);
  rec('결과 전체 복사 형식', res.includes('【질문】\n수도는?') && res.includes('【Claude 답변】 ⭐최고\n서울입니다.') && res.includes('【나의 결론】\n결론 메모'), res.split('\n').length+'줄');

  // 꺼진 AI는 결과에서 제외, 다시 켜면 답변 복원
  await p.click('#nav-ask'); await p.click('.ai-toggle.chatgpt span'); await p.click('#nav-compare');
  await p.click('#copyResult');
  const resOff = await clip(p);
  rec('꺼진 AI 답변은 결과 복사에서 제외', !resOff.includes('ChatGPT') && resOff.includes('Gemini'), resOff.split('\n').length+'줄');
  await p.click('#nav-ask'); await p.click('.ai-toggle.chatgpt span'); await p.click('#nav-compare');
  rec('다시 켜면 답변 그대로 복원', (await p.inputValue('.answer-card[data-ai="chatgpt"] textarea')).startsWith('서울<script>'));

  // 하나씩 보기 + 스와이프
  await p.click('.seg-btn[data-view="single"]');
  const visibleCards = () => p.$$eval('.answer-card', es => es.filter(e => e.offsetParent).map(e => e.dataset.ai));
  rec('하나씩 보기', JSON.stringify(await visibleCards()) === '["claude"]', JSON.stringify(await visibleCards()));
  await p.evaluate(() => {
    const el = document.getElementById('answers');
    const t = (x) => new Touch({identifier:1, target:el, clientX:x, clientY:300});
    el.dispatchEvent(new TouchEvent('touchstart', {touches:[t(300)], changedTouches:[t(300)], bubbles:true}));
    el.dispatchEvent(new TouchEvent('touchend', {touches:[], changedTouches:[t(100)], bubbles:true}));
  });
  rec('왼쪽 스와이프 → 다음 AI', JSON.stringify(await visibleCards()) === '["chatgpt"]', JSON.stringify(await visibleCards()));
  await p.click('.st-btn[data-ai="gemini"]');
  rec('AI 탭 버튼 전환', JSON.stringify(await visibleCards()) === '["gemini"]');
  await p.click('.seg-btn[data-view="stack"]');

  // ---- 저장 ----
  await p.click('#saveResult');
  let saved = await p.evaluate(() => JSON.parse(localStorage.getItem('ats.saved.v1')));
  rec('브라우저 저장', saved.length === 1 && saved[0].question === '수도는?' && saved[0].best === 'claude');
  await p.fill('#memo', '수정된 메모'); await p.click('#saveResult');
  saved = await p.evaluate(() => JSON.parse(localStorage.getItem('ats.saved.v1')));
  rec('다시 저장 → 중복 없이 업데이트', saved.length === 1 && saved[0].memo === '수정된 메모' && !!saved[0].updatedAt);

  // 새로고침 후 유지
  await p.reload(); await p.waitForTimeout(300);
  rec('새로고침 후 임시저장 복원', (await p.inputValue('#memo')) === '수정된 메모' && (await p.inputValue('#question')) === '수도는?');
  rec('새로고침 후 #compare 탭 유지', await p.isVisible('#tab-compare'));

  await p.click('#newSession');
  rec('새로 시작 → 비움', (await p.inputValue('#question')) === '' && await p.isVisible('#tab-ask'));
  await p.fill('#question', '두번째 질문 바나나'); await p.click('#nav-compare');
  await p.fill('.answer-card[data-ai="chatgpt"] textarea', '노란 과일'); await p.click('#saveResult');

  await p.click('#nav-saved');
  rec('저장함 개수', (await p.textContent('#savedCount')) === '2개');
  const xss = await p.evaluate(() => window.__xss);
  rec('저장함 XSS(HTML 태그) 무해하게 표시', !(await p.$('.saved-list img')) && !(await p.$('.saved-list script')));
  await p.fill('#search', '바나나');
  rec('저장함 검색', (await p.$$('.saved-item')).length === 1);
  await p.fill('#search', '없는단어zz');
  rec('검색 결과 없음 안내', (await p.textContent('#emptySaved')).includes('검색 결과가 없습니다'));
  await p.fill('#search', '');
  await p.click('.saved-item >> nth=1 >> text=불러오기');
  rec('기록 불러오기', (await p.textContent('#qPreview')) === '수도는?' && (await p.inputValue('#memo')) === '수정된 메모');
  await p.click('#nav-saved');
  await p.click('.saved-item >> nth=0 >> text=복사');
  rec('저장함 기록 복사', (await clip(p)).includes('두번째 질문 바나나'));

  // ---- 백업 ----
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
  const bpath = OUT + '/backup.json'; await dl.saveAs(bpath);
  const backup = JSON.parse(fs.readFileSync(bpath, 'utf8'));
  rec('백업 파일 내려받기', backup.app === 'ai-triple-studio' && backup.items.length === 2, dl.suggestedFilename());

  await p.click('.saved-item >> nth=0 >> text=삭제');
  rec('기록 삭제', (await p.textContent('#savedCount')) === '1개');
  await p.click('#deleteAll');
  rec('전체 삭제', (await p.textContent('#savedCount')) === '0개');

  await importFile(p, bpath);
  rec('백업 불러오기(복원)', (await p.textContent('#savedCount')) === '2개', await toast(p));
  await importFile(p, bpath);
  rec('같은 백업 재복원 시 중복 없음', (await p.textContent('#savedCount')) === '2개', await toast(p));
  fs.writeFileSync(OUT + '/bad.json', '{not json');
  await p.setInputFiles('#importFile', OUT + '/bad.json'); await p.waitForTimeout(300);
  rec('잘못된 백업 파일 → 오류 안내', (await toast(p)).includes('읽을 수 없습니다'));
  rec('잘못된 백업 파일 → 실패 창 표시', (await p.isVisible('#modal')) && (await p.textContent('#modalTitle')).includes('불러오지 못했어요'));
  if (await p.isVisible('#modal')) await p.click('#modalOk');
  fs.writeFileSync(OUT + '/weird.json', JSON.stringify({items:[{id:'w1', createdAt:'abc', updatedAt:'xyz', question:{a:1}, answers:null, best:'evil'}]}));
  await importFile(p, OUT + '/weird.json');
  const weirdMeta = await p.textContent('.saved-item .meta');
  rec('이상한 날짜 값 백업 불러오기', !weirdMeta.includes('NaN'), weirdMeta.trim());

  // 테마
  await p.click('#themeBtn'); const t1 = await p.getAttribute('html','data-theme');
  await p.click('#themeBtn'); const t2 = await p.getAttribute('html','data-theme');
  await p.click('#themeBtn'); const t3 = await p.getAttribute('html','data-theme');
  rec('테마 전환(자동→밝게→어둡게→자동)', t1==='light' && t2==='dark' && t3===null, `${t1},${t2},${t3}`);
  const metas = () => p.evaluate(() => [...document.querySelectorAll('meta[name=theme-color]')].map(m=>m.content).join(','));
  await p.click('#themeBtn'); const mLight = await metas();
  await p.click('#themeBtn'); const mDark = await metas();
  await p.click('#themeBtn'); const mAuto = await metas();
  rec('테마별 상태바 색(theme-color) 갱신', mLight==='#4f46e5,#4f46e5' && mDark==='#111827,#111827' && mAuto==='#4f46e5,#111827', [mLight,mDark,mAuto].join(' | '));
  // 저장 공간 부족 흉내 → 목록이 늘어나지 않아야 함
  await p.click('#nav-compare'); await p.click('#newSession'); await p.fill('#question','용량 테스트'); await p.click('#nav-compare');
  const beforeCnt = await p.evaluate(() => JSON.parse(localStorage.getItem('ats.saved.v1')).length);
  await p.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); }; });
  await p.click('#saveResult');
  const warn = await toast(p);
  await p.evaluate(() => { Storage.prototype.setItem = window.__set; });
  await p.click('#nav-saved');
  rec('저장 실패 시 화면 목록 원상복구', (await p.textContent('#savedCount')) === beforeCnt + '개' && warn.includes('저장 공간'), warn);
  const big = OUT + '/big.json'; fs.writeFileSync(big, 'x'.repeat(11*1024*1024));
  await p.setInputFiles('#importFile', big); await p.waitForTimeout(200);
  rec('10MB 넘는 백업 파일 거부', (await toast(p)).includes('너무 큽니다'));
  if (await p.isVisible('#modal')) await p.click('#modalOk');
  rec('파일 선택 형식 제한 없음(안드로이드 .json 선택 문제 방지)', (await p.getAttribute('#importFile','accept')) === null);
  rec('콘솔 오류 없음(기능 테스트 중)', p.errs.length === 0, p.errs.join(' / '));

  // 손상된 저장 데이터로 시작해도 정상 동작
  {
    const pc = await open(ctx);
    await pc.evaluate(() => { localStorage.setItem('ats.draft.v1', '{"question":123,"answers":null,"best":"x"}'); localStorage.setItem('ats.prefs.v1', '{"enabled":{"claude":false,"chatgpt":false,"gemini":false},"theme":"weird"}'); localStorage.setItem('ats.saved.v1', '[null, 5, {"id":"ok1","question":"정상","answers":{}}]'); });
    await pc.reload(); await pc.waitForTimeout(300);
    const cnt = await pc.$$eval('.open-btn', es => es.filter(e => e.offsetParent).length);
    await pc.click('#nav-saved');
    rec('손상된 저장 데이터로 시작해도 정상 동작', pc.errs.length === 0 && cnt === 3 && (await pc.textContent('#savedCount')) === '1개', 'errs=' + pc.errs.join('/') + ' 열기버튼=' + cnt);
    await pc.evaluate(() => localStorage.clear()); await pc.close();
  }
  // ---- PWA ----
  const p2 = await open(ctx);
  await p2.evaluate(() => navigator.serviceWorker.ready); await p2.reload(); await p2.waitForTimeout(500);
  const ctrl = await p2.evaluate(() => !!navigator.serviceWorker.controller);
  const scope = await p2.evaluate(async () => (await navigator.serviceWorker.getRegistration()).scope);
  rec('서비스 워커 등록·제어', ctrl, scope);
  const cached = await p2.evaluate(async () => { const c = await caches.open('ai-triple-studio-v10'); return (await c.keys()).map(r => new URL(r.url).pathname); });
  rec('사전 캐시 파일', ['index.html','css/style.css','js/app.js','manifest.webmanifest','icons/icon-192.png','icons/icon-maskable-512.png','js/channels.js'].every(f => cached.some(c => c.endsWith(f))), cached.length+'개');
  const cdp = await ctx.newCDPSession(p2);
  const inst = await cdp.send('Page.getInstallabilityErrors');
  rec('설치 가능(크롬 installability)', inst.installabilityErrors.length === 0, JSON.stringify(inst.installabilityErrors));
  const man = await cdp.send('Page.getAppManifest');
  rec('manifest 파싱 오류 없음', (man.errors||[]).length === 0, JSON.stringify(man.errors));
  await ctx.setOffline(true);
  await p2.reload(); await p2.waitForTimeout(300);
  rec('오프라인 새로고침 후 화면 표시', await p2.isVisible('#question'));
  const off2 = await ctx.newPage(); await off2.goto(BASE + 'index.html#saved').catch(()=>{}); await off2.waitForTimeout(300);
  rec('오프라인에서 index.html#saved 열기', await off2.isVisible('#tab-saved').catch(()=>false));
  await off2.goto(BASE + '?utm=1').catch(()=>{});
  rec('오프라인에서 쿼리 붙은 주소 열기', await off2.isVisible('#tab-home').catch(()=>false));
  { const before = await off2.evaluate(()=>JSON.parse(localStorage.getItem('ats.saved.v1')||'[]').length); await off2.click('#nav-ask'); await off2.fill('#question','오프라인'); await off2.click('#nav-compare'); await off2.click('#saveResult'); const after = await off2.evaluate(()=>JSON.parse(localStorage.getItem('ats.saved.v1')).length); rec('오프라인 저장 기능', after === before + 1, before+'→'+after); }
  const missing = await off2.evaluate(async () => { try { const r = await fetch('icons/none.png'); return 'status ' + r.status; } catch (e) { return 'network error'; } }).catch(e => 'eval fail');
  rec('오프라인에서 없는 이미지 요청에 HTML을 주지 않음', missing === 'network error', missing);
  await ctx.setOffline(false);
  const r404 = await p2.evaluate(async () => { await fetch('nope.html'); const c = await caches.open('ai-triple-studio-v10'); const m = await c.match('nope.html'); return m ? m.status : null; });
  rec('404 응답은 캐시하지 않음', r404 === null, 'cached status=' + r404);
  await ctx.close();

  // ---- 화면 크기별 레이아웃 ----
  const sizes = [['Galaxy S24 (360)',360,780],['Galaxy S24+ (384)',384,832],['Galaxy S24 Ultra (412)',412,915],['Z Fold 커버 (344)',344,882],['Z Fold 펼침 (884)',884,1104],['Z Flip (412x919)',412,919]];
  for (const [name,w,h] of sizes) {
    const c = await newCtx(b, {viewport:{width:w,height:h}});
    const pg = await open(c);
    await pg.fill('#question','긴 질문 '.repeat(30));
    const issues = []; const notes = [];
    for (const tab of ['home','ask','compare','saved']) {
      await pg.click('#nav-'+tab); await pg.waitForTimeout(250);
      const ov = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (ov > 0) issues.push(`${tab} 가로넘침 ${ov}px`);
      const trunc = await pg.$$eval('.tab-panel.active .btn, .tab-panel.active .open-btn', es => es.filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.trim()));
      if (trunc.length) issues.push(`${tab} 잘린 버튼: ${trunc.join(',')}`);
      const small = await pg.$$eval('button, label.ai-toggle span', es => es.filter(e => e.offsetParent).map(e => [e.textContent.trim().slice(0,8), Math.round(e.getBoundingClientRect().height), Math.round(e.getBoundingClientRect().width)]).filter(([,h,w]) => h < 44 || w < 44));
      if (small.length) issues.push(`${tab} 44px 미만 터치영역: ${small.map(s=>s.join(':')).join(', ')}`);
      const multi = await pg.$$eval('.tab-panel.active .btn', es => es.filter(e => e.offsetParent).filter(e => { const r = document.createRange(); r.selectNodeContents(e); return r.getClientRects().length > 1; }).map(e => e.textContent.trim()));
      if (multi.length) notes.push(`${tab} 두 줄 버튼: ${multi.join(',')}`);
      await pg.screenshot({ path: `${OUT}/rv-${w}-${tab}.png` });
    }
    const zoomSafe = await pg.$$eval('textarea, input[type=search]', es => es.every(e => parseFloat(getComputedStyle(e).fontSize) >= 16));
    if (!zoomSafe) issues.push('입력칸 16px 미만');
    const navOverlap = await pg.evaluate(() => { window.scrollTo(0, 1e6); const last = [...document.querySelectorAll('.tab-panel.active .card')].pop().getBoundingClientRect(); return last.bottom > document.querySelector('.bottom-nav').getBoundingClientRect().top; });
    if (navOverlap) issues.push('맨 아래 카드가 하단 메뉴에 가려짐');
    rec(`레이아웃 ${name}`, issues.length === 0, (issues.concat(notes)).join(' | ') || '이상 없음');
    if (pg.errs.length) rec(`콘솔 오류 ${name}`, false, pg.errs.join('/'));
    await c.close();
  }

  // ---- file:// 로 직접 열기 ----
  const fc = await b.newContext({ viewport:{width:360,height:780}, isMobile:true, hasTouch:true });
  const fp = await fc.newPage(); const ferr = []; fp.on('pageerror', e => ferr.push(e.message)); fp.on('dialog', d=>d.accept());
  await fp.goto(fileUrl('#ask')); await fp.waitForTimeout(300);
  await fp.fill('#question','파일 모드'); await fp.click('#copyQ'); await fp.waitForTimeout(300);
  rec('file:// 직접 열기 → 화면·복사(대체 방식)', ferr.length === 0 && (await fp.textContent('#toast')).includes('복사했습니다'), (await fp.textContent('#toast')) + ferr.join('/'));
  await fp.click('#pasteQ'); await fp.waitForTimeout(1500);
  rec('file:// 붙여넣기 버튼(권한 없음) → 길게 누르기 안내', (await fp.textContent('#toast')).includes('길게 눌러'), await fp.textContent('#toast'));
  await fc.close();

  await b.close();
  finish(results, 'regression');
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
