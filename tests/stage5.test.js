/* 2.0 5단계 테스트: 최종 대본 제작 요청 · 최종 대본 편집·자동 저장·이전 버전 · 복사·TXT · 기록 보관함 · 기존 문제 수정 · 데이터 보호 · 화면
 * 실행: node tests/run-all.js stage5  (README의 '테스트 실행 방법' 참고)
 * HTML 검증에는 html-validate 가 필요합니다. (tests 폴더에서 npm install, 없으면 해당 항목은 실패로 표시)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터 없음) */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { BASE, OUT, ROOT, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_RV = 'ats.review.v1', KEY_PJ = 'ats.projects.v1', KEY_PR = 'ats.prompts.v1', KEY_TP = 'ats.topics.v1', KEY_CH = 'ats.channels.v1', KEY_SAVED = 'ats.saved.v1', KEY_DRAFT = 'ats.draft.v1', KEY_SV = 'ats.scripts.v1', KEY_REC = 'ats.recover.v1';
const UA = 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36';

async function newCtx(b, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1,
    userAgent: UA, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true, ...opts });
  await ctx.route(/^https:\/\/(claude\.ai|chatgpt\.com|gemini\.google\.com)\//, r => r.fulfill({ status: 200, body: 'stub' }));
  return ctx;
}
async function open(ctx, hash = '') {
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.errs = []; p.dialogs = []; p.dialogAnswer = true;
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('console', m => (m.type() === 'error' || /Content.Security.Policy|Refused to/i.test(m.text())) && p.errs.push(m.text()));
  p.on('dialog', d => { p.dialogs.push(d.message()); p.dialogAnswer ? d.accept() : d.dismiss(); });
  await p.goto(BASE + hash); await p.waitForTimeout(300);
  return p;
}
const stored = (p, k) => p.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), k);
const raw = (p, k) => p.evaluate(key => localStorage.getItem(key), k);
const projects = async p => ((await stored(p, KEY_PJ)) || { list: [] }).list;
const proj = async (p, id) => (await projects(p)).find(x => x.id === id);
const versions = async (p, pid) => (((await stored(p, KEY_SV)) || { list: [] }).list).filter(v => !pid || v.pid === pid);
const topics = async (p, ch) => ((await stored(p, KEY_TP)) || { byCh: {} }).byCh[ch] || [];
const toast = p => p.textContent('#toast');
const clip = p => p.evaluate(() => navigator.clipboard.readText());
async function modalText(p) { return (await p.isVisible('#modal')) ? (await p.textContent('#modalTitle')) + ' ' + (await p.textContent('#modalBody')) : ''; }
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }
async function step(p, id) { await p.click(`#pjSteps [data-step="${id}"]`); await sleep(250); }
async function openProj(p, id) { await p.goto(BASE + '#project/' + id); await sleep(350); }
async function rv(p, name) { await p.click(`#rvNav [data-rv="${name}"]`); await sleep(200); }
async function openVers(p) { await p.evaluate(() => { document.getElementById('fnVersions').open = true; }); await sleep(100); }
async function fillFinal(p, text) { await p.fill('#pjFinal', text); await sleep(650); }
const today = () => { const d = new Date(); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); };

// ---- 4단계까지의 형식으로 만든 가짜 기존 데이터 ----
const NOW = 1765500000000;
const slot = (o = {}) => Object.assign({ question: '', answers: { claude: '', chatgpt: '', gemini: '' }, best: null, memo: '', extra: '', must: '', no: '', refs: [], finalText: '', savedId: '', updatedAt: 0, notes: { claude: '', chatgpt: '', gemini: '' }, unpick: [] }, o);
const ans = (c, g, m) => ({ claude: c || '', chatgpt: g || '', gemini: m || '' });
const FIX = {
  saved: [{ id: 'old1', createdAt: NOW, question: '예전 질문', answers: ans('예전 답변'), best: null, memo: '' }],
  draft: { id: null, question: '빠른 질문 원래 내용', answers: ans('빠른 답변 A', '', '빠른 답변 C'), best: null, memo: '', channel: null, task: null, project: null, step: null, notes: ans(), unpick: [], rid: 'rquick1', _rev: 5 },
  topics: { v: 1, _rev: 2, byCh: { 'cooking-shorts': [{ id: 'ptopic1', title: '감자전', memo: '', status: 'doing', createdAt: NOW, updatedAt: NOW }] }, cur: { 'cooking-shorts': 'ptopic1' } },
  projects: { v: 1, _rev: 3, list: [
    { id: 'jcook1', name: '감자전 쇼츠', channel: 'cooking-shorts', channelName: '요리 쇼츠', channelEmoji: '🍳', topicId: 'ptopic1', topicTitle: '감자전', rules: '', step: 'script', archived: false, createdAt: NOW, updatedAt: NOW,
      steps: { plan: slot({ question: '기획 질문', answers: ans('기획 답변 A') }), research: slot({ answers: ans('', '조사 답변: 감자 2개, 소금 1/2작은술'), best: 'chatgpt' }),
        script: slot({ question: '대본 질문', answers: ans('초안 Claude', '초안 ChatGPT', '초안 Gemini'), best: 'gemini' }), title: slot({ answers: ans('제목 후보: 5분 감자전') }),
        final: slot({ finalText: '예전 최종 대본\n포멧 : 요리' }) } },
    { id: 'jhist1', name: '세종 쇼츠', channel: 'history-shorts', channelName: '역사 쇼츠', channelEmoji: '📜', topicId: '', topicTitle: '', rules: '', step: 'plan', archived: false, createdAt: NOW + 1, updatedAt: NOW + 1,
      steps: { plan: slot(), research: slot(), script: slot(), title: slot(), final: slot() } }
  ] },
  prompts: { v: 1, _rev: 1, list: [{ id: 'u1', name: '짧게', content: '짧게 써 줘', channels: [], steps: [], createdAt: NOW, updatedAt: NOW }] },
  review: { v: 1, _rev: 4, list: [
    { id: 'sabc1', kind: 'synth', scope: 'p:jcook1:script', ai: 'claude', mode: 'merge', refs: ['claude', 'chatgpt', 'gemini'], refAnswers: ans('초안 Claude', '초안 ChatGPT', '초안 Gemini'), question: '대본 질문', prompt: 'P', answer: '종합: 초안을 합침', memo: '', createdAt: NOW, updatedAt: NOW, projectName: '감자전 쇼츠', channel: 'cooking-shorts' },
    { id: 'cabc1', kind: 'check', scope: 'p:jcook1:research', ai: 'gemini', target: 'ans-chatgpt', targetLabel: 'ChatGPT 답변', targetText: '조사 답변', question: '', prompt: '', answer: '검증: 소금 양 확인 필요', memo: '', createdAt: NOW, updatedAt: NOW, projectName: '감자전 쇼츠', channel: 'cooking-shorts' },
    { id: 'sxyz1', kind: 'source', scope: 'p:jcook1:research', claim: '감자 2개면 2인분', title: '레시피 자료', org: '가짜기관', url: 'https://example.org/a', published: '', checkedAt: '2026-12-01', content: '직접 확인함', memo: '', status: 'verified', createdAt: NOW, updatedAt: NOW, projectName: '감자전 쇼츠', channel: 'cooking-shorts' },
    { id: 'squick1', kind: 'synth', scope: 'q:rquick1', ai: 'chatgpt', mode: 'diff', refs: ['claude', 'gemini'], refAnswers: ans('빠른 답변 A', '', '빠른 답변 C'), question: '빠른 질문 원래 내용', prompt: '', answer: '빠른 종합 결과', memo: '', createdAt: NOW, updatedAt: NOW, projectName: '', channel: '' }
  ] }
};
const STRUCT = ['## 유튜브 제목', '5분 감자전', '## 설명란', '감자 두 개로 만드는 바삭한 감자전', '## 해시태그', '#감자전 #요리 #쇼츠', '## 대본',
  '[영상 · 정항공샷 90도]', '자막: 감자를 갈아요', '내레이션: 감자 두 개를 곱게 갈아 주세요.', '[영상 · 정항공샷 90도]', '자막: 부쳐요', '내레이션: 팬에 앞뒤로 3분씩 부쳐요.', '포멧 : 요리'].join('\n');

