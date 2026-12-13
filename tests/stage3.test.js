/* 2.0 3단계 테스트: 프로젝트 관리 · 작업 단계 · 맞춤 질문 · 내 프롬프트 · 데이터 보호 · 여러 탭 · 백업 · 화면
 * 실행: node tests/run-all.js stage3  (README의 '테스트 실행 방법' 참고)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터 없음) */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { BASE, OUT, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_PJ = 'ats.projects.v1', KEY_PR = 'ats.prompts.v1', KEY_TP = 'ats.topics.v1', KEY_CH = 'ats.channels.v1', KEY_SAVED = 'ats.saved.v1', KEY_DRAFT = 'ats.draft.v1', KEY_REC = 'ats.recover.v1';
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
const topics = async (p, ch) => ((await stored(p, KEY_TP)) || { byCh: {} }).byCh[ch] || [];
const toast = p => p.textContent('#toast');
async function modalText(p) { return (await p.isVisible('#modal')) ? (await p.textContent('#modalTitle')) + ' ' + (await p.textContent('#modalBody')) : ''; }
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }
async function openCh(p, id) { await p.click('#nav-home'); await sleep(100); await p.click(`#channelGrid [data-channel="${id}"]`); await sleep(200); }
async function addTopic(p, title) { await p.fill('#topicInput', title); await p.click('#topicAddBtn'); await sleep(150); }
const ans = (p, ai) => p.inputValue(`.answer-card[data-ai="${ai}"] textarea`);
async function typeAns(p, ai, text) { await p.click('#nav-compare'); await sleep(100); await p.fill(`.answer-card[data-ai="${ai}"] textarea`, text); await sleep(450); }
async function step(p, id) { await p.click(`#pjSteps [data-step="${id}"]`); await sleep(250); }
async function goProject(p, id) { await p.click('#nav-home'); await sleep(100); await p.click('#projAll'); await sleep(150); await p.click(`#projList [data-project="${id}"] .proj-item`); await sleep(250); }
async function createProject(p, { ch, topicIdx, custom, name }) {
  await p.click('#nav-home'); await sleep(100); await p.click('#projNewHome'); await sleep(150);
  await p.selectOption('#npChannel', ch); await sleep(50);
  if (custom !== undefined) { await p.selectOption('#npTopic', '__custom'); await p.fill('#npTopicText', custom); }
  else if (topicIdx !== undefined) await p.selectOption('#npTopic', { index: topicIdx + 1 });
  if (name) await p.fill('#npName', name);
  // 통합 개선 뒤: 기존 단계 화면을 그대로 검사하려고 ‘자유 진행(기존 방식)’으로 만듦 (사용자도 고를 수 있는 모드)
  await p.selectOption('#npMode', 'free');
  await p.click('#npCreate'); await sleep(300);
  const l = await projects(p);
  return l.sort((a, b) => b.createdAt - a.createdAt)[0].id;
}

