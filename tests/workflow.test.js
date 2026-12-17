/* 2.0 통합 개선 테스트: 간편·정밀 제작 · 채널별 제작 모드 · 주제→프로젝트 · 기존 제작 목록 자동 삽입 · 단계 이동 · 사실 검증 본문 전달
 *                      · 출처 주소 추출 · 최종 대본 칸 구분 · 내레이션 시간 · 기존 데이터·백업 호환 · 오프라인 · 서비스 워커 · 화면
 * 실행: node tests/run-all.js workflow  (README의 '테스트 실행 방법' 참고)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터 없음) */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { BASE, OUT, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_RV = 'ats.review.v1', KEY_PJ = 'ats.projects.v1', KEY_PR = 'ats.prompts.v1', KEY_TP = 'ats.topics.v1', KEY_CH = 'ats.channels.v1', KEY_SAVED = 'ats.saved.v1', KEY_DRAFT = 'ats.draft.v1', KEY_SV = 'ats.scripts.v1', KEY_PREFS = 'ats.prefs.v1';
const UA = 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Mobile Safari/537.36';
const DUP_RULE = '기존 주제와 동일하거나 의미상 비슷한 주제를 제외한다. 제목뿐 아니라 물건, 사건, 원래 용도, 핵심 내용도 비교한다.';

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
  p.on('console', m => (m.type() === 'error' || /Content.Security.Policy|Refused to/i.test(m.text())) && p.errs.push(m.text()));
  p.on('dialog', d => { p.dialogs.push(d.message()); d.accept(); });
  await p.goto(BASE + hash); await p.waitForTimeout(300);
  return p;
}
const stored = (p, k) => p.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), k);
const raw = (p, k) => p.evaluate(key => localStorage.getItem(key), k);
const projects = async p => ((await stored(p, KEY_PJ)) || { list: [] }).list;
const proj = async (p, id) => (await projects(p)).find(x => x.id === id);
const topics = async (p, ch) => ((await stored(p, KEY_TP)) || { byCh: {} }).byCh[ch] || [];
const reviews = async p => ((await stored(p, KEY_RV)) || { list: [] }).list;
const clip = p => p.evaluate(() => navigator.clipboard.readText());
const curPid = p => p.evaluate(() => (location.hash.match(/#project\/(\w+)/) || [])[1] || '');
async function modalText(p) { return (await p.isVisible('#modal')) ? (await p.textContent('#modalTitle')) + ' ' + (await p.textContent('#modalBody')) : ''; }
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }
async function setVal(p, sel, v) { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v); await sleep(120); }
// 2.1: 답변은 붙여넣으면 자동 저장 (‘답변 저장’ 버튼 없음)
async function answer(p, k, text) { await setVal(p, '#flA-' + k, text); await sleep(700); }
async function next(p) { await p.click('#flowNext'); await sleep(400); }
const now = p => p.textContent('#flowNow');
const today = () => { const d = new Date(); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); };

// ---- 이전 버전(5단계 · 캐시 v9) 형식의 가짜 기존 데이터 ----
const T0 = 1765500000000;
const slot = (o = {}) => Object.assign({ question: '', answers: { claude: '', chatgpt: '', gemini: '' }, best: null, memo: '', extra: '', must: '', no: '', refs: [], finalText: '', savedId: '', updatedAt: 0, notes: { claude: '', chatgpt: '', gemini: '' }, unpick: [], fnPick: [], fnExtra: '' }, o);
const ans = (c, g, m) => ({ claude: c || '', chatgpt: g || '', gemini: m || '' });
const OLD = {
  saved: [{ id: 'old1', createdAt: T0, question: '예전 질문', answers: ans('예전 답변'), best: null, memo: '' }],
  draft: { id: null, question: '작성 중이던 빠른 질문', answers: ans('빠른 답변'), best: null, memo: '', channel: null, task: null, project: null, step: null, notes: ans(), unpick: [], rid: 'rq1', _rev: 4 },
  channels: null,
  topics: { v: 1, _rev: 3, byCh: { 'history-shorts': [
    { id: 'th1', title: '세종대왕 한글 창제', memo: '', status: 'done', createdAt: T0, updatedAt: T0 },
    { id: 'th2', title: '이순신 명량 해전', memo: '', status: 'doing', createdAt: T0, updatedAt: T0 },
    { id: 'th3', title: '고려 청자의 비밀', memo: '', status: 'todo', createdAt: T0, updatedAt: T0 }] }, cur: {} },
  projects: { v: 1, _rev: 2, list: [
    { id: 'jold1', name: '명량 쇼츠', channel: 'history-shorts', channelName: '역사 쇼츠', channelEmoji: '📜', topicId: 'th2', topicTitle: '이순신 명량 해전', rules: '', step: 'script', archived: false, createdAt: T0, updatedAt: T0,
      steps: { plan: slot({ question: '기획 질문', answers: ans('기획 답변') }), research: slot({ answers: ans('조사: 1597년 명량'), best: 'claude' }),
        script: slot({ question: '대본 질문', answers: ans('대본 A', '대본 B', '대본 C') }), title: slot({ answers: ans('', '', '제목 후보') }),
        final: slot({ finalText: '예전 최종 대본\n엔딩' }) } }] },
  prompts: { v: 1, _rev: 1, list: [{ id: 'u1', name: '짧게', content: '짧게 써 줘', channels: [], steps: [], createdAt: T0, updatedAt: T0 }] },
  review: { v: 1, _rev: 2, list: [
    { id: 'sold1', kind: 'synth', scope: 'p:jold1:script', ai: 'chatgpt', mode: 'merge', refs: ['claude', 'chatgpt'], refAnswers: ans('대본 A', '대본 B'), question: '대본 질문', prompt: 'P', answer: '종합 대본: 명량의 기적', memo: '', createdAt: T0, updatedAt: T0, projectName: '명량 쇼츠', channel: 'history-shorts' },
    { id: 'cold1', kind: 'check', scope: 'p:jold1:script', ai: 'claude', target: 'synth', targetLabel: '종합 결과', targetText: '종합 대본', question: '', prompt: '', answer: '검증: 13척 확인 필요', memo: '', createdAt: T0, updatedAt: T0, projectName: '명량 쇼츠', channel: 'history-shorts' },
    { id: 'xold1', kind: 'source', scope: 'p:jold1:research', claim: '1597년', title: '가짜 자료', org: '가짜기관', url: 'https://example.org/x', published: '', checkedAt: '', content: '', memo: '', status: 'unchecked', createdAt: T0, updatedAt: T0, projectName: '명량 쇼츠', channel: 'history-shorts' }] },
  scripts: { v: 1, _rev: 1, list: [{ id: 'v1', pid: 'jold1', text: '더 예전 대본', reason: 'before-edit', createdAt: T0, projectName: '명량 쇼츠', channel: 'history-shorts' }] },
  prefs: { theme: 'auto', prefill: false, enabled: { claude: true, chatgpt: true, gemini: true }, view: 'stack', single: 'claude' }
};
async function seedOld(p) {
  await p.evaluate(f => {
    localStorage.setItem('ats.saved.v1', JSON.stringify(f.saved)); localStorage.setItem('ats.draft.v1', JSON.stringify(f.draft));
    localStorage.setItem('ats.topics.v1', JSON.stringify(f.topics)); localStorage.setItem('ats.projects.v1', JSON.stringify(f.projects));
    localStorage.setItem('ats.prompts.v1', JSON.stringify(f.prompts)); localStorage.setItem('ats.review.v1', JSON.stringify(f.review));
    localStorage.setItem('ats.scripts.v1', JSON.stringify(f.scripts)); localStorage.setItem('ats.prefs.v1', JSON.stringify(f.prefs));
  }, OLD);
}