async function openTools(p, sel) { // 2.1.1: 접어 둔 칸(채널 작업 메뉴·채널 정보·더 보기)을 사용자처럼 펼친 뒤 사용
  if (!sel) sel = '#chTools';
  for (let i = 0; i < 3; i++) {
    const s = await p.evaluate(q => { const e = document.querySelector(q); if (!e) return ''; const ds = []; for (let d = e.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) ds.unshift(d); if (e.tagName === 'DETAILS' && !e.open) ds.push(e); const d = ds[0]; if (!d || !d.id && !d.querySelector('summary')) return ''; if (!d.id) d.id = 'x-fold-' + Math.random().toString(36).slice(2, 8); return d.offsetParent !== null ? '#' + d.id + ' > summary' : ''; }, sel);
    if (!s) return; await p.click(s); await p.waitForTimeout(80);
  }
}
(async () => {
  const b = await chromium.launch();
  const ctx = await newCtx(b);
  let p = await open(ctx);

  // ===== 1. 이전 버전 데이터 유지 =====
  const before = {};
  {
    await p.evaluate(f => {
      localStorage.setItem('ats.saved.v1', JSON.stringify(f.saved)); localStorage.setItem('ats.draft.v1', JSON.stringify(f.draft));
      localStorage.setItem('ats.topics.v1', JSON.stringify(f.topics)); localStorage.setItem('ats.projects.v1', JSON.stringify(f.projects));
      localStorage.setItem('ats.prompts.v1', JSON.stringify(f.prompts)); localStorage.setItem('ats.review.v1', JSON.stringify(f.review));
    }, FIX);
    for (const k of [KEY_SAVED, KEY_DRAFT, KEY_TP, KEY_PJ, KEY_PR, KEY_RV, KEY_CH]) before[k] = await raw(p, k);
    await p.reload(); await sleep(350);
    const same = [];
    for (const k of Object.keys(before)) if ((await raw(p, k)) !== before[k]) same.push(k);
    rec('이전 버전(4단계) 데이터를 열어도 그대로 (기록·작성 중·채널·주제·프로젝트·프롬프트·종합·검증·출처)', same.length === 0, same.join(','));
    rec('처음 열 때 대본 버전 저장 키를 만들지 않음', (await raw(p, KEY_SV)) === null);
    rec('하단 메뉴 4개 유지', (await p.$$('.bottom-nav .nav-btn')).length === 4);
  }

  // ===== 2. 최종 대본 제작 요청 =====
  {
    await openProj(p, 'jcook1');
    await step(p, 'final');
    rec('⑤단계: 최종 대본 제작 요청 · 최종 대본 칸 표시', await p.isVisible('#fnBuild') && await p.isVisible('#pjFinal'));
    await openTools(p, '#fnExtra'); // 2.1.1: 자료 고르기·추가 요청은 접어 둠
    const src = await p.$$eval('#fnSrc input', es => es.map(e => [e.value, e.checked, e.disabled]));
    const ids = src.map(x => x[0]);
    rec('질문에 넣을 자료 13가지 선택지 (추가 요청 포함)', ['rules', 'topic', 'plan', 'research', 'claude', 'chatgpt', 'gemini', 'synth', 'check', 'sources', 'draft', 'title'].every(x => ids.includes(x)) && await p.isVisible('#fnExtra'), ids.join(','));
    rec('기본 선택: 규칙·주제·조사·종합·검증·출처·초안·제목 (개별 AI 답변·기획은 선택)', src.filter(x => x[1]).map(x => x[0]).join() === 'rules,topic,research,synth,check,sources,draft,title');
    await p.fill('#fnExtra', '마지막 장면을 더 따뜻하게');
    await p.click('#fnBuild'); await sleep(250);
    let q = await p.inputValue('#fnPrompt');
    rec('요청 질문: 주제·채널 규칙·참고 자료 조합', q.includes('요리: 감자전') && q.includes('[채널 제작 규칙]') && q.includes('조사 답변: 감자 2개') && q.includes('종합: 초안을 합침') && q.includes('검증: 소금 양 확인 필요') && q.includes('[출처 확인 완료]') && q.includes('초안 Gemini') && q.includes('제목 후보: 5분 감자전') && q.includes('[추가 요청]\n마지막 장면을 더 따뜻하게'));
    rec('고르지 않은 자료는 넣지 않음 (기획·Claude 답변)', !q.includes('기획 답변 A') && !q.includes('초안 Claude'));
    rec('요리 쇼츠 고정 문구 유지 ([영상 · 정항공샷 90도] · 마지막 줄 포멧 : 요리)', q.includes('[영상 · 정항공샷 90도]') && q.includes('대본의 마지막 줄은 반드시 다음 문구 그대로: 포멧 : 요리'));
    rec('요리 쇼츠 최종 형식 (제목·계량·조리 순서·자막·내레이션·촬영·설명란·해시태그)', ['유튜브 제목', '재료와 정확한 계량', '조리 순서', '장면별 자막', '내레이션', '촬영 방법', '설명란', '해시태그'].every(x => q.includes('- ' + x)));
    rec('요청하지 않은 이미지 제작 지시 없음 · 지어내지 말 것', !/이미지/.test(q) && q.includes('지어내지 마'));
    await p.check('#fnSrc-claude'); await p.click('#fnBuild'); await sleep(200);
    q = await p.inputValue('#fnPrompt');
    rec('자료 추가 선택 → 다시 만들기 반영', q.includes('초안 Claude'));
    rec('선택한 자료·추가 요청을 프로젝트에 기억', (await proj(p, 'jcook1')).steps.final.fnPick.includes('claude') && (await proj(p, 'jcook1')).steps.final.fnExtra === '마지막 장면을 더 따뜻하게');
    await p.fill('#fnPrompt', q + '\n(내가 고친 줄)');
    const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-fn-open="gemini"]')]);
    await sleep(200);
    rec('고친 요청 질문을 복사하고 고른 AI 열기', pop.url().startsWith('https://gemini.google.com') && (await clip(p)).endsWith('(내가 고친 줄)'));
    await pop.close();
    rec('AI 대본을 자동 생성한 것처럼 표시하지 않음 (최종 대본 칸 그대로 · 안내 문구)', (await p.inputValue('#pjFinal')) === '예전 최종 대본\n포멧 : 요리' && (await p.textContent('#pjFinalBox')).includes('앱이 대본을 직접 쓰지 않아요'));
  }

  // ===== 3. 최종 대본 편집 · 자동 저장 · 이전 버전 =====
  {
    await fillFinal(p, STRUCT);
    const pj = await proj(p, 'jcook1');
    let vs = await versions(p, 'jcook1');
    rec('최종 대본 자동 저장', pj.steps.final.finalText === STRUCT);
    rec('고치기 전 대본을 이전 버전에 자동 보관', vs.length === 1 && vs[0].text === '예전 최종 대본\n포멧 : 요리' && vs[0].reason === 'before-edit' && (await p.textContent('#fnVerCount')) === '1개');
    rec('전체 글자 수 표시', (await p.textContent('#pjFinalCount')) === STRUCT.length.toLocaleString('ko-KR') + '자');
    const tm = await p.textContent('#pjFinalTime');
    rec('예상 낭독 시간 + 참고용 추정치 안내', tm.includes('예상 낭독 시간') && tm.includes('참고용 추정치') && /약 \d+초/.test(tm), tm);
    const shown = await p.$$eval('#fnParts [data-part]', es => es.filter(e => !e.classList.contains('hidden')).map(e => e.dataset.part).join());
    rec('항목이 구분된 대본 → 부분 복사 버튼 (제목·내레이션·자막·설명란·해시태그)', shown === 'title,narration,subtitles,desc,hashtags', shown);
    await p.click('#fnParts [data-part="narration"]'); await sleep(200);
    rec('내레이션 복사', (await clip(p)) === '감자 두 개를 곱게 갈아 주세요.\n팬에 앞뒤로 3분씩 부쳐요.');
    await p.click('#fnParts [data-part="subtitles"]'); await sleep(200);
    rec('자막 복사', (await clip(p)) === '감자를 갈아요\n부쳐요');
    await p.click('#fnParts [data-part="title"]'); await sleep(200);
    const t1 = await clip(p);
    await p.click('#fnParts [data-part="desc"]'); await sleep(200);
    const t2 = await clip(p);
    await p.click('#fnParts [data-part="hashtags"]'); await sleep(200);
    rec('제목·설명란·해시태그 복사', t1 === '5분 감자전' && t2 === '감자 두 개로 만드는 바삭한 감자전' && (await clip(p)) === '#감자전 #요리 #쇼츠');
    await p.click('#pjFinalCopy'); await sleep(200);
    rec('완성 대본 전체 복사', (await clip(p)) === STRUCT);
    // 항목을 구분할 수 없는 대본
    const PLAIN = '그냥 한 덩어리로 쓴 대본입니다. 감자를 갈아 부치면 됩니다.\n포멧 : 요리';
    await fillFinal(p, PLAIN);
    const shown2 = await p.$$eval('#fnParts [data-part]', es => es.filter(e => !e.classList.contains('hidden')).length);
    rec('항목 구분이 안 되는 대본 → 부분 복사 없이 원본 전체 보존 · 안내', shown2 === 0 && (await p.textContent('#fnPartsNote')).includes('전체 복사만') && (await proj(p, 'jcook1')).steps.final.finalText === PLAIN);
    await p.click('#pjFinalKeep'); await sleep(250);
    vs = await versions(p, 'jcook1');
    rec('지금 버전 직접 보관', vs.some(v => v.reason === 'manual' && v.text === PLAIN));
    // 이전 버전 복원 (지금 대본은 먼저 보관)
    const old = vs.find(v => v.reason === 'before-edit');
    await openVers(p);
    await p.click(`#fnVerList [data-ver="${old.id}"] .ver-restore`); await sleep(650);
    vs = await versions(p, 'jcook1');
    rec('이전 버전 복원', (await p.inputValue('#pjFinal')) === '예전 최종 대본\n포멧 : 요리' && (await proj(p, 'jcook1')).steps.final.finalText === '예전 최종 대본\n포멧 : 요리' && p.dialogs.some(d => d.includes('이 버전으로 되돌릴까요')));
    rec('복원해도 지금 대본을 잃지 않음 (이전 버전에 남음)', vs.some(v => v.text === PLAIN));
    await p.click(`#fnVerList [data-ver="${old.id}"] .ver-view`); await sleep(200);
    rec('이전 버전 보기', (await modalText(p)).includes('예전 최종 대본'));
    await closeModal(p);
    await fillFinal(p, STRUCT);
  }

  // ===== 4. TXT 다운로드 (UTF-8) =====
  {
    // 헤드리스 크로미엄은 blob 다운로드의 한글 파일 이름을 'download'로 바꿔 알려 주므로,
    // 앱이 링크에 지정한 파일 이름(download 속성)을 직접 기록해 확인한다.
    await p.evaluate(() => {
      window.__dlNames = [];
      const orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) window.__dlNames.push(this.download); return orig.call(this); };
    });
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#pjFinalTxt')]);
    const fp = path.join(OUT, 's5-download.txt');
    await dl.saveAs(fp);
    const buf = fs.readFileSync(fp);
    const name = (await p.evaluate(() => window.__dlNames.slice(-1)[0])) || '';
    rec('TXT 파일 이름: 프로젝트 이름 + 날짜', name === '감자전_쇼츠_최종대본_' + today() + '.txt', name);
    rec('TXT 한글 인코딩: UTF-8 (BOM) · 내용 그대로', buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF && buf.slice(3).toString('utf8') === STRUCT);
  }

  // ===== 5. 제작 완료 자동 변경 방지 · 긴 대본 =====
  {
    rec('대본 저장·복사·다운로드·복원 후에도 주제 상태 그대로 (제작 중)', (await topics(p, 'cooking-shorts'))[0].status === 'doing' && (await p.textContent('#pjFinalBox')).includes('제작 완료’로 바뀌지 않아요'));
    const LONG = ('내레이션: 오디오 드라마처럼 긴 대본도 저장되는지 확인하는 문장입니다.\n').repeat(3200);
    // Playwright fill은 20만 자 이상에서 10초 넘게 걸리므로(앱과 무관), 붙여넣기처럼 값을 넣고 input 이벤트를 보낸다.
    await p.evaluate(t => { const el = document.getElementById('pjFinal'); el.focus(); el.value = t; el.dispatchEvent(new Event('input', { bubbles: true })); }, LONG);
    await sleep(900);
    const pj = await proj(p, 'jcook1');
    rec('긴 대본(약 ' + Math.round(LONG.length / 1000) + '천 자) 저장·글자 수', pj.steps.final.finalText.length === LONG.length && (await p.textContent('#pjFinalCount')) === LONG.length.toLocaleString('ko-KR') + '자');
    rec('긴 대본 예상 낭독 시간 (분 단위)', /약 \d+분/.test(await p.textContent('#pjFinalTime')));
    await fillFinal(p, STRUCT);
  }

  // ===== 6. 프로젝트 간 · 단계 간 데이터 분리 =====
  {
    await openProj(p, 'jhist1');
    await step(p, 'final');
    rec('다른 프로젝트의 최종 대본·이전 버전이 섞이지 않음', (await p.inputValue('#pjFinal')) === '' && (await p.textContent('#fnVerCount')) === '0개');
    await fillFinal(p, '세종 대본\n엔딩');
    const a = await proj(p, 'jcook1'), h = await proj(p, 'jhist1');
    rec('프로젝트별로 따로 저장', a.steps.final.finalText === STRUCT && h.steps.final.finalText === '세종 대본\n엔딩');
    rec('단계별 분리 (최종 대본은 ⑤단계에만 · ③단계 답변 그대로)', ['plan', 'research', 'script', 'title'].every(s => a.steps[s].finalText === '') && a.steps.script.answers.claude === '초안 Claude' && a.steps.script.best === 'gemini');
    // 주제가 없는 프로젝트: 요청 질문 안내
    await p.click('#fnBuild'); await sleep(200);
    rec('주제가 없는 프로젝트 → 최종 요청에 주제 없음 안내', (await p.isVisible('#fnWarn')) && (await p.textContent('#fnWarn')).includes('주제가 없어') && await p.isDisabled('#fnSrc-topic'));
    // 맞춤 질문: [주제]가 남으면 안내
    await step(p, 'plan');
    await p.click('#cpBuild'); await sleep(200);
    rec('맞춤 질문에 [주제]가 남으면 안내 표시', (await p.isVisible('#cpWarn')) && (await p.textContent('#cpWarn')).includes('[주제]') && (await p.inputValue('#cpPreview')).includes('[주제]'));
    p.dialogAnswer = false;
    await p.click('#cpUse'); await sleep(200);
    rec('[주제]가 남은 채 쓰려 하면 확인 (취소하면 질문 그대로)', p.dialogs.some(d => d.includes('[주제]')) && (await proj(p, 'jhist1')).steps.plan.question === '');
    p.dialogAnswer = true;
  }

  // ===== 7. 여러 탭 데이터 보호 =====
  {
    await openProj(p, 'jcook1'); await step(p, 'final');
    const p2 = await open(ctx, '#project/jcook1'); await sleep(200);
    if (!(await p2.isVisible('#pjFinal'))) await step(p2, 'final');
    await p.fill('#pjFinal', 'A 탭 수정본\n포멧 : 요리'); await sleep(700);
    await p2.evaluate(() => document.activeElement && document.activeElement.blur()); await sleep(300);
    rec('고치지 않던 다른 탭은 최신 대본을 바로 보여 줌', (await p2.inputValue('#pjFinal')) === 'A 탭 수정본\n포멧 : 요리');
    // 두 탭에서 거의 동시에 고침 → 나중 저장이 먼저 저장된 내용을 이전 버전에 보관
    await p2.fill('#pjFinal', 'B 탭 내용\n포멧 : 요리');
    await p.fill('#pjFinal', 'A 탭 내용\n포멧 : 요리');
    await sleep(1000);
    const vs = await versions(p, 'jcook1');
    const fin = (await proj(p, 'jcook1')).steps.final.finalText;
    const lost = ['A 탭 내용\n포멧 : 요리', 'B 탭 내용\n포멧 : 요리'].filter(t => t !== fin && !vs.some(v => v.text === t));
    rec('두 탭이 동시에 고쳐도 어느 쪽 대본도 사라지지 않음 (하나는 이전 버전에 보관)', lost.length === 0 && vs.some(v => v.reason === 'other-tab'), 'fin=' + fin.split('\n')[0] + ' lost=' + lost.length);
    rec('다른 탭 내용 보관 안내', (await p.textContent('#pjFinalStatus')).includes('다른 탭') || (await p2.textContent('#pjFinalStatus')).includes('다른 탭'));
    await p2.close();
  }

  // ===== 8. 저장 실패 시 데이터 보호 =====
  {
    await p.reload(); await sleep(300);
    if (!(await p.isVisible('#pjFinal'))) { await openProj(p, 'jcook1'); await step(p, 'final'); }
    const kept = (await proj(p, 'jcook1')).steps.final.finalText;
    await p.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'ats.projects.v1' || k === 'ats.scripts.v1') throw new DOMException('full', 'QuotaExceededError'); return window.__set.call(this, k, v); }; });
    await p.fill('#pjFinal', '저장 공간이 가득 찬 상태에서 쓴 대본'); await sleep(700);
    rec('저장 실패 → 안내 · 화면의 대본 유지 · 저장된 대본 그대로', (await p.textContent('#pjFinalStatus')).includes('자동 저장하지 못했어요') && (await p.inputValue('#pjFinal')) === '저장 공간이 가득 찬 상태에서 쓴 대본' && (await proj(p, 'jcook1')).steps.final.finalText === kept);
    p.dialogAnswer = true;
    const v0 = (await versions(p, 'jcook1')).length;
    await openVers(p);
    const restoreBtn = await p.$('#fnVerList .ver-restore');
    if (restoreBtn) { await restoreBtn.click(); await sleep(500); }
    rec('저장 실패 중 복원 시도 → 지금 대본을 보관하지 못하면 복원을 멈춤', (await p.inputValue('#pjFinal')) === '저장 공간이 가득 찬 상태에서 쓴 대본' && (await versions(p, 'jcook1')).length === v0);
    await p.evaluate(() => { Storage.prototype.setItem = window.__set; });
    await p.fill('#pjFinal', STRUCT); await sleep(700);
    rec('저장 공간이 다시 생기면 정상 저장', (await proj(p, 'jcook1')).steps.final.finalText === STRUCT && (await p.textContent('#pjFinalStatus')).includes('자동 저장됨'));
  }

  // ===== 9. 채널별 최종 형식 · 고정 문구 · 사용자 수정 규칙 =====
  {
    const r = await p.evaluate(() => {
      const X = window.ATS_CH, out = {};
      ['senior-tips', 'senior-policy', 'salary-lab', 'cooking-shorts', 'history-shorts', 'audio-drama'].forEach(id => { const ch = X.defaultById(id); ch.builtin = id; out[id] = X.buildFinalPrompt(ch, { topic: '주제', items: [{ label: '자료', text: '내용' }] }); });
      const sal = X.defaultById('salary-lab'); sal.builtin = 'salary-lab'; sal.lastLine = '쇼츠포멧 : 5번'; out.salEdited = X.buildFinalPrompt(sal, { topic: 'ETF' });
      const ck = X.defaultById('cooking-shorts'); ck.builtin = 'cooking-shorts'; ck.finalFormat = '제목\n레시피'; out.ckEdited = X.buildFinalPrompt(ck, { topic: '김밥' });
      out.noRules = X.buildFinalPrompt(Object.assign(X.defaultById('salary-lab'), { builtin: 'salary-lab' }), { topic: 'ETF', rules: false });
      out.custom = X.buildFinalPrompt({ id: 'c-x', name: '내 채널', format: 'shorts', length: '약 3분', descRule: '첫 줄 요약', lastLine: '끝 인사', finalFormat: '' }, { topic: '산책' });
      return out;
    });
    rec('시니어 생활꿀팁 형식 (제목·자막·내레이션·쉬운 설명·실생활 적용·주의사항·설명란·해시태그)', ['유튜브 제목', '약 50초 분량', '장면별 자막', '내레이션', '쉬운 설명', '실생활 적용 방법', '주의사항', '설명란', '해시태그'].every(x => r['senior-tips'].includes('- ' + x)));
    rec('정책·지원금 형식 + 확정/예정 구분 · 미확인 정보 단정 금지', ['지원 대상', '지원 금액', '신청 방법', '신청 기간', '공식 출처'].every(x => r['senior-policy'].includes('- ' + x)) && r['senior-policy'].includes('[확정] / [예정]') && r['senior-policy'].includes('확정적으로 표현하지 말고'));
    rec('경제사전 형식 + 마지막 줄 쇼츠포멧 : 3번', ['경제용어의 뜻', '쉬운 예시', '실생활 적용', '50~60초 분량'].every(x => r['salary-lab'].includes('- ' + x)) && r['salary-lab'].includes('대본의 마지막 줄은 반드시 다음 문구 그대로: 쇼츠포멧 : 3번'));
    rec('역사 쇼츠 형식 (후킹·배경·전개·정리·엔딩·영상 구성·역사적 근거) + 사실/추측 구분', ['썸네일 문구', '40~50초 분량', '후킹', '배경', '전개', '정리', '엔딩', '장면별 영상 구성', '역사적 근거'].every(x => r['history-shorts'].includes('- ' + x)) && r['history-shorts'].includes('사실과 추측'));
    const ad = r['audio-drama'];
    rec('오디오 드라마 형식 + 완결본 → 승인 → 분할 원칙 · 승인 전 분할 금지', ['작품 제목', '등장인물', '등장인물별 대사', '지문', '사건 전개', '완결된 결말', '약 50분 낭독 목표'].every(x => ad.includes('- ' + x)) && ad.includes('전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작') && ad.includes('승인 전에는 임의로 회차별 분할 제작을 진행하지 마') && ad.includes('회차별로 나누지 말고'));
    rec('사용자가 고친 채널 규칙을 덮어쓰지 않음 (마지막 줄·구성 항목)', r.salEdited.includes('쇼츠포멧 : 5번') && !r.salEdited.includes('쇼츠포멧 : 3번') && r.ckEdited.includes('- 레시피') && !r.ckEdited.includes('- 재료와 정확한 계량'));
    rec('채널 규칙을 빼도 고정 마지막 줄은 유지', !r.noRules.includes('[채널 제작 규칙]') && r.noRules.includes('쇼츠포멧 : 3번'));
    rec('새 채널: 채널 설정으로 형식 구성 (길이·설명란·마지막 줄)', r.custom.includes('- 약 3분 분량') && r.custom.includes('- 설명란') && r.custom.includes('끝 인사'));
    rec('어느 채널의 최종 요청에도 이미지 제작 지시 없음', !Object.values(r).some(t => /이미지/.test(t)));
    // 채널 설정 화면: 최종 대본 구성 항목
    await p.goto(BASE + '#channel-edit/cooking-shorts'); await sleep(300);
    const ph = await p.getAttribute('#f-finalFormat', 'placeholder');
    rec('채널 설정에 ‘최종 대본 구성 항목’ (비우면 기본 구성 안내)', !!ph && ph.includes('재료와 정확한 계량') && (await p.inputValue('#f-finalFormat')) === '');
    const vh = await p.$eval('[data-wrap="verify"]', e => e.textContent);
    rec('채널 설정 사실 검증 안내에 오해를 부르는 “검증 완료” 문구 없음', !vh.includes('검증 완료') && vh.includes('직접'));
    await p.goto(BASE + '#home'); await sleep(250);
  }

  // ===== 10. 답변 개수에 맞는 종합 방식 이름 =====
  {
    // 앞 단계에서 프로젝트를 열면서 빠른 질문은 복구함으로 옮겨졌으므로, 처음의 빠른 질문(답변 2개)으로 다시 시작한다.
    await p.goto(BASE + '#home'); await sleep(200);
    await p.evaluate(d => localStorage.setItem('ats.draft.v1', JSON.stringify(Object.assign({}, d, { _rev: 999 }))), FIX.draft);
    await p.reload(); await sleep(350);
    await p.click('#nav-compare'); await sleep(200);
    await rv(p, 'synth');
    const label = async () => p.$eval('#syMode option[value="merge"]', e => e.textContent);
    await p.uncheck('#syPick-gemini'); await sleep(200);
    const one = await label();
    await p.selectOption('#syMode', 'merge'); await p.click('#syBuild'); await sleep(200);
    const q1 = await p.inputValue('#syPrompt');
    await p.check('#syPick-gemini'); await sleep(200);
    const two = await label();
    rec('답변 1개: “세 AI” 대신 답변 1개에 맞는 이름·요청', one.includes('답변 1개') && !one.includes('세 AI') && q1.includes('답변 1개') && !q1.includes('세 AI'), one);
    rec('답변 2개: “두 AI 답변의 장점만 모으기”', two === '두 AI 답변의 장점만 모으기', two);
    await rv(p, 'compare');
    await p.fill('.answer-card[data-ai="chatgpt"] textarea', '빠른 답변 B'); await sleep(450);
    await rv(p, 'synth');
    rec('답변 3개: “세 AI 답변의 장점만 모으기”', (await label()) === '세 AI 답변의 장점만 모으기');
  }

  // ===== 11. 기록 보관함 (빠른 질문 새로 시작 · 삭제된 프로젝트) =====
  {
    await p.click('#nav-saved'); await sleep(200);
    await p.click('#openRecords'); await sleep(250);
    let items = await p.$$eval('#recList .rec-item', es => es.map(e => [e.dataset.rec, e.querySelector('.rec-origin').textContent]));
    rec('기록 보관함: 종합·검증·출처·대본 버전을 모두 표시', ['sabc1', 'cabc1', 'sxyz1', 'squick1'].every(id => items.some(i => i[0] === id)) && items.some(i => i[0].startsWith('v')));
    rec('지금 빠른 질문의 기록 표시', items.find(i => i[0] === 'squick1')[1].includes('빠른 질문 원래 내용') && items.find(i => i[0] === 'squick1')[1].includes('지금 작업'));
    // 새로 시작 → 이전 종합 기록은 기록 보관함에 남음
    await p.click('#nav-compare'); await sleep(150); await rv(p, 'compare');
    await p.click('#newSession'); await sleep(250);
    rec('새로 시작 안내에 기록 보관함 위치 표시', p.dialogs.some(d => d.includes('기록 보관함')));
    await p.click('#nav-compare'); await sleep(200); await rv(p, 'synth');
    rec('새로 시작 후 비교 화면에서는 이전 종합이 안 보임', (await p.$$('#syList .rv-item')).length === 0 && await p.isVisible('#rvPanel-synth .open-records'));
    await p.click('#rvPanel-synth .open-records'); await sleep(250);
    items = await p.$$eval('#recList .rec-item', es => es.map(e => [e.dataset.rec, e.querySelector('.rec-origin').textContent]));
    rec('새로 시작한 뒤에도 이전 빠른 질문의 종합 결과에 접근', items.some(i => i[0] === 'squick1' && i[1].includes('빠른 질문 원래 내용') && !i[1].includes('지금 작업')));
    await p.click('#recList [data-rec="squick1"] .rec-view'); await sleep(200);
    rec('기록 보기', (await modalText(p)).includes('빠른 종합 결과'));
    await closeModal(p);
    // 프로젝트 삭제 → 기록은 ‘삭제된 프로젝트’로 구분 · 최종 대본 보관
    await openProj(p, 'jcook1');
    await p.click('#pjMenu'); await sleep(150); await p.click('#pmDelete'); await sleep(200);
    rec('삭제 확인창에 기록 보관함 안내', (await modalText(p)).includes('기록 보관함'));
    await p.click('#pdConfirm'); await sleep(300);
    rec('프로젝트 삭제 → 최종 대본은 이전 버전으로 보관', !(await proj(p, 'jcook1')) && (await versions(p, 'jcook1')).some(v => v.reason === 'project-deleted' && v.text === STRUCT));
    rec('프로젝트 삭제해도 종합·검증·출처 기록은 지우지 않음', ((await stored(p, KEY_RV)).list.filter(r => r.scope.startsWith('p:jcook1:')).length) === 3);
    await p.click('#nav-saved'); await sleep(150); await p.click('#openRecords'); await sleep(250);
    await p.selectOption('#recFilter', 'deleted'); await sleep(150);
    items = await p.$$eval('#recList .rec-item', es => es.map(e => [e.dataset.rec, e.querySelector('.rec-origin').textContent, e.classList.contains('rec-deleted')]));
    rec('삭제된 프로젝트 기록을 원래 프로젝트 이름과 함께 구분 표시', items.length >= 4 && items.every(i => i[1].includes('삭제된 프로젝트: 감자전 쇼츠') && i[2]) && items.some(i => i[0] === 'sabc1'));
    rec('삭제된 프로젝트 기록은 ‘원래 작업 열기’ 없음 (보기·복사·삭제만)', (await p.$$('#recList .rec-open')).length === 0 && (await p.$$('#recList .rec-view')).length === items.length);
    await p.selectOption('#recFilter', ''); await p.selectOption('#recKind', 'version'); await sleep(150);
    rec('종류별 보기 (최종 대본 버전)', (await p.$$eval('#recList .rec-item', es => es.every(e => e.dataset.kind === 'version'))) && (await p.$$('#recList .rec-item')).length >= 3);
    await p.selectOption('#recKind', ''); await p.fill('#recSearch', '소금 양'); await sleep(150);
    rec('기록 검색', (await p.$$eval('#recList .rec-item', es => es.map(e => e.dataset.rec).join())) === 'cabc1');
    await p.fill('#recSearch', '');
    // 남은 프로젝트의 기록 → 원래 작업 열기
    await p.evaluate(() => { const t = JSON.parse(localStorage.getItem('ats.review.v1')); t.list.push({ id: 'cjh1', kind: 'check', scope: 'p:jhist1:plan', ai: 'claude', target: 'custom', targetLabel: '직접 입력', targetText: 'x', question: '', prompt: '', answer: '세종 검증 결과', memo: '', createdAt: Date.now(), updatedAt: Date.now(), projectName: '세종 쇼츠', channel: 'history-shorts' }); t._rev++; localStorage.setItem('ats.review.v1', JSON.stringify(t)); });
    await p.reload(); await sleep(300);
    await p.click('#recList [data-rec="cjh1"] .rec-open'); await sleep(350);
    rec('있는 프로젝트의 기록 → 원래 작업(프로젝트·단계·검증 화면) 열기', (await p.$eval('#tab-compare', e => e.classList.contains('active'))) && (await p.isVisible('#rvPanel-check')) && (await p.$$eval('#ckList .rv-item', es => es.map(e => e.dataset.rv).join())) === 'cjh1');
  }

  // ===== 12. 백업 및 복원 =====
  {
    await p.click('#nav-saved'); await sleep(150);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
    const bp = path.join(OUT, 's5-backup.json');
    await dl.saveAs(bp);
    const data = JSON.parse(fs.readFileSync(bp, 'utf8'));
    rec('전체 백업에 최종 대본 이전 버전 포함 (+ 프로젝트·종합·검증·출처)', Array.isArray(data.scripts.list) && data.scripts.list.length >= 3 && data.projects.list.some(x => x.id === 'jhist1' && x.steps.final.finalText === '세종 대본\n엔딩') && data.review.list.length >= 5);
    const c2 = await newCtx(b);
    const q = await open(c2, '#saved');
    await q.setInputFiles('#importFile', bp); await sleep(400);
    const mt = await modalText(q);
    rec('복원 미리보기에 최종 대본 이전 버전 표시', mt.includes('🕘 최종 대본 이전 버전') && mt.includes('프로젝트'));
    await q.click('#modalOk'); await sleep(400);
    rec('복원 → 이전 버전·프로젝트·기록 모두 들어옴', (await versions(q)).length === data.scripts.list.length && (await projects(q)).length === data.projects.list.length && (await modalText(q)).includes('최종 대본 이전 버전'));
    await closeModal(q);
    await q.setInputFiles('#importFile', bp); await sleep(400);
    rec('같은 백업 다시 불러오기 → 중복 없이 “새로 불러올 내용 없음”', (await modalText(q)).includes('새로 불러올 내용이 없어요') && (await versions(q)).length === data.scripts.list.length);
    await closeModal(q);
    // 4단계 형식 백업 (scripts 없음) 호환
    const old = { app: 'ai-triple-studio', version: 2, kind: 'full', exportedAt: new Date().toISOString(), items: FIX.saved, projects: FIX.projects, prompts: FIX.prompts, review: FIX.review, topics: FIX.topics };
    const op = path.join(OUT, 's5-old-backup.json'); fs.writeFileSync(op, JSON.stringify(old));
    const c3 = await newCtx(b); const r3 = await open(c3, '#saved');
    await r3.setInputFiles('#importFile', op); await sleep(400);
    await r3.click('#modalOk'); await sleep(400);
    rec('이전(4단계) 백업 파일 호환', (await projects(r3)).length === 2 && (await raw(r3, KEY_SV)) === null && (await modalText(r3)).includes('불러오기 완료'));
    await closeModal(r3);
    // 복원 도중 저장 실패 → 원래대로
    const c4 = await newCtx(b); const r4 = await open(c4, '#saved');
    await r4.evaluate(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'ats.scripts.v1') throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); }; });
    await r4.setInputFiles('#importFile', bp); await sleep(400);
    await r4.click('#modalOk'); await sleep(400);
    rec('복원 도중 저장 실패 → 모두 원래대로 · 실패 안내', (await raw(r4, KEY_PJ)) === null && (await raw(r4, KEY_SV)) === null && (await raw(r4, KEY_RV)) === null && (await modalText(r4)).includes('불러오지 못했어요'));
    await c2.close(); await c3.close(); await c4.close();
  }

  // ===== 13. 백업 파일 선택 취소 안내 (브라우저별) =====
  {
    const c5 = await newCtx(b); const g = await open(c5, '#saved');
    g.on('filechooser', () => {}); // 선택 창을 띄우지 않고 그대로 둠
    // ① cancel 신호 없이 선택 창에서 돌아옴 (blur → focus)
    await g.click('#importBtn'); await sleep(100);
    await g.evaluate(() => { window.dispatchEvent(new Event('blur')); }); await sleep(200);
    await g.evaluate(() => { window.dispatchEvent(new Event('focus')); }); await sleep(2900);
    rec('취소 신호가 없는 브라우저: 돌아왔는데 파일이 없으면 취소 안내', (await g.textContent('#backupStatus')).includes('파일 선택을 취소했어요'));
    // ② 선택 창이 열리기 전에 오는 focus 신호는 취소로 보지 않음
    await g.click('#importBtn'); await sleep(50);
    await g.evaluate(() => { window.dispatchEvent(new Event('focus')); }); await sleep(2900);
    rec('선택 창이 열리기 전 신호로는 취소 안내를 띄우지 않음', (await g.textContent('#backupStatus')).includes('고르는 중'));
    // ③ 파일이 늦게 도착해도 그대로 불러오기 진행
    await g.setInputFiles('#importFile', path.join(OUT, 's5-old-backup.json')); await sleep(400);
    rec('파일이 늦게 도착해도 미리보기로 진행', (await modalText(g)).includes('백업 불러오기 미리보기'));
    await closeModal(g);
    rec('미리보기에서 닫기 → 취소 안내', (await g.textContent('#backupStatus')).includes('취소'));
    await c5.close();
  }

  // ===== 14. 사용 방법 · 무료 사용 안내 =====
  {
    await p.click('#nav-home'); await sleep(200);
    await p.click('#guideToggle'); await sleep(200);
    const steps = await p.$$eval('#guideBody .guide-steps li b', es => es.map(e => e.textContent));
    rec('앱 안 사용 방법 10단계 (채널 선택 → … → 완료 처리)', steps.join('|') === '채널 선택|주제 등록|프로젝트 만들기|맞춤 질문 생성|AI 답변 수집|답변 종합|사실 검증|최종 대본 제작|대본 복사 또는 다운로드|실제 제작 후 완료 처리', steps.join('|'));
    const gt = await p.textContent('#guideBody');
    rec('앱이 하는 일 / 내가 하는 일 구분 · 무료 및 각 AI 요금 안내 · 브라우저별 저장 안내', gt.includes('앱이 하는 일') && gt.includes('내가 직접 하는 일') && gt.includes('각 서비스 정책') && gt.includes('별도 API') && gt.includes('브라우저를 바꾸면'));
    rec('브라우저별 저장 안내 유지 (설치 안내·저장함)', (await p.textContent('#installGuide')).includes('브라우저마다 따로'));
  }

  // ===== 15. HTML 검증 · JS 문법 =====
  {
    const errs = [];
    for (const f of ['js/app.js', 'js/channels.js', 'sw.js']) { try { execFileSync(process.execPath, ['--check', path.join(ROOT, f)], { stdio: 'pipe' }); } catch (e) { errs.push(f); } }
    rec('JS 문법 검사 (app.js · channels.js · sw.js)', errs.length === 0, errs.join(','));
    let HV = null;
    try { HV = require('html-validate'); } catch (e) { HV = null; }
    if (HV) {
      const r = await new HV.HtmlValidate().validateFile(path.join(ROOT, 'index.html'));
      rec('HTML 검증 오류 0건 (html-validate)', r.valid && r.errorCount === 0, r.results.flatMap(x => x.messages.map(m => m.line + ':' + m.ruleId)).join(', '));
    } else rec('HTML 검증 (html-validate 설치 필요: tests 폴더에서 npm install)', false, 'html-validate 없음');
  }

  // ===== 16. 갤럭시 화면 크기별 · 라이트/다크 =====
  {
    const sizes = [['Z Fold 접은 화면', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼친 화면', 884, 1104]];
    const keys = [KEY_RV, KEY_PJ, KEY_TP, KEY_DRAFT, KEY_SV, KEY_SAVED];
    const vals = {}; for (const k of keys) vals[k] = await raw(p, k);
    for (const [name, w, h] of sizes) {
      for (const theme of ['light', 'dark']) {
        const c7 = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: theme });
        const g = await open(c7);
        await g.evaluate(v => { Object.keys(v).forEach(k => v[k] !== null && localStorage.setItem(k, v[k])); }, vals);
        await g.reload(); await sleep(300);
        const issues = [];
        const check = async label => {
          const ov = await g.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (ov > 0) issues.push(label + ' 가로넘침 ' + ov + 'px');
          const bad = await g.$$eval('.tab-panel.active button, .tab-panel.active select, .tab-panel.active input[type=checkbox], .tab-panel.active input[type=text], .tab-panel.active input[type=search], .tab-panel.active summary, .modal:not(.hidden) button', es => es.filter(e => e.getClientRects().length && !e.closest('.hidden') && !(e.closest('details:not([open])') && e.tagName !== 'SUMMARY')).map(e => {
            const t = (e.type === 'checkbox' || e.type === 'radio') ? e.closest('label') : e;
            const r = t.getBoundingClientRect();
            return [(e.textContent || e.id || e.className).trim().slice(0, 14), Math.round(r.width), Math.round(r.height), e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1];
          }).filter(([, bw, bh, cut]) => bw < 44 || bh < 44 || cut));
          if (bad.length) issues.push(label + ': ' + bad.slice(0, 4).map(x => x.join(':')).join(', '));
        };
        const shot = async n => { if (w === 360 || w === 884) await g.screenshot({ path: path.join(OUT, `s5-${w}-${theme}-${n}.png`), fullPage: true }); };
        await g.click('#guideToggle'); await sleep(150);
        await check('홈·사용 방법'); await shot('home');
        await g.goto(BASE + '#project/jhist1'); await sleep(300);
        await step(g, 'final');
        await g.click('#fnBuild'); await sleep(150);
        await g.fill('#pjFinal', STRUCT); await sleep(600);
        await g.click('#fnVersions summary'); await sleep(150);
        await g.evaluate(() => window.scrollTo(0, 0));
        await check('최종 대본'); await shot('final');
        await g.click('#nav-saved'); await sleep(150);
        await check('저장함');
        await g.click('#openRecords'); await sleep(200);
        await check('기록 보관함'); await shot('records');
        await g.click('#nav-compare'); await sleep(150); await rv(g, 'synth');
        await check('답변 종합');
        await g.goto(BASE + '#channel/cooking-shorts'); await sleep(250);
        await check('채널·주제 목록');
        await g.goto(BASE + '#channel-edit/cooking-shorts'); await sleep(250);
        await g.click('#sec-script .fold-btn'); await sleep(150);
        await check('채널 설정');
        rec(`화면 ${name} (${w}px, ${theme === 'light' ? '라이트' : '다크'}): 넘침·잘림·작은 버튼 없음`, issues.length === 0 && g.errs.length === 0, issues.concat(g.errs).join(' | ') || '이상 없음');
        await c7.close();
      }
    }
  }

  rec('콘솔 오류 없음(전체)', p.errs.length === 0, p.errs.join(' / '));
  await ctx.close();
  await b.close();
  finish(results, 'stage5');
})().catch(e => { console.error('TEST CRASH', e); finish(results, 'stage5'); process.exit(1); }); // 브라우저가 열린 채 멈추지 않게 바로 종료
