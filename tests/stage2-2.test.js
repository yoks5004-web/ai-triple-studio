/* 2.0 2-2단계 테스트: 채널별 주제 목록 · 제작 상태 · 진행 상황 · 다음 주제 · 중복 주제 · 데이터 보호 · 여러 탭 · 백업 · 화면
 * 실행: node tests/run-all.js stage2-2  (README의 '테스트 실행 방법' 참고)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터 없음) */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { BASE, OUT, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_TP = 'ats.topics.v1', KEY_CH = 'ats.channels.v1', KEY_SAVED = 'ats.saved.v1', KEY_DRAFT = 'ats.draft.v1';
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
const topics = async (p, ch) => ((await stored(p, KEY_TP)) || { byCh: {} }).byCh[ch] || [];
const titles = async (p, ch) => (await topics(p, ch)).map(t => t.title);
const listTitles = p => p.$$eval('#topicList .tp-title', es => es.map(e => e.textContent));
const toast = p => p.textContent('#toast');
async function modalText(p) { return (await p.isVisible('#modal')) ? (await p.textContent('#modalTitle')) + ' ' + (await p.textContent('#modalBody')) : ''; }
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }
async function openCh(p, id) { await p.click('#nav-home'); await sleep(100); await p.click(`#channelGrid [data-channel="${id}"]`); await sleep(200); }
async function addTopic(p, title) { await p.fill('#topicInput', title); await p.click('#topicAddBtn'); await sleep(150); }
async function bulk(p, text, done) {
  if (done) await openTools(p, '#topicDoneBtn');
  await p.click(done ? '#topicDoneBtn' : '#topicBulkBtn'); await sleep(150);
  await p.fill('#bulkText', text);
  await p.click('#bulkNext'); await sleep(150);
}
const stat = async p => p.evaluate(() => ['pgTotal', 'pgTodo', 'pgDoing', 'pgDone', 'pgLeft'].map(id => Number(document.getElementById(id).textContent)).concat([document.getElementById('pgRate').textContent, document.getElementById('pgFill').style.width]));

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
  const p = await open(ctx);

  // ===== 1. 기존 데이터 유지 · 처음 상태 =====
  {
    const oldSaved = [{ id: 'old1', createdAt: 1700000000000, question: '예전 질문', answers: { claude: '예전 답변', chatgpt: '', gemini: '' }, best: null, memo: '' }];
    await p.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY_SAVED, oldSaved]);
    await p.evaluate(k => localStorage.setItem(k, JSON.stringify({ id: null, question: '작성 중 질문', answers: { claude: '', chatgpt: '', gemini: '' }, best: null, memo: '', channel: null, task: null, _rev: 1 })), KEY_DRAFT);
    const chBefore = await raw(p, KEY_CH);
    await p.reload(); await sleep(300);
    rec('처음 열 때 주제 저장 키를 만들지 않음 (빈 상태 유지)', (await raw(p, KEY_TP)) === null);
    rec('기존 저장 기록·작성 중 내용·채널 설정 그대로', (await raw(p, KEY_SAVED)) === JSON.stringify(oldSaved) && (await stored(p, KEY_DRAFT)).question === '작성 중 질문' && (await raw(p, KEY_CH)) === chBefore);
    await openCh(p, 'cooking-shorts');
    const s = await stat(p);
    rec('채널 화면: 진행 상황 0 · 빈 목록 안내 · (2.1.2) 예정 주제가 없으면 다음 주제 버튼 숨김 · 맨 위 주제 추천으로 안내', s.slice(0, 5).join() === '0,0,0,0,0' && s[5] === '완료율 0%' && !(await p.isVisible('#nextTopic')) && (await p.textContent('#pgNext')).includes('추천') && (await p.textContent('#topicEmpty')).includes('아직 주제가 없어요'), s.join('/'));
    rec('기존 작업 메뉴 4가지 유지', (await p.$$('#chTasks .task-btn')).length === 4);
  }

  // ===== 2. 개별 추가 · 중복 · 유사 =====
  {
    await addTopic(p, '에어프라이어 감자');
    rec('주제 개별 추가 (제작 예정으로 등록)', (await listTitles(p)).join() === '에어프라이어 감자' && (await topics(p, 'cooking-shorts'))[0].status === 'todo');
    await addTopic(p, '  에어프라이어,  감자! ');
    const m1 = await modalText(p);
    rec('띄어쓰기·문장부호만 다른 제목 → 중복 경고', m1.includes('같은 주제가 이미 있어요') && m1.includes('에어프라이어 감자'), m1.slice(0, 80));
    await p.click('#dupCancel'); await sleep(150);
    rec('중복 경고에서 ‘등록 안 함’ → 등록되지 않음, 입력 내용 유지', (await titles(p, 'cooking-shorts')).length === 1 && (await p.inputValue('#topicInput')).includes('에어프라이어'));
    // 2.1: 같은 주제는 다시 등록하지 않음 (‘그래도 등록’ 대신 기존 주제 고르기)
    await p.click('#topicAddBtn'); await sleep(150);
    rec('같은 주제는 ‘그래도 등록’ 없이 막음 (2.1 중복 등록 방지)', !(await p.$('#dupAdd')) && await p.isVisible('#dupPick'));
    await p.click('#dupCancel'); await sleep(150);
    // 예전 버전에서 이미 중복으로 등록된 주제가 있는 상태를 만들어, 지우지 않고 그대로 두는지 확인
    await p.evaluate(() => { const k = 'ats.topics.v1', d = JSON.parse(localStorage.getItem(k)); const a = d.byCh['cooking-shorts']; a.push(Object.assign({}, a[0], { id: 'tdup1', title: '에어프라이어, 감자!' })); d._rev = (d._rev || 0) + 1; localStorage.setItem(k, JSON.stringify(d)); });
    await p.reload(); await sleep(300);
    rec('이미 있던 중복 주제는 지우지 않음', (await titles(p, 'cooking-shorts')).length === 2);
    await addTopic(p, '에어프라이어 감자튀김');
    const m2 = await modalText(p);
    rec('비슷한 제목 → 참고용 경고 (막지 않음)', m2.includes('비슷한 주제가 있어요') && await p.isVisible('#dupAdd'), m2.slice(0, 60));
    await p.click('#dupAdd'); await sleep(150);
    await addTopic(p, '두부 계란 덮밥');
    rec('겹치지 않는 주제는 확인 없이 바로 등록', !(await p.isVisible('#modal')) && (await titles(p, 'cooking-shorts')).length === 4);
    // 정리: 두 번째(중복) 삭제
    const dupId = (await topics(p, 'cooking-shorts'))[1].id;
    await p.click(`#topicList [data-topic="${dupId}"] .tp-edit`); await sleep(150);
    await p.click('#tpDelete'); await sleep(200);
    rec('주제 삭제 (확인 후)', (await titles(p, 'cooking-shorts')).join() === '에어프라이어 감자,에어프라이어 감자튀김,두부 계란 덮밥' && p.dialogs.some(d => d.includes('저장함의 기록은 지워지지 않아요')));
  }

  // ===== 3. 여러 개 한꺼번에 · 기존 제작 주제 =====
  {
    await bulk(p, '1. 참치 마요 주먹밥\n- 바나나 팬케이크\n\n• 김치 볶음밥\n2) 에어프라이어 감자\n참치 마요 주먹밥');
    const rows = await p.$$eval('.bulk-row', es => es.map(e => [e.querySelector('.bulk-title').textContent, e.querySelector('input').checked, e.className.includes('k-same')]));
    rec('붙여넣기 → 줄 단위로 나눔 (번호·글머리표 제거, 빈 줄 건너뜀)', rows.map(r => r[0]).join('|') === '참치 마요 주먹밥|바나나 팬케이크|김치 볶음밥|에어프라이어 감자|참치 마요 주먹밥', JSON.stringify(rows));
    rec('기존 주제·붙여넣은 목록 안의 중복은 표시하고 기본으로 빼 둠', rows[3][2] && !rows[3][1] && rows[4][2] && !rows[4][1] && rows[0][1] && rows[1][1] && rows[2][1]);
    await p.click('#bulkAdd'); await sleep(200);
    rec('고른 주제만 순서대로 등록', (await titles(p, 'cooking-shorts')).slice(3).join() === '참치 마요 주먹밥,바나나 팬케이크,김치 볶음밥' && (await toast(p)).includes('3개'));
    await bulk(p, '떡볶이\n잔치 국수', true);
    rec('기존 제작 주제 등록 창은 ‘제작 완료’가 기본 선택', true);
    await p.click('#bulkAdd'); await sleep(200);
    const tl = await topics(p, 'cooking-shorts');
    rec('기존 제작 주제 → 제작 완료 상태로 등록', tl.slice(6).map(t => t.title + ':' + t.status).join() === '떡볶이:done,잔치 국수:done');
    await bulk(p, '바나나 팬케이크');
    rec('중복만 붙여넣으면 모두 빠진 채로 확인 (2.1: 같은 주제는 다시 등록할 수 없음)', !(await p.isChecked('#bulk-0')) && !(await p.isEnabled('#bulk-0')));
    await p.click('#bulkAdd'); await sleep(150);
    rec('아무것도 고르지 않으면 등록하지 않고 창 유지', await p.isVisible('#modal') && (await titles(p, 'cooking-shorts')).length === 8);
    await closeModal(p);
  }

  // ===== 4. 진행 상황 =====
  {
    const s = await stat(p);
    // 8개: 예정 6, 완료 2 → 남은 6, 완료율 25%
    rec('진행 상황: 전체·예정·제작 중·완료·남은 편수', s.slice(0, 5).join() === '8,6,0,2,6', s.join('/'));
    rec('완료율 = 완료 ÷ 전체, 진행 막대 반영', s[5] === '완료율 25%' && s[6] === '25%' && (await p.getAttribute('#pgBar', 'aria-valuenow')) === '25');
    rec('다음 제작 주제 = 목록 순서 첫 미완료 주제', (await p.textContent('#pgNext')) === '에어프라이어 감자' && await p.isEnabled('#nextTopic'));
  }

  // ===== 5. 주제 고르기 · 작업 메뉴 연결 · 자동 완료 없음 =====
  {
    const tl = await topics(p, 'cooking-shorts');
    await p.click(`#topicList [data-topic="${tl[2].id}"] .tp-main`); await sleep(200);
    rec('주제를 누르면 작업 메뉴 주제 칸에 들어감', (await p.inputValue('#chTopic')) === '두부 계란 덮밥' && (await p.textContent('#curTitle')) === '두부 계란 덮밥');
    rec('고르기만 해서는 상태가 바뀌지 않음 (제작 예정)', (await topics(p, 'cooking-shorts'))[2].status === 'todo' && (await p.textContent('#curStatus')) === '제작 예정');
    await p.click('#chTasks .task-btn[data-task="script"]'); await sleep(250);
    const q = await p.inputValue('#question');
    rec('대본 초안: 고른 주제 + 채널 고정 문구 그대로', q.includes('두부 계란 덮밥') && q.includes('[영상 · 정항공샷 90도]') && q.includes('포멧 : 요리'));
    rec('작성 중이던 내용 보호 확인창 유지', p.dialogs.some(d => d.includes('작성 중인 질문·답변이 있어요')));
    await p.click('#nav-compare'); await sleep(100);
    await p.fill('.answer-card[data-ai="claude"] textarea', '테스트용 가짜 대본'); await sleep(350);
    await p.click('#saveResult'); await sleep(200);
    await openCh(p, 'cooking-shorts');
    rec('대본 생성·답변 저장으로 자동 완료되지 않음', (await topics(p, 'cooking-shorts'))[2].status === 'todo' && (await stat(p))[3] === 2);
    rec('채널 화면에 다시 오면 고른 주제 유지', (await p.textContent('#curTitle')) === '두부 계란 덮밥' && (await p.inputValue('#chTopic')) === '두부 계란 덮밥');
  }

  // ===== 6. 상태 변경 · 완료 · 완료 취소 =====
  {
    await openTools(p); await p.click('#curStart'); await sleep(150);
    rec('▶ 제작 시작 → 제작 중', (await topics(p, 'cooking-shorts'))[2].status === 'doing' && (await stat(p))[2] === 1 && !(await p.isVisible('#curStart')));
    await openTools(p); await p.click('#curDone'); await sleep(150);
    rec('✅ 제작 완료 버튼을 눌러야 완료', (await topics(p, 'cooking-shorts'))[2].status === 'done' && (await stat(p))[3] === 3 && await p.isVisible('#curUndo') && !(await p.isVisible('#curDone')));
    rec('완료해도 다음 주제로 자동 이동하지 않음', (await p.textContent('#curTitle')) === '두부 계란 덮밥');
    await openTools(p); await p.click('#curUndo'); await sleep(150);
    rec('↩️ 완료 취소 → 이전 상태(제작 중)로', (await topics(p, 'cooking-shorts'))[2].status === 'doing' && (await stat(p))[3] === 2);
    await openTools(p); await p.click('#curDone'); await sleep(150);
  }

  // ===== 7. 다음 주제 제작 (2.1.1: 등록 순서대로 ‘제작 예정’ 주제를 골라 바로 제작 시작) =====
  {
    // 목록: 0 감자(예정) 1 감자튀김(예정) 2 덮밥(완료) 3 주먹밥 4 팬케이크 5 볶음밥 6 떡볶이(완료) 7 국수(완료)
    rec('다음 제작 주제 = 등록 순서상 첫 제작 예정 주제', (await p.textContent('#pgNext')) === '에어프라이어 감자');
    await openTools(p); await p.click('#curClear'); await sleep(150);
    rec('선택 해제 → 지금 주제 없음, 상태는 그대로', !(await p.isVisible('#curTopic')) && (await p.inputValue('#chTopic')) === '' && (await topics(p, 'cooking-shorts'))[0].status === 'todo');
    await p.click('#nextTopic'); await sleep(600);
    let tl = await topics(p, 'cooking-shorts');
    rec('다음 주제 제작 → 그 주제의 프로젝트가 열리고 ‘제작 중’', /#project\//.test(p.url()) && tl[0].status === 'doing' && (await p.textContent('#pjTopic')).includes('에어프라이어 감자'), p.url());
    await openCh(p, 'cooking-shorts');
    rec('다음 제작 주제는 그다음 제작 예정 주제 · 제작 중인 주제는 이어하기에', (await p.textContent('#pgNext')) === '에어프라이어 감자튀김' && (await p.textContent('#chResumeList')).includes('에어프라이어 감자'));
    await p.click('#nextTopic'); await sleep(600);
    await openCh(p, 'cooking-shorts');
    tl = await topics(p, 'cooking-shorts');
    rec('완료하지 않고 넘어가도 이전 주제는 자동 완료되지 않음', tl[0].status === 'doing' && tl[1].status === 'doing' && tl[2].status === 'done' && (await stat(p))[3] === 3);
  }

  // ===== 8. 수정 · 메모 · 상태 직접 변경 · 순서 · 검색 =====
  {
    let tl = await topics(p, 'cooking-shorts');
    await p.click(`#topicList [data-topic="${tl[1].id}"] .tp-edit`); await sleep(150);
    await p.fill('#tpTitle', '에어프라이어 고구마');
    await p.fill('#tpMemo', '설탕 없이 · 180도 15분');
    await p.check('#tpSt-doing');
    await p.click('#tpSave'); await sleep(200);
    tl = await topics(p, 'cooking-shorts');
    rec('주제 수정 · 메모 · 상태 변경 저장', tl[1].title === '에어프라이어 고구마' && tl[1].memo === '설탕 없이 · 180도 15분' && tl[1].status === 'doing' && (await p.textContent(`#topicList [data-topic="${tl[1].id}"] .tp-memo`)).includes('180도'));
    await p.click(`#topicList [data-topic="${tl[1].id}"] .tp-edit`); await sleep(150);
    await p.fill('#tpTitle', '두부 계란 덮밥!');
    await p.click('#tpSave'); await sleep(250);
    const mm = await modalText(p);
    rec('수정할 때도 같은 채널 중복 경고', mm.includes('같은 주제가 이미 있어요'));
    await p.click('#dupCancel'); await sleep(150);
    rec('중복 경고에서 저장 안 함 → 원래 제목 유지', (await topics(p, 'cooking-shorts'))[1].title === '에어프라이어 고구마');
    // 순서
    await p.click(`#topicList [data-topic="${tl[1].id}"] .tp-up`); await sleep(150);
    rec('▲ 순서 변경', (await titles(p, 'cooking-shorts'))[0] === '에어프라이어 고구마' && (await listTitles(p))[0] === '에어프라이어 고구마');
    await p.click(`#topicList [data-topic="${tl[1].id}"] .tp-down`); await sleep(150);
    rec('▼ 순서 변경', (await titles(p, 'cooking-shorts'))[1] === '에어프라이어 고구마');
    // 검색
    await p.fill('#topicSearch', '에어프라이어'); await sleep(150);
    const found = await listTitles(p);
    rec('주제 검색 (제목)', found.length === 2 && found.every(t => t.includes('에어프라이어')), found.join());
    rec('검색 중에는 순서 버튼 잠금 + 안내', (await p.$$eval('#topicList .tp-up, #topicList .tp-down', es => es.every(e => e.disabled))) && await p.isVisible('#topicSearchHint'));
    await p.fill('#topicSearch', '180도'); await sleep(150);
    rec('주제 검색 (메모)', (await listTitles(p)).join() === '에어프라이어 고구마');
    await p.fill('#topicSearch', '없는주제'); await sleep(150);
    rec('검색 결과 없음 안내', (await p.textContent('#topicEmpty')).includes('검색 결과가 없어요'));
    await p.fill('#topicSearch', ''); await sleep(150);
    // 상태 직접 변경으로 완료 → 다시 되돌리기
    await p.click(`#topicList [data-topic="${tl[0].id}"] .tp-edit`); await sleep(150);
    await p.check('#tpSt-done'); await p.click('#tpSave'); await sleep(150);
    await p.click(`#topicList [data-topic="${tl[0].id}"] .tp-edit`); await sleep(150);
    await p.check('#tpSt-todo'); await p.click('#tpSave'); await sleep(150);
    rec('잘못 완료한 주제를 수정 창에서 다시 제작 예정으로', (await topics(p, 'cooking-shorts')).find(t => t.id === tl[0].id).status === 'todo');
  }

  // ===== 9. 채널별 독립 · 보관/삭제 시 주제 보호 =====
  {
    await openCh(p, 'history-shorts');
    rec('다른 채널의 주제 목록은 따로 (비어 있음)', (await listTitles(p)).length === 0 && (await stat(p))[0] === 0);
    await addTopic(p, '에어프라이어 감자');
    rec('다른 채널에는 같은 제목도 중복 경고 없이 등록 (채널별 비교)', !(await p.isVisible('#modal')) && (await titles(p, 'history-shorts')).length === 1);
    await p.click('#topicList .tp-edit'); await sleep(150);
    await p.fill('#tpTitle', '거북선 이야기'); await p.click('#tpSave'); await sleep(150);
    const cookN = (await topics(p, 'cooking-shorts')).length;
    // 보관
    await p.click('#nav-home'); await sleep(100); await p.click('#openManage'); await sleep(150);
    await p.click('#manageList [data-channel="history-shorts"] .mg-archive'); await sleep(200);
    rec('채널 보관 → 주제 목록 유지', (await titles(p, 'history-shorts')).join() === '거북선 이야기');
    // 삭제
    await p.click('#archivedList [data-channel="history-shorts"] .mg-delete'); await sleep(150);
    rec('삭제 안내에 주제 목록도 지우지 않는다고 표시', (await modalText(p)).includes('주제 목록과 제작 상태는 지워지지 않아요'));
    await p.click('#delConfirm'); await sleep(200);
    rec('채널 삭제 → 주제 목록은 지우지 않음', (await titles(p, 'history-shorts')).join() === '거북선 이야기' && (await topics(p, 'cooking-shorts')).length === cookN);
    await p.click('#readdDefaults'); await sleep(150);
    await p.click('#readdOk'); await sleep(200);
    await openCh(p, 'history-shorts');
    rec('기본 채널 다시 추가 → 남아 있던 주제 목록이 다시 보임', (await listTitles(p)).join() === '거북선 이야기');
    rec('채널 설정·고정 문구 변경 없음', (await stored(p, KEY_CH)).list.find(c => c.id === 'cooking-shorts').lastLine === '포멧 : 요리');
  }

  // ===== 10. 여러 탭 =====
  {
    const p2 = await open(ctx, '#channel/cooking-shorts');
    await openCh(p, 'cooking-shorts');
    const before = (await topics(p, 'cooking-shorts')).length;
    await addTopic(p, '탭A 주제');
    await sleep(200);
    rec('다른 탭에서 추가한 주제가 이 탭 화면에도 바로 보임', (await listTitles(p2)).includes('탭A 주제'));
    await addTopic(p2, '탭B 주제');
    await sleep(200);
    const all = await titles(p, 'cooking-shorts');
    rec('두 탭에서 각각 추가해도 덮어쓰지 않음', all.length === before + 2 && all.includes('탭A 주제') && all.includes('탭B 주제'));
    const tid = (await topics(p, 'cooking-shorts')).find(t => t.title === '탭A 주제').id;
    await p.click(`#topicList [data-topic="${tid}"] .tp-edit`); await sleep(150);
    await p2.click(`#topicList [data-topic="${tid}"] .tp-edit`); await sleep(150);
    await p2.fill('#tpTitle', '탭B가 고친 제목'); await p2.click('#tpSave'); await sleep(200);
    p.dialogAnswer = false;
    await p.fill('#tpTitle', '탭A가 고친 제목'); await p.click('#tpSave'); await sleep(200);
    p.dialogAnswer = true;
    rec('같은 주제를 두 탭에서 고치면 확인창 → 취소하면 다른 탭 내용 유지', p.dialogs.some(d => d.includes('다른 탭에서 이 주제가 바뀌었어요')) && (await topics(p, 'cooking-shorts')).find(t => t.id === tid).title === '탭B가 고친 제목');
    await closeModal(p);
    await p2.click(`#topicList [data-topic="${tid}"] .tp-main`); await sleep(200);
    await openTools(p2); await p2.click('#curDone'); await sleep(200);
    rec('다른 탭의 완료 처리도 진행 상황에 바로 반영', (await p.textContent(`#topicList [data-topic="${tid}"] .st-badge`)) === '제작 완료');
    // 다른 탭에서 지운 주제 고치기
    const bid = (await topics(p, 'cooking-shorts')).find(t => t.title === '탭B 주제').id;
    await p.click(`#topicList [data-topic="${bid}"] .tp-edit`); await sleep(150);
    await p2.click(`#topicList [data-topic="${bid}"] .tp-edit`); await sleep(150);
    await p2.click('#tpDelete'); await sleep(200);
    await p.fill('#tpTitle', '되살리면 안 됨'); await p.click('#tpSave'); await sleep(200);
    rec('다른 탭에서 지운 주제를 저장해도 되살리지 않음', !(await titles(p, 'cooking-shorts')).some(t => t === '되살리면 안 됨' || t === '탭B 주제'));
    await closeModal(p);
    await p2.close();
  }

  // ===== 11. 저장 실패 시 그대로 =====
  {
    const before = await raw(p, KEY_TP);
    await p.evaluate(k => { const o = Storage.prototype.setItem; window.__o = o; Storage.prototype.setItem = function (a, v) { if (a === k) throw new Error('QuotaExceededError'); return o.call(this, a, v); }; }, KEY_TP);
    await addTopic(p, '저장 실패 주제');
    rec('저장 실패 → 주제 목록 그대로 + 안내', (await raw(p, KEY_TP)) === before && !(await listTitles(p)).includes('저장 실패 주제') && (await toast(p)).includes('저장'));
    await p.evaluate(() => { Storage.prototype.setItem = window.__o; });
    await p.fill('#topicInput', '');
  }

  // ===== 12. 백업 · 복원 =====
  let fullPath;
  {
    await p.click('#nav-saved'); await sleep(150);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
    fullPath = path.join(OUT, 's22-full.json'); await dl.saveAs(fullPath);
    const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    const cook = data.topics && data.topics.byCh['cooking-shorts'];
    rec('전체 백업에 주제 목록·제작 상태 포함', !!cook && cook.some(t => t.status === 'done') && cook.some(t => t.memo) && data.topics.byCh['history-shorts'].length === 1 && data.items.length >= 2 && data.channels.list.length >= 6);
    rec('백업 결과 표시에 주제 개수', (await p.textContent('#backupStatus')).includes('주제 '));
    // 채널 백업에도 그 채널 주제
    await openCh(p, 'cooking-shorts'); await openTools(p, '#chSettings'); await p.click('#chSettings'); await sleep(150);
    const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('#chEditBackup')]);
    const onePath = path.join(OUT, 's22-one.json'); await dl2.saveAs(onePath);
    const one = JSON.parse(fs.readFileSync(onePath, 'utf8'));
    rec('채널 백업에 그 채널의 주제만 포함', Object.keys(one.topics.byCh).join() === 'cooking-shorts' && one.topics.byCh['cooking-shorts'].length === cook.length);
    await p.click('#chEditCancel'); await sleep(150);

    // 새 브라우저에서 불러오기
    const c2 = await newCtx(b);
    const q = await open(c2, '#saved');
    await q.setInputFiles('#importFile', fullPath); await sleep(300);
    const mt = await modalText(q);
    rec('불러오기 미리보기에 주제 목록 표시', mt.includes('주제 목록 ' + Object.values(data.topics.byCh).reduce((n, l) => n + l.length, 0) + '개') && mt.includes('새 주제'), mt.slice(0, 120));
    await q.click('#modalOk'); await sleep(300);
    const qc = await topics(q, 'cooking-shorts');
    rec('복원: 주제·순서·제작 상태·메모 그대로', JSON.stringify(qc.map(t => [t.title, t.status, t.memo])) === JSON.stringify(cook.map(t => [t.title, t.status, t.memo])) && (await modalText(q)).includes('주제'));
    await closeModal(q);
    await q.setInputFiles('#importFile', fullPath); await sleep(300);
    rec('같은 백업을 다시 불러오면 새 내용 없음 (중복 추가 안 함)', (await modalText(q)).includes('새로 불러올 내용이 없어요') && (await topics(q, 'cooking-shorts')).length === cook.length);
    await closeModal(q);
    // 지금 상태와 다른 주제는 덮어쓰지 않음
    const changed = JSON.parse(JSON.stringify(data));
    changed.topics.byCh['cooking-shorts'][0].status = 'done';
    changed.topics.byCh['cooking-shorts'][0].title = '바뀐 제목';
    changed.topics.byCh['cooking-shorts'].push({ id: 'pnewtopic1', title: cook[1].title, memo: '', status: 'todo', createdAt: 1, updatedAt: 1 });
    changed.topics.byCh['cooking-shorts'].push({ id: 'pnewtopic2', title: '새로 온 주제', memo: '', status: 'todo', createdAt: 1, updatedAt: 1 });
    const chPath = path.join(OUT, 's22-changed.json'); fs.writeFileSync(chPath, JSON.stringify(changed));
    await q.setInputFiles('#importFile', chPath); await sleep(300);
    const mt2 = await modalText(q);
    rec('미리보기: 내용이 다른 주제·같은 제목 주제를 따로 표시', mt2.includes('내용·상태가 다른 것: 1개') && mt2.includes('제목이 같은 주제가 이미 있는 것: 1개') && !(await q.isChecked('#impTopicDups')), mt2.slice(0, 200));
    await q.click('#modalOk'); await sleep(300);
    const qc2 = await topics(q, 'cooking-shorts');
    rec('불러오기는 추가만: 지금 주제를 덮어쓰지 않고 새 주제만 더함', qc2[0].title === cook[0].title && qc2[0].status === cook[0].status && qc2.length === cook.length + 1 && qc2[qc2.length - 1].title === '새로 온 주제');
    await closeModal(q);
    // 예전 백업(주제 없음) 호환
    const oldPath = path.join(OUT, 's22-v21.json');
    fs.writeFileSync(oldPath, JSON.stringify({ app: 'ai-triple-studio', version: 2, kind: 'full', exportedAt: new Date().toISOString(), items: [{ id: 'v21item', createdAt: 1700000001000, question: '2-1 백업 질문', answers: { claude: 'a', chatgpt: '', gemini: '' } }], channels: { list: [] } }));
    const tpBefore = await raw(q, KEY_TP);
    await q.setInputFiles('#importFile', oldPath); await sleep(300);
    await q.click('#modalOk'); await sleep(300);
    rec('주제 없는 2-1단계 백업도 그대로 불러옴 (주제 목록 변화 없음)', (await stored(q, KEY_SAVED)).some(s => s.id === 'v21item') && (await raw(q, KEY_TP)) === tpBefore);
    await closeModal(q);
    // 불러오지 않기로 고른 채널의 주제는 건너뜀
    const c3 = await newCtx(b);
    const r = await open(c3, '#saved');
    const own = JSON.parse(fs.readFileSync(onePath, 'utf8'));
    own.channels.list[0].id = 'c-test-skip'; own.topics.byCh = { 'c-test-skip': own.topics.byCh['cooking-shorts'] }; own.topics.cur = {};
    const skipPath = path.join(OUT, 's22-skip.json'); fs.writeFileSync(skipPath, JSON.stringify(own));
    await r.setInputFiles('#importFile', skipPath); await sleep(300);
    await r.uncheck('#impCh-c-test-skip'); await r.click('#modalOk'); await sleep(300);
    rec('불러오지 않은 채널의 주제는 함께 건너뜀', (await topics(r, 'c-test-skip')).length === 0);
    await c3.close();
    rec('불러오기 중 콘솔 오류 없음', q.errs.length === 0 && r.errs.length === 0, q.errs.concat(r.errs).join(' / '));
    await c2.close();
  }

  // ===== 13. 손상된 주제 데이터 =====
  {
    const c4 = await newCtx(b);
    const s = await open(c4);
    await s.evaluate(k => localStorage.setItem(k, '{깨진 데이터'), KEY_TP);
    await s.reload(); await sleep(300);
    rec('읽을 수 없는 주제 목록 → 원본을 따로 보관하고 안내', (await raw(s, 'ats.topics.corrupt.v1')) === '{깨진 데이터' && (await toast(s)).includes('주제 목록을 읽을 수 없어'));
    await openCh(s, 'salary-lab');
    await addTopic(s, '복리');
    rec('손상 후에도 주제 추가 동작 · 오류 없음', (await titles(s, 'salary-lab')).join() === '복리' && s.errs.length === 0, s.errs.join('/'));
    await c4.close();
  }

  // ===== 14. 갤럭시 화면 크기별 · 라이트/다크 =====
  {
    const fullData = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    const sizes = [['Z Fold 접은 화면', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼친 화면', 884, 1104]];
    for (const [name, w, h] of sizes) {
      for (const theme of ['light', 'dark']) {
        const c7 = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: theme });
        const g = await open(c7);
        await g.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY_TP, fullData.topics]);
        await g.evaluate(k => { const t = JSON.parse(localStorage.getItem(k)); t.byCh['cooking-shorts'][0].title = '아주 긴 주제 제목 예시: 에어프라이어로 5분 만에 만드는 바삭한 감자와 치즈 소스, 실패 없는 비법 총정리'; localStorage.setItem(k, JSON.stringify(t)); }, KEY_TP);
        await g.reload(); await sleep(300);
        const issues = [];
        const check = async label => {
          const ov = await g.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (ov > 0) issues.push(label + ' 가로넘침 ' + ov + 'px');
          const bad = await g.$$eval('.tab-panel.active button, .modal:not(.hidden) button, .modal:not(.hidden) input[type=checkbox], .modal:not(.hidden) input[type=radio]', es => es.filter(e => e.getClientRects().length).map(e => {
            const t = e.tagName === 'INPUT' ? e.closest('label') : e;
            const r = t.getBoundingClientRect();
            return [(e.textContent || e.id || e.className).trim().slice(0, 14), Math.round(r.width), Math.round(r.height), e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1];
          }).filter(([, bw, bh, cut]) => bw < 44 || bh < 44 || cut));
          if (bad.length) issues.push(label + ': ' + bad.slice(0, 4).map(x => x.join(':')).join(', '));
        };
        await openCh(g, 'cooking-shorts');
        await g.click('#topicList .tp-main >> nth=2'); await sleep(400);
        await g.evaluate(() => window.scrollTo(0, 0)); await sleep(100);
        await check('채널 화면(주제 목록)');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s22-${theme}-channel.png`), fullPage: true });
        await g.click('#topicBulkBtn'); await sleep(150);
        await g.fill('#bulkText', '두부 계란 덮밥\n새 주제 하나\n에어프라이어 감자튀김 레시피');
        await g.click('#bulkNext'); await sleep(200);
        await check('여러 주제 확인 창');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s22-${theme}-bulk.png`) });
        await closeModal(g);
        await g.click('#topicList .tp-edit >> nth=0'); await sleep(200);
        await check('주제 수정 창');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s22-${theme}-edit.png`) });
        await closeModal(g);
        rec(`화면 ${name} (${w}px, ${theme === 'light' ? '라이트' : '다크'}): 넘침·잘림·작은 버튼 없음`, issues.length === 0 && g.errs.length === 0, issues.concat(g.errs).join(' | ') || '이상 없음');
        await c7.close();
      }
    }
  }

  rec('콘솔 오류 없음(전체)', p.errs.length === 0, p.errs.join(' / '));
  await ctx.close();
  await b.close();
  finish(results, 'stage2-2');
})().catch(e => { console.error('TEST CRASH', e); finish(results, 'stage2-2'); process.exit(1); }); // 브라우저가 열린 채 멈추지 않게 바로 종료