async function openTools(p, sel) { // 2.1.1: 접어 둔 칸(채널 작업 메뉴·채널 정보·더 보기)을 사용자처럼 펼친 뒤 사용
  if (!sel) sel = '#chTools';
  for (let i = 0; i < 3; i++) {
    const s = await p.evaluate(q => { const e = document.querySelector(q); if (!e) return ''; const ds = []; for (let d = e.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) ds.unshift(d); if (e.tagName === 'DETAILS' && !e.open) ds.push(e); const d = ds[0]; if (!d || !d.id && !d.querySelector('summary')) return ''; if (!d.id) d.id = 'x-fold-' + Math.random().toString(36).slice(2, 8); return d.offsetParent !== null ? '#' + d.id + ' > summary' : ''; }, sel);
    if (!s) return; await p.click(s); await p.waitForTimeout(80);
  }
}
(async () => {
  const b = await chromium.launch();

  // ===== 1. 기존 데이터 마이그레이션 (5단계 형식) =====
  const ctx = await newCtx(b);
  let p = await open(ctx);
  {
    await seedOld(p);
    const keys = [KEY_SAVED, KEY_DRAFT, KEY_TP, KEY_PJ, KEY_PR, KEY_RV, KEY_SV, KEY_PREFS, KEY_CH];
    const before = {}; for (const k of keys) before[k] = await raw(p, k);
    await p.reload(); await sleep(400);
    const changed = []; for (const k of keys) if ((await raw(p, k)) !== before[k]) changed.push(k);
    rec('이전 버전 데이터를 열어도 모든 저장 키 그대로 (기록·작성 중·채널·주제·제작 상태·프로젝트·프롬프트·종합·검증·출처·대본 버전·설정)', changed.length === 0, changed.join(','));
    rec('localStorage 를 지우지 않음 (키 수 유지)', await p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ats.')).length) >= 8);
    rec('하단 메뉴 4개 유지', (await p.$$('.bottom-nav .nav-btn')).length === 4);
  }

  // ===== 2. 기존 프로젝트 호환 =====
  {
    await p.goto(BASE + '#project/jold1'); await sleep(400);
    rec('기존 프로젝트: 제작 모드 고르기 안내 + 기존 단계 화면 그대로', await p.isVisible('#flowChooser') && await p.isVisible('#pjSteps') && !(await p.isVisible('#flowBody')));
    rec('기존 프로젝트를 열기만 해서는 모드가 생기지 않음', (await proj(p, 'jold1')).mode === undefined || (await proj(p, 'jold1')).mode === '');
    const beforeSteps = JSON.stringify((await proj(p, 'jold1')).steps);
    await p.click('#flowChooseBtns [data-flow-mode="precise"]'); await sleep(400);
    const pj = await proj(p, 'jold1');
    const diff = Object.keys(pj.steps).map(k => k + ':' + Object.keys(pj.steps[k]).filter(f => !(f === 'ansAt' && Object.values(pj.steps[k][f]).every(v => !v)) && !(['qSig', 'cmpId', 'ckId'].includes(f) && !pj.steps[k][f]) /* 2.1에서 더한 빈 칸 */ && JSON.stringify(pj.steps[k][f]) !== JSON.stringify(JSON.parse(beforeSteps)[k][f])).join('/')).filter(x => !x.endsWith(':'));
    rec('기존 프로젝트 → 정밀 제작으로 이어서 진행 (단계 내용 그대로)', pj.mode === 'precise' && diff.length === 0 && await p.isVisible('#flowBody') && !(await p.isVisible('#pjSteps')), diff.join(',') + ' ' + pj.mode);
    rec('지금 단계 표시: 기존 작업 위치(대본)에서 시작', (await now(p)).includes('④') && (await now(p)).includes('세 AI 대본 제작'), await now(p));
    rec('저장된 세 AI 대본 답변이 작업 칸에 그대로', (await p.inputValue('#flA-claude')) === '대본 A' && (await p.inputValue('#flA-chatgpt')) === '대본 B' && (await p.inputValue('#flA-gemini')) === '대본 C');
    const prog = await p.$$eval('#flowProgress li', es => es.map(e => e.textContent));
    rec('진행 상황: 기존 종합·검증·최종 대본 반영', prog.some(t => t.includes('대본 비교 및 종합 완료')) && prog.some(t => t.includes('교차 사실 검증 완료')) && prog.some(t => t.includes('최종 대본 저장 및 다운로드 완료')) && prog.some(t => t.includes('⬜ TXT')), prog.join('|'));
    await p.click('#flowClassicBtn'); await sleep(200);
    rec('기존 단계 화면도 계속 열 수 있음', await p.isVisible('#pjSteps'));
    await p.click('#flowClassicBtn'); await sleep(200);
  }

  // ===== 3. 채널별 기본 제작 모드 =====
  {
    const m = await p.evaluate(() => { const C = window.ATS_CH; const id = x => C.recommendedMode(C.BUILTIN ? C.BUILTIN.find(c => c.id === x) : null); return null; });
    const rm = await p.evaluate(() => {
      const C = window.ATS_CH, list = JSON.parse(localStorage.getItem('ats.channels.v1')).list;
      const o = {}; list.forEach(c => { o[c.id] = C.channelMode(c); });
      o.origin = C.recommendedMode({ name: '뜻밖에유래', format: 'shorts', verify: false });
      return o;
    });
    // 2.1: 오디오 드라마는 요청대로 ‘이야기 기획·비교 → 전체 시나리오 → 최종 검토’ 간편 흐름 (쇼츠 50초 규칙 없음)
    rec('추천 기본값: 정책·경제·역사 정밀 / 생활꿀팁·요리 간편 / 오디오 드라마 전용 간편 흐름', rm['senior-policy'] === 'precise' && rm['salary-lab'] === 'precise' && rm['history-shorts'] === 'precise' && rm['senior-tips'] === 'simple' && rm['cooking-shorts'] === 'simple' && rm['audio-drama'] === 'simple', JSON.stringify(rm));
    rec('‘뜻밖에유래’ 채널을 만들면 정밀 제작 추천', rm.origin === 'precise');
    const chBefore = await raw(p, KEY_CH);
    await p.goto(BASE + '#channel-edit/cooking-shorts'); await sleep(400);
    rec('채널 설정에 제작 방식·AI 역할 항목', !!(await p.$('#f-mode')) && !!(await p.$('#f-roleScript')) && !!(await p.$('#f-roleCheck')));
    await setVal(p, '#f-mode', 'precise');
    await setVal(p, '#f-roleCheck', 'gemini');
    await p.click('#chEditSave'); await sleep(400);
    const ch = (await stored(p, KEY_CH)).list.find(c => c.id === 'cooking-shorts');
    rec('채널 기본 제작 모드·검증 AI 변경 저장', ch.mode === 'precise' && ch.roleCheck === 'gemini');
    const oldCh = JSON.parse(chBefore).list.find(c => c.id === 'cooking-shorts');
    rec('다른 채널 설정·고정 문구는 그대로', ch.lastLine === oldCh.lastLine && ch.shooting === oldCh.shooting && JSON.stringify((await stored(p, KEY_CH)).list.filter(c => c.id !== 'cooking-shorts')) === JSON.stringify(JSON.parse(chBefore).list.filter(c => c.id !== 'cooking-shorts')));
    // 되돌리기
    await p.goto(BASE + '#channel-edit/cooking-shorts'); await sleep(300);
    await setVal(p, '#f-mode', ''); await setVal(p, '#f-roleCheck', '');
    await p.click('#chEditSave'); await sleep(300);
    rec('채널 모드를 추천값으로 되돌리기', ((await stored(p, KEY_CH)).list.find(c => c.id === 'cooking-shorts').mode || '') === '');
  }

  // ===== 4. 간편 제작 처음부터 끝까지 (요리 쇼츠) =====
  //  2.1: 요리 쇼츠 간편 제작 = 주제 선정 → 레시피 및 대본 통합 제작·비교 → 최종 대본 완성·저장·복사
  //       사실 검증·출처 검사는 같은 프로젝트를 정밀 제작으로 바꿔 이어서 확인 (모드 전환 시 내용 유지도 함께 검사)
  let simplePid = '';
  {
    await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
    await p.fill('#topicInput', '전자레인지 계란찜'); await p.click('#topicAddStart'); await sleep(700);
    simplePid = await curPid(p);
    const pj = await proj(p, simplePid);
    const tp = (await topics(p, 'cooking-shorts')).find(t => t.title === '전자레인지 계란찜');
    rec('등록하고 바로 제작 시작 → 주제 등록 + 프로젝트 자동 생성', !!tp && pj && pj.topicId === tp.id && pj.mode === 'simple');
    rec('프로젝트 이름 자동: 채널 이름 · 주제', pj.name === '요리 쇼츠 · 전자레인지 계란찜', pj.name);
    rec('간편 제작(요리) 3단계 · 주제가 정해져 있어 ② 단계에서 시작', (await p.$$('#flowStages .flow-chip')).length === 3 && (await now(p)).includes('② 레시피 및 대본 통합 제작·비교'), await now(p));
    rec('화면 상단에 지금 단계 · 이전/현재 프로젝트/저장하고 다음 버튼', await p.isVisible('#flowNow') && await p.isVisible('#flowPrev') && await p.isVisible('#flowTop') && await p.isVisible('#flowNext'));
    const g = await p.textContent('#flowStage .flow-guide');
    rec('초보자 안내: 지금 할 일 · 다음 할 일', g.includes('지금 할 일') && g.includes('다음 할 일'), g.slice(0, 80));
    let q = await p.inputValue('#flQ');
    rec('② 질문 자동 준비: 채널 규칙 + 주제 (주제 추천 질문 아님)', q.includes('전자레인지 계란찜') && q.includes('5분 이내') && !q.includes(DUP_RULE));
    const meta = await p.textContent('#flQMeta');
    rec('복사 전 글자 수와 포함된 자료 목록 표시', /질문 [\d,]+자/.test(meta) && meta.includes('채널 제작 규칙') && meta.includes('콘텐츠 주제'), meta);
    rec('비교 단계: AI 칸 ChatGPT → Claude → Gemini', (await p.$$eval('#flAIs .ai-work', es => es.filter(e => e.offsetParent).map(e => e.dataset.ai))).join() === 'chatgpt,claude,gemini');
    const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('#flCard-chatgpt .aw-open')]);
    await sleep(200);
    rec('질문 복사하고 AI 열기 (복사 내용 = 질문)', pop.url().startsWith('https://chatgpt.com') && (await clip(p)) === q);
    await pop.close();
    rec('레시피·대본 단계: 제목·썸네일·설명란·해시태그 함께 요청', ['제목', '썸네일', '설명란', '해시태그'].every(x => q.includes(x)));
    rec('대본 질문: 요리 쇼츠 고정 문구 유지 ([영상 · 정항공샷 90도] · 포멧 : 요리)', q.includes('[영상 · 정항공샷 90도]') && q.includes('포멧 : 요리'));
    const SCRIPT = ['## 유튜브 제목', '2분 계란찜', '## 대본', '[영상 · 정항공샷 90도]', '자막: 계란을 풀어요', '내레이션: 계란 두 개를 물 백 밀리리터와 섞어요.', '[영상 · 정항공샷 90도]', '내레이션: 전자레인지에 2분 돌리면 끝.', '## 설명란', '초간단 계란찜', '## 해시태그', '#계란찜', '포멧 : 요리'].join('\n');
    await answer(p, 'chatgpt', SCRIPT);
    rec('답변 자동 저장 → 글자 수·저장 시간 표시', /저장됨.*자.*\d{1,2}:\d{2}/.test(await p.textContent('#flS-chatgpt')), await p.textContent('#flS-chatgpt'));
    const pj1 = await proj(p, simplePid);
    rec('답변은 프로젝트의 대본 칸에만 저장', pj1.steps.script.answers.chatgpt === SCRIPT && !pj1.steps.research.answers.chatgpt && !pj1.steps.plan.answers.chatgpt);
    await setVal(p, '#flA-chatgpt', '다른 내용');
    await p.click('#flCard-chatgpt button:has-text("붙여넣기")'); await sleep(300);
    rec('기존 답변을 바꾸면 알림', (await p.textContent('#toast')).includes('바꿨어요') || (await p.inputValue('#flA-chatgpt')) !== '');
    await answer(p, 'chatgpt', SCRIPT);
    await answer(p, 'claude', '레시피: 계란 2개, 물 100ml, 전자레인지 2분.');
    await setVal(p, '#flCmpAns', '비교: 계란 2개·물 100ml 레시피가 정확'); await sleep(800);
    // 같은 프로젝트를 정밀 제작으로 바꿔 검증·제목 단계까지 확인
    await p.click('#flowModeBtn'); await sleep(150); await p.click('#modeTo-precise'); await sleep(500);
    rec('제작 모드를 바꿔도 저장된 답변 그대로 · 대본 단계에서 이어서', (await now(p)).includes('세 AI 대본 제작') && (await p.inputValue('#flA-chatgpt')) === SCRIPT, await now(p));
    await next(p);
    rec('간편에서 저장한 비교 결과가 정밀 ‘대본 비교 및 종합’에 그대로', (await now(p)).includes('⑤ 대본 비교 및 종합') && (await p.inputValue('#flCmpAns')).startsWith('비교: 계란 2개'));
    await next(p);
    rec('⑥ 교차 사실 검증', (await now(p)).includes('⑥ 교차 사실 검증'));
    const targets = await p.$$eval('#flCkTargets label', es => es.map(e => e.textContent));
    rec('검증 대상에 대본 답변·최종 대본 표시 (제목·글자 수·저장 시간)', targets.some(t => t.includes('ChatGPT 대본 답변') && /본문 [\d,]+자/.test(t) && t.includes('저장')) && targets.some(t => t.includes('최종 대본')), targets.join(' | '));
    rec('검증 AI 추천값: Claude (대본 AI와 다름)', (await p.inputValue('#flCkAi')) === 'claude');
    await p.click('#flCkTargets label:has-text("ChatGPT 대본 답변")'); await sleep(250);
    const ck = await p.inputValue('#flCkPrompt');
    rec('검증 질문에 실제 대본 본문 + 시작·끝 표시', ck.includes('[검증 대상 대본 시작]') && ck.includes('[검증 대상 대본 끝]') && ck.includes('내레이션: 계란 두 개를 물 백 밀리리터와 섞어요.') && ck.indexOf('[검증 대상 대본 시작]') < ck.indexOf('계란 두 개를') && ck.indexOf('계란 두 개를') < ck.indexOf('[검증 대상 대본 끝]'));
    rec('검증 질문: 본문이 없으면 없다고 말하라는 확인 + 고정 문구', ck.includes('본문이 전달되지 않았다') && ck.includes('포멧 : 요리'));
    await p.click('#flCkPromptBox summary'); await sleep(100);
    await p.click('#flowStage button:has-text("검증 대상 본문만 복사")'); await sleep(200);
    rec('검증 대상 본문만 따로 복사', (await clip(p)) === SCRIPT);
    await setVal(p, '#flCkAns', '검증: 전자레인지 시간은 기기마다 다름 (확인 필요). 참고 https://www.foodsafety.example.kr/guide?utm_medium=x&page=2'); await sleep(800);
    await p.click('#flCkLast button:has-text("주소를 출처로")'); await sleep(300);
    let mt = await modalText(p);
    rec('검증 결과에 주소가 있으면 출처로 넣을 주소를 고르게 함', mt.includes('foodsafety.example.kr/guide?page=2'), mt.slice(0, 120));
    rec('추적용 매개변수만 지우고 원래 주소 기능 유지', mt.includes('page=2') && !mt.includes('utm_'));
    await p.click('#urlAdd'); await sleep(300);
    const srcs = (await reviews(p)).filter(r => r.kind === 'source' && r.scope === 'p:' + simplePid + ':script');
    rec('사용자 확인 후 출처 등록 (상태: 미확인 · 자동 확인 안 함)', srcs.length === 1 && srcs[0].status === 'unchecked' && srcs[0].url === 'https://www.foodsafety.example.kr/guide?page=2');
    const ckRec = (await reviews(p)).find(r => r.kind === 'check' && r.scope === 'p:' + simplePid + ':script');
    rec('검증 결과 저장 (대상 본문 함께 보관) · “사실 확정” 아님 안내', !!ckRec && ckRec.targetText === SCRIPT && (await p.textContent('#flCkLast')).includes('사실이 확인된 것은 아니'), await p.textContent('#flCkLast'));
    await next(p); await next(p);
    rec('⑧ 최종 대본 저장 및 다운로드', (await now(p)).includes('⑧ 최종 대본') && await p.isVisible('#pjFinal') && await p.isVisible('#fnBuild'));
    rec('A. 보낼 질문 / B. 받은 실제 최종 대본 칸 구분', (await p.textContent('#fnTitle')).includes('🅰️') && (await p.textContent('#pjFinalLabel')).includes('🅱️'));
    await p.click('#fnBuild'); await sleep(250);
    const fq = await p.inputValue('#fnPrompt');
    rec('최종 요청: 자료 자동 준비 (대본 비교 결과·검증·출처) · 같은 자료 한 번만', fq.includes('비교: 계란 2개') && fq.includes('전자레인지 시간은 기기마다') && fq.includes('foodsafety.example.kr') && fq.split('비교: 계란 2개').length === 2);
    await setVal(p, '#pjFinal', fq); await sleep(600);
    rec('최종 대본 칸에 요청 질문을 붙여넣으면 경고 (내용은 지우지 않음)', await p.isVisible('#fnGuard') && (await p.inputValue('#pjFinal')) === fq);
    await setVal(p, '#pjFinal', SCRIPT); await sleep(700);
    rec('실제 대본을 넣으면 경고 사라짐 + 자동 저장', !(await p.isVisible('#fnGuard')) && (await proj(p, simplePid)).steps.final.finalText === SCRIPT);
    const tm = await p.textContent('#pjFinalTime');
    rec('예상 낭독 시간: 내레이션만 · 참고용 추정치 · 50초 목표 대비 안내', tm.includes('예상 낭독 시간') && tm.includes('실제 음성 재생 시간이 아닌') && tm.includes('50초'), tm);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => {
      window.__dlName = ''; const o = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) window.__dlName = this.download; return o.call(this); };
      document.getElementById('pjFinalTxt').click();
    })]);
    const fp = path.join(OUT, 'wf-final.txt'); await dl.saveAs(fp);
    const name = await p.evaluate(() => window.__dlName);
    const buf = fs.readFileSync(fp);
    rec('한국어 TXT 다운로드 (UTF-8 · 이름에 프로젝트·날짜)', buf.toString('utf8').includes('내레이션: 계란 두 개를') && name.includes('계란찜') && name.includes(today()) && name.endsWith('.txt'), name);
    await sleep(300);
    const prog = await p.$$eval('#flowProgress li', es => es.map(e => e.textContent));
    rec('진행 상황 = 실제 단계 (안 한 단계는 ⬜) + TXT 표시', prog.length === 10 && prog.some(t => t.startsWith('⬜') && t.includes('세 AI 자료 조사')) && prog.some(t => t.startsWith('✅') && t.includes('⑧ 최종 대본')) && prog.some(t => t.startsWith('✅') && t.includes('TXT')) && (await p.textContent('#flowProgSum')).trim() === '5/8 단계', prog.join('|'));
    const tp2 = (await topics(p, 'cooking-shorts')).find(t => t.title === '전자레인지 계란찜');
    rec('최종 대본 저장·다운로드해도 주제 제작 상태 그대로 (완료 아님)', tp2.status !== 'done' && !(await proj(p, simplePid)).scriptDoneAt && (await p.textContent('#fbDone')).trim() === '✅ 제작 완료');
    await p.click('#flowPrev'); await sleep(400);
    rec('이전 단계로 돌아가기 (⑦ 제목 및 썸네일)', (await now(p)).includes('⑦'));
    await p.click('#flowTop'); await sleep(900);
    rec('현재 프로젝트로 돌아가기 버튼 → 프로젝트 맨 위', await p.evaluate(() => window.scrollY < 400) && (await curPid(p)) === simplePid);
  }

  // ===== 5. 정밀 제작 처음부터 끝까지 (역사 쇼츠 · 새 프로젝트) =====
  let precPid = '';
  {
    await p.goto(BASE + '#channel/history-shorts'); await sleep(300);
    await p.fill('#topicInput', '세종대왕의 한글 창제');
    await openTools(p, '#topicAddProject'); await p.click('#topicAddProject'); await sleep(400);
    let mt = await modalText(p);
    rec('비슷한 기존 주제 → 기존·새 주제 비교 후 사용자가 결정', mt.includes('세종대왕 한글 창제') && mt.includes('세종대왕의 한글 창제') && mt.includes('제목 글자만'), mt.slice(0, 120));
    await p.click('#dupAddGo'); await sleep(400);
    mt = await modalText(p);
    rec('등록하고 프로젝트 만들기 → 새 프로젝트 창 (기본: 정밀 제작)', mt.includes('새 프로젝트') && (await p.inputValue('#npMode')) === 'precise');
    rec('기존 주제는 지우거나 합치지 않음', (await topics(p, 'history-shorts')).filter(t => /세종/.test(t.title)).length === 2);
    await p.click('#npCreate'); await sleep(700);
    precPid = await curPid(p);
    const pj = await proj(p, precPid);
    rec('정밀 제작 8단계 + 자동 이름', pj.mode === 'precise' && (await p.$$('#flowStages .flow-chip')).length === 8 && pj.name === '역사 쇼츠 · 세종대왕의 한글 창제', pj.name);
    rec('주제가 정해진 새 프로젝트는 ② 단계에서 시작 (2.1)', (await now(p)).includes('② 세 AI 자료 조사'), await now(p));
    // ① 주제 선정으로 돌아가 ‘주제 바꾸기’를 열면 추천 질문·중복 검사 확인
    await p.click('#flowStages .flow-chip >> nth=0'); await sleep(400);
    await p.click('#flTopicChange'); await sleep(300);
    await p.click('#flDupOther'); await sleep(300);
    let q = await p.inputValue('#flQ');
    rec('다른 채널 제작 목록도 선택적으로 중복 검사에 포함', q.includes('전자레인지 계란찜') && q.includes('세종대왕 한글 창제') && q.includes('이순신 명량 해전'));
    rec('기존 제작 목록에 상태 구분 (제작 완료·제작 중·제작 예정)', q.includes('제작 완료') && q.includes('제작 중') && q.includes('제작 예정'));
    rec('앱 비교와 AI 의미 중복 검토 구분 안내', (await p.textContent('#flowStage')).includes('AI에게 의미상 중복 검토'));
    await answer(p, 'chatgpt', '추천: 한글 창제 반대 상소');
    await next(p);
    rec('② 세 AI 자료 조사: 세 AI 칸 모두 표시', (await now(p)).includes('세 AI 자료 조사') && (await p.$$eval('#flAIs .ai-work', es => es.filter(e => e.offsetParent).length)) === 3);
    await answer(p, 'claude', '조사 A: 1443년 창제, 1446년 반포');
    await answer(p, 'chatgpt', '조사 B: 1443년 창제');
    await answer(p, 'gemini', '조사 C: 1446년 훈민정음 반포 https://example.org/hangul');
    await next(p);
    rec('③ 자료 조사 결과 종합', (await now(p)).includes('자료 조사 결과 종합'));
    rec('종합할 답변 3개 자동 표시', (await p.textContent('#flCmpInfo')).includes('답변 3개'));
    const sp = await p.inputValue('#flCmpPrompt');
    rec('자료 조사 종합 요청 문구 자동 (일치 사실·다른 주장·공식 출처·확인 안 된 내용)', sp.includes('조사 A') && sp.includes('조사 C') && /일치/.test(sp) && /공식 출처/.test(sp) && /확인/.test(sp));
    await setVal(p, '#flCmpAns', '종합: 1443년 창제·1446년 반포 (공식 기록 확인 필요)'); await sleep(800);
    const syn = (await reviews(p)).filter(r => r.kind === 'synth' && r.scope === 'p:' + precPid + ':research');
    const pjr = await proj(p, precPid);
    rec('종합 결과 저장 · 원래 세 AI 답변 그대로', syn.length === 1 && pjr.steps.research.answers.claude.startsWith('조사 A') && pjr.steps.research.answers.gemini.startsWith('조사 C'));
    await next(p);
    q = await p.inputValue('#flQ');
    rec('④ 세 AI 대본 제작: 자료 조사 종합 결과 자동 연결', (await now(p)).includes('세 AI 대본 제작') && q.includes('1443년 창제·1446년 반포 (공식 기록') && !q.includes('조사 B: 1443년'));
    rec('역사 쇼츠 5단계 구성 유지', ['후킹', '배경', '전개', '정리', '엔딩'].every(x => q.includes(x)));
    const HS = '내레이션: 1443년 세종은 한글을 만들었어요.\n내레이션: 1446년 반포했죠.';
    await answer(p, 'claude', HS + '\n(Claude)');
    await answer(p, 'chatgpt', HS + '\n(ChatGPT)');
    await next(p);
    rec('⑤ 대본 비교 및 종합 (답변 2개로도 진행)', (await now(p)).includes('대본 비교 및 종합') && (await p.textContent('#flCmpInfo')).includes('답변 2개'));
    const sp2 = await p.inputValue('#flCmpPrompt');
    rec('대본 종합 요청: 장점 통합·채널 규칙·길이·불확실한 사실 제외', /장점/.test(sp2) && /길이/.test(sp2) && /확인되지 않은 사실/.test(sp2));
    const FINAL_SYN = '## 대본\n내레이션: 1443년 세종대왕은 백성을 위해 한글을 만들었어요.\n내레이션: 그리고 1446년에 세상에 알렸죠.\n## 해시태그\n#역사';
    await setVal(p, '#flCmpAns', FINAL_SYN); await sleep(800);
    await next(p);
    rec('⑥ 교차 사실 검증', (await now(p)).includes('교차 사실 검증'));
    const first = await p.$eval('#flCkTargets input:checked', e => e.closest('label').textContent);
    rec('기본 검증 대상 = 최근 대본 종합 결과 (본문 글자 수 표시)', first.includes('대본 비교·종합 결과') && /본문 [\d,]+자/.test(first), first);
    let ck = await p.inputValue('#flCkPrompt');
    rec('종합 대본 본문이 검증 질문에 정확히 포함 (전달 문제 수정)', ck.includes(FINAL_SYN.split('\n')[1]) && ck.includes('[검증 대상 대본 시작]') && ck.includes('[검증 대상 대본 끝]'));
    // 대상을 바꾸면 질문을 그 대상으로 바로 다시 만듦 → 오래된 질문 복사 방지 (2.1)
    await p.click('#flCkTargets label:has-text("Claude 대본 답변")'); await sleep(200);
    const ckC = await p.inputValue('#flCkPrompt');
    rec('검증 대상을 바꾸면 예전 질문 대신 새 대상 질문으로 바뀜', ckC.includes('(Claude)') && !ckC.includes('백성을 위해 한글을'));
    await p.click('#flCkTargets label:has-text("대본 비교·종합 결과")'); await sleep(200);
    await p.click('#flCkPromptBox summary'); await sleep(100);
    // 질문을 고쳐 본문을 지운 채 보내려 하면 확인
    await setVal(p, '#flCkPrompt', '본문 없는 질문');
    p.dialogs.length = 0;
    await p.click('#flowStage button:has-text("검증 질문만 복사")'); await sleep(250);
    rec('질문에서 검증 본문이 빠지면 보내기 전에 확인', p.dialogs.some(d => d.includes('본문이 빠져')));
    rec('교차 검증 안내: 대본 쓴 AI와 같으면 다른 AI 권장', (await setVal(p, '#flCkAi', 'chatgpt'), (await p.textContent('#flCkAiWarn')).includes('다른 AI')));
    await setVal(p, '#flCkAns', '검증: 1443년·1446년 맞음 (실록 확인 권장)'); await sleep(800);
    await closeModal(p);
    await next(p);
    rec('⑦ 제목 및 썸네일 선정 (Gemini 추천)', (await now(p)).includes('제목 및 썸네일') && (await p.$$eval('#flAIs .ai-work', es => es.filter(e => e.offsetParent).map(e => e.dataset.ai)))[0] === 'gemini');
    q = await p.inputValue('#flQ');
    rec('제목 단계: 대본 종합·검증 결과 자동 연결', q.includes('백성을 위해 한글을') && q.includes('실록 확인 권장'));
    await answer(p, 'gemini', '제목: 세종이 숨긴 1443년의 비밀');
    await next(p);
    rec('⑧ 최종 대본 저장 및 다운로드', (await now(p)).includes('⑧'));
    await p.click('#fnBuild'); await sleep(250);
    const fq = await p.inputValue('#fnPrompt');
    rec('최종 요청: 최근 조사 종합·대본 종합·검증·제목 자동 포함 · 종합 대본 한 번만', fq.includes('1443년 창제·1446년 반포') && fq.includes('백성을 위해 한글을') && fq.includes('실록 확인 권장') && fq.includes('세종이 숨긴') && fq.split('백성을 위해 한글을').length === 2);
    const pall = await proj(p, precPid);
    rec('정밀 제작 중에도 주제 제작 상태 자동 변경 없음', !(await topics(p, 'history-shorts')).some(t => t.title === '세종대왕의 한글 창제' && t.status === 'done'));
    rec('단계별 데이터 분리 (조사·대본·제목 칸 따로)', pall.steps.research.answers.gemini.startsWith('조사 C') && pall.steps.script.answers.claude.endsWith('(Claude)') && pall.steps.title.answers.gemini.startsWith('제목:') && !pall.steps.title.answers.claude);
  }

  // ===== 6. 프로젝트 간 데이터 분리 · 같은 주제 프로젝트 확인 =====
  {
    const a = await proj(p, simplePid), c = await proj(p, precPid);
    const ansOf = x => JSON.stringify(Object.values(x.steps).map(s => s.answers).concat(x.steps.final.finalText));
    rec('프로젝트 간 답변이 섞이지 않음', !ansOf(a).includes('세종') && !ansOf(c).includes('계란'));
    await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
    const tp = (await topics(p, 'cooking-shorts')).find(t => t.title === '전자레인지 계란찜');
    await p.evaluate(id => { const b = [...document.querySelectorAll('#topicList button')].find(x => /제작/.test(x.textContent) && x.closest('[data-id="' + id + '"]')); }, tp.id);
    const n0 = (await projects(p)).length;
    await p.fill('#topicInput', '전자레인지 계란찜'); await p.click('#topicAddStart'); await sleep(300);
    // 2.1: 같은 주제는 다시 등록하지 않고 기존 주제로 진행 → 그 주제의 기존 프로젝트를 먼저 보여 줌
    rec('같은 제목 주제는 다시 등록하지 않고 기존 주제로 진행 안내', await p.isVisible('#dupUseOld') && !(await p.$('#dupAddGo')));
    await p.click('#dupUseOld'); await sleep(400);
    const mt0 = await modalText(p);
    rec('기존 주제로 진행 → 기존 프로젝트를 먼저 보여 줌', mt0.includes('요리 쇼츠 · 전자레인지 계란찜') && await p.isVisible('#sameNew'), mt0.slice(0, 100));
    await closeModal(p);
    const n1 = (await projects(p)).length;
    rec('같은 제목 주제를 다시 등록하지 않고 프로젝트도 늘지 않음', n1 === n0 && (await topics(p, 'cooking-shorts')).filter(t => t.title === '전자레인지 계란찜').length === 1);
    // 기존 주제로 새 프로젝트 → 기존 프로젝트 먼저 보여 주기
    await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
    await p.evaluate(() => document.getElementById('newProjFromChannel') && 0);
    await p.goto(BASE + '#projects'); await sleep(250);
    await p.click('#projNew'); await sleep(300);
    await setVal(p, '#npChannel', 'cooking-shorts');
    await setVal(p, '#npTopic', tp.id);
    await p.click('#npCreate'); await sleep(400);
    const mt = await modalText(p);
    rec('같은 주제 프로젝트가 있으면 만들기 전에 기존 프로젝트 보여 주기', mt.includes('요리 쇼츠 · 전자레인지 계란찜') && mt.includes('기존 프로젝트') && await p.isVisible('#sameNew'), mt.slice(0, 100));
    const n2 = (await projects(p)).length;
    await closeModal(p);
    rec('취소하면 중복 프로젝트를 만들지 않음', (await projects(p)).length === n2);
  }

  // ===== 7. 빈 검증 대상 · 클립보드 실패 · 긴 질문 =====
  {
    await p.goto(BASE + '#project/' + precPid); await sleep(300);
    // 새 빈 프로젝트에서 검증 단계
    await p.goto(BASE + '#projects'); await sleep(200);
    await p.click('#projNew'); await sleep(300);
    await setVal(p, '#npChannel', 'senior-policy');
    await p.selectOption('#npTopic', '__custom'); await p.fill('#npTopicText', '기초연금 신청 방법');
    await p.click('#npCreate'); await sleep(700);
    const ep = await curPid(p);
    await p.click('#flowStages [data-stage="check"]'); await sleep(400);
    rec('검증 대상이 비어 있으면 안내 + 대상 고르기 막힘', (await p.textContent('#flCkInfo')).includes('검증할 대본이 없어요') && (await p.$$eval('#flCkTargets input', es => es.every(e => e.disabled))));
    await p.click('#flCkPromptBox summary'); await sleep(100);
    await p.click('#flowStage button:has-text("검증 질문만 복사")'); await sleep(250);
    rec('빈 대상으로는 검증 질문을 만들지 않음 (보내기 버튼 꺼짐)', (await p.inputValue('#flCkPrompt')) === '' && (await p.isDisabled('#flCkSend')) && (await p.textContent('#toast')).includes('비어'));
    // 긴 질문 복사
    await p.click('#flowStages [data-stage="research"]'); await sleep(400);
    const LONG = '긴 자료 '.repeat(6000) + '끝표시';
    await p.evaluate(() => { document.querySelector('#flQBox').open = true; });
    await setVal(p, '#flQ', LONG); await sleep(600);
    await p.click('#flQBox button:has-text("질문만 복사")'); await sleep(300);
    const c = await clip(p);
    rec('긴 질문(3만 자 이상) 복사: 잘림 없이 끝까지', c.length === LONG.length && c.endsWith('끝표시'), String(c.length));
    // 클립보드 실패 → 수동 복사 창
    await p.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('denied')), readText: () => Promise.reject(new Error('denied')) } });
      document.execCommand = () => false;
    });
    await p.click('#flQBox button:has-text("질문만 복사")'); await sleep(400);
    const mt = await modalText(p);
    rec('클립보드 복사 실패 → 직접 복사 안내 창 (전체 내용 · 전체 선택)', mt.includes('직접 복사') && (await p.inputValue('#manualCopyText')).length === LONG.length && await p.isVisible('#manualSelect'), mt.slice(0, 60));
    await closeModal(p);
    await p.click('#flCard-claude .aw-open'); await sleep(400);
    rec('AI 열기에서 복사 실패해도 직접 복사 안내', (await modalText(p)).includes('직접 복사'));
    await closeModal(p);
    rec('정책 채널: 확정·예정 구분 규칙 유지', (await p.inputValue('#flQ')).length > 0 && (await p.evaluate(() => window.ATS_CH.buildStagePrompt(JSON.parse(localStorage.getItem('ats.channels.v1')).list.find(c => c.id === 'senior-policy'), { mode: 'precise', stage: 'research', topic: '기초연금' }))).includes('예정'));
    await p.reload(); await sleep(300);
  }

  // ===== 8. 내레이션 시간 계산 =====
  {
    const r = await p.evaluate(() => {
      const C = window.ATS_CH;
      const scene = ['## 유튜브 제목', '아주 긴 제목 '.repeat(20), '## 대본', '[영상 · 정항공샷 90도]', '자막: 자막은 세지 않아요 자막은 세지 않아요', '내레이션: 가나다라마바사아자차카타파하', '내레이션: 가나다라마바사아자차카타파하', '## 전체 내레이션', '가나다라마바사아자차카타파하', '가나다라마바사아자차카타파하', '## 설명란', '설명 '.repeat(50), '## 해시태그', '#가 #나 #다', '## 출처', 'https://example.org', '포멧 : 요리'].join('\n');
      const a = C.readTime(scene, false, 5.5);
      const onlyNar = C.readTime('내레이션: 가나다라마바사아자차카타파하\n내레이션: 가나다라마바사아자차카타파하', false, 5.5);
      const fast = C.readTime(scene, false, 7.5);
      return { a: a.chars, n: onlyNar.chars, fast: fast.seconds, slow: a.seconds, num: C.syllableCount('2025년'), en: C.syllableCount('ETF'), pct: C.syllableCount('10%'),
        t50: C.targetSeconds('약 50초').max, drama: C.targetSeconds('약 50분 낭독').max };
    });
    rec('제목·자막·영상 지시·설명란·해시태그·출처·고정 문구는 계산에서 제외', r.a === r.n, JSON.stringify(r));
    rec('장면별 내레이션과 전체 내레이션 통합본을 겹쳐 세지 않음', r.a === 28);
    rec('숫자·영문은 읽는 소리 길이로 계산 (2025년=이천이십오년 6 · ETF=이티에프 4 · 10%=십퍼센트 4)', r.num === 6 && r.en === 4 && r.pct === 4, `${r.num}/${r.en}/${r.pct}`);
    rec('말하기 속도 설정 반영 · 목표 길이 (쇼츠 50초 · 오디오 드라마 50분)', r.fast < r.slow && r.t50 === 50 && r.drama === 3000);
    await p.goto(BASE + '#project/' + simplePid); await sleep(300);
    await p.click('#flowStages [data-stage="final"]'); await sleep(400);
    const t1 = await p.textContent('#pjFinalTime');
    await p.selectOption('#fnSpeed', '4.5'); await sleep(200);
    const t2 = await p.textContent('#pjFinalTime');
    rec('화면에서 말하기 속도 바꾸기 → 예상 시간 다시 계산 · 설정 저장', t1 !== t2 && (await stored(p, KEY_PREFS)).readCps === 4.5, t1 + ' → ' + t2);
    const ad = await p.evaluate(() => { const C = window.ATS_CH; const ch = JSON.parse(localStorage.getItem('ats.channels.v1')).list.find(c => c.id === 'audio-drama'); return { mode: C.channelMode(ch), stages: C.flowStages(C.channelMode(ch)).length, t: C.targetSeconds(ch.length) }; });
    // 2.1: 오디오 드라마 전용 간편 흐름 (이야기 기획·비교 → 전체 시나리오 → 최종 검토 → 저장), 목표 50분
    const adSt = await p.evaluate(() => { const C = window.ATS_CH; const ch = JSON.parse(localStorage.getItem('ats.channels.v1')).list.find(c => c.id === 'audio-drama'); return C.flowStages('simple', ch).map(s => s.title).join('|'); });
    rec('오디오 드라마: 쇼츠 50초 규칙을 강제하지 않음 (전용 흐름 · 목표 50분)', ad.mode === 'simple' && ad.t && ad.t.max >= 3000 && /시나리오/.test(adSt) && !/50초/.test(adSt), JSON.stringify(ad) + ' ' + adSt);
  }

  // ===== 9. 백업·복원 호환 =====
  {
    await p.click('#nav-saved'); await sleep(150);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
    const bp = path.join(OUT, 'wf-backup.json'); await dl.saveAs(bp);
    const data = JSON.parse(fs.readFileSync(bp, 'utf8'));
    rec('전체 백업에 제작 모드·단계·AI 역할 포함', data.projects.list.some(x => x.id === simplePid && x.mode && x.stage) && data.projects.list.some(x => x.id === precPid && x.mode === 'precise'), JSON.stringify(data.projects.list.map(x => [x.id === simplePid ? 'S' : x.id === precPid ? 'P' : x.id, x.mode, x.stage])));
    const c2 = await newCtx(b); const q2 = await open(c2, '#saved');
    await q2.setInputFiles('#importFile', bp); await sleep(400);
    await q2.click('#modalOk'); await sleep(400);
    const rp = (await projects(q2)).find(x => x.id === precPid);
    rec('새 백업 복원 → 모드·단계 데이터 그대로', rp && rp.mode === 'precise' && rp.steps.research.answers.gemini.startsWith('조사 C'));
    await closeModal(q2);
    // 5단계(v9) 형식 백업
    const old = { app: 'ai-triple-studio', version: 2, kind: 'full', exportedAt: new Date().toISOString(), items: OLD.saved, projects: OLD.projects, prompts: OLD.prompts, review: OLD.review, topics: OLD.topics, scripts: OLD.scripts };
    const op = path.join(OUT, 'wf-old-backup.json'); fs.writeFileSync(op, JSON.stringify(old));
    const c3 = await newCtx(b); const q3 = await open(c3, '#saved');
    await q3.setInputFiles('#importFile', op); await sleep(400);
    await q3.click('#modalOk'); await sleep(400);
    const op1 = (await projects(q3)).find(x => x.id === 'jold1');
    rec('이전(5단계) 백업 복원 → 기존 프로젝트·종합·검증·출처·대본 버전 그대로', op1 && op1.steps.script.answers.gemini === '대본 C' && (await reviews(q3)).length === 3 && ((await stored(q3, KEY_SV)) || { list: [] }).list.length === 1);
    await closeModal(q3);
    await q3.goto(BASE + '#project/jold1'); await sleep(300);
    rec('복원한 기존 프로젝트도 모드 고르기 후 이어서 진행 가능', await q3.isVisible('#flowChooser'));
    // 잘못된 백업
    const bad = path.join(OUT, 'wf-bad.json'); fs.writeFileSync(bad, '{ 깨진 파일');
    const before = await raw(q3, KEY_PJ);
    await q3.goto(BASE + '#saved'); await sleep(200);
    await q3.setInputFiles('#importFile', bad); await sleep(400);
    rec('잘못된 백업 파일 → 실패 안내 · 기존 데이터 그대로', (await raw(q3, KEY_PJ)) === before && /읽을 수 없|불러오지 못/.test((await modalText(q3)) + (await q3.textContent('#backupStatus'))));
    await c2.close(); await c3.close();
  }

  // ===== 10. 저장 실패 · 여러 탭 =====
  {
    const p2 = await ctx.newPage(); p2.on('dialog', d => d.accept());
    await p2.goto(BASE + '#project/' + precPid); await sleep(400);
    await p.goto(BASE + '#project/' + precPid); await sleep(900);
    // 2.1: 제목 단계는 AI 하나 → 세 AI 칸이 있는 자료 조사 단계에서 확인
    await p.click('#flowStages [data-stage="research"]'); await sleep(400);
    await answer(p, 'claude', '탭1 조사 수정');
    await p2.bringToFront(); await p2.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(500);
    const t2 = await proj(p2, precPid);
    rec('두 탭이 같은 프로젝트를 열어도 단계 이동이 서로 되돌려지지 않음', (await now(p)).includes('② 세 AI 자료 조사') && (await proj(p, precPid)).stage === 'research', await now(p));
    rec('다른 탭에서 저장한 단계 답변을 덮어쓰지 않음', t2.steps.research.answers.claude === '탭1 조사 수정' && t2.steps.research.answers.gemini.startsWith('조사 C'));
    await p2.close();
    await p.evaluate(() => { const o = Storage.prototype.setItem; window.__o = o; Storage.prototype.setItem = function (k, v) { if (k === 'ats.projects.v1' || k === 'ats.draft.v1') throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); }; });
    const keep = await raw(p, KEY_PJ);
    await setVal(p, '#flA-chatgpt', '저장 실패 테스트'); await sleep(900); // 2.1: 저장 버튼 없이 자동 저장
    rec('저장 실패 → 안내 · 기존 데이터 그대로 · 입력 내용은 화면에 남음', (await raw(p, KEY_PJ)) === keep && (await p.inputValue('#flA-chatgpt')) === '저장 실패 테스트' && /저장하지 못|저장 공간/.test(await p.textContent('#toast')));
    await p.evaluate(() => { Storage.prototype.setItem = window.__o; });
    await p.reload(); await sleep(300);
  }

  // ===== 11. 서비스 워커 업데이트 · 오프라인 =====
  {
    const c4 = await newCtx(b, { serviceWorkers: 'allow' });
    const g = await open(c4);
    // 예전 버전(v14) 캐시가 있는 상태에서 새 서비스 워커가 설치·활성화되는 상황을 재현
    await g.evaluate(() => navigator.serviceWorker.ready); await sleep(300);
    await g.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); const c = await caches.open('ai-triple-studio-v14'); await c.put('old-file', new Response('x')); });
    await g.reload(); await sleep(300);
    await g.evaluate(() => navigator.serviceWorker.ready); await sleep(800);
    const keys = await g.evaluate(() => caches.keys());
    rec('서비스 워커 v15 설치 · 예전 v14 캐시 삭제', keys.includes('ai-triple-studio-v15') && !keys.includes('ai-triple-studio-v14'), keys.join(','));
    await seedOld(g); await g.reload(); await sleep(400);
    await c4.setOffline(true);
    await g.reload(); await sleep(600);
    await g.goto(BASE + '#project/jold1').catch(() => {}); await sleep(500);
    rec('오프라인에서도 앱 열림 · 프로젝트 화면 표시', await g.isVisible('#flowChooser') && (await g.textContent('#pjHero')).includes('명량'));
    await g.click('#flowChooseBtns [data-flow-mode="simple"]'); await sleep(400);
    const [pop] = await Promise.all([c4.waitForEvent('page', { timeout: 3000 }).catch(() => null), g.click('#flCard-claude .aw-open, #flCard-chatgpt .aw-open >> nth=0')]);
    await sleep(300);
    rec('오프라인·네트워크 오류여도 질문은 복사되고 오류 없이 동작', g.errs.filter(e => !/net::|Failed to load|ERR_INTERNET/.test(e)).length === 0 && (await clip(g)).length > 0, g.errs.join(' | ').slice(0, 200));
    if (pop) await pop.close();
    await c4.setOffline(false); await c4.close();
  }

  // ===== 12. 팝업 차단 대체 이동 =====
  {
    await p.goto(BASE + '#project/' + simplePid); await sleep(300);
    await p.click('#flowStages [data-stage="research"]'); await sleep(400);
    const href = await p.$eval('#flCard-claude a.aw-name', a => a.href);
    rec('팝업이 막혀도 누를 수 있는 AI 이름 링크 (2.1: AI 이름 = 바로가기)', href === 'https://claude.ai/');
  }

  // ===== 13. 갤럭시 화면 크기별 · 라이트/다크 =====
  {
    const sizes = [['Z Fold 접은 화면', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy 390', 390, 844], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼친 화면', 884, 1104]];
    const keys = [KEY_RV, KEY_PJ, KEY_TP, KEY_DRAFT, KEY_SV, KEY_SAVED, KEY_CH];
    const vals = {}; for (const k of keys) vals[k] = await raw(p, k);
    for (const [label, w, h] of sizes) {
      for (const theme of ['light', 'dark']) {
        const c7 = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: theme });
        const g = await open(c7);
        await g.evaluate(v => { Object.keys(v).forEach(k => v[k] !== null && localStorage.setItem(k, v[k])); }, vals);
        await g.reload(); await sleep(300);
        const issues = [];
        const check = async name => {
          const ov = await g.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (ov > 0) issues.push(name + ' 가로넘침 ' + ov + 'px');
          const bad = await g.$$eval('.tab-panel.active button, .tab-panel.active select, .tab-panel.active input[type=checkbox], .tab-panel.active input[type=radio], .tab-panel.active summary, .modal:not(.hidden) button', es => es.filter(e => e.getClientRects().length && !e.closest('.hidden') && !e.closest('.flow-stages') && !(e.closest('details:not([open])') && e.tagName !== 'SUMMARY')).map(e => {
            const t = (e.type === 'checkbox' || e.type === 'radio') ? e.closest('label') : e;
            const r = t.getBoundingClientRect();
            return [(e.textContent || e.id || e.className).trim().slice(0, 14), Math.round(r.width), Math.round(r.height), e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1];
          }).filter(([, bw, bh, cut]) => bw < 44 || bh < 44 || cut));
          if (bad.length) issues.push(name + ': ' + bad.slice(0, 4).map(x => x.join(':')).join(', '));
          const chips = await g.$$eval('#flowStages .flow-chip', es => es.filter(e => e.getClientRects().length).filter(e => e.getBoundingClientRect().height < 44).length);
          if (chips) issues.push(name + ' 단계 칩 높이 < 44');
        };
        const shot = async n => { if (w === 360 || w === 884) await g.screenshot({ path: path.join(OUT, `wf-${w}-${theme}-${n}.png`), fullPage: true }); };
        await g.goto(BASE + '#project/' + simplePid); await sleep(400);
        await g.click('#flowStages [data-stage="topic"]'); await sleep(400);
        await check('① 주제'); await shot('topic');
        await g.click('#flowStages [data-stage="check"]'); await sleep(400);
        await check('④ 검증'); await shot('check');
        await g.click('#flowStages [data-stage="final"]'); await sleep(400);
        await check('⑤ 최종');
        await g.goto(BASE + '#project/' + precPid); await sleep(400);
        await g.click('#flowStages [data-stage="rsynth"]'); await sleep(400);
        await check('정밀 ③ 종합');
        await g.evaluate(() => { document.querySelectorAll('.flow-opt').forEach(d => { d.open = true; }); });
        await check('진행 상황·AI 역할');
        await g.goto(BASE + '#project/jold1'); await sleep(400);
        await check('모드 고르기');
        await g.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
        await check('채널·주제 등록');
        await g.click('#nav-ask'); await sleep(250);
        await check('질문 탭 단계 막대');
        rec(`화면 ${label} ${w}px · ${theme}: 가로 넘침·잘린 버튼·작은 터치 영역 없음`, issues.length === 0 && g.errs.length === 0, issues.concat(g.errs).join(' / ').slice(0, 300));
        await c7.close();
      }
    }
  }

  rec('전체 진행 중 페이지 오류 없음', p.errs.length === 0, p.errs.join(' | ').slice(0, 300));
  await b.close();
  finish(results, 'workflow');
})().catch(e => { console.error(e); rec('테스트 실행 오류', false, String(e).slice(0, 300)); finish(results, 'workflow'); process.exit(1); });
