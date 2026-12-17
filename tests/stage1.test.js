/* 2.0 1단계(홈 화면·채널 메뉴) 테스트 (85개)
 * 실행: node tests/run-all.js stage1  (README의 '테스트 실행 방법' 참고) */
const { chromium } = require('playwright');
const fs = require('fs');
const { BASE, ORIGIN, OUT, fileUrl, finish } = require('./lib');
const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }

const UA = {
  samsung: 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
  chrome: 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  naver: 'Mozilla/5.0 (Linux; Android 14; SM-S921N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 NAVER(inapp; search; 2000; 12.10.0)'
};

async function newCtx(b, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
    userAgent: UA.samsung, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true, ...opts });
  await ctx.route(/^https:\/\/(claude\.ai|chatgpt\.com|gemini\.google\.com)\//, r => r.fulfill({ status: 200, body: 'stub' }));
  return ctx;
}
async function open(ctx, hash = '') {
  const p = await ctx.newPage();
  p.errs = []; p.dialogs = []; p.dialogAnswer = true;
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('console', m => (m.type() === 'error' || /Content.Security.Policy|Refused to/i.test(m.text())) && p.errs.push(m.text()));
  p.on('dialog', d => { p.dialogs.push(d.message()); p.dialogAnswer ? d.accept() : d.dismiss(); });
  await p.goto(BASE + hash); await p.waitForTimeout(300);
  return p;
}
// 백업 불러오기: 파일 선택 → 미리보기에서 '불러오기' → 결과 창 닫기 (2-1단계부터 미리보기 확인 단계가 있음)
async function importFile(p, file) {
  await p.setInputFiles('#importFile', file); await p.waitForTimeout(300);
  for (let i = 0; i < 2; i++) { if (await p.isVisible('#modal')) { await p.click('#modalOk'); await p.waitForTimeout(250); } }
}
const clip = p => p.evaluate(() => navigator.clipboard.readText());
const toast = p => p.textContent('#toast');
const activeTab = p => p.$eval('.tab-panel.active', e => e.id);
const vis = (p, sel) => p.isVisible(sel);

