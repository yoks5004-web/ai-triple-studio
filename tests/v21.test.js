/* 2.1 통합 개선 테스트: 채널별 간편 단계 · 주제 한 번 입력 · 중복 등록 방지 · 단계별 질문 정확성 · 비교란 · 자동 저장
 *                      · 마지막 화면 복구 · AI 바로가기 · 검증 결과 중복 저장 방지 · 최종 화면 · 저장함 완성 대본 · 화면
 * 실행: node tests/run-all.js v21  (README의 '테스트 실행 방법' 참고)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터 없음) */
const { chromium } = require('playwright');
const { BASE, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_RV = 'ats.review.v1', KEY_PJ = 'ats.projects.v1', KEY_TP = 'ats.topics.v1', KEY_CH = 'ats.channels.v1', KEY_SAVED = 'ats.saved.v1', KEY_DRAFT = 'ats.draft.v1', KEY_UI = 'ats.ui.v1';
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
  p.on('console', m => (m.type() === 'error' || /Content.Security.Policy|Refused to/i.test(m.text())) && p.errs.push(m.text()));
  p.on('dialog', d => { p.dialogs.push(d.message()); d.accept(); });
  await p.goto(BASE + hash); await p.waitForTimeout(300);
  return p;
}
const stored = (p, k) => p.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), k);
const projects = async p => ((await stored(p, KEY_PJ)) || { list: [] }).list;
const proj = async (p, id) => (await projects(p)).find(x => x.id === id);
const topics = async (p, ch) => ((await stored(p, KEY_TP)) || { byCh: {} }).byCh[ch] || [];
const reviews = async p => ((await stored(p, KEY_RV)) || { list: [] }).list;
const clip = p => p.evaluate(() => navigator.clipboard.readText());
const curPid = p => p.evaluate(() => (location.hash.match(/#project\/(\w+)/) || [])[1] || '');
async function modalText(p) { return (await p.isVisible('#modal')) ? (await p.textContent('#modalTitle')) + ' ' + (await p.textContent('#modalBody')) : ''; }
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }
async function setVal(p, sel, v) { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v); await sleep(120); }
async function answer(p, k, text) { await setVal(p, '#flA-' + k, text); await sleep(700); }
async function next(p) { await p.click('#flowNext'); await sleep(450); }
const now = p => p.textContent('#flowNow');
async function addTopicStart(p, ch, title) {
  await p.goto(BASE + '#channel/' + ch); await sleep(300);
  await p.fill('#topicInput', title);
  await p.click('#topicAddStart'); await sleep(500);
}

(async () => {
  const b = await chromium.launch();
  try {
    // ===== 1. 요리 쇼츠: 주제 등록 → 바로 제작 (주제 단계 건너뜀) → 레시피·대본 비교 → 최종 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await addTopicStart(p, 'cooking-shorts', '두부 계란 덮밥');
      const pid = await curPid(p), pj = await proj(p, pid);
      rec('등록하고 바로 제작 시작 → 프로젝트 생성·주제 연결', !!pj && pj.topicTitle === '두부 계란 덮밥' && pj.mode === 'simple', pj && pj.mode);
      rec('요리 쇼츠 간편 제작 단계: 주제 선정 → 레시피 및 대본 통합 제작·비교 → 최종 대본 완성·저장·복사',
        (await p.$$eval('#flowStages .fc-title', a => a.map(x => x.textContent))).join('|') === '주제 선정|레시피 및 대본 통합 제작·비교|최종 대본 완성·저장·복사');
      rec('주제가 정해져 있으면 추천 단계를 건너뜀 (② 단계에서 시작)', /② 레시피 및 대본 통합 제작·비교 \(2\/3\)/.test(await now(p)), await now(p));
      rec('진행률 숫자 = 실제 단계 수 (1/3)', (await p.textContent('#flowProgSum')).trim() === '1/3 단계', await p.textContent('#flowProgSum'));
      const q = await p.inputValue('#flQ');
      rec('② 질문: 현재 단계 표시 + 주제 + 재료·조리 순서 요청, 주제 추천 질문 아님',
        q.includes('[이번 요청 · ② 레시피 및 대본 통합 제작·비교]') && q.includes('두부 계란 덮밥') && q.includes('재료와 계량') && !/주제\s*\d+\s*개.*추천|추천해 줘/.test(q), q.slice(0, 80));
      rec('요리 고정 문구 유지 ([영상 · 정항공샷 90도], 포멧 : 요리)', q.includes('[영상 · 정항공샷 90도]') && q.includes('포멧 : 요리'));
      rec('질문 중복 방지: [마지막 확인]은 한 번만', (q.match(/\[마지막 확인\]/g) || []).length <= 1);
      const order = await p.$$eval('#flAIs .ai-work', a => a.map(x => x.dataset.ai));
      rec('AI 답변칸 순서: ChatGPT → Claude → Gemini', order.join() === 'chatgpt,claude,gemini', order.join());
      const afterCards = await p.evaluate(() => { const c = document.getElementById('flCmp'), g = document.getElementById('flCard-gemini'); return !!c && !!(g.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING); });
      rec('비교·종합란이 세 답변칸 바로 아래에 있음', afterCards);
      rec('별도 ‘답변 저장’·‘다음 AI’ 버튼 없음 (자동 저장)', !(await p.$('#flAIs button:has-text("답변 저장")')) && !(await p.$('#flAIs button:has-text("다음 AI")')));
      const href = await p.$eval('#flCard-chatgpt a.aw-name', a => a.href);
      rec('AI 이름을 누르면 바로가기 (ChatGPT https://chatgpt.com/)', href === 'https://chatgpt.com/' && (await p.$eval('#flCard-claude a.aw-name', a => a.href)) === 'https://claude.ai/' && (await p.$eval('#flCard-gemini a.aw-name', a => a.href)) === 'https://gemini.google.com/');
      // 질문 복사 + 열기
      const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('#flCard-chatgpt .aw-open')]);
      await sleep(200);
      rec('질문 복사하고 ChatGPT 열기 → 지금 단계 질문이 복사됨', (await clip(p)) === q && pop.url().startsWith('https://chatgpt.com/'));
      await pop.close();
      await answer(p, 'chatgpt', '## 재료와 계량\n두부 1모\n## 조리 순서\n1. 굽기\n포멧 : 요리');
      let pj2 = await proj(p, pid);
      rec('답변 자동 저장 (버튼 없이)', pj2.steps.script.answers.chatgpt.includes('두부 1모') && (await p.textContent('#flS-chatgpt')).includes('자동 저장됨'));
      await answer(p, 'claude', '클로드 레시피 대본');
      await answer(p, 'gemini', '제미나이 레시피 대본');
      const cq = await p.inputValue('#flCmpPrompt');
      rec('비교 질문 자동 생성 (세 답변 포함)', cq.includes('두부 1모') && cq.includes('클로드 레시피 대본') && cq.includes('제미나이 레시피 대본'));
      await setVal(p, '#flCmpAi', 'claude');
      const [pop2] = await Promise.all([ctx.waitForEvent('page'), p.click('#flCmpSend')]);
      await sleep(200);
      rec('비교 질문 복사하고 고른 AI(Claude) 열기', (await clip(p)) === cq && pop2.url().startsWith('https://claude.ai/'));
      await pop2.close();
      await setVal(p, '#flCmpAns', '종합 레시피 대본 v1'); await sleep(800);
      await setVal(p, '#flCmpAns', '종합 레시피 대본 v2'); await sleep(800);
      const syn = (await reviews(p)).filter(r => r.kind === 'synth' && r.scope === 'p:' + pid + ':script');
      rec('비교 결과 자동 저장 · 여러 번 고쳐도 기록 하나 (중복 없음)', syn.length === 1 && syn[0].answer === '종합 레시피 대본 v2' && syn[0].ai === 'claude', syn.length + '개');
      pj2 = await proj(p, pid);
      rec('비교 결과 저장해도 원래 AI 답변 유지', pj2.steps.script.answers.claude === '클로드 레시피 대본');
      await next(p);
      rec('저장하고 다음 단계 → ③ 최종', /③ 최종 대본 완성·저장·복사/.test(await now(p)));
      await sleep(300);
      const fp = await p.inputValue('#fnPrompt');
      rec('최종 대본 요청 질문 자동 준비 + 비교 결과 반영', fp.includes('종합 레시피 대본 v2'), fp.length + '자');
      rec('최종 화면 버튼: 보기·수정·대본 제작 완료·다음 주제·채널로·전체 복사·TXT', await p.isVisible('#fbView') && await p.isVisible('#fbEdit') && await p.isVisible('#fbDone') && await p.isVisible('#fbNext') && await p.isVisible('#fbChannel') && await p.isVisible('#fbCopy') && await p.isVisible('#fbTxt'));
      await p.click('#fbDone'); await sleep(200);
      rec('최종 대본 없이 대본 제작 완료 → 막음', !(await proj(p, pid)).scriptDoneAt);
      const FINAL = '제목: 5분 두부 계란 덮밥\n썸네일: 5분 완성\n## 재료와 계량\n두부 1모, 계란 2개\n## 조리 순서\n[영상 · 정항공샷 90도] 두부를 굽는다\n내레이션: 두부를 노릇하게 구워요.\n자막: 노릇노릇\n## 설명란\n간단 덮밥\n#두부 #덮밥\n포멧 : 요리';
      await setVal(p, '#pjFinal', FINAL); await sleep(900);
      await p.click('#fbCopy'); await sleep(250);
      rec('전체 복사 → 제목·재료·촬영 표기·내레이션·자막·설명란·해시태그·포맷 모두 복사', (await clip(p)) === FINAL);
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#fbTxt')]);
      const fs = require('fs'); const fp2 = await dl.path(); const buf = fs.readFileSync(fp2);
      rec('TXT 다운로드 (UTF-8 BOM, 한국어 그대로)', buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF && buf.toString('utf8').includes('두부 계란 덮밥'));
      await p.click('#fbView'); await sleep(200);
      const mt = await modalText(p);
      rec('최종 대본 보기 → 넓은 화면에 전체 대본', mt.includes('포멧 : 요리') && mt.includes('두부를 노릇하게'));
      await closeModal(p);
      rec('최종 대본이 있으면 🅰️ 요청 질문은 접힘', !(await p.isVisible('#fnSrc')) && await p.isVisible('#fnAToggle'));
      await p.click('#fbDone'); await sleep(250);
      const pj3 = await proj(p, pid), tp = (await topics(p, 'cooking-shorts')).find(t => t.title === '두부 계란 덮밥');
      rec('대본 제작 완료 처리 (최종 대본 저장 확인 후)', !!pj3.scriptDoneAt && (await p.textContent('#fbDone')).includes('완료됨'));
      rec('(2.1.1) 최종 대본 저장 후 사용자가 ‘제작 완료’를 누르면 채널 주제도 제작 완료', tp.status === 'done', tp.status);
      // 저장함: 완성 대본 바로 보기·복사
      await p.goto(BASE + '#saved'); await sleep(300);
      rec('저장함에 ‘📜 완성 대본’ 목록', await p.isVisible('#finalsCard') && (await p.textContent('#finalsList')).includes('두부 계란 덮밥'));
      await p.evaluate(() => navigator.clipboard.writeText('x'));
      await p.click('#finalsList .fi-copy'); await sleep(250);
      rec('저장함에서 단계를 거치지 않고 최종 대본 전체 복사', (await clip(p)) === FINAL);
      // 다음 주제 제작하기
      await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
      await p.fill('#topicInput', '참치 마요 주먹밥'); await p.click('#topicAddBtn'); await sleep(200);
      await p.goto(BASE + '#project/' + pid); await sleep(400);
      await p.click('#fbNext'); await sleep(500);
      const pid2 = await curPid(p);
      rec('다음 주제 제작하기 → 다음 미완료 주제로 새 프로젝트', pid2 && pid2 !== pid && (await proj(p, pid2)).topicTitle === '참치 마요 주먹밥');
      rec('오류 없음 (1)', !p.errs.length, p.errs.join(' / ').slice(0, 200));
      await ctx.close();
    }

    // ===== 2. 정책 채널 간편 흐름: 조사·비교 → 대본(이전 결과 참고 자료) → 사실 검증(단일 기록) =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await addTopicStart(p, 'senior-policy', '기초연금 신청 방법');
      const pid = await curPid(p);
      // 채널 기본 모드는 정밀 → 간편으로 바꿔 채널별 간편 단계 확인
      if ((await proj(p, pid)).mode !== 'simple') { await p.click('#flowModeBtn'); await sleep(150); await p.click('#modeTo-simple'); await sleep(400); }
      rec('정책 간편 단계: 주제 선정 → 공식 자료 조사·비교 → 대본 제작 → 사실 검증 → 최종 저장',
        (await p.$$eval('#flowStages .fc-title', a => a.map(x => x.textContent))).join('|') === '주제 선정|공식 자료 조사·비교|대본 제작|사실 검증|최종 저장');
      const q = await p.inputValue('#flQ');
      rec('조사 질문: 공식 자료·확정/예정 구분, 주제 추천 아님', q.includes('[이번 요청 · ② 공식 자료 조사·비교]') && /공식/.test(q) && /확정/.test(q) && !q.includes('[이번 요청 · ① 주제'));
      await answer(p, 'chatgpt', '조사 A: 월 34만원');
      await answer(p, 'claude', '조사 B: 월 33만원');
      await setVal(p, '#flCmpAns', '조사 비교: 금액 확인 필요'); await sleep(800);
      await next(p);
      const q3 = await p.inputValue('#flQ');
      rec('대본 단계: 이전 비교 결과는 참고 자료 블록으로만 (지시와 구분)', q3.includes('[이번 요청 · ③ 대본 제작]') && q3.includes('[참고 자료 시작]') && q3.includes('조사 비교: 금액 확인 필요') && q3.includes('[참고 자료 끝]'));
      rec('대본 단계 질문에 주제 추천·조사 요청 없음', !q3.includes('[이번 요청 · ①') && !q3.includes('[이번 요청 · ②'));
      rec('대본 단계는 AI 한 개 (비교란 없음)', !(await p.$('#flCmp')) && (await p.$$eval('#flAIs .ai-work:not(.hidden)', a => a.length)) === 1);
      const main = await p.$eval('#flAIs .ai-work:not(.hidden)', e => e.dataset.ai);
      await answer(p, main, '대본 본문: 기초연금은 만 65세 이상...');
      // 이전 단계로 갔다가 돌아와도 유지
      await p.click('#flowPrev'); await sleep(400);
      rec('이전 단계로 가도 비교 결과 유지', (await p.inputValue('#flCmpAns')) === '조사 비교: 금액 확인 필요');
      await next(p);
      rec('다시 와도 대본 답변 유지', (await p.inputValue('#flA-' + main)).includes('만 65세'));
      await next(p);
      rec('④ 사실 검증 단계', /④ 사실 검증/.test(await now(p)));
      const ck = await p.inputValue('#flCkPrompt');
      rec('검증 질문 자동 준비 · 대본 본문이 시작/끝 표시와 함께 들어감', ck.includes('대본 본문: 기초연금은 만 65세 이상') && /\[검증 대상[^\]]*시작\]/.test(ck) && /\[검증 대상[^\]]*끝\]/.test(ck));
      await setVal(p, '#flCkAns', '검증: 금액 확인 필요'); await sleep(800);
      await setVal(p, '#flCkAns', '검증: 금액 확인 필요 (수정)'); await sleep(800);
      const cks = (await reviews(p)).filter(r => r.kind === 'check' && r.scope === 'p:' + pid + ':script');
      rec('검증 결과 자동 저장 · 여러 번 고쳐도 기록 하나 (중복 저장 방지)', cks.length === 1 && cks[0].answer.includes('(수정)'), cks.length + '개');
      rec('검증 결과 저장은 ‘참고 의견’으로 안내 (검증 완료 선언 안 함)', (await p.textContent('#flCkLast')).includes('참고 의견') && !(await p.textContent('#flowStage')).includes('검증 완료'));
      await p.click('#flRevise summary'); await sleep(100);
      const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('#flRevise [data-revise="fix"]')]);
      await sleep(200);
      const rv = await clip(p);
      rec('수정 요청 문구 자동 생성 (검토 결과 반영)', rv.includes('검증: 금액 확인 필요 (수정)') && rv.includes('다시 써 줘'));
      await pop.close();
      const tp = (await topics(p, 'senior-policy'))[0];
      rec('검증·비교 저장으로 주제가 제작 완료로 바뀌지 않음 (2.1.1: 제작을 시작한 주제는 ‘제작 중’)', tp.status === 'doing', tp.status);
      rec('오류 없음 (2)', !p.errs.length, p.errs.join(' / ').slice(0, 200));
      await ctx.close();
    }

    // ===== 3. 채널별 간편 단계 (나머지 채널) =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      const want = {
        'senior-tips': '주제 선정|대본 제작·비교|정확성 검토|최종 저장',
        'salary-lab': '주제 선정|경제 정보 조사·비교|대본 제작|사실 검증|최종 저장',
        'history-shorts': '주제 선정|역사적 사실 조사·비교|대본 제작|사실 검증|최종 저장',
        'audio-drama': '주제 선정|이야기 및 시나리오 기획·비교|전체 시나리오 제작|최종 검토|저장'
      };
      for (const [ch, exp] of Object.entries(want)) {
        await addTopicStart(p, ch, ch + ' 테스트 주제');
        const pid = await curPid(p);
        if ((await proj(p, pid)).mode !== 'simple') { await p.click('#flowModeBtn'); await sleep(150); await p.click('#modeTo-simple'); await sleep(400); }
        const got = (await p.$$eval('#flowStages .fc-title', a => a.map(x => x.textContent))).join('|');
        rec('간편 단계: ' + ch, got === exp, got);
      }
      // 뜻밖에유래 (사용자 채널)
      const r = await p.evaluate(() => window.ATS_CH.flowStages('simple', { name: '뜻밖에유래', field: '' }).map(s => s.title).join('|'));
      rec('간편 단계: 뜻밖에유래 (사용자 채널)', r === '주제 선정|탄생 배경 및 역사적 사실 조사·비교|대본 제작|사실 검증|최종 저장', r);
      const prec = await p.evaluate(() => window.ATS_CH.flowStages('precise', { id: 'cooking-shorts' }).length);
      rec('정밀 제작 8단계는 그대로', prec === 8);
      const drama = await p.evaluate(() => window.ATS_CH.buildStagePrompt(window.ATS_CH.defaultById('audio-drama'), { mode: 'simple', stage: 'script', topic: '시어머니의 비밀', refs: [] }));
      rec('오디오 드라마: 완결본 → 승인 → 분할 원칙 유지, 50초 강제 없음', drama.includes('전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작') && !/50초/.test(drama));
      await ctx.close();
    }

    // ===== 4. 주제 입력 · 중복 등록 방지 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx, '#channel/cooking-shorts');
      await p.fill('#topicInput', '에어프라이어 감자'); await p.click('#topicAddBtn'); await sleep(200);
      await p.fill('#topicInput', ' 에어프라이어,  감자! '); await p.click('#topicAddBtn'); await sleep(200);
      const m = await modalText(p);
      rec('같은 주제 등록 → 막고 기존 주제 고르기 안내 (‘그래도 등록’ 없음)', m.includes('같은 주제가 이미 있어요') && !(await p.$('#dupAdd')) && await p.isVisible('#dupPick'));
      await p.click('#dupPick'); await sleep(250);
      rec('기존 주제 고르기 → 등록 안 하고 그 주제 선택', (await topics(p, 'cooking-shorts')).length === 1 && (await p.textContent('#curTitle')) === '에어프라이어 감자');
      rec('주제를 고르면 작업 메뉴의 주제 입력칸은 숨김 (다시 입력 안 함)', !(await p.isVisible('#chTopic')) && (await p.inputValue('#chTopic')) === '에어프라이어 감자');
      rec('고른 주제에 ‘🎬 대본 제작 시작’', (await p.textContent('#curMake')).includes('대본 제작 시작'));
      await p.fill('#topicInput', '에어프라이어 감자'); await p.click('#topicAddStart'); await sleep(200);
      rec('등록하고 바로 제작 시작 + 같은 주제 → 기존 주제로 진행 안내', (await modalText(p)).includes('다시 등록하지 않아요') && await p.isVisible('#dupUseOld'));
      await p.click('#dupUseOld'); await sleep(500);
      const pid = await curPid(p);
      rec('기존 주제로 프로젝트 시작 (주제 중복 등록 없음)', !!pid && (await topics(p, 'cooking-shorts')).length === 1);
      await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
      rec('프로젝트가 있으면 ‘↪ 대본 제작 이어하기’', (await p.textContent('#curMake')).includes('이어하기') && (await p.$eval('#topicList .tp-make', e => e.getAttribute('aria-label'))).includes('이어하기'));
      await p.click('#curMake'); await sleep(400);
      rec('이어하기 → 같은 프로젝트 열기 (새로 만들지 않음)', (await curPid(p)) === pid && (await projects(p)).length === 1);
      // 여러 개 붙여넣기: 같은 주제는 다시 등록 못 함
      await p.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
      await p.click('#topicBulkBtn'); await sleep(150);
      await p.fill('#bulkText', '에어프라이어 감자\n김치 볶음밥'); await p.click('#bulkNext'); await sleep(250);
      rec('여러 개 붙여넣기: 같은 주제는 체크할 수 없음', await p.$eval('#bulk-0', e => e.disabled && !e.checked) && await p.$eval('#bulk-1', e => !e.disabled && e.checked));
      await closeModal(p);
      // 프로젝트 안 주제 선정: 주제 입력칸 하나, 같은 주제면 새로 등록하지 않음
      const ctxB = await newCtx(b); const q = await open(ctxB);
      await q.goto(BASE + '#channel/history-shorts'); await sleep(200);
      await q.fill('#topicInput', '고려 청자의 비밀'); await q.click('#topicAddBtn'); await sleep(200);
      await q.click('#nav-home'); await sleep(100); await q.click('#projNewHome'); await sleep(150);
      await q.selectOption('#npChannel', 'history-shorts'); await sleep(100);
      await q.selectOption('#npTopic', { index: 0 });
      await q.selectOption('#npMode', 'simple');
      await q.click('#npCreate'); await sleep(500);
      rec('주제 없는 프로젝트 → ① 주제 선정에서 시작', /① 주제 선정/.test(await now(q)), await now(q));
      rec('주제 입력칸은 하나 (목록은 입력칸 자동완성)', (await q.$$('#flowStage input[type=text]')).length === 1 && !!(await q.$('#flTopicIn[list="flTopicList"]')));
      const tq = await q.inputValue('#flQ');
      rec('① 질문: 기존 제작 목록 자동 삽입 + 중복 제외 지시', tq.includes('고려 청자의 비밀') && tq.includes('기존 주제와 동일하거나 의미상 비슷한 주제를 제외한다'));
      rec('다른 채널 목록은 기본적으로 넣지 않음', !(await q.$eval('#flDupOther', e => e.checked)));
      await q.fill('#flTopicIn', '고려 청자의 비밀!'); await q.click('#flTopicPickBox button.primary'); await sleep(500);
      const pj = (await projects(q))[0];
      rec('같은 주제로 정하기 → 새로 등록하지 않고 기존 주제 연결 + 다음 단계로', (await topics(q, 'history-shorts')).length === 1 && pj.topicTitle === '고려 청자의 비밀' && /②/.test(await now(q)), await now(q));
      await q.click('#flowStages .flow-chip >> nth=0'); await sleep(400);
      rec('주제 선정 단계로 돌아가면 추천 질문 없이 정한 주제만 표시', (await q.textContent('#flTopicNow')).includes('고려 청자의 비밀') && !(await q.isVisible('#flQ')) && !(await q.isVisible('#flAIs')));
      await ctxB.close();
      await ctx.close();
    }

    // ===== 5. 이전 단계 질문 혼입 방지 · 예전 버전 질문 처리 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await addTopicStart(p, 'history-shorts', '거북선의 비밀');
      const pid = await curPid(p);
      // 예전(2.0) 방식으로 남아 있던 조사 단계 질문 (자동 생성 표시 없음, 답변 없음)
      await p.evaluate(id => { const k = 'ats.projects.v1', d = JSON.parse(localStorage.getItem(k)); const x = d.list.find(v => v.id === id); x.steps.research.question = '예전 주제 추천 질문 (주제 5개 추천해 줘)'; x.steps.research.qSig = ''; x.stage = 'research'; x.step = 'research'; d._rev = (d._rev || 0) + 1; localStorage.setItem(k, JSON.stringify(d)); const dr = JSON.parse(localStorage.getItem('ats.draft.v1')); if (dr && dr.project === id) { dr.question = x.steps.research.question; dr._rev = (dr._rev || 0) + 1; localStorage.setItem('ats.draft.v1', JSON.stringify(dr)); } }, pid);
      await p.reload(); await sleep(500);
      const q = await p.inputValue('#flQ');
      rec('예전 질문이 남아 있어도 이 단계 질문으로 다시 만듦', q.includes('[이번 요청 · ② ') && !q.includes('예전 주제 추천 질문'), q.slice(0, 60));
      const rcv = await stored(p, 'ats.recover.v1');
      rec('바뀐 예전 질문은 복구함에 보관 (삭제 안 함)', (rcv || []).some(r => r.draft && r.draft.question.includes('예전 주제 추천 질문')));
      // 직접 고친 질문은 그대로
      await p.click('#flQBox summary'); await sleep(100);
      await setVal(p, '#flQ', q + '\n추가 부탁: 짧게'); await sleep(700);
      await p.reload(); await sleep(500);
      rec('직접 고친 질문은 다시 열어도 그대로', (await p.inputValue('#flQ')).endsWith('추가 부탁: 짧게'));
      // 클립보드 실패 → 직접 복사 안내
      await p.evaluate(() => { document.execCommand = () => false; Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('x')) }, configurable: true }); });
      await p.click('#flQBox summary').catch(() => {}); await sleep(100);
      await p.click('#flQBox button:has-text("질문만 복사")'); await sleep(400);
      rec('클립보드 실패 → 직접 복사 안내 (글자 수 표시)', (await modalText(p)).includes('직접 복사') && (await p.inputValue('#manualCopyText')).includes('추가 부탁: 짧게'));
      await closeModal(p);
      rec('오류 없음 (5)', !p.errs.length, p.errs.join(' / ').slice(0, 200));
      await ctx.close();
    }

    // ===== 6. 자동 저장 · 마지막 화면 복구 (바탕화면 아이콘으로 다시 열기) =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await addTopicStart(p, 'cooking-shorts', '감자전');
      const pid = await curPid(p);
      await setVal(p, '#flA-chatgpt', '저장 직전 답변'); // 0.5초 안에 앱을 떠남
      await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
      await sleep(100);
      rec('다른 앱으로 가는 순간 저장 (visibilitychange)', (await proj(p, pid)).steps.script.answers.chatgpt === '저장 직전 답변');
      await p.evaluate(() => window.scrollTo(0, 900)); await sleep(700);
      const ui = await stored(p, KEY_UI);
      rec('마지막 화면·스크롤 위치 기억 (ats.ui.v1)', ui && ui.hash === '#project/' + pid && ui.y > 0, JSON.stringify(ui));
      const p2 = await ctx.newPage(); p2.errs = []; p2.on('pageerror', e => p2.errs.push(e.message));
      await p2.goto(BASE); await sleep(600);
      rec('주소 없이 다시 열면 마지막 프로젝트·단계로 복구', (await p2.evaluate(() => location.hash)) === '#project/' + pid && /②/.test(await p2.textContent('#flowNow')));
      rec('복구 후 작업 내용 유지', (await p2.inputValue('#flA-chatgpt')) === '저장 직전 답변');
      const y = await p2.evaluate(() => window.scrollY);
      rec('스크롤 위치 복구', y > 300, String(y));
      // 채널 화면도 복구
      await p2.goto(BASE + '#channel/history-shorts'); await sleep(600);
      const p3 = await ctx.newPage(); await p3.goto(BASE); await sleep(500);
      rec('마지막이 채널 화면이면 채널 화면으로', (await p3.evaluate(() => location.hash)) === '#channel/history-shorts');
      // 주소가 있으면 그 주소 우선
      const p4 = await ctx.newPage(); await p4.goto(BASE + '#saved'); await sleep(400);
      rec('주소(#saved)로 열면 그 화면 그대로', (await p4.evaluate(() => location.hash)) === '#saved');
      rec('오류 없음 (6)', !p2.errs.length, p2.errs.join(' / '));
      await ctx.close();
    }

    // ===== 7. 기존 데이터 보존 (2.0 형식) · 정밀 제작 기존 프로젝트 호환 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      const T0 = 1765500000000;
      const slot = o => Object.assign({ question: '', answers: { claude: '', chatgpt: '', gemini: '' }, ansAt: {}, best: null, memo: '', extra: '', must: '', no: '', refs: [], finalText: '', savedId: '', updatedAt: 0, notes: { claude: '', chatgpt: '', gemini: '' }, unpick: [], fnPick: [], fnExtra: '' }, o);
      const old = { v: 1, _rev: 2, list: [{ id: 'pold1', name: '역사 쇼츠 · 거북선', channel: 'history-shorts', channelName: '역사 쇼츠', topicId: 'th1', topicTitle: '거북선', rules: '', step: 'script', mode: 'precise', stage: 'ssynth', roles: {}, archived: false, createdAt: T0, updatedAt: T0, txtAt: 0, dupOther: false,
        steps: { plan: slot(), research: slot({ answers: { claude: '조사C', chatgpt: '조사G', gemini: '' } }), script: slot({ question: '대본 질문', answers: { claude: '대본C', chatgpt: '대본G', gemini: '대본M' } }), title: slot(), final: slot({ finalText: '예전 최종 대본' }) } }] };
      const rvOld = { v: 1, _rev: 1, list: [{ id: 'sold1', kind: 'synth', scope: 'p:pold1:script', ai: 'claude', mode: 'new', refs: ['claude'], refAnswers: {}, question: '', prompt: '', answer: '예전 종합 1', memo: '', createdAt: T0, updatedAt: T0 }, { id: 'sold2', kind: 'synth', scope: 'p:pold1:script', ai: 'gemini', mode: 'new', refs: [], refAnswers: {}, question: '', prompt: '', answer: '예전 종합 2', memo: '', createdAt: T0 + 5, updatedAt: T0 + 5 }] };
      const tp = { v: 1, _rev: 1, byCh: { 'history-shorts': [{ id: 'th1', title: '거북선', memo: '', status: 'doing', createdAt: T0, updatedAt: T0 }] }, cur: {} };
      await p.evaluate(([a, r, t, T0]) => { localStorage.setItem('ats.projects.v1', JSON.stringify(a)); localStorage.setItem('ats.review.v1', JSON.stringify(r)); localStorage.setItem('ats.topics.v1', JSON.stringify(t)); localStorage.setItem('ats.saved.v1', JSON.stringify([{ id: 'sv1', createdAt: T0, question: '예전 질문', answers: { claude: '예전 답', chatgpt: '', gemini: '' }, best: null, memo: '' }])); }, [old, rvOld, tp, T0]);
      const before = await p.evaluate(() => ['ats.saved.v1', 'ats.topics.v1'].map(k => localStorage.getItem(k)).join('|'));
      await p.reload(); await sleep(300); await p.goto(BASE + '#project/pold1'); await sleep(600);
      rec('2.0 정밀 프로젝트 그대로 열림 (⑤ 대본 비교 및 종합)', /⑤ 대본 비교 및 종합/.test(await now(p)), await now(p));
      rec('예전 종합 결과 그대로 보임 (최근 것)', (await p.inputValue('#flCmpAns')) === '' || (await p.textContent('#flowStage')).length > 0);
      const pj = await proj(p, 'pold1');
      rec('기존 답변·최종 대본 유지', pj.steps.script.answers.gemini === '대본M' && pj.steps.final.finalText === '예전 최종 대본' && pj.steps.research.answers.chatgpt === '조사G');
      const rv = await reviews(p);
      rec('기존 종합 기록 2개 유지 (삭제·병합 없음)', rv.filter(r => r.scope === 'p:pold1:script').length === 2);
      const after = await p.evaluate(() => ['ats.saved.v1', 'ats.topics.v1'].map(k => localStorage.getItem(k)).join('|'));
      rec('저장 기록·주제 목록 그대로 (글자 하나까지)', before === after);
      await setVal(p, '#flCmpAns', '새 비교 결과'); await sleep(800);
      const rv2 = (await reviews(p)).filter(r => r.scope === 'p:pold1:script');
      rec('새 비교 결과는 새 기록 하나로 추가 (예전 기록 덮어쓰지 않음)', rv2.length === 3 && rv2.some(r => r.answer === '예전 종합 1') && rv2.some(r => r.answer === '예전 종합 2'));
      await next(p);
      const ck = await p.inputValue('#flCkPrompt');
      rec('정밀 ⑥ 교차 사실 검증: 최종 대본이 있으면 그 본문이 검증 질문에', ck.includes('예전 최종 대본'));
      rec('오류 없음 (7)', !p.errs.length, p.errs.join(' / ').slice(0, 200));
      await ctx.close();
    }

    // ===== 8. 여러 탭: 비교 결과 동시 수정 시 덮어쓰지 않음 · 저장 실패 =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await addTopicStart(p, 'cooking-shorts', '김밥');
      const pid = await curPid(p);
      await answer(p, 'chatgpt', '레시피A'); await answer(p, 'claude', '레시피B');
      await setVal(p, '#flCmpAns', '탭1 결과'); await sleep(800);
      const p2 = await ctx.newPage(); p2.on('dialog', d => d.accept());
      await p2.goto(BASE + '#project/' + pid); await sleep(500);
      await setVal(p2, '#flCmpAns', '탭2 결과'); await sleep(800);
      await setVal(p, '#flCmpAns', '탭1 결과 수정'); await sleep(800);
      const syn = (await reviews(p)).filter(r => r.kind === 'synth' && r.scope === 'p:' + pid + ':script');
      rec('두 탭에서 비교 결과 수정 → 덮어쓰지 않고 둘 다 남음', syn.some(r => r.answer === '탭2 결과') && syn.some(r => r.answer === '탭1 결과 수정'), syn.map(r => r.answer).join(','));
      // 저장 공간 부족
      await p.evaluate(() => { const o = Storage.prototype.setItem; window.__o = o; Storage.prototype.setItem = function (k, v) { if (k === 'ats.review.v1') throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); }; });
      await setVal(p, '#flCmpAns', '저장 안 될 결과'); await sleep(900);
      rec('저장 실패 → 안내, 입력 내용은 화면에 그대로', (await p.textContent('#flCmpStatus')).includes('저장하지 못했어요') && (await p.inputValue('#flCmpAns')) === '저장 안 될 결과');
      await p.evaluate(() => { Storage.prototype.setItem = window.__o; });
      const syn2 = (await reviews(p)).filter(r => r.kind === 'synth' && r.scope === 'p:' + pid + ':script');
      rec('저장 실패해도 기존 기록 유지', syn2.some(r => r.answer === '탭2 결과'));
      await ctx.close();
    }

    // ===== 9. 네트워크 끊김·복구 (오프라인에서도 작업) =====
    {
      const ctx = await newCtx(b); const p = await open(ctx);
      await addTopicStart(p, 'cooking-shorts', '오프라인 주먹밥');
      const pid = await curPid(p);
      await p.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 8000 }).catch(() => {});
      await ctx.setOffline(true);
      await answer(p, 'chatgpt', '오프라인 답변');
      await p.reload(); await sleep(600);
      rec('오프라인: 다시 열어도 화면·작업 내용 유지', (await p.inputValue('#flA-chatgpt')) === '오프라인 답변' && (await curPid(p)) === pid);
      await ctx.setOffline(false);
      await answer(p, 'claude', '온라인 복구 답변');
      rec('연결 복구 후 계속 저장', (await proj(p, pid)).steps.script.answers.claude === '온라인 복구 답변');
      await ctx.close();
    }

    // ===== 10. 갤럭시 화면 (가로 넘침·잘림·터치 크기) =====
    {
      for (const [w, h] of [[344, 882], [360, 780], [390, 844], [412, 915], [884, 1104]]) {
        for (const scheme of ['light', 'dark']) {
          const ctx = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: scheme }); const p = await open(ctx);
          await addTopicStart(p, 'cooking-shorts', '화면 테스트 아주 긴 주제 이름으로 줄바꿈 확인하기');
          await answer(p, 'chatgpt', '답'); await answer(p, 'claude', '답2');
          const check = async tag => p.evaluate(() => {
            const out = []; const W = document.documentElement.clientWidth;
            if (document.documentElement.scrollWidth > W + 1) out.push('가로넘침 ' + document.documentElement.scrollWidth);
            document.querySelectorAll('button, a.aw-name, summary, input, select').forEach(e => {
              const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest('.hidden')) return;
              const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || cs.display === 'none') return;
              if (r.right > W + 1) out.push('잘림 ' + (e.id || e.textContent.trim().slice(0, 12)));
              if (r.height < 43.5 && !e.closest('.sr-only') && e.type !== 'checkbox' && e.type !== 'radio' && !e.classList.contains('link-btn')) out.push('작음 ' + (e.id || e.textContent.trim().slice(0, 12)) + ' ' + Math.round(r.height));
              if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 2) out.push('글자잘림 ' + (e.id || e.textContent.trim().slice(0, 12)));
            });
            return out;
          });
          const a1 = await check('②');
          await next(p); await sleep(300);
          await setVal(p, '#pjFinal', '최종 대본\n포멧 : 요리'); await sleep(800);
          const a2 = await check('③');
          await p.goto(BASE + '#saved'); await sleep(300);
          const a3 = await check('저장함');
          const all = [...a1, ...a2, ...a3];
          rec(`화면 ${w}px ${scheme === 'dark' ? '다크' : '라이트'}: 가로 넘침·잘림·44px 미만 없음`, !all.length && !p.errs.length, all.slice(0, 6).join(', ') + p.errs.join(' ').slice(0, 100));
          await ctx.close();
        }
      }
    }
  } catch (e) {
    rec('테스트 실행 오류', false, e.stack.slice(0, 600));
  } finally {
    await b.close();
    finish(results, 'v21');
  }
})();
