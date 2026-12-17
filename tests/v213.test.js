/* 2.1.3 편의성 개선 테스트 (ATS-213-UX 11개 항목 · 콩이 승인 조건 ①~⑦)
 *  ① 채널 설정 최소 입력(이름만 필수) ② AI 답변 한 번 붙여넣기로 설정 채우기(기기 안 해석·허용 항목만·빈값 덮어쓰기 금지)
 *  ③ 미리보기·명시 저장 ④ AI 이름 누르면 질문 복사하고 바로 열기 ⑤ 단계 바로 아래 비교란 ⑥ 붙여넣기·비교·종합·저장 한 화면
 *  ⑦ 하던 작업 우선 이어하기 ⑧ 저장 실패·인터넷 끊김 표시, 종료·화면 전환 때 저장 ⑨ 주제 선정 뒤 그 채널 추천만 비우고 이전 기록 보관
 *  ⑩ 등록 직전 최신 주제 목록·저장된 프로젝트로 중복 검사 ⑪ 원터치 복사·붙여넣기 유지 (복사 대상만)
 *  · 고정 문구 · 백업·복원 · 여러 탭 · 화면 344·360·390·412·884px 라이트·다크
 * 실행: node tests/run-all.js v213  (README의 '테스트 실행 방법' 참고)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터·실제 영상 제목 없음) */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { BASE, OUT, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_TP = 'ats.topics.v1', KEY_CH = 'ats.channels.v1', KEY_SAVED = 'ats.saved.v1', KEY_RECO = 'ats.reco.v1', KEY_PJ = 'ats.projects.v1', KEY_DRAFT = 'ats.draft.v1';
const UA = 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Mobile Safari/537.36';

async function newCtx(b, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
    userAgent: UA, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true, ...opts });
  await ctx.route(/^https:\/\/(claude\.ai|chatgpt\.com|gemini\.google\.com)\//, r => r.fulfill({ status: 200, body: 'stub' }));
  return ctx;
}
async function open(ctx, hash = '') {
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.errs = []; p.dialogs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !/intent:\/\//.test(m.text())) p.errs.push(m.text()); });
  p.on('dialog', d => { p.dialogs.push(d.message()); d.accept(); });
  await p.goto(BASE + hash); await p.waitForTimeout(300);
  return p;
}
const stored = (p, k) => p.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), k);
const raw = (p, k) => p.evaluate(key => localStorage.getItem(key), k);
const topics = async (p, ch) => ((await stored(p, KEY_TP)) || { byCh: {} }).byCh[ch] || [];
const projects = async p => ((await stored(p, KEY_PJ)) || { list: [] }).list;
const chans = async p => ((await stored(p, KEY_CH)) || { list: [] }).list;
const clip = p => p.evaluate(() => navigator.clipboard.readText());
const setClip = (p, t) => p.evaluate(v => navigator.clipboard.writeText(v), t);
const curPid = p => p.evaluate(() => (location.hash.match(/#project\/(\w+)/) || [])[1] || '');
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }
async function setVal(p, sel, v) { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v); await sleep(120); }
async function goManage(p) { await p.click('#nav-home'); await sleep(120); await p.click('#openManage'); await sleep(150); }
async function restoreReco(g) {
  if (await g.isVisible('#recoOpen')) { await g.click('#recoOpen'); await sleep(200); }
  await g.$eval('#recoHist', e => { e.open = true; }); await sleep(100);
  await g.click('#recoHistList [data-reco-hist]'); await sleep(400);
}

// 가짜 기존 기록 (기본 채널 일부에 완료 주제)
function seed(now) {
  let n = 0;
  const mk = (title, status) => ({ id: 's' + (n++).toString(36) + 'x', title, memo: '', status, prev: '', createdAt: now - 100000 + n, updatedAt: now - 100000 + n, doneAt: status === 'done' ? now - 50000 : 0 });
  return { v: 1, _rev: 2, cur: {}, byCh: {
    'senior-tips': ['예시 꿀팁 하나', '예시 꿀팁 둘', '예시 꿀팁 셋'].map(t => mk(t, 'done')),
    'cooking-shorts': ['예시 김치볶음밥', '예시 계란말이'].map(t => mk(t, 'done')),
    'history-shorts': ['예시 유래 지우개', '예시 유래 클립'].map(t => mk(t, 'done'))
  } };
}
const AI_SETUP = [
  '네, 정리했어요.',
  '[채널 설정 시작]',
  '채널 이름: 예시 건강 쇼츠',
  '채널 설명: 50~70대를 위한 쉬운 건강 상식',
  '주제 입력칸 이름: 없음',
  '주요 시청자 연령: 50~70대',
  '주요 시청자 성별: 여성 중심',
  '콘텐츠 분야: 건강',
  '영상 유형: 쇼츠',
  '영상 길이: 약 50초',
  '이미지·영상 제작: 아무거나 다',
  '대상 나이: 30~40대',
  '대본 구성:',
  '- 관심 끌기',
  '- 핵심 3가지',
  '- 정리',
  '마지막 줄 고정 문구: 쇼츠포멧 : 3번',
  '촬영 방법: [영상 · 정항공샷 90도]',
  '금지 표현: 없음',
  '사실 검증 필수: 예',
  '<img src=x onerror="window.__xss=1">: 위험한 줄',
  '[채널 설정 끝]',
  '도움이 되었길 바라요!'
].join('\n');

(async () => {
  const b = await chromium.launch();
  try {
    // ===== ①②③ 채널 설정 최소 입력 · AI 답변 한 번 붙여넣기 · 미리보기·명시 저장 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await p.evaluate(({ tp }) => localStorage.setItem('ats.topics.v1', JSON.stringify(tp)), { tp: seed(Date.now()) });
      await p.reload(); await sleep(300);
      const ch0 = await raw(p, KEY_CH), tp0 = await raw(p, KEY_TP);
      await goManage(p); await p.click('#manageAdd'); await sleep(200);
      const basic = await p.$$eval('#secb-basic [data-wrap]', a => a.map(e => e.dataset.wrap));
      rec('① 새 채널: 처음 펼친 칸은 이름·설명 두 개뿐 (이름만 필수)', basic.join() === 'name,desc' && (await p.textContent('#secb-basic')).includes('필수는 이 칸 하나'), basic.join());
      const openSecs = await p.$$eval('#chEditForm .fold-btn[aria-expanded="true"]', a => a.map(e => e.closest('.fold-sec').id));
      rec('① 나머지 설정(아이콘·형식·대본 규칙·검증 등)은 모두 접혀 있음', openSecs.join() === 'sec-basic' && !!(await p.$('#sec-look [data-wrap="emoji"]')), openSecs.join());
      rec('② AI 채우기 카드가 기본 정보 바로 아래', await p.evaluate(() => document.getElementById('sec-basic').nextElementSibling.id === 'chAiFill'));
      // 이름 없이 저장 → 막음
      await p.click('#chEditSave'); await sleep(200);
      rec('① 이름 없이 저장하면 막고 안내 (다른 항목은 비워도 됨)', (await p.textContent('#chEditNotice')).includes('채널 이름은 꼭 필요') && (await raw(p, KEY_CH)) === ch0);
      // 질문 만들기 · 복사하고 AI 열기
      await p.fill('#f-name', '예시 건강 쇼츠');
      await p.fill('#chAiIdea', '50대 건강 상식');
      const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-chai-open="chatgpt"]')]);
      await sleep(300);
      const q = await clip(p);
      rec('② 질문 복사하고 ChatGPT 열기: 새 창(https://chatgpt.com) + 질문 복사', /chatgpt\.com/.test(pop.url()) && q.includes('채널 이름: 예시 건강 쇼츠') && q.includes('채널 소개: 50대 건강 상식'), pop.url());
      rec('② 질문에 정해진 답변 형식(시작·끝 표시·항목 이름·보기)과 “모르면 없음, 지어내지 마” 지시', q.includes('[채널 설정 시작]') && q.includes('[채널 설정 끝]') && q.includes('주요 시청자 성별: (성별 무관 / 여성 중심 / 남성 중심)') && q.includes('마지막 줄 고정 문구:') && q.includes('“없음”') && q.includes('지어내지 마'));
      await pop.close();
      rec('② AI 앱에 다녀와도 쓰던 이름 유지 (설정 화면 그대로)', (await p.inputValue('#f-name')) === '예시 건강 쇼츠');
      // 붙여넣기 버튼 → 미리보기
      await setClip(p, AI_SETUP);
      await p.click('#chAiPaste'); await sleep(400);
      const pv = await p.textContent('#chAiPreview');
      rec('② 붙여넣기 → 바로 미리보기 (바뀌는 항목·지금 값·새 값)', await p.isVisible('#chAiPreview') && pv.includes('지금: (비어 있음)') && pv.includes('새 값: 50~70대를 위한 쉬운 건강 상식') && pv.includes('새 값: 여성 중심'), pv.slice(0, 160));
      const rows = await p.$$eval('#chAiRows input', a => a.map(e => e.dataset.k + ':' + e.checked));
      rec('② 허용한 항목만 읽음: 설명·연령·성별·분야·유형·길이·구성·마지막 줄·촬영·검증 (모르는 줄·인사말은 무시)', ['desc', 'age', 'gender', 'field', 'format', 'length', 'structure', 'lastLine', 'shooting', 'verify'].every(k => rows.includes(k + ':true')) && rows.length === 10, rows.join(','));
      rec('② ‘없음’·빈 값(주제 입력칸 이름·금지 표현)은 읽지 않음 (기존 값을 지우지 않게)', !rows.some(r => /^(topicLabel|forbidden):/.test(r)));
      rec('② 보기에 없는 값(이미지·영상 제작: 아무거나 다)은 읽지 않고 이유 표시', pv.includes('보기에 없는 값'));
      rec('② 앱에 없는 항목 이름(대상 나이)은 넣지 않고 ‘앱에 없는 항목’으로 알려 줌', pv.includes('대상 나이') && pv.includes('앱에 없는 항목이라 넣지 않았어요') && !rows.some(r => /30~40대/.test(r)), pv.slice(pv.indexOf('읽지 않은'), pv.indexOf('읽지 않은') + 200));
      rec('② 답변 속 HTML은 글자로만 보이고 실행되지 않음', !(await p.evaluate(() => window.__xss)) && !(await p.$('#chAiPreview img')));
      const chMid = await raw(p, KEY_CH);
      rec('③ 미리보기만으로는 아무것도 저장하지 않음', chMid === ch0);
      // 한 항목은 빼고 채우기
      await p.uncheck('#chAiRow-age');
      await p.click('#chAiApply'); await sleep(300);
      rec('③ 고른 항목만 화면에 채움 (뺀 항목은 그대로)', (await p.inputValue('#f-desc')) === '50~70대를 위한 쉬운 건강 상식' && (await p.inputValue('#f-age')) === '' && (await p.inputValue('#f-lastLine')) === '쇼츠포멧 : 3번' && (await p.inputValue('#f-shooting')) === '[영상 · 정항공샷 90도]' && (await p.inputValue('#f-structure')) === '관심 끌기\n핵심 3가지\n정리');
      rec('③ 채운 뒤에도 저장 전이라고 안내 · 아직 저장 안 됨', (await p.textContent('#chEditNotice')).includes('아직 저장 전') && (await raw(p, KEY_CH)) === ch0);
      rec('③ 채운 항목이 있는 묶음은 펼쳐서 보여 줌', (await p.$eval('#sec-script .fold-btn', e => e.getAttribute('aria-expanded'))) === 'true');
      // 다시 열어도(앱이 닫혔다 열림) 붙여넣은 답변·작성 중 설정 유지
      await p.reload(); await sleep(400);
      rec('② 앱이 다시 열려도 붙여넣은 AI 답변과 채운 설정이 남음 (저장 전)', (await p.inputValue('#chAiAns')) === AI_SETUP && (await p.inputValue('#f-lastLine')) === '쇼츠포멧 : 3번');
      await p.click('#chEditSave'); await sleep(300);
      const c = (await chans(p)).find(x => x.name === '예시 건강 쇼츠');
      rec('③ 💾 저장을 눌러야 저장 · 고정 문구 글자 그대로', !!c && c.lastLine === '쇼츠포멧 : 3번' && c.shooting === '[영상 · 정항공샷 90도]' && c.gender === 'female' && c.format === 'shorts' && c.verify === true && c.age === '' && c.forbidden === '', c && JSON.stringify([c.lastLine, c.shooting, c.gender, c.format, c.verify]));
      rec('③ 저장한 뒤 붙여넣은 답변 임시 기록은 지움', (await p.evaluate(() => sessionStorage.getItem('ats.chai.v1'))) === null);
      rec('기존 채널·주제는 그대로 (새 채널만 추가)', (await chans(p)).length === JSON.parse(ch0 || '{"list":[]}').list.length + 1 && (await raw(p, KEY_TP)) === tp0);
      // 이름만 넣고 저장 → 바로 채널 생성
      await goManage(p); await p.click('#manageAdd'); await sleep(200);
      await p.fill('#f-name', '예시 이름만 채널'); await p.click('#chEditSave'); await sleep(300);
      const c2 = (await chans(p)).find(x => x.name === '예시 이름만 채널');
      rec('① 이름만 쓰고 저장해도 채널이 만들어지고 채널 화면으로', !!c2 && (await p.evaluate(() => location.hash)).startsWith('#channel/'));
      rec('페이지 오류 없음 (채널 설정)', p.errs.length === 0, p.errs.join('|'));
      await ctx.close();
    }

    // ===== ② 기존 채널: 채운 규칙은 기본으로 바꾸지 않음 · 고정 문구 유지 · 읽을 수 없는 답변 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx, '#channel/cooking-shorts');
      const before = (await chans(p)).find(x => x.id === 'cooking-shorts') || null;
      await p.goto(BASE + '#channel-edit/cooking-shorts'); await sleep(300);
      if (!(await p.isVisible('#chAiFill'))) { await p.goto(BASE + '#channel/cooking-shorts'); await sleep(200); await p.click('#chEditOpen').catch(() => {}); await sleep(300); }
      const lastBefore = await p.inputValue('#f-lastLine').catch(() => '');
      await setVal(p, '#chAiAns', '[채널 설정 시작]\n채널 이름: 바뀐 이름\n영상 길이: 약 70초\n마지막 줄 고정 문구: 다른 문구\n금지 표현: 없음\n해시태그 규칙: #요리 포함\n[채널 설정 끝]');
      await p.click('#chAiRead'); await sleep(200);
      const rows = await p.$$eval('#chAiRows input', a => a.map(e => e.dataset.k + ':' + e.checked));
      rec('② 기존 채널: 이미 채운 항목(이름·길이·마지막 줄)은 기본으로 고르지 않음 · 빈 항목만 고름', rows.includes('name:false') && rows.includes('length:false') && rows.includes('lastLine:false') && rows.includes('hashtagRule:true'), rows.join(','));
      await p.click('#chAiApply'); await sleep(200);
      await p.click('#chEditSave'); await sleep(300);
      const after = (await chans(p)).find(x => x.id === 'cooking-shorts');
      rec('② 고르지 않은 기존 규칙은 그대로 (이름·마지막 줄 “포멧 : 요리”·촬영 표기)', after.name === '요리 쇼츠' && after.lastLine === '포멧 : 요리' && lastBefore === '포멧 : 요리' && after.shooting.includes('[영상 · 정항공샷 90도]') && after.hashtagRule === '#요리 포함', JSON.stringify([after.name, after.lastLine]));
      // 읽을 수 없는 답변
      await p.goto(BASE + '#channel-edit/cooking-shorts'); await sleep(300);
      const chB = await raw(p, KEY_CH);
      await setVal(p, '#chAiAns', '좋은 채널이네요. 열심히 하세요!');
      await p.click('#chAiRead'); await sleep(200);
      rec('② 형식에 맞지 않는 답변: 읽을 항목 없다고 안내 · 아무것도 바꾸지 않음', (await p.textContent('#chAiStatus')).includes('읽을 수 있는 항목이 없어요') && !(await p.isVisible('#chAiPreview')) && (await raw(p, KEY_CH)) === chB);
      await setVal(p, '#chAiAns', '');
      await p.click('#chAiRead'); await sleep(150);
      rec('② 빈 칸에서 미리보기: 먼저 붙여넣으라고 안내', (await p.textContent('#chAiStatus')).includes('먼저 붙여넣어'));
      // 취소하면 임시 답변도 지움
      await setVal(p, '#chAiAns', '임시 답변');
      await p.click('#chEditCancel'); await sleep(300);
      rec('② 설정 화면을 취소하면 붙여넣은 임시 답변도 지움 · 채널은 그대로', (await p.evaluate(() => sessionStorage.getItem('ats.chai.v1'))) === null && (await raw(p, KEY_CH)) === chB);
      rec('페이지 오류 없음 (기존 채널 AI 채우기)', p.errs.length === 0, p.errs.join('|') + (before ? '' : ' (기본 채널 기록 없음)'));
      await ctx.close();
    }

    // ===== ④⑤⑥⑪ AI 이름 누르면 질문 복사하고 열기 · 단계 아래 비교란 · 한 화면 · 원터치 복사 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx, '#channel/cooking-shorts');
      await p.fill('#topicInput', '예시 두부 덮밥'); await p.click('#topicAddStart'); await sleep(600);
      const pid = await curPid(p);
      const q = await p.inputValue('#flQ');
      await setClip(p, '');
      const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('#flCard-claude a.aw-name')]);
      await sleep(300);
      rec('④ 단계 화면: AI 이름(Claude ↗)을 누르면 이 단계 질문을 복사하고 Claude를 엶', /claude\.ai/.test(pop.url()) && (await clip(p)) === q && q.length > 50, pop.url());
      await pop.close();
      rec('④ AI 이름 링크 주소는 그대로 (ChatGPT·Claude·Gemini 공식 주소)', (await p.$eval('#flCard-chatgpt a.aw-name', a => a.href)) === 'https://chatgpt.com/' && (await p.$eval('#flCard-gemini a.aw-name', a => a.href)) === 'https://gemini.google.com/');
      const pos = await p.evaluate(() => { const g = document.getElementById('flCard-gemini'), c = document.getElementById('flCmp'); return !!g && !!c && !!(g.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) && c.closest('#flAskWrap') === g.closest('#flAskWrap'); });
      rec('⑤ 비교·종합란이 세 AI 답변칸 바로 아래 (같은 단계 화면)', pos);
      rec('⑥ 한 화면에 붙여넣기(답변칸) · 비교 질문 보내기 · 비교 결과 붙여넣기 · 자동 저장 표시가 모두 있음', !!(await p.$('#flA-chatgpt')) && !!(await p.$('#flCmpSend')) && !!(await p.$('#flCmpAns')) && !!(await p.$('#flCmpStatus')) && (await p.evaluate(() => location.hash)) === '#project/' + pid);
      // 답변 붙여넣기 (원터치) → 자동 저장
      await setClip(p, '예시 ChatGPT 답변 내용');
      await p.click('#flCard-chatgpt button:has-text("받은 답변 붙여넣기")'); await sleep(500);
      const pj = (await projects(p)).find(x => x.id === pid);
      rec('⑪ 원터치 붙여넣기 → 답변칸에 들어가고 바로 저장', (await p.inputValue('#flA-chatgpt')) === '예시 ChatGPT 답변 내용' && JSON.stringify(pj.steps).includes('예시 ChatGPT 답변 내용'));
      // 질문만 복사 = 질문 글자 그대로 (날짜·시각·안내 문구 없음)
      await p.$eval('#flQBox', d => { d.open = true; });
      await p.click('#flQBox button:has-text("질문만 복사")'); await sleep(300);
      const cq = await clip(p);
      rec('⑪ 원터치 질문 복사: 질문 글자만 (작성 시각·안내 문구 없음)', cq === (await p.inputValue('#flQ')) && !/\d{4}[.-]\d{2}[.-]\d{2} \d{2}:\d{2}|작성 시간|KST/.test(cq));
      // 비교 탭 답변 카드의 AI 이름 (질문은 질문 탭의 글)
      await p.click('#nav-ask'); await sleep(300);
      const askQ = await p.inputValue('#question');
      await p.click('#nav-compare'); await sleep(300);
      const [pop2] = await Promise.all([ctx.waitForEvent('page'), p.click('.answer-card[data-ai="gemini"] .ai-name-btn')]);
      await sleep(300);
      rec('④ 비교 탭 답변 카드: AI 이름(Gemini 답변 ↗)을 누르면 질문을 복사하고 Gemini를 엶', /gemini\.google\.com/.test(pop2.url()) && (!askQ.trim() || (await clip(p)) === askQ.trim()), pop2.url());
      await pop2.close();
      rec('페이지 오류 없음 (AI 열기·비교·복사)', p.errs.length === 0, p.errs.join('|'));
      await ctx.close();
    }

    // ===== ④⑨⑩ 주제 추천: AI 이름 열기 · 고른 뒤 그 채널 추천만 비우고 이전 기록 보관 · 다시 불러오기 · 백업 =====
    let bk = null;
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await p.evaluate(({ tp }) => {
        localStorage.setItem('ats.topics.v1', JSON.stringify(tp));
        localStorage.setItem('ats.reco.v1', JSON.stringify({ v: 1, byCh: { 'cooking-shorts': { q: '다른 채널 질문', answers: { chatgpt: '1. 예시 요리 후보 | x', claude: '', gemini: '' }, aat: { chatgpt: Date.now() }, at: Date.now(), open: false } } }));
      }, { tp: seed(Date.now()) });
      await p.goto(BASE + '#channel/history-shorts'); await sleep(400);
      const otherBefore = JSON.stringify((await stored(p, KEY_RECO)).byCh['cooking-shorts']);
      await p.click('#recoOpen'); await sleep(300);
      const [pop] = await Promise.all([p.context().waitForEvent('page'), p.click('[data-reco-name="claude"]')]);
      await sleep(300);
      const rq = await clip(p);
      rec('④ 주제 추천 칸: AI 이름(Claude 추천 ↗)을 누르면 추천 질문을 복사하고 Claude를 엶', /claude\.ai/.test(pop.url()) && rq.includes('새로운 주제 10개'), pop.url());
      await pop.close();
      await setVal(p, '#recoAns-chatgpt', '1. 예시 측우기 | 이유 a\n2. 예시 거북선 | 이유 b\n3. 예시 앙부일구 | 이유 c'); await sleep(600);
      await p.click('#recoList label:nth-child(2) input'); await sleep(100);
      const tpN = (await topics(p, 'history-shorts')).length;
      await p.click('#recoStart'); await sleep(900);
      const rcAfter = await stored(p, KEY_RECO);
      const pid = await curPid(p);
      const tl = await topics(p, 'history-shorts');
      rec('⑨ 고른 주제 하나 등록·제작 시작 (프로젝트 열림)', tl.length === tpN + 1 && tl[tl.length - 1].title === '예시 거북선' && !!pid);
      rec('⑨ 주제·프로젝트 저장을 확인한 뒤 이 채널 추천만 비움', !rcAfter.byCh['history-shorts'] && (await projects(p)).some(x => x.id === pid && x.topicId === tl[tl.length - 1].id));
      const h = rcAfter.hist && rcAfter.hist['history-shorts'];
      rec('⑨ 비운 추천은 이전 추천 기록에 그대로 보관 (질문·AI 답변·고른 주제 이름)', !!h && h.length === 1 && h[0].title === '예시 거북선' && h[0].r.answers.chatgpt.includes('예시 측우기') && h[0].r.q.includes('새로운 주제 10개'));
      rec('⑨ 다른 채널 추천은 그대로', JSON.stringify(rcAfter.byCh['cooking-shorts']) === otherBefore);
      rec('⑨ 기존 완료 주제는 그대로 · 제작 완료로 바뀐 주제 없음 (새 주제는 제작 중)', tl.slice(0, 2).every(t => t.status === 'done') && tl[tl.length - 1].status === 'doing');
      // 채널 화면: 추천 화면은 비어 있고, 이전 기록에서 다시 불러오기
      await p.goto(BASE + '#channel/history-shorts'); await sleep(400);
      rec('⑨ 채널로 돌아오면 추천 화면은 접혀 있고 새로 시작할 수 있음', await p.isVisible('#recoOpen') && !(await p.isVisible('#recoCard')));
      await p.click('#recoOpen'); await sleep(200);
      rec('⑨ 추천 칸은 비어 있고 ‘이전 추천 기록 1개’ 보임', (await p.inputValue('#recoAns-chatgpt')) === '' && await p.isVisible('#recoHist') && (await p.textContent('#recoHistCount')) === '1개');
      await p.$eval('#recoHist', e => { e.open = true; });
      await p.click('#recoHistList [data-reco-hist]'); await sleep(400);
      const rows = await p.$$eval('#recoList label', a => a.map(e => e.textContent));
      rec('⑨ 다시 불러오면 남은 주제만 다시 고를 수 있음 (이미 등록한 주제는 빠짐)', (await p.inputValue('#recoAns-chatgpt')).includes('예시 측우기') && rows.length === 2 && !rows.some(t => t.includes('예시 거북선')), rows.join('/'));
      rec('⑨ 불러온 기록은 이전 기록 목록에서 빠짐 (중복 보관 안 함)', !(await p.isVisible('#recoHist')) && !((await stored(p, KEY_RECO)).hist || {})['history-shorts']);
      // 백업에 이전 추천 기록 포함
      await p.click('#recoList label:nth-child(1) input'); await sleep(100);
      await p.click('#recoStart'); await sleep(900);
      await p.click('#nav-saved'); await sleep(200);
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
      const bp = path.join(OUT, 'v213-backup.json'); await dl.saveAs(bp);
      bk = JSON.parse(fs.readFileSync(bp, 'utf8'));
      rec('⑨ 전체 백업에 이전 추천 기록 포함', !!(bk.reco && bk.reco.hist && bk.reco.hist['history-shorts'] && bk.reco.hist['history-shorts'][0].r.answers.chatgpt.includes('예시 측우기')));
      const c2 = await newCtx(b); const q2 = await open(c2, '#saved');
      await q2.setInputFiles('#importFile', bp); await sleep(400);
      const pv = await q2.textContent('#modalBody');
      await q2.click('#modalOk'); await sleep(400); await closeModal(q2);
      const rq2 = await stored(q2, KEY_RECO);
      rec('⑨ 백업 복원 → 이전 추천 기록도 복원 (미리보기에 개수 안내)', pv.includes('새 이전 추천 기록: 1개') && !!(rq2 && rq2.hist && rq2.hist['history-shorts'] && rq2.hist['history-shorts'].length === 1), pv.slice(0, 200));
      await q2.setInputFiles('#importFile', bp); await sleep(400);
      await closeModal(q2);
      rec('⑨ 같은 백업을 다시 불러와도 이전 기록이 두 번 들어가지 않음', (await stored(q2, KEY_RECO)).hist['history-shorts'].length === 1);
      await c2.close();
      rec('페이지 오류 없음 (주제 추천 초기화)', p.errs.length === 0, p.errs.join('|'));
      await ctx.close();
    }

    // ===== ⑨ 저장 실패·다른 탭 충돌이면 추천을 비우지 않음 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await p.evaluate(({ tp }) => localStorage.setItem('ats.topics.v1', JSON.stringify(tp)), { tp: seed(Date.now()) });
      await p.goto(BASE + '#channel/senior-tips'); await sleep(300);
      await p.click('#recoOpen'); await sleep(200);
      await setVal(p, '#recoAns-chatgpt', '1. 예시 새 꿀팁 하나 | a\n2. 예시 새 꿀팁 둘 | b'); await sleep(600);
      await p.click('#recoList label:nth-child(1) input'); await sleep(100);
      // 프로젝트 저장이 실패하는 상황
      await p.evaluate(() => { window.__o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'ats.projects.v1') throw new Error('QuotaExceededError'); return window.__o.call(this, k, v); }; });
      await p.click('#recoStart'); await sleep(700);
      await p.evaluate(() => { Storage.prototype.setItem = window.__o; });
      const r1 = await stored(p, KEY_RECO);
      rec('⑨ 프로젝트 저장에 실패하면 추천을 비우지 않음 (답변 그대로)', !!r1.byCh['senior-tips'] && r1.byCh['senior-tips'].answers.chatgpt.includes('예시 새 꿀팁 하나') && !(r1.hist && r1.hist['senior-tips']));
      rec('⑧ 저장 실패는 화면 위에 계속 표시', await p.isVisible('#saveState') && (await p.textContent('#saveState')).includes('저장하지 못했어요'));
      await closeModal(p);
      // 다음 저장이 성공하면 표시가 사라짐
      await p.click('#nav-ask'); await sleep(200);
      await setVal(p, '#question', '저장 확인용 예시 질문'); await sleep(900);
      rec('⑧ 다음 저장이 성공하면 실패 표시가 사라짐', !(await p.isVisible('#saveState')));
      await p.goto(BASE + '#channel/senior-tips'); await sleep(300);
      if (await p.isVisible('#recoOpen')) { await p.click('#recoOpen'); await sleep(200); }
      // 다른 탭이 그사이 이 채널 추천을 바꾸는 상황 (프로젝트 저장 순간에 다른 탭 기록이 끼어듦)
      // (실패한 첫 시도에서 ‘하나’는 주제 목록에 먼저 들어가 후보에서 빠짐 → 남은 첫 후보를 고름)
      await p.click('#recoList label:nth-child(1) input'); await sleep(100);
      const pick = await p.$$eval('#recoList input:checked', a => a.length);
      await p.evaluate(() => { window.__o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { const r = window.__o.call(this, k, v); if (k === 'ats.projects.v1' && !window.__done) { window.__done = 1; const d = JSON.parse(localStorage.getItem('ats.reco.v1')); d.byCh['senior-tips'].answers.gemini = '1. 다른 탭에서 쓴 답변 | z'; d.byCh['senior-tips'].aat.gemini = Date.now(); window.__o.call(this, 'ats.reco.v1', JSON.stringify(d)); } return r; }; });
      await p.click('#recoStart'); await sleep(700);
      await p.evaluate(() => { Storage.prototype.setItem = window.__o; });
      const r2 = await stored(p, KEY_RECO);
      rec('⑨ 다른 탭이 그사이 추천을 바꾸면 비우지 않음 (다른 탭 내용 보존)', pick === 1 && !!r2.byCh['senior-tips'] && r2.byCh['senior-tips'].answers.gemini.includes('다른 탭에서 쓴 답변') && !(r2.hist && r2.hist['senior-tips']));
      await ctx.close();
    }

    // ===== ⑩ 등록 직전 최신 주제 목록·저장된 프로젝트와 비교 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await p.evaluate(({ tp }) => localStorage.setItem('ats.topics.v1', JSON.stringify(tp)), { tp: seed(Date.now()) });
      // 주제 목록에는 없고 저장된 프로젝트에만 있는 주제
      await p.goto(BASE + '#channel/history-shorts'); await sleep(300);
      await p.fill('#topicInput', '예시 프로젝트 전용 주제'); await p.click('#topicAddStart'); await sleep(600);
      const pidA = await curPid(p);
      await p.evaluate(() => { const d = JSON.parse(localStorage.getItem('ats.topics.v1')); d.byCh['history-shorts'] = d.byCh['history-shorts'].filter(t => t.title !== '예시 프로젝트 전용 주제'); d._rev++; localStorage.setItem('ats.topics.v1', JSON.stringify(d)); });
      // 주제 없는 새 프로젝트
      await p.click('#nav-home'); await sleep(150); await p.click('#projNewHome'); await sleep(200);
      await p.selectOption('#npChannel', 'history-shorts'); await sleep(100);
      await p.selectOption('#npTopic', { index: 0 }); await p.selectOption('#npMode', 'simple');
      await p.click('#npCreate'); await sleep(600);
      const pidB = await curPid(p);
      const n0 = (await topics(p, 'history-shorts')).length;
      await p.fill('#flTopicIn', '#예시  프로젝트-전용 주제!'); await p.click('#flTopicPickBox button.primary'); await sleep(500);
      rec('⑩ 저장된 프로젝트에만 있는 같은 제목(띄어쓰기·특수문자 차이)은 새로 등록하지 않고 안내', await p.isVisible('#flDupOpen') && (await p.textContent('#flDup')).includes('저장된 프로젝트가 있어요') && (await topics(p, 'history-shorts')).length === n0 && pidB !== pidA);
      await p.click('#flDupOpen'); await sleep(500);
      rec('⑩ ‘저장된 프로젝트 열기’ → 그 프로젝트로', (await curPid(p)) === pidA);
      // 다른 탭이 방금 같은 제목을 등록 → 비교 직전에 다시 읽어서 그 주제를 씀 (두 번 등록하지 않음)
      await p.goto(BASE + '#project/' + pidB); await sleep(500);
      await p.evaluate(() => { const d = JSON.parse(localStorage.getItem('ats.topics.v1')); d.byCh['history-shorts'].push({ id: 'othertab1', title: '예시 다른 탭 주제', memo: '', status: 'todo', prev: '', createdAt: Date.now(), updatedAt: Date.now(), doneAt: 0 }); d._rev++; d._tab = 'other'; localStorage.setItem('ats.topics.v1', JSON.stringify(d)); });
      await p.fill('#flTopicIn', '예시 다른 탭 주제'); await p.click('#flTopicPickBox button.primary'); await sleep(600);
      const hl = await topics(p, 'history-shorts');
      const pb = (await projects(p)).find(x => x.id === pidB);
      rec('⑩ 다른 탭이 방금 넣은 같은 주제는 새로 등록하지 않고 그 주제로 진행', hl.filter(t => t.title === '예시 다른 탭 주제').length === 1 && pb.topicId === 'othertab1', pb.topicId);
      rec('⑩ 제작 완료로 자동 변경 없음 (주제 상태는 사용자가 정함)', hl.find(t => t.id === 'othertab1').status !== 'done');
      rec('페이지 오류 없음 (중복 검사)', p.errs.length === 0, p.errs.join('|'));
      await ctx.close();
    }

    // ===== ⑦ 하던 작업 우선 이어하기 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      rec('⑦ 하던 작업이 없으면 맨 위 이어하기 버튼 숨김', !(await p.isVisible('#resumeTop')));
      await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
      await p.fill('#topicInput', '예시 이어할 요리'); await p.click('#topicAddStart'); await sleep(600);
      const pid = await curPid(p);
      await p.goto(BASE + '#home'); await sleep(300);
      const top = await p.evaluate(() => { const t = document.getElementById('resumeTop'), g = document.getElementById('channelGrid'); return !!(t.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING); });
      rec('⑦ 홈 맨 위(채널 목록보다 위)에 ‘하던 작업 이어서 하기’ 표시', await p.isVisible('#resumeTop') && top && (await p.textContent('#resumeTop')).includes('예시 이어할 요리'));
      rec('⑦ 기존 홈 메뉴(채널·이어하기 목록·프로젝트·저장함) 그대로', await p.isVisible('#channelGrid') && await p.isVisible('#resumeCard') && await p.isVisible('#projHome') && await p.isVisible('#nav-saved'));
      await p.click('#resumeTop'); await sleep(500);
      rec('⑦ 누르면 그 프로젝트의 지금 단계로 바로 이어하기', (await curPid(p)) === pid);
      await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
      rec('⑦ 채널 화면 위쪽에도 이 채널 하던 작업 이어하기', await p.isVisible('#chResumeTop') && (await p.textContent('#chResumeTop')).includes('예시 이어할 요리'));
      await p.goto(BASE + '#channel/history-shorts'); await sleep(300);
      rec('⑦ 다른 채널 화면에는 표시하지 않음', !(await p.isVisible('#chResumeTop')));
      // 제작 완료한 작업은 빠짐
      await p.evaluate(id => { const d = JSON.parse(localStorage.getItem('ats.projects.v1')); const x = d.list.find(k => k.id === id); x.scriptDoneAt = Date.now(); x.steps.final.finalText = '예시 완성 대본'; localStorage.setItem('ats.projects.v1', JSON.stringify(d)); }, pid);
      await p.goto(BASE + '#home'); await p.reload(); await sleep(400);
      rec('⑦ 제작 완료한 작업은 이어하기에서 빠짐', !(await p.isVisible('#resumeTop')));
      rec('페이지 오류 없음 (이어하기)', p.errs.length === 0, p.errs.join('|'));
      await ctx.close();
    }

    // ===== ⑧ 인터넷 끊김 · 앱 전환/종료 때 저장 =====
    {
      const ctx = await newCtx(b, { serviceWorkers: 'allow' }); const p = await open(ctx, '#channel/history-shorts');
      await p.evaluate(() => navigator.serviceWorker.ready); await sleep(300);
      await p.reload(); await sleep(400);
      await ctx.setOffline(true); await sleep(300);
      rec('⑧ 인터넷이 끊기면 위쪽에 안내 (작성 내용은 기기에 계속 저장)', await p.isVisible('#saveState') && (await p.textContent('#saveState')).includes('인터넷이 끊겼어요'));
      await p.click('#recoOpen'); await sleep(200);
      await p.fill('#recoAns-gemini', '1. 예시 오프라인 주제 | x');
      // 저장 대기 중(0.4초 전)에 화면을 떠남 → 바로 저장
      await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
      const r = await stored(p, KEY_RECO);
      rec('⑧ 화면을 떠나는 순간(다른 앱으로 전환) 저장 대기 중인 추천 답변을 바로 저장 · 인터넷 없이도 저장', !!(r && r.byCh['history-shorts'] && r.byCh['history-shorts'].answers.gemini === '1. 예시 오프라인 주제 | x'));
      await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); });
      await p.reload(); await sleep(500);
      rec('⑧ 인터넷 없이 다시 열어도(오프라인) 앱과 작성 내용이 그대로', (await p.inputValue('#recoAns-gemini').catch(() => '')) === '1. 예시 오프라인 주제 | x' || ((await stored(p, KEY_RECO)).byCh['history-shorts'].answers.gemini === '1. 예시 오프라인 주제 | x'));
      await ctx.setOffline(false); await sleep(300);
      await p.evaluate(() => window.dispatchEvent(new Event('online'))); await sleep(200);
      rec('⑧ 인터넷이 돌아오면 안내가 사라짐', !(await p.isVisible('#saveState')));
      const txt = await p.evaluate(() => document.body.innerText + document.getElementById('saveState').textContent);
      rec('⑧ 강제 종료·저장소 삭제까지 무조건 복구된다고 말하지 않음', !/무조건|반드시 복구|절대 사라지지/.test(txt));
      await ctx.close();
    }

    // ===== 정적 검사: 서버·외부 API 없음 · 저장 키 보존 · 서비스 워커 =====
    {
      const root = path.join(__dirname, '..');
      const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8'), chs = fs.readFileSync(path.join(root, 'js/channels.js'), 'utf8');
      const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), man = fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8');
      const parser = chs.slice(chs.indexOf('function parseChSetup('), chs.indexOf('function clone('));
      rec('② 설정 해석은 기기 안에서만 (fetch·XMLHttpRequest·eval·Function·innerHTML 없음)', parser.length > 500 && !/fetch\(|XMLHttpRequest|eval\(|new Function|innerHTML/.test(parser));
      rec('새 외부 연결·API 키·서버 주소 없음', !/fetch\(\s*['"]https?:|api[_-]?key|Authorization|workers\.dev/i.test(app + chs));
      rec('기존 저장 키 이름 그대로 · 새 저장 키는 sessionStorage 임시 칸만', ['ats.topics.v1', 'ats.channels.v1', 'ats.projects.v1', 'ats.reco.v1', 'ats.saved.v1', 'ats.draft.v1'].every(k => app.includes("'" + k + "'")) && /KEY_CHAI = 'ats\.chai\.v1'/.test(app) && /sessionStorage\.setItem\(KEY_CHAI/.test(app) && !/localStorage\.setItem\(KEY_CHAI/.test(app));
      rec('서비스 워커 v15 · 새 JS 파일 없음(캐시 목록 그대로)', /ai-triple-studio-v15/.test(sw) && fs.readdirSync(path.join(root, 'js')).sort().join() === 'app.js,channels.js');
      const mj = JSON.parse(man);
      rec('PWA id·scope·start_url 그대로', mj.id === './' && mj.scope === './' && mj.start_url === './index.html', JSON.stringify([mj.id, mj.scope, mj.start_url]));
      rec('고정 문구 표기 그대로 (쇼츠포멧 : 3번 · [영상 · 정항공샷 90도] · 포멧 : 요리)', chs.includes('쇼츠포멧 : 3번') && chs.includes('[영상 · 정항공샷 90도]') && chs.includes('포멧 : 요리') && !/포맷/.test(app + chs));
    }

    // ===== 화면 크기 · 라이트·다크 (채널 설정 AI 채우기 · 이어하기) =====
    {
      const sizes = [['Z Fold 접은 화면', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy 390', 390, 844], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼친 화면', 884, 1104]];
      for (const [label, w, h] of sizes) for (const theme of ['light', 'dark']) {
        const c = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: theme });
        const g = await open(c, '#channel/cooking-shorts');
        await g.fill('#topicInput', '예시 화면 검사용 아주 긴 요리 주제 제목이 넘치지 않는지'); await g.click('#topicAddStart'); await sleep(500);
        await g.goto(BASE + '#home'); await sleep(300);
        const bad1 = await g.evaluate(() => {
          const out = []; const t = document.getElementById('resumeTop'); const r = t.getBoundingClientRect();
          if (document.documentElement.scrollWidth > innerWidth + 1) out.push('가로넘침');
          if (r.right > innerWidth + 1 || r.height < 44) out.push('이어하기 ' + Math.round(r.height));
          return out;
        });
        await g.goto(BASE + '#channel-edit/cooking-shorts'); await sleep(300);
        await setVal(g, '#chAiAns', AI_SETUP);
        await g.click('#chAiRead'); await sleep(200);
        const bad = bad1.concat(await g.evaluate(() => {
          const out = [];
          if (document.documentElement.scrollWidth > innerWidth + 1) out.push('가로넘침 ' + document.documentElement.scrollWidth);
          document.querySelectorAll('#chAiFill button, #chAiFill input, #chAiFill textarea, #chAiFill label.check-row').forEach(e => {
            const r = e.getBoundingClientRect(); if (!r.width || e.offsetParent === null) return;
            if (r.right > innerWidth + 1) out.push('잘림 ' + (e.id || e.tagName));
            if ((e.tagName === 'BUTTON' || e.tagName === 'LABEL') && r.height < 44 && !e.classList.contains('link-btn')) out.push('44px 미만 ' + (e.id || e.className || e.tagName) + ' ' + Math.round(r.height));
            if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) out.push('글자잘림 ' + (e.id || e.textContent.slice(0, 12)));
          });
          return out;
        }));
        if (w === 360 || w === 884) await g.screenshot({ path: path.join(OUT, `v213-aifill-${w}-${theme}.png`), fullPage: false });
        rec(`화면 ${label} ${w}px ${theme === 'dark' ? '다크' : '라이트'}: AI 채우기·이어하기 가로 넘침·잘림 없음, 버튼 44px 이상`, bad.length === 0 && g.errs.length === 0, bad.concat(g.errs).join(' | ').slice(0, 300));
        await c.close();
      }
    }
  } catch (e) {
    rec('테스트 실행 중 예외', false, e.stack || String(e));
  } finally {
    await b.close();
    finish(results, 'v213');
  }
})();