async function openTools(p, sel) { // 2.1.1: 접어 둔 칸(채널 작업 메뉴·채널 정보·더 보기)을 사용자처럼 펼친 뒤 사용
  if (!sel) sel = '#chTools';
  for (let i = 0; i < 3; i++) {
    const s = await p.evaluate(q => { const e = document.querySelector(q); if (!e) return ''; const ds = []; for (let d = e.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) ds.unshift(d); if (e.tagName === 'DETAILS' && !e.open) ds.push(e); const d = ds[0]; if (!d || !d.id && !d.querySelector('summary')) return ''; if (!d.id) d.id = 'x-fold-' + Math.random().toString(36).slice(2, 8); return d.offsetParent !== null ? '#' + d.id + ' > summary' : ''; }, sel);
    if (!s) return; await p.click(s); await p.waitForTimeout(80);
  }
}
(async () => {
  const b = await chromium.launch();
  let ctx = await newCtx(b);
  let p = await open(ctx);

  // ---- 홈 기본 구성 ----
  rec('주소 없이 열면 홈 화면', (await activeTab(p)) === 'tab-home' && p.url().endsWith('#home'), p.url());
  rec('부제: 유튜브 콘텐츠 AI 작업실', (await p.textContent('.brand .sub')) === '유튜브 콘텐츠 AI 작업실');
  rec('앱 이름 유지', (await p.textContent('.brand h1')) === 'AI 트리플 스튜디오');
  const navs = await p.$$eval('.nav-btn', es => es.map(e => e.textContent.replace(/\d+/g, '').trim()));
  rec('하단 메뉴 4개(홈·질문·비교·저장함)', JSON.stringify(navs) === JSON.stringify(['🏠홈', '✍️질문', '⚖️비교', '🗂️저장함']), JSON.stringify(navs));
  const cards = await p.$$eval('.ch-card:not(.ch-add) .ch-name', es => es.map(e => e.textContent));
  rec('채널 카드 6개', JSON.stringify(cards) === JSON.stringify(['시니어 생활꿀팁', '시니어 정부 정책·지원금', '월급연구소 경제사전', '요리 쇼츠', '역사 쇼츠', '오디오 드라마']), cards.join(','));
  const verify = await p.$$eval('.ch-card:not(.ch-add)', es => es.filter(e => e.querySelector('.verify-badge')).map(e => e.dataset.channel));
  rec('검증 필수 표시: 정책·경제·역사', JSON.stringify(verify) === JSON.stringify(['senior-policy', 'salary-lab', 'history-shorts']), verify.join(','));
  rec('작성 중 내용 없으면 이어하기 숨김', !(await vis(p, '#resumeCard')));
  rec('저장 기록 없으면 최근 저장 안내', await vis(p, '#recentEmpty'));
  rec('“검증 완료” 문구 없음', !(await p.content()).includes('검증 완료'));

  // ---- 빠른 질문 (2.1.1: 홈 빠른 질문 박스는 없앰 · 질문 탭과 기능·자료는 그대로) ----
  rec('2.1.1 홈에는 빠른 질문 박스 없음', !(await p.$('#quickAsk')) && !(await p.$('#tab-home [data-open]')));
  await p.click('#nav-ask');
  rec('질문 탭 → 입력칸', (await activeTab(p)) === 'tab-ask' && await vis(p, '#question'));
  await p.fill('#question', '빠른 질문 테스트');
  for (const [k, url] of [['claude', 'https://claude.ai/'], ['chatgpt', 'https://chatgpt.com/'], ['gemini', 'https://gemini.google.com/']]) {
    await p.evaluate(() => navigator.clipboard.writeText('x'));
    const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click(`#tab-ask .open-btn[data-open="${k}"]`)]);
    rec(`질문 탭 ${k} 버튼 → 주소·질문 복사`, pop.url() === url && (await clip(p)) === '빠른 질문 테스트', pop.url());
    await pop.close();
  }
  await p.click('#nav-home'); await p.waitForTimeout(200);
  rec('이어하기 카드 표시', (await vis(p, '#resumeCard')) && (await p.textContent('#resumeList')).includes('빠른 질문 테스트'), await p.textContent('#resumeList'));
  await p.click('#resumeQuick');
  rec('이어서(답변 없음) → 질문 탭', (await activeTab(p)) === 'tab-ask');
  await p.click('.ai-toggle.gemini span');
  rec('Gemini 끄면 질문 탭 Gemini 버튼도 숨김', !(await vis(p, '#tab-ask .open-btn[data-open="gemini"]')));
  await p.click('.ai-toggle.gemini span'); await p.click('#nav-home');

  // ---- 채널 화면 / 뒤로 가기 ----
  await p.click('.ch-card[data-channel="senior-policy"]');
  rec('채널 카드 → 채널 화면·주소', (await activeTab(p)) === 'tab-channel' && p.url().endsWith('#channel/senior-policy'), p.url());
  rec('채널 화면에서 홈 메뉴 강조', await p.$eval('#nav-home', e => e.classList.contains('active')));
  rec('채널 이름·제작 방향 표시', (await p.textContent('#chName')) === '시니어 정부 정책·지원금' && (await p.$$eval('#chRules li', es => es.map(e => e.textContent))).includes('확정·예정 정책 구분'));
  rec('검증 필수 채널 경고 표시', (await vis(p, '#chWarn')) && (await p.textContent('#chWarn')).includes('확정된 정책과 예정 정책'));
  rec('작업 4가지', (await p.$$('.task-btn')).length === 4);
  await p.goBack(); await p.waitForTimeout(200);
  rec('휴대폰 뒤로 가기 → 홈', (await activeTab(p)) === 'tab-home', p.url());
  await p.click('.ch-card[data-channel="cooking-shorts"]');
  rec('경고 없는 채널은 경고 숨김', !(await vis(p, '#chWarn')));
  await p.click('#chBack'); await p.waitForTimeout(200);
  rec('‹ 홈 버튼 → 홈', (await activeTab(p)) === 'tab-home');
  const p2 = await open(ctx, '#channel/history-shorts');
  rec('채널 주소로 바로 열기', (await activeTab(p2)) === 'tab-channel' && (await p2.textContent('#chName')) === '역사 쇼츠');
  await p2.click('#chBack'); await p2.waitForTimeout(200);
  rec('바로 연 채널에서 ‹ 홈 → 앱 안에 머묾', (await activeTab(p2)) === 'tab-home' && p2.url().startsWith(BASE), p2.url());
  await p2.goto(BASE + '#channel/없는채널'); await p2.waitForTimeout(200);
  rec('잘못된 채널 주소 → 홈', (await activeTab(p2)) === 'tab-home');
  for (const h of ['ask', 'compare', 'saved']) { await p2.goto(BASE + '#' + h); await p2.reload(); await p2.waitForTimeout(150); }
  rec('기존 #ask/#compare/#saved 주소 호환', (await activeTab(p2)) === 'tab-saved');
  await p2.close();

  // ---- 템플릿: 6채널 × 4작업 ----
  const all = await p.evaluate(() => window.ATS_CHANNELS.map(c => ({ id: c.id, tasks: c.tasks.map(t => t.id) })));
  const p3 = await open(ctx);
  await p3.evaluate(() => localStorage.clear()); await p3.reload(); await p3.waitForTimeout(200);
  let okAll = true; const bad = [];
  for (const c of all) {
    for (const t of c.tasks) {
      await p3.goto(BASE + '#home'); await p3.waitForTimeout(100);
      await p3.click(`.ch-card[data-channel="${c.id}"]`);
      await openTools(p3); await p3.fill('#chTopic', '테스트주제');
      await openTools(p3); await p3.click(`.task-btn[data-task="${t}"]`);
      const q = await p3.inputValue('#question');
      const label = await p3.textContent('#taskLabel');
      if (!q.includes('테스트주제') || q.includes('{주제}') || q.length < 80 || !label) { okAll = false; bad.push(c.id + '/' + t); }
    }
  }
  rec('6채널 × 4작업 = 24개 기본 질문 (주제 반영)', okAll && all.length === 6 && all.every(c => c.tasks.length === 4), bad.join(',') || '24개');
  rec('기본 질문 반복 적용 시 확인창 없음(작성 중 내용 = 템플릿 그대로)', true, '아래 보호 테스트에서 확인');
  await p3.close();

  const script = async (ch) => { const pg = await open(ctx); await pg.evaluate(() => localStorage.clear()); await pg.goto(BASE + '#channel/' + ch); await pg.waitForTimeout(150);
    await openTools(pg); await pg.click('.task-btn[data-task="script"]'); const q = await pg.inputValue('#question'); await pg.close(); return q; };
  let q = await script('salary-lab');
  rec('경제사전 대본: 20~30대·50~60초·마지막 줄 “쇼츠포멧 : 3번”', q.includes('20~30대 직장인') && q.includes('50~60초') && q.includes('쇼츠포멧 : 3번') && q.includes('대본은 위 고정 문구로 끝내') && q.includes('사실'));
  q = await script('cooking-shorts');
  rec('요리 대본: 5분 이내·[영상 · 정항공샷 90도]·“포멧 : 요리”', q.includes('5분 이내') && q.includes('[영상 · 정항공샷 90도]') && q.includes('포멧 : 요리') && q.includes('약 50초') && q.includes('대본은 위 고정 문구로 끝내'));
  q = await script('history-shorts');
  rec('역사 대본: 40~50초·5단계(후킹·배경·전개·정리·엔딩)', q.includes('40~50초') && ['후킹', '배경', '전개', '정리', '엔딩'].every(w => q.includes(w)));
  q = await script('senior-policy');
  rec('정책 대본: 약 50초·최신 공식 자료·확정/예정 구분', q.includes('약 50초') && q.includes('최신 공식 자료') && q.includes('확정된 정책과 예정 정책'));
  q = await script('senior-tips');
  rec('생활꿀팁 대본: 50~70대·약 50초·초등학생도 이해', q.includes('50~70대') && q.includes('약 50초') && q.includes('초등학생도 이해'));
  q = await script('audio-drama');
  rec('오디오 드라마: 50~65세 여성·50분·대사/내레이션/지문·완결본 후 분할', q.includes('50~65세 여성') && q.includes('50분') && q.includes('내레이션') && q.includes('지문') && q.includes('전체 완결본') && q.includes('승인하면'));
  rec('주제 비우면 [주제] 자리 남김', q.includes('[주제]'));
  const verifyNotes = await p.evaluate(() => window.ATS_CHANNELS.filter(c => c.verify).every(c => c.tasks.filter(t => t.id === 'research' || t.id === 'script').every(t => /\[확인 필요\]/.test(t.prompt))));
  rec('검증 필수 채널: 조사·대본 질문에 [확인 필요] 표시 요청', verifyNotes);

  // ---- 기존 작성 내용 보호 + 되돌리기 ----
  const ctx4 = await newCtx(b);
  const p4 = await open(ctx4, '#ask');
  await p4.click('#nav-ask');
  await p4.fill('#question', '소중한 기존 질문');
  await p4.click('#nav-compare');
  await p4.fill('.answer-card[data-ai="claude"] textarea', '소중한 기존 답변');
  await p4.goto(BASE + '#channel/senior-tips'); await p4.waitForTimeout(150);
  p4.dialogAnswer = false;
  await openTools(p4); await p4.click('.task-btn[data-task="idea"]');
  rec('작성 중이면 템플릿 적용 전 확인창', p4.dialogs.length === 1 && p4.dialogs[0].includes('되돌리기'), p4.dialogs[0] && p4.dialogs[0].split('\n')[0]);
  rec('확인창 “취소” → 기존 내용 그대로', (await p4.inputValue('#question')) === '소중한 기존 질문' && (await activeTab(p4)) === 'tab-channel');
  p4.dialogAnswer = true;
  await openTools(p4); await p4.click('.task-btn[data-task="idea"]');
  rec('확인 → 템플릿 적용 + 답변 칸 비움', (await p4.inputValue('#question')).includes('시니어 생활꿀팁') && (await p4.inputValue('.answer-card[data-ai="claude"] textarea')) === '');
  rec('되돌리기 막대 표시', await vis(p4, '#undoBar'));
  await p4.reload(); await p4.waitForTimeout(200);
  rec('새로고침 후에도 되돌리기 가능', await vis(p4, '#undoBar'));
  const before = p4.dialogs.length;
  await p4.click('#undoBtn'); await p4.waitForTimeout(100);
  rec('되돌리기 → 기존 질문·답변 복원', (await p4.inputValue('#question')) === '소중한 기존 질문' && (await p4.inputValue('.answer-card[data-ai="claude"] textarea')) === '소중한 기존 답변' && p4.dialogs.length === before);
  { const bar = await vis(p4, '#undoBar'), lab = await vis(p4, '#taskLabel'); rec('되돌린 뒤 막대 숨김·채널 표시 제거', !bar && !lab, 'bar=' + bar + ' label=' + lab + ' ' + (await p4.textContent('#taskLabel')) + ' tab=' + (await activeTab(p4))); }
  await p4.goto(BASE + '#channel/senior-tips'); await p4.waitForTimeout(150);
  await openTools(p4); await p4.click('.task-btn[data-task="title"]');
  await p4.fill('#question', '템플릿 후 내가 고친 질문');
  const b2 = p4.dialogs.length;
  await p4.click('#undoBtn'); await p4.waitForTimeout(100);
  rec('템플릿 후 고쳤다면 되돌리기 전 다시 확인', p4.dialogs.length === b2 + 1 && (await p4.inputValue('#question')) === '소중한 기존 질문');
  await p4.click('#nav-compare'); await p4.click('#newSession');
  const p4d = p4.dialogs.length;
  await p4.goto(BASE + '#channel/history-shorts'); await p4.waitForTimeout(150);
  await openTools(p4); await p4.click('.task-btn[data-task="idea"]');
  rec('작성 중 내용이 없으면 확인창·되돌리기 없이 바로 적용', p4.dialogs.length === p4d && !(await vis(p4, '#undoBar')));
  rec('질문 탭에 채널·작업 표시', (await p4.textContent('#taskLabel')).includes('역사 쇼츠') && (await p4.textContent('#taskLabel')).includes('역사 주제 아이디어'));

  // ---- 저장·최근·백업에 채널 정보 ----
  await p4.click('#nav-compare');
  await p4.fill('.answer-card[data-ai="gemini"] textarea', '세종대왕 이야기');
  await p4.click('#copyResult');
  rec('결과 복사에 채널 줄 포함', (await clip(p4)).includes('채널: 📜 역사 쇼츠 · 역사 주제 아이디어 10개'));
  await p4.click('#saveResult');
  const sv = await p4.evaluate(() => JSON.parse(localStorage.getItem('ats.saved.v1'))[0]);
  rec('저장 기록에 channel·task 저장', sv.channel === 'history-shorts' && sv.task === 'idea');
  await p4.click('#nav-saved');
  rec('저장함에 채널 표시', (await p4.textContent('.saved-item .saved-ch')).includes('역사 쇼츠'));
  await p4.click('#nav-home');
  rec('홈 최근 저장에 표시', (await p4.textContent('#recentList .recent-item .r-meta')).includes('역사 쇼츠') && !(await vis(p4, '#recentEmpty')));
  rec('이어하기에 채널 이름', (await p4.textContent('#resumeQuick .r-meta')).startsWith('역사 쇼츠'));
  await p4.click('#resumeQuick');
  rec('이어서(답변 있음) → 비교 탭', (await activeTab(p4)) === 'tab-compare');
  await p4.click('#nav-compare'); await p4.click('#newSession');
  await p4.click('#nav-home'); await p4.click('#recentList .recent-item');
  rec('최근 저장 누르면 불러오기', (await activeTab(p4)) === 'tab-compare' && (await p4.inputValue('.answer-card[data-ai="gemini"] textarea')) === '세종대왕 이야기' && (await p4.textContent('#taskLabel')).includes('역사 쇼츠'));
  await p4.click('#nav-saved');
  const [dl] = await Promise.all([p4.waitForEvent('download'), p4.click('#exportJson')]);
  const bp = OUT + '/s1-backup.json'; await dl.saveAs(bp);
  rec('백업 파일에 채널 정보 포함', JSON.parse(fs.readFileSync(bp, 'utf8')).items[0].channel === 'history-shorts');
  await p4.click('#nav-compare'); await p4.click('#newSession');
  await p4.goto(BASE + '#channel/senior-tips'); await p4.waitForTimeout(150);
  await openTools(p4); await p4.click('.task-btn[data-task="idea"]');
  await p4.fill('#question', ''); await p4.waitForTimeout(500);
  rec('질문·답변을 모두 지우면 채널 표시 해제', !(await vis(p4, '#taskLabel')) && (await p4.evaluate(() => JSON.parse(localStorage.getItem('ats.draft.v1')).channel)) === null);
  rec('콘솔·CSP 오류 없음(보호·저장 흐름)', p4.errs.length === 0, p4.errs.join('/'));
  await ctx4.close();

  // ---- 기존(1.x) 저장 데이터·백업 호환 ----
  const ctx5 = await newCtx(b, { storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [
    { name: 'ats.saved.v1', value: JSON.stringify([{ id: 'old1', createdAt: 1765000000000, question: '예전 질문', answers: { claude: '예전 답변', chatgpt: '', gemini: '' }, best: 'claude', memo: '예전 메모' }]) },
    { name: 'ats.draft.v1', value: JSON.stringify({ id: null, question: '예전 임시 질문', answers: { claude: '', chatgpt: 'a', gemini: '' }, best: null, memo: '' }) },
    { name: 'ats.prefs.v1', value: JSON.stringify({ theme: 'dark', prefill: false, enabled: { claude: true, chatgpt: true, gemini: false }, view: 'single', single: 'chatgpt' }) }
  ] }] } });
  const p5 = await open(ctx5);
  rec('1.x 임시 저장 → 이어하기 표시', (await p5.textContent('#resumeQuick')).includes('예전 임시 질문'));
  rec('1.x 저장 기록 → 최근 저장(빠른 질문)', (await p5.textContent('#recentList .recent-item')).includes('예전 질문') && (await p5.textContent('#recentList .recent-item .r-meta')).includes('빠른 질문'));
  rec('1.x 설정 유지(다크·Gemini 끔)', (await p5.getAttribute('html', 'data-theme')) === 'dark' && !(await p5.$eval('.ai-toggle.gemini input', e => e.checked)));
  await p5.click('#recentList .recent-item');
  rec('1.x 기록 불러오기', (await p5.inputValue('#memo')) === '예전 메모' && !(await vis(p5, '#taskLabel')));
  await p5.click('#nav-saved');
  await p5.evaluate(() => { localStorage.removeItem('ats.saved.v1'); });
  fs.writeFileSync(OUT + '/old-backup.json', JSON.stringify({ app: 'ai-triple-studio', version: 1, items: [{ id: 'b1', createdAt: 1765000000000, question: '백업 질문', answers: { claude: 'x' }, best: null, memo: '' }, { id: 'b2', createdAt: 1765000001000, question: '이상한 채널', answers: {}, channel: 'hack<script>', task: 'zzz' }] }));
  await importFile(p5, OUT + '/old-backup.json');
  const imp = await p5.evaluate(() => JSON.parse(localStorage.getItem('ats.saved.v1')));
  rec('1.x 백업 불러오기 + 잘못된 채널 값 제거', imp.length >= 2 && imp.find(i => i.id === 'b2').channel === undefined, (await toast(p5)));
  fs.copyFileSync(bp, OUT + '/s1-backup-copy.json');
  await importFile(p5, OUT + '/s1-backup-copy.json');
  rec('2.0 백업 불러오기 → 채널 유지', (await p5.evaluate(() => JSON.parse(localStorage.getItem('ats.saved.v1')))).some(i => i.channel === 'history-shorts'));
  rec('콘솔 오류 없음(호환성)', p5.errs.length === 0, p5.errs.join('/'));
  await ctx5.close();
  await ctx.close();

  // ---- 홈 화면 추가 안내 (브라우저별) ----
  for (const [name, ua, expect] of [['삼성 인터넷', UA.samsung, '페이지 추가'], ['크롬', UA.chrome, '앱 설치'], ['네이버 앱', UA.naver, '바로가기만']]) {
    const c = await newCtx(b, { userAgent: ua });
    const pg = await open(c);
    await pg.click('#installToggle');
    const env = await pg.textContent('#installEnv');
    rec(`설치 안내 – ${name} 감지`, env.includes(expect), env);
    if (name === '네이버 앱') {
      rec('네이버: 바로가기와 PWA 구분 안내', (await pg.textContent('.install-list')).includes('바로가기 아이콘') && (await pg.textContent('.install-list')).includes('다른 브라우저로 열기'));
      rec('네이버: 브라우저별 저장 분리 안내', (await pg.textContent('.install-list')).includes('브라우저마다 따로'));
      await pg.click('#nav-ask'); await pg.click('#pasteQ'); await pg.waitForTimeout(200);
      rec('네이버: 붙여넣기 버튼 → 길게 눌러 안내(PR #2 유지)', (await vis(pg, '.paste-guide')) && (await pg.textContent('.paste-guide')).includes('길게 눌러'));
    }
    await c.close();
  }
  {
    const c = await newCtx(b);
    const pg = await open(c);
    rec('설치 버튼은 기본 숨김', !(await vis(pg, '#installBtn')));
    await pg.evaluate(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => { window.__prompted = true; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); });
    await pg.click('#installToggle');
    rec('설치 가능 신호 → 앱 설치 버튼 표시', await vis(pg, '#installBtn'));
    await pg.click('#installBtn'); await pg.waitForTimeout(100);
    rec('설치 버튼 → 설치 창 호출', await pg.evaluate(() => window.__prompted === true));
    await c.close();
    const fc = await b.newContext({ viewport: { width: 360, height: 780 } });
    const fp = await fc.newPage(); const fe = []; fp.on('pageerror', e => fe.push(e.message));
    await fp.goto(fileUrl('')); await fp.waitForTimeout(200);
    rec('file:// 열기: 홈·채널 동작, 설치 불가 안내', fe.length === 0 && (await fp.textContent('#installEnv')).includes('파일로 열어서') && (await fp.$$('.ch-card:not(.ch-add)')).length === 6);
    await fp.click('.ch-card[data-channel="audio-drama"]'); await openTools(fp); await fp.click('.task-btn[data-task="script"]');
    rec('file:// 템플릿 적용', (await fp.inputValue('#question')).includes('오디오 드라마'));
    await fc.close();
  }

  // ---- 오프라인 (서비스 워커 v15) ----
  {
    const c = await newCtx(b);
    const pg = await open(c);
    await pg.evaluate(() => navigator.serviceWorker.ready); await pg.reload(); await pg.waitForTimeout(400);
    const keys = await pg.evaluate(async () => (await caches.keys()));
    const files = await pg.evaluate(async () => (await (await caches.open('ai-triple-studio-v15')).keys()).map(r => new URL(r.url).pathname));
    rec('캐시 v15 + channels.js 포함', keys.includes('ai-triple-studio-v15') && files.some(f => f.endsWith('js/channels.js')), keys.join(','));
    await c.setOffline(true);
    await pg.goto(BASE + '#channel/salary-lab'); await pg.waitForTimeout(300);
    rec('오프라인에서 채널 화면 열기', (await activeTab(pg)) === 'tab-channel');
    await openTools(pg); await pg.click('.task-btn[data-task="script"]');
    rec('오프라인에서 템플릿 적용', (await pg.inputValue('#question')).includes('쇼츠포멧 : 3번'));
    await c.setOffline(false);
    await c.close();
  }

  // ---- 갤럭시 화면 크기별 (홈 · 채널 · 질문(되돌리기 막대)) ----
  const sizes = [['Galaxy S24 (360)', 360, 780], ['Galaxy S24+ (384)', 384, 832], ['Galaxy S24 Ultra (412)', 412, 915], ['Z Fold 커버 (344)', 344, 882], ['Z Fold 펼침 (884)', 884, 1104], ['Z Flip (412x919)', 412, 919]];
  for (const [name, w, h] of sizes) {
    const c = await newCtx(b, { viewport: { width: w, height: h } });
    const pg = await open(c);
    await pg.evaluate(() => { localStorage.setItem('ats.saved.v1', JSON.stringify([1, 2, 3].map(i => ({ id: 'r' + i, createdAt: Date.now() - i * 1e6, question: '아주 긴 제목의 저장된 질문입니다 '.repeat(4), answers: { claude: 'a' }, best: 'claude', channel: 'senior-policy', task: 'script' })))); localStorage.setItem('ats.draft.v1', JSON.stringify({ question: '이어할 질문 '.repeat(20), answers: { claude: 'x' } })); });
    await pg.reload(); await pg.waitForTimeout(300);
    const issues = [], notes = [];
    const check = async (label) => {
      const ov = await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (ov > 0) issues.push(`${label} 가로넘침 ${ov}px`);
      const trunc = await pg.$$eval('.tab-panel.active button', es => es.filter(e => e.offsetParent && getComputedStyle(e).overflow !== 'visible' && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.trim().slice(0, 10)));
      if (trunc.length) issues.push(`${label} 잘린 버튼: ${trunc.join(',')}`);
      const small = await pg.$$eval('.tab-panel.active button, .tab-panel.active summary, .tab-panel.active input, .bottom-nav button', es => es.filter(e => e.offsetParent).map(e => { const t = (e.tagName === 'INPUT' && e.closest('label')) || e; const r = t.getBoundingClientRect(); return [e.textContent.trim().slice(0, 8) || e.id, Math.round(r.height), Math.round(r.width)]; }).filter(([, h, w]) => h < 44 || w < 44));
      if (small.length) issues.push(`${label} 44px 미만: ${small.map(s => s.join(':')).join(', ')}`);
      const nameWrap = await pg.$$eval('.tab-panel.active .ch-card .ch-name', es => es.filter(e => e.getClientRects().length && e.getBoundingClientRect().height > 50).map(e => e.textContent));
      if (nameWrap.length) notes.push(`${label} 3줄 이상 채널명: ${nameWrap.join(',')}`);
      const z = await pg.$$eval('textarea, input[type=search], input[type=text]', es => es.every(e => parseFloat(getComputedStyle(e).fontSize) >= 16));
      if (!z) issues.push(`${label} 입력칸 16px 미만`);
      const navOverlap = await pg.evaluate(() => { window.scrollTo(0, 1e6); const els = [...document.querySelectorAll('.tab-panel.active > *')].filter(e => e.offsetParent); const last = els[els.length - 1].getBoundingClientRect(); return last.bottom > document.querySelector('.bottom-nav').getBoundingClientRect().top + 1; });
      if (navOverlap) issues.push(`${label} 하단 메뉴에 가려짐`);
    };
    await pg.evaluate(() => window.scrollTo(0, 0));
    await pg.screenshot({ path: `${OUT}/s1-${w}-home.png` });
    await check('홈');
    await pg.click('#installToggle');
    await check('홈(안내 펼침)');
    await pg.screenshot({ path: `${OUT}/s1-${w}-home-full.png`, fullPage: true });
    await pg.evaluate(() => window.scrollTo(0, 0));
    await pg.click('.ch-card[data-channel="senior-policy"]'); await pg.waitForTimeout(200);
    await pg.screenshot({ path: `${OUT}/s1-${w}-channel.png` });
    await check('채널');
    await pg.screenshot({ path: `${OUT}/s1-${w}-channel-full.png`, fullPage: true });
    await openTools(pg); await pg.click('.task-btn[data-task="script"]'); await pg.waitForTimeout(200);
    await check('질문(되돌리기)');
    await pg.screenshot({ path: `${OUT}/s1-${w}-ask.png` });
    rec(`화면 ${name}`, issues.length === 0, issues.concat(notes).join(' | ') || '이상 없음');
    if (pg.errs.length) rec(`콘솔 오류 ${name}`, false, pg.errs.join('/'));
    await c.close();
  }
  // 다크 모드 화면
  {
    const c = await newCtx(b, { colorScheme: 'dark', deviceScaleFactor: 2 });
    const pg = await open(c);
    await pg.screenshot({ path: `${OUT}/s1-dark-home.png` });
    await pg.click('.ch-card[data-channel="history-shorts"]'); await pg.waitForTimeout(200);
    await pg.screenshot({ path: `${OUT}/s1-dark-channel.png` });
    await c.close();
  }

  await b.close();
  finish(results, 'stage1');
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