(async () => {
  const b = await chromium.launch();
  const ctx = await newCtx(b);
  const p = await open(ctx);

  // ===== 1. 기존 데이터 유지 · 처음 상태 =====
  let oldSaved;
  {
    oldSaved = [{ id: 'old1', createdAt: 1700000000000, question: '예전 질문', answers: { claude: '예전 답변', chatgpt: '', gemini: '' }, best: null, memo: '' }];
    await p.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY_SAVED, oldSaved]);
    await p.evaluate(k => localStorage.setItem(k, JSON.stringify({ id: null, question: '빠른 질문 작성 중', answers: { claude: '빠른 답변', chatgpt: '', gemini: '' }, best: null, memo: '', channel: null, task: null, _rev: 1 })), KEY_DRAFT);
    const chBefore = await raw(p, KEY_CH);
    await p.reload(); await sleep(300);
    rec('처음 열 때 프로젝트·프롬프트 저장 키를 만들지 않음', (await raw(p, KEY_PJ)) === null && (await raw(p, KEY_PR)) === null);
    rec('기존 저장 기록·작성 중 내용·채널 설정 그대로', (await raw(p, KEY_SAVED)) === JSON.stringify(oldSaved) && (await stored(p, KEY_DRAFT)).question === '빠른 질문 작성 중' && (await raw(p, KEY_CH)) === chBefore);
    rec('홈: 프로젝트 영역과 빈 안내 · 기존 메뉴 4개 유지', await p.isVisible('#projHome') && await p.isVisible('#projEmpty') && (await p.$$('nav.bottom-nav button, #nav-home, #nav-ask, #nav-compare, #nav-saved')).length >= 4 && await p.isVisible('#nav-saved'));
    // 주제 준비
    await openCh(p, 'cooking-shorts');
    await addTopic(p, '두부 계란 덮밥');
    await addTopic(p, '바나나 팬케이크');
    rec('주제 준비 (제작 예정)', (await topics(p, 'cooking-shorts')).map(t => t.status).join() === 'todo,todo');
  }

  // ===== 2. 새 프로젝트 · 빠른 질문 보호 =====
  let A;
  {
    A = await createProject(p, { ch: 'cooking-shorts', topicIdx: 0 });
    const a = await proj(p, A);
    rec('주제 목록에서 고른 주제로 새 프로젝트 생성 (이름 = 채널 이름 · 주제)', a && a.name === '요리 쇼츠 · 두부 계란 덮밥' && a.channel === 'cooking-shorts' && a.topicTitle === '두부 계란 덮밥' && !!a.topicId && a.step === 'plan');
    rec('프로젝트에 채널 이름·제작 규칙·날짜 저장', a.channelName === '요리 쇼츠' && a.rules.includes('포멧 : 요리') && a.createdAt > 0 && a.updatedAt >= a.createdAt);
    rec('프로젝트 화면 표시 (이름·채널·주제·단계 5개)', (await p.textContent('#pjName')) === '요리 쇼츠 · 두부 계란 덮밥' && (await p.textContent('#pjChannel')).includes('요리 쇼츠') && (await p.textContent('#pjTopic')).includes('두부 계란 덮밥') && (await p.$$('#pjSteps .step-btn')).length === 5);
    const recv = (await stored(p, KEY_REC)) || [];
    rec('프로젝트를 열면 빠른 질문 작성 내용은 복구함에 보관 (지워지지 않음)', JSON.stringify(recv).includes('빠른 질문 작성 중') && JSON.stringify(recv).includes('빠른 답변'));
    rec('프로젝트 단계는 빈 상태에서 시작', (await stored(p, KEY_DRAFT)).question === '' && (await stored(p, KEY_DRAFT)).project === A);
  }

  // ===== 3. 맞춤 질문 만들기 =====
  {
    await p.fill('#cpExtra', '첫 문장을 질문으로 시작해 줘');
    await p.fill('#cpMust', '구독 부탁 멘트');
    await p.fill('#cpNo', '과장 광고 표현');
    await p.click('#cpBuild'); await sleep(250);
    const q = await p.inputValue('#cpPreview');
    rec('맞춤 질문: 채널 규칙 + 주제 + 단계', q.includes('"요리 쇼츠" 채널') && q.includes('두부 계란 덮밥') && /주제|아이디어|기획/.test(q), q.slice(0, 80));
    rec('맞춤 질문: 추가 요청·필수 포함·금지 사항 반영', q.includes('첫 문장을 질문으로 시작해 줘') && q.includes('구독 부탁 멘트') && q.includes('과장 광고 표현'));
    rec('요청하지 않은 이미지 제작 지시 없음', !/이미지/.test(q));
    await p.fill('#cpPreview', q + '\n(내가 고친 줄)');
    await p.click('#cpUse'); await sleep(250);
    rec('미리보기에서 고친 질문이 그대로 질문 칸에', (await p.inputValue('#question')).endsWith('(내가 고친 줄)') && await p.isVisible('#tab-ask.active'));
    rec('질문 탭에 현재 프로젝트 이름·단계 표시', (await p.isVisible('#projBarAsk')) && (await p.textContent('#projBarAsk')).includes('두부 계란 덮밥') && (await p.textContent('#projBarAsk')).includes('주제 기획'));
    await sleep(400);
    const a = await proj(p, A);
    rec('입력한 요청이 단계에 저장 · 질문 자동 저장', a.steps.plan.extra === '첫 문장을 질문으로 시작해 줘' && a.steps.plan.must === '구독 부탁 멘트' && a.steps.plan.question.endsWith('(내가 고친 줄)'));
  }

  // ===== 4. 단계별 답변 분리 · 자동 저장 =====
  {
    await typeAns(p, 'claude', 'A-기획 Claude 답변');
    await typeAns(p, 'gemini', 'A-기획 Gemini 답변');
    await p.click('.answer-card[data-ai="gemini"] .star'); await sleep(450);
    rec('비교 탭에도 프로젝트 표시', await p.isVisible('#projBarCmp'));
    let a = await proj(p, A);
    rec('답변 자동 저장 (단계 슬롯)', a.steps.plan.answers.claude === 'A-기획 Claude 답변' && a.steps.plan.answers.gemini === 'A-기획 Gemini 답변' && a.steps.plan.best === 'gemini');
    await p.click('#projBarCmp'); await sleep(250);
    await step(p, 'research');
    rec('다른 단계로 이동 → 질문·답변 빈 상태 (섞이지 않음)', (await stored(p, KEY_DRAFT)).question === '' && (await stored(p, KEY_DRAFT)).answers.claude === '' && (await stored(p, KEY_DRAFT)).step === 'research');
    await typeAns(p, 'claude', 'A-조사 Claude 답변');
    await p.click('#projBarCmp'); await sleep(250);
    await step(p, 'plan');
    await p.click('#nav-compare'); await sleep(100);
    rec('이전 단계 답변 복원 (Claude·Gemini·⭐)', (await ans(p, 'claude')) === 'A-기획 Claude 답변' && (await ans(p, 'gemini')) === 'A-기획 Gemini 답변' && (await p.$eval('.answer-card[data-ai="gemini"]', e => e.classList.contains('best'))));
    await p.fill('.answer-card[data-ai="chatgpt"] textarea', 'A-기획 ChatGPT 고침'); await sleep(450);
    a = await proj(p, A);
    rec('이전 단계 수정도 그 단계에만 저장', a.steps.plan.answers.chatgpt === 'A-기획 ChatGPT 고침' && a.steps.research.answers.claude === 'A-조사 Claude 답변' && a.steps.research.answers.chatgpt === '');
    rec('단계 이동·저장 후에도 주제 제작 상태 그대로 (제작 예정)', (await topics(p, 'cooking-shorts'))[0].status === 'todo');
    // 저장함 저장해도 완료 아님
    await p.click('#saveResult'); await sleep(250);
    const saved = await stored(p, KEY_SAVED);
    rec('저장함 저장 → 기록에 프로젝트 정보, 기존 기록 유지', saved.some(s => s.projectId === A && s.stepId === 'plan') && saved.some(s => s.id === 'old1'));
    rec('저장함 저장해도 주제가 자동 완료되지 않음', (await topics(p, 'cooking-shorts'))[0].status === 'todo');
  }

  // ===== 5. 다른 프로젝트 · 이전 결과 참고 =====
  let B;
  {
    B = await createProject(p, { ch: 'cooking-shorts', custom: '참치 김밥', name: '김밥 프로젝트' });
    rec('직접 입력한 주제로 프로젝트 생성 (프로젝트 이동 시 복구함 추가 없음)', (await proj(p, B)).topicTitle === '참치 김밥' && !(await proj(p, B)).topicId && (await stored(p, KEY_DRAFT)).project === B);
    await typeAns(p, 'claude', 'B-기획 답변');
    let a = await proj(p, A), bb = await proj(p, B);
    rec('프로젝트 간 답변 분리', bb.steps.plan.answers.claude === 'B-기획 답변' && a.steps.plan.answers.claude === 'A-기획 Claude 답변');
    await goProject(p, A);
    await p.click('#nav-compare'); await sleep(100);
    rec('프로젝트 A로 돌아오면 A의 마지막 단계·답변', (await ans(p, 'claude')) === 'A-기획 Claude 답변' && (await stored(p, KEY_DRAFT)).project === A);
    await p.click('#projBarCmp'); await sleep(200);
    await step(p, 'script');
    rec('참고할 이전 작업 결과 목록 (답변 있는 단계만)', await p.isVisible('#cpRef-plan') && await p.isVisible('#cpRef-research') && !(await p.$('#cpRef-title')));
    await p.check('#cpRef-plan'); await p.selectOption('#cpRefSrc-plan', 'best');
    await p.click('#cpBuild'); await sleep(250);
    const q = await p.inputValue('#cpPreview');
    rec('선택한 이전 결과(⭐ 최고 답변)가 질문에 들어감 · 다른 프로젝트 답변은 없음', q.includes('A-기획 Gemini 답변') && !q.includes('A-조사') && !q.includes('B-기획'));
    rec('대본 단계 질문 끝: 고정 문구 유지', q.trim().endsWith('포멧 : 요리') || q.includes('포멧 : 요리'));
  }

  // ===== 6. 내 프롬프트 =====
  let P1;
  {
    await p.click('#cpManage'); await sleep(200);
    await p.click('#promptAdd'); await sleep(150);
    await p.fill('#prName', '친근한 말투');
    await p.fill('#prContent', '{채널} 시청자에게 {주제}를 친구처럼 설명해 줘.');
    await p.check('#prChs input[value="cooking-shorts"]');
    await p.check('#prSts input[value="script"]');
    await p.click('#prSave'); await sleep(200);
    let pr = ((await stored(p, KEY_PR)) || { list: [] }).list;
    P1 = pr[0] && pr[0].id;
    rec('프롬프트 추가 (이름·내용·적용 채널·단계)', pr.length === 1 && pr[0].channels.join() === 'cooking-shorts' && pr[0].steps.join() === 'script' && (await p.$$('#promptList .pr-item')).length === 1);
    await p.click(`#promptList [data-prompt="${P1}"] .pr-copy`); await sleep(200);
    pr = (await stored(p, KEY_PR)).list;
    rec('프롬프트 복제', pr.length === 2 && pr[1].name === '친근한 말투 (복사본)');
    await p.click(`#promptList [data-prompt="${pr[1].id}"] .pr-edit`); await sleep(150);
    await p.fill('#prName', '역사용 말투');
    await p.uncheck('#prChs input[value="cooking-shorts"]'); await p.check('#prChs input[value="history-shorts"]');
    await p.click('#prSave'); await sleep(200);
    pr = (await stored(p, KEY_PR)).list;
    rec('프롬프트 수정', pr[1].name === '역사용 말투' && pr[1].channels.join() === 'history-shorts');
    await goProject(p, A);
    const opts = await p.$$eval('#cpPrompt option', es => es.map(e => e.textContent));
    rec('적용 채널·단계에 맞는 프롬프트만 표시', opts.includes('친근한 말투') && !opts.includes('역사용 말투'), opts.join('/'));
    await p.selectOption('#cpPrompt', P1);
    await p.click('#cpBuild'); await sleep(250);
    const q = await p.inputValue('#cpPreview');
    rec('내 프롬프트 + 채널 규칙 함께 적용 ({채널}·{주제} 치환)', q.includes('요리 쇼츠 시청자에게 두부 계란 덮밥를 친구처럼') && q.includes('[영상 · 정항공샷 90도]') && q.includes('포멧 : 요리'));
    await step(p, 'plan');
    rec('다른 단계에서는 적용 단계가 아닌 프롬프트 숨김', !(await p.$$eval('#cpPrompt option', es => es.map(e => e.textContent))).includes('친근한 말투'));
    await p.click('#cpManage'); await sleep(200);
    await p.click(`#promptList [data-prompt="${pr[1].id}"] .pr-delete`); await sleep(200);
    rec('프롬프트 삭제 (확인 후)', (await stored(p, KEY_PR)).list.length === 1 && p.dialogs.some(d => d.includes('프롬프트를 지울까요')));
  }

  // ===== 7. 최종 대본 보관 =====
  {
    await goProject(p, A);
    await step(p, 'final');
    rec('⑤ 최종 대본 보관 칸 표시', await p.isVisible('#pjFinal'));
    await p.fill('#pjFinal', '최종 대본 본문\n포멧 : 요리'); await sleep(550);
    rec('최종 대본 자동 저장', (await proj(p, A)).steps.final.finalText === '최종 대본 본문\n포멧 : 요리');
    await p.click('#pjFinalCopy'); await sleep(200);
    const clip = await p.evaluate(() => navigator.clipboard.readText());
    rec('최종 대본 전체 복사', clip === '최종 대본 본문\n포멧 : 요리');
    rec('최종 대본 보관해도 주제가 자동 완료되지 않음', (await topics(p, 'cooking-shorts'))[0].status === 'todo');
  }

  // ===== 8. 이름 수정 · 검색 · 복제 · 보관 · 복원 · 삭제 =====
  {
    await p.click('#pjRename'); await sleep(150);
    await p.fill('#pjNameInput', '덮밥 쇼츠 1편'); await p.click('#pjNameSave'); await sleep(200);
    rec('프로젝트 이름 수정', (await proj(p, A)).name === '덮밥 쇼츠 1편' && (await p.textContent('#pjName')) === '덮밥 쇼츠 1편');
    await p.click('#pjBack'); await sleep(200);
    if (!(await p.isVisible('#tab-projects.active'))) { await p.click('#nav-home'); await p.click('#projAll'); await sleep(150); }
    await p.fill('#projSearch', '김밥'); await sleep(150);
    let rows = await p.$$eval('#projList .pj-row', es => es.map(e => e.dataset.project));
    rec('프로젝트 검색 (이름·주제)', rows.join() === B);
    await p.fill('#projSearch', '요리 쇼츠'); await sleep(150);
    rows = await p.$$eval('#projList .pj-row', es => es.map(e => e.dataset.project));
    rec('프로젝트 검색 (채널 이름)', rows.length === 2);
    await p.fill('#projSearch', ''); await sleep(100);
    await p.click(`#projList [data-project="${A}"] .pj-more`); await sleep(150);
    await p.click('#pmCopy'); await sleep(250);
    const all = await projects(p);
    const C = all.find(x => x.id !== A && x.id !== B);
    rec('프로젝트 복제 (단계 내용 복사, 원본 유지)', !!C && C.name.includes('덮밥 쇼츠 1편') && C.steps.plan.answers.claude === 'A-기획 Claude 답변' && C.steps.final.finalText.includes('최종 대본') && (await proj(p, A)).steps.plan.answers.claude === 'A-기획 Claude 답변');
    await p.click(`#projList [data-project="${C.id}"] .pj-more`); await sleep(150);
    await p.click('#pmArchive'); await sleep(250);
    rec('프로젝트 보관 → 보관 목록으로', (await proj(p, C.id)).archived === true && !!(await p.$(`#projArchList [data-project="${C.id}"]`)));
    await p.click(`#projArchList [data-project="${C.id}"] .pj-more`); await sleep(150);
    await p.click('#pmRestore'); await sleep(250);
    rec('보관된 프로젝트 복원', (await proj(p, C.id)).archived === false && !!(await p.$(`#projList [data-project="${C.id}"]`)));
    const tpBefore = await raw(p, KEY_TP), chBefore = await raw(p, KEY_CH), svBefore = await raw(p, KEY_SAVED);
    await p.click(`#projList [data-project="${C.id}"] .pj-more`); await sleep(150);
    await p.click('#pmDelete'); await sleep(200);
    rec('삭제 확인창: 보관 권유 + 채널·주제·기록 보존 안내', (await modalText(p)).includes('지워지지 않아요') && await p.isVisible('#pdArchive'));
    await p.click('#pdConfirm'); await sleep(250);
    rec('프로젝트 삭제 → 채널·주제·저장함 그대로', !(await proj(p, C.id)) && (await raw(p, KEY_TP)) === tpBefore && (await raw(p, KEY_CH)) === chBefore && (await raw(p, KEY_SAVED)) === svBefore);
    await p.click('#nav-home'); await sleep(150);
    rec('홈에 최근 프로젝트 표시 (최근 수정 순)', (await p.$$('#projRecent .proj-item')).length === 2);
  }

  // ===== 9. 채널 삭제 시 프로젝트 보호 · 채널 화면 연결 =====
  {
    await openCh(p, 'cooking-shorts');
    await p.click('#topicList .tp-main >> nth=0'); await sleep(200);
    await p.click('#curProject'); await sleep(300);
    rec('채널 화면 ‘프로젝트로 작업’ → 그 주제의 프로젝트 이어서', (await p.isVisible('#tab-project.active')) && (await p.textContent('#pjName')) === '덮밥 쇼츠 1편');
    await p.click('#pjChannel'); await sleep(200);
    rec('프로젝트 화면 채널 이름 → 채널 화면', await p.isVisible('#tab-channel.active'));
    // 사용자 채널을 만들고 프로젝트를 만든 뒤 채널 삭제
    await p.click('#nav-home'); await sleep(100); await p.click('#openManage'); await sleep(150);
    const chCount = ((await stored(p, KEY_CH)) || { list: [] }).list.length;
    await p.evaluate(k => { const s = JSON.parse(localStorage.getItem(k)); s.list.push({ id: 'c-test-del', name: '테스트 채널', emoji: '🧪', custom: '테스트 규칙' }); s._rev++; localStorage.setItem(k, JSON.stringify(s)); }, KEY_CH);
    await p.reload(); await sleep(300);
    const D = await createProject(p, { ch: 'c-test-del', custom: '삭제 테스트 주제' });
    await typeAns(p, 'claude', 'D 답변');
    await p.click('#nav-home'); await sleep(100); await p.click('#openManage'); await sleep(150);
    await p.click('#manageList [data-channel="c-test-del"] .mg-archive'); await sleep(200);
    await p.click('#archivedList [data-channel="c-test-del"] .mg-delete'); await sleep(150);
    await p.click('#delConfirm'); await sleep(250);
    const d = await proj(p, D);
    rec('채널 삭제해도 프로젝트·답변 그대로', !!d && d.steps.plan.answers.claude === 'D 답변' && ((await stored(p, KEY_CH)).list.length === chCount));
    await goProject(p, D);
    rec('삭제된 채널 프로젝트: 표시 유지, 질문 만들기 대신 안내', (await p.textContent('#pjChannel')).includes('삭제된 채널') && await p.isVisible('#cpNoChannel') && (await p.isHidden('#cpBody')));
    await p.click('#nav-compare'); await sleep(100);
    rec('삭제된 채널 프로젝트도 답변 열람 가능', (await ans(p, 'claude')) === 'D 답변');
  }

  // ===== 10. 여러 탭 =====
  {
    await goProject(p, A); await step(p, 'title');
    const p2 = await open(ctx, '#projects');
    await sleep(200);
    await p2.click(`#projList [data-project="${B}"] .proj-item`); await sleep(300);
    rec('두 탭이 서로 다른 프로젝트를 열 수 있음', (await stored(p2, KEY_DRAFT)).project === B);
    await typeAns(p2, 'gemini', 'B 탭2 답변');
    await sleep(300);
    rec('다른 탭에서 쓴 B 답변이 A에 섞이지 않음', (await proj(p, A)).steps.title.answers.gemini === '' && (await proj(p, B)).steps.plan.answers.gemini === 'B 탭2 답변');
    // 같은 프롬프트를 두 탭에서 수정
    await p.click('#nav-home'); await p.click('#promptsHome'); await sleep(150);
    await p2.click('#nav-home'); await p2.click('#promptsHome'); await sleep(150);
    await p.click(`#promptList [data-prompt="${P1}"] .pr-edit`); await sleep(150);
    await p2.click(`#promptList [data-prompt="${P1}"] .pr-edit`); await sleep(150);
    await p2.fill('#prName', '탭2가 고친 이름'); await p2.click('#prSave'); await sleep(250);
    p.dialogAnswer = false;
    await p.fill('#prName', '탭1이 고친 이름'); await p.click('#prSave'); await sleep(250);
    p.dialogAnswer = true;
    rec('같은 프롬프트를 두 탭에서 고치면 확인창 → 취소하면 다른 탭 내용 유지', p.dialogs.some(d => d.includes('다른 탭에서 이 프롬프트가 바뀌었어요')) && (await stored(p, KEY_PR)).list[0].name === '탭2가 고친 이름');
    await closeModal(p);
    // 두 탭에서 각각 프로젝트 만들기 → 덮어쓰지 않음
    const n0 = (await projects(p)).length;
    await createProject(p, { ch: 'history-shorts', custom: '탭1 주제' });
    await createProject(p2, { ch: 'history-shorts', custom: '탭2 주제' });
    const l = await projects(p);
    rec('두 탭에서 각각 프로젝트를 만들어도 덮어쓰지 않음', l.length === n0 + 2 && l.some(x => x.topicTitle === '탭1 주제') && l.some(x => x.topicTitle === '탭2 주제'));
    await p2.close();
  }

  // ===== 11. 저장 실패 =====
  {
    await goProject(p, A); await step(p, 'plan');
    const before = await raw(p, KEY_PJ);
    await p.evaluate(k => { const o = Storage.prototype.setItem; window.__o = o; Storage.prototype.setItem = function (a, v) { if (a === k) throw new Error('QuotaExceededError'); return o.call(this, a, v); }; }, KEY_PJ);
    await p.click('#pjRename'); await sleep(150);
    await p.fill('#pjNameInput', '저장 실패 이름'); await p.click('#pjNameSave'); await sleep(200);
    rec('저장 실패 → 프로젝트 데이터 그대로 + 안내', (await raw(p, KEY_PJ)) === before && (await toast(p)).includes('저장'));
    await closeModal(p);
    await p.evaluate(() => { Storage.prototype.setItem = window.__o; });
  }

  // ===== 12. 백업 · 복원 =====
  {
    await p.click('#nav-saved'); await sleep(150);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
    const fullPath = path.join(OUT, 's3-full.json'); await dl.saveAs(fullPath);
    const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    rec('전체 백업에 프로젝트·내 프롬프트 포함', data.projects && data.projects.list.length === (await projects(p)).length && data.prompts && data.prompts.list.length === 1 && data.projects.list.find(x => x.id === A).steps.final.finalText.includes('최종 대본'));
    rec('기존 내용(기록·채널·주제)도 그대로 포함', data.items.some(s => s.id === 'old1') && data.channels.list.length >= 6 && data.topics.byCh['cooking-shorts'].length === 2);
    const c2 = await newCtx(b);
    const q = await open(c2, '#saved');
    await q.setInputFiles('#importFile', fullPath); await sleep(300);
    const mt = await modalText(q);
    rec('불러오기 미리보기에 프로젝트·프롬프트 표시', /프로젝트/.test(mt) && /프롬프트/.test(mt) && await q.isChecked('#impProjects') && await q.isChecked('#impPrompts'), mt.slice(0, 160));
    await q.click('#modalOk'); await sleep(300);
    const ql = await projects(q);
    rec('복원: 프로젝트 단계별 질문·답변·최종 대본 그대로', ql.length === data.projects.list.length && ql.find(x => x.id === A).steps.plan.answers.gemini === 'A-기획 Gemini 답변' && ql.find(x => x.id === A).steps.final.finalText === '최종 대본 본문\n포멧 : 요리' && (await stored(q, KEY_PR)).list.length === 1);
    await closeModal(q);
    await q.setInputFiles('#importFile', fullPath); await sleep(300);
    rec('같은 백업을 다시 불러오면 새 내용 없음 (중복 추가 안 함)', (await modalText(q)).includes('새로 불러올 내용이 없어요') && (await projects(q)).length === ql.length);
    await closeModal(q);
    // 지금 프로젝트와 다른 내용은 덮어쓰지 않음
    const changed = JSON.parse(JSON.stringify(data));
    changed.projects.list.find(x => x.id === A).name = '백업 속 다른 이름';
    changed.projects.list.push({ id: 'pjnewone1', name: '새로 온 프로젝트', channel: 'cooking-shorts', step: 'plan', steps: {} });
    const chPath = path.join(OUT, 's3-changed.json'); fs.writeFileSync(chPath, JSON.stringify(changed));
    await q.setInputFiles('#importFile', chPath); await sleep(300);
    await q.click('#modalOk'); await sleep(300);
    const ql2 = await projects(q);
    rec('불러오기는 추가만: 지금 프로젝트를 덮어쓰지 않고 새 프로젝트만 더함', ql2.find(x => x.id === A).name === '덮밥 쇼츠 1편' && ql2.length === ql.length + 1 && ql2.some(x => x.name === '새로 온 프로젝트'));
    await closeModal(q);
    // 예전 백업(프로젝트 없음) 호환
    const oldPath = path.join(OUT, 's3-v22.json');
    fs.writeFileSync(oldPath, JSON.stringify({ app: 'ai-triple-studio', version: 2, kind: 'full', exportedAt: new Date().toISOString(), items: [{ id: 'v22item', createdAt: 1700000002000, question: '2-2 백업 질문', answers: { claude: 'a', chatgpt: '', gemini: '' } }], channels: { list: [] }, topics: { byCh: {} } }));
    const pjBefore = await raw(q, KEY_PJ), prBefore = await raw(q, KEY_PR);
    await q.setInputFiles('#importFile', oldPath); await sleep(300);
    await q.click('#modalOk'); await sleep(300);
    rec('프로젝트 없는 예전(2-2) 백업도 그대로 불러옴', (await stored(q, KEY_SAVED)).some(s => s.id === 'v22item') && (await raw(q, KEY_PJ)) === pjBefore && (await raw(q, KEY_PR)) === prBefore);
    await closeModal(q);
    // 1.0 형식 (배열)
    const v1Path = path.join(OUT, 's3-v1.json');
    fs.writeFileSync(v1Path, JSON.stringify([{ id: 'v1item', createdAt: 1600000000000, question: '1.0 질문', answers: { claude: 'x', chatgpt: '', gemini: '' } }]));
    await q.setInputFiles('#importFile', v1Path); await sleep(300);
    await q.click('#modalOk'); await sleep(300);
    rec('1.0 백업 파일도 그대로 불러옴', (await stored(q, KEY_SAVED)).some(s => s.id === 'v1item') && (await raw(q, KEY_PJ)) === pjBefore);
    await closeModal(q);
    // 프로젝트 저장 실패 → 모든 키 되돌림
    const snap = await q.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
    const fail = JSON.parse(JSON.stringify(data));
    fail.projects.list.push({ id: 'pjfailone', name: '실패 프로젝트', channel: 'cooking-shorts', step: 'plan', steps: {} });
    fail.items.push({ id: 'failitem', createdAt: 1700000003000, question: '실패 질문', answers: { claude: 'b', chatgpt: '', gemini: '' } });
    const failPath = path.join(OUT, 's3-fail.json'); fs.writeFileSync(failPath, JSON.stringify(fail));
    await q.setInputFiles('#importFile', failPath); await sleep(300);
    await q.evaluate(k => { const o = Storage.prototype.setItem; window.__o = o; Storage.prototype.setItem = function (a, v) { if (a === k) throw new Error('QuotaExceededError'); return o.call(this, a, v); }; }, KEY_PJ);
    await q.click('#modalOk'); await sleep(300);
    await q.evaluate(() => { Storage.prototype.setItem = window.__o; });
    const snap2 = await q.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
    rec('불러오기 중 프로젝트 저장 실패 → 모든 데이터 원래대로 + 실패 안내', snap === snap2 && /실패|못했/.test(await modalText(q) + await toast(q)));
    await closeModal(q);
    rec('불러오기 중 콘솔 오류 없음', q.errs.length === 0, q.errs.join(' / '));
    await c2.close();
  }

  // ===== 13. 손상된 데이터 =====
  {
    const c4 = await newCtx(b);
    const s = await open(c4);
    await s.evaluate(([a, b2]) => { localStorage.setItem(a, '{깨진 프로젝트'); localStorage.setItem(b2, '[[깨짐'); }, [KEY_PJ, KEY_PR]);
    await s.reload(); await sleep(300);
    rec('읽을 수 없는 프로젝트·프롬프트 → 원본을 따로 보관하고 안내', (await raw(s, 'ats.projects.corrupt.v1')) === '{깨진 프로젝트' && (await raw(s, 'ats.prompts.corrupt.v1')) === '[[깨짐' && /프로젝트|프롬프트/.test(await toast(s)));
    await createProject(s, { ch: 'salary-lab', custom: '복리' });
    rec('손상 후에도 프로젝트 만들기 동작 · 오류 없음', (await projects(s)).length === 1 && s.errs.length === 0, s.errs.join('/'));
    await c4.close();
  }

  // ===== 14. 고정 규칙 =====
  {
    const checks = await p.evaluate(() => {
      const X = window.ATS_CH;
      if (!X || !X.buildProjectPrompt) return null;
      const D = id => X.defaults ? X.defaults().find(c => c.id === id) : null;
      const out = {};
      ['salary-lab', 'cooking-shorts', 'audio-drama', 'senior-policy'].forEach(id => {
        const ch = D(id); if (!ch) return;
        out[id] = X.STEPS.map(s => X.buildProjectPrompt(ch, { step: s.id, topic: '예시 주제', extra: '추가 요청' }));
      });
      return out;
    });
    if (checks && checks['salary-lab']) {
      const all = Object.values(checks).flat().join('\n');
      rec('경제사전 대본·최종: 쇼츠포멧 : 3번', [2, 4].every(i => checks['salary-lab'][i].includes('쇼츠포멧 : 3번')));
      rec('요리 대본·최종: [영상 · 정항공샷 90도] · 포멧 : 요리', [2, 4].every(i => checks['cooking-shorts'][i].includes('[영상 · 정항공샷 90도]') && checks['cooking-shorts'][i].includes('포멧 : 요리')));
      rec('오디오 드라마 모든 단계: 완결본 → 승인 → 분할 원칙', checks['audio-drama'].every(q => q.includes('전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작')));
      rec('정책 모든 단계: 공식 자료 확인 · 확정/예정 구분 · 검증 완료 표시 금지', checks['senior-policy'].every(q => /공식 자료/.test(q) && /확정/.test(q) && /예정/.test(q) && /검증 완료/.test(q)));
      rec('맞춤 질문 어디에도 요청하지 않은 이미지 지시 없음', !/이미지/.test(all));
    } else rec('고정 규칙 검사용 채널 도구 접근', false, 'buildProjectPrompt 노출 이름 확인 필요');
  }

  // ===== 15. 갤럭시 화면 크기별 · 라이트/다크 =====
  {
    const sizes = [['Z Fold 접은 화면', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼친 화면', 884, 1104]];
    const pjData = await raw(p, KEY_PJ), prData = await raw(p, KEY_PR), tpData = await raw(p, KEY_TP);
    for (const [name, w, h] of sizes) {
      for (const theme of ['light', 'dark']) {
        const c7 = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: theme });
        const g = await open(c7);
        await g.evaluate(([a, av, bb, bv, c, cv]) => { localStorage.setItem(a, av); localStorage.setItem(bb, bv); localStorage.setItem(c, cv); }, [KEY_PJ, pjData, KEY_PR, prData, KEY_TP, tpData]);
        await g.evaluate(k => { const t = JSON.parse(localStorage.getItem(k)); t.list[0].name = '아주 긴 프로젝트 이름 예시: 에어프라이어로 5분 만에 만드는 바삭한 감자와 치즈 소스 총정리'; localStorage.setItem(k, JSON.stringify(t)); }, KEY_PJ);
        await g.reload(); await sleep(300);
        const issues = [];
        const check = async label => {
          const ov = await g.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (ov > 0) issues.push(label + ' 가로넘침 ' + ov + 'px');
          const bad = await g.$$eval('.tab-panel.active button, .tab-panel.active select, .modal:not(.hidden) button, .modal:not(.hidden) input[type=checkbox], .tab-panel.active input[type=checkbox]', es => es.filter(e => e.getClientRects().length && !e.closest('.hidden')).map(e => {
            const t = e.tagName === 'INPUT' ? e.closest('label') : e;
            const r = t.getBoundingClientRect();
            return [(e.textContent || e.id || e.className).trim().slice(0, 14), Math.round(r.width), Math.round(r.height), e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1];
          }).filter(([, bw, bh, cut]) => bw < 44 || bh < 44 || cut));
          if (bad.length) issues.push(label + ': ' + bad.slice(0, 4).map(x => x.join(':')).join(', '));
        };
        await check('홈');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s3-${theme}-home.png`), fullPage: true });
        await g.click('#projAll'); await sleep(200);
        await check('프로젝트 목록');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s3-${theme}-list.png`), fullPage: true });
        await g.click('#projList .proj-item >> nth=0'); await sleep(300);
        await g.evaluate(() => window.scrollTo(0, 0)); await sleep(100);
        await check('프로젝트 화면');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s3-${theme}-project.png`), fullPage: true });
        await g.click('#nav-ask'); await sleep(150);
        await check('질문 탭(프로젝트 표시)');
        await g.click('#nav-home'); await g.click('#projNewHome'); await sleep(200);
        await check('새 프로젝트 창');
        await closeModal(g);
        await g.click('#promptsHome'); await sleep(150);
        await g.click('#promptAdd'); await sleep(150);
        await check('프롬프트 편집 창');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s3-${theme}-prompt.png`) });
        await closeModal(g);
        rec(`화면 ${name} (${w}px, ${theme === 'light' ? '라이트' : '다크'}): 넘침·잘림·작은 버튼 없음`, issues.length === 0 && g.errs.length === 0, issues.concat(g.errs).join(' | ') || '이상 없음');
        await c7.close();
      }
    }
  }

  rec('콘솔 오류 없음(전체)', p.errs.length === 0, p.errs.join(' / '));
  await ctx.close();
  await b.close();
  finish(results, 'stage3');
})().catch(e => { console.error('TEST CRASH', e); finish(results, 'stage3'); process.exit(1); }); // 브라우저가 열린 채 멈추지 않게 바로 종료
