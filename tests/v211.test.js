/* 2.1.1 안정화 테스트: 기존 기록 보존(최초 139건 + 이후 기록) · 채널별 기존 주제 자동 불러오기 · 주제 10개 추천·중복 방지·선택 등록
 *                     · 제작 완료 상태 자동 반영·완료율 · 홈·채널 배치 · 완료 작업 이어하기 제외 · 다음 주제 제작
 *                     · 기본 포멧 8가지·AI 분석 붙여넣기 · 낭독 시간(내레이션·대사만) · 전체 보기·복사 · 마지막 단계 버튼 없음
 *                     · 자동 저장·화면 복구 · 여러 탭 · 기존 백업 복원 · 서비스 워커 업데이트 · 화면 344·360·412·884px 라이트·다크
 * 실행: node tests/run-all.js v211  (README의 '테스트 실행 방법' 참고)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터·실제 영상 제목 없음) */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { BASE, OUT, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_PJ = 'ats.projects.v1', KEY_TP = 'ats.topics.v1', KEY_CH = 'ats.channels.v1', KEY_SAVED = 'ats.saved.v1', KEY_DRAFT = 'ats.draft.v1', KEY_RECO = 'ats.reco.v1', KEY_SV = 'ats.scripts.v1', KEY_RV = 'ats.review.v1';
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
const raw = (p, k) => p.evaluate(key => localStorage.getItem(key), k);
const projects = async p => ((await stored(p, KEY_PJ)) || { list: [] }).list;
const proj = async (p, id) => (await projects(p)).find(x => x.id === id);
const topics = async (p, ch) => ((await stored(p, KEY_TP)) || { byCh: {} }).byCh[ch] || [];
const clip = p => p.evaluate(() => navigator.clipboard.readText());
const curPid = p => p.evaluate(() => (location.hash.match(/#project\/(\w+)/) || [])[1] || '');
// 2.1.3: 주제를 골라 제작을 시작하면 추천 화면은 비고 ‘이전 추천 기록’에 보관됨 → 남은 주제를 다시 고를 때는 기록을 불러옴
async function restoreReco(g) {
  if (await g.isVisible('#recoOpen')) { await g.click('#recoOpen'); await sleep(200); }
  await g.$eval('#recoHist', e => { e.open = true; }); await sleep(100);
  await g.click('#recoHistList [data-reco-hist]'); await sleep(400);
}
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }
async function setVal(p, sel, v) { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v); await sleep(120); }
async function toFinal(p) { await p.click('#flowStages [data-stage="final"]'); await sleep(500); }
async function addTopicStart(p, ch, title) {
  await p.goto(BASE + '#channel/' + ch); await sleep(300);
  await p.fill('#topicInput', title);
  await p.click('#topicAddStart'); await sleep(400);
  if (await p.isVisible('#dupUseOld')) { await p.click('#dupUseOld'); await sleep(600); }
  else if (await p.isVisible('#dupAddGo')) { await p.click('#dupAddGo'); await sleep(600); }
  else await sleep(200);
}
async function saveFinal(p, text) { await setVal(p, '#pjFinal', text); await sleep(700); }

// ---- 가짜 기존 기록: 최초 등록 139건 (시니어 두 채널에 같은 62편) + 이후 추가 기록 ----
const SENIOR = Array.from({ length: 62 }, (_, i) => '시니어 예시 주제 ' + String(i + 1).padStart(2, '0'));
const COOK = ['예시 김치볶음밥', '예시 계란말이', '예시 두부조림', '예시 어묵볶음', '예시 감자채볶음', '예시 콩나물국', '예시 멸치볶음', '예시 잔치국수'];
const ORIGIN = ['예시 유래 지우개', '예시 유래 클립', '예시 유래 연필', '예시 유래 우산', '예시 유래 단추'];
const DRAMA = ['예시 드라마 첫째 이야기', '예시 드라마 둘째 이야기'];
const LATER = { 'origin-x': ['크리넥스'], 'cooking-shorts': ['참치 계란 덮밥'], 'salary-lab': ['예시 경제사전 복리'], 'history-shorts': ['예시 역사 쇼츠 한글 창제'] };
function seedTopics(now) {
  let n = 0;
  const mk = (title, status) => ({ id: 't' + (n++).toString(36) + 'x', title, memo: '', status, prev: '', createdAt: now - 100000 + n, updatedAt: now - 100000 + n, doneAt: status === 'done' ? now - 50000 : 0 });
  const byCh = {
    'senior-policy': SENIOR.map(t => mk(t, 'done')),
    'senior-tips': SENIOR.map(t => mk(t, 'done')),
    'cooking-shorts': COOK.map(t => mk(t, 'done')),
    'origin-x': ORIGIN.map(t => mk(t, 'done')),
    'audio-drama': DRAMA.map(t => mk(t, 'done'))
  };
  Object.keys(LATER).forEach(ch => { (byCh[ch] = byCh[ch] || []).push(...LATER[ch].map(t => mk(t, 'todo'))); });
  return { v: 1, _rev: 3, byCh, cur: {} };
}

(async () => {
  const b = await chromium.launch();
  try {
    // ===== 1. 기존 기록 보존 (최초 139건 + 이후 기록) · 채널별 기존 주제 자동 불러오기 =====
    const ctx = await newCtx(b); const p = await open(ctx);
    const now = Date.now();
    await p.evaluate(({ tp, now }) => {
      const ch = JSON.parse(localStorage.getItem('ats.channels.v1'));
      const h = ch.list.find(c => c.id === 'history-shorts');
      const o = JSON.parse(JSON.stringify(h)); o.id = 'origin-x'; o.name = '뜻밖에유래'; o.builtin = ''; o.emoji = '🔎'; o.createdAt = now; o.updatedAt = now;
      ch.list.push(o); ch._rev++;
      localStorage.setItem('ats.channels.v1', JSON.stringify(ch));
      localStorage.setItem('ats.topics.v1', JSON.stringify(tp));
      localStorage.setItem('ats.saved.v1', JSON.stringify([{ id: 'old1', question: '예전 빠른 질문', answers: { claude: '예전 답변' }, createdAt: now - 9e6, updatedAt: now - 9e6 }]));
    }, { tp: seedTopics(now), now });
    const tpBefore = await raw(p, KEY_TP), chBefore = await raw(p, KEY_CH), svBefore = await raw(p, KEY_SAVED);
    await p.reload(); await sleep(400);
    const all = (await stored(p, KEY_TP)).byCh;
    const first = ['senior-policy', 'senior-tips', 'cooking-shorts', 'origin-x', 'audio-drama'].reduce((n, c) => n + all[c].filter(t => t.status === 'done').length, 0);
    rec('최초 등록 139건 그대로 (정책 62 · 꿀팁 62 · 요리 8 · 유래 5 · 드라마 2)', first === 139 && all['senior-policy'].length === 62 && all['origin-x'].length === 6, String(first));
    rec('이후 추가 기록(크리넥스·참치 계란 덮밥·경제사전·역사 쇼츠)도 그대로', ['크리넥스', '참치 계란 덮밥', '예시 경제사전 복리', '예시 역사 쇼츠 한글 창제'].every(t => Object.values(all).some(l => l.some(x => x.title === t))));
    rec('앱을 열어도 주제·채널·저장 기록을 바꾸거나 새로 만들지 않음 (글자 하나까지 같음)', (await raw(p, KEY_TP)) === tpBefore && (await raw(p, KEY_CH)) === chBefore && (await raw(p, KEY_SAVED)) === svBefore);
    rec('앱을 열기만 하면 추천 저장 키(ats.reco.v1)를 만들지 않음', (await raw(p, KEY_RECO)) === null);
    const homeIds = await p.$$eval('#tab-home > *', a => a.filter(e => e.offsetParent !== null || e.id === 'resumeCard').map(e => e.id || e.className));
    rec('홈 화면에 빠른 질문 박스 없음 (질문 탭·저장 기록은 그대로)', !(await p.$('#tab-home .quick')) && !(await p.$('#quickAsk')) && await p.isVisible('#nav-ask') && (await p.textContent('#recentList')).includes('예전 빠른 질문'));
    const order = await p.evaluate(() => {
      const ids = ['channelGrid', 'resumeCard', 'projHome', 'recentAll', 'openManage'];
      const els = ids.map(id => document.getElementById(id));
      for (let i = 1; i < els.length; i++) if (!(els[i - 1].compareDocumentPosition(els[i]) & Node.DOCUMENT_POSITION_FOLLOWING)) return 'bad:' + ids[i - 1] + '>' + ids[i];
      return 'ok';
    });
    rec('홈 순서: 채널 선택 → 이어하기 → 내 프로젝트 → 저장함·채널 관리', order === 'ok', order + ' ' + homeIds.join(','));
    rec('미완성 작업이 없으면 이어하기 영역 숨김', !(await p.isVisible('#resumeCard')));
    rec('홈 채널 카드에 완료율 표시 (정책 62/62)', (await p.textContent('[data-channel="senior-policy"] .ch-prog')).includes('62/62'));

    // 채널 화면 배치
    await p.click('[data-channel="senior-tips"]'); await sleep(300);
    const chOrder = await p.evaluate(() => {
      const ids = ['chName', 'recoOpen', 'chResume', 'chProgress', 'nextTopic', 'topicCard', 'topicSearch', 'topicInput', 'topicBulkBtn', 'topicList', 'chInfo'];
      const els = ids.map(id => document.getElementById(id));
      if (els.some(e => !e)) return 'missing:' + ids.filter((id, i) => !els[i]).join(',');
      for (let i = 1; i < els.length; i++) if (!(els[i - 1].compareDocumentPosition(els[i]) & Node.DOCUMENT_POSITION_FOLLOWING)) return 'bad:' + ids[i - 1] + '>' + ids[i];
      return 'ok';
    });
    rec('채널 순서: 이름 → 주제 10개 추천 → 이어하기 → 진행 상황 → 다음 주제 제작 → 주제 목록(검색·추가·여러 개·목록) → 채널 정보', chOrder === 'ok', chOrder);
    rec('채널 정보·제작 규칙과 작업 메뉴는 기본으로 접혀 있음 · 상단 새 주제 입력란 없음', !(await p.$eval('#chInfo', e => e.open)) && !(await p.$eval('#chTools', e => e.open)) && !(await p.isVisible('#chTopic')) && !(await p.isVisible('#chTasks')));

    // 주제 10개 추천 질문: 이 채널 주제 + 시니어 짝 채널 주제 자동 포함, 관련 없는 채널 제외
    await p.click('#recoOpen'); await sleep(300);
    const q = await p.inputValue('#recoQ');
    rec('추천 질문에 이 채널의 기존 주제 62편 + 이후 기록 자동 첨부', SENIOR.every(t => q.includes('- ' + t + ' (제작 완료)')), q.length + '자');
    rec('시니어 두 채널은 공유 주제 기록도 함께 참고 (짝 채널 표시)', /시니어 정부 정책·지원금 \(같은 시청자 채널 · 함께 참고\) \(62개\)/.test(q));
    rec('관련 없는 다른 채널(요리·유래)은 기본으로 넣지 않음', !COOK.some(t => q.includes(t)) && !q.includes('크리넥스'));
    rec('제목뿐 아니라 소재·핵심 내용이 같은 주제도 빼 달라고 요청 · 10개 · 번호 형식', q.includes('제목뿐 아니라 물건, 사건, 원래 용도, 핵심 내용도 비교한다') && q.includes('소재·물건·사건·원래 용도·핵심 내용이 같으면') && q.includes('새로운 주제 10개') && q.includes('1. 주제 제목 |'));
    rec('질문에 넣은 기존 기록 수 표시', /이 채널 주제 62개/.test(await p.textContent('#recoMeta')));
    await p.click('[data-reco-open="chatgpt"]'); await sleep(400);
    rec('질문 복사하고 ChatGPT 열기 → 클립보드에 추천 질문', (await clip(p)) === q);

    // 추천 답변 붙여넣기 → 중복 검사 (띄어쓰기·특수문자·해시태그 차이) → 최종 목록 하나 → 하나만 골라 등록·제작 시작
    // (2.1.2: 여러 개 체크 등록 → 하나만 골라 바로 제작으로 바뀜. 같은 검사 항목은 새 방식으로 그대로 확인)
    const ANS = ['1. **겨울철 보일러 동파 막는 법** | 기존과 다름', '2. 시니어 예시 주제 03 | 겹침', '3. #시니어  예시-주제 04! | 해시태그·문장부호만 다름', '4. 휴대폰 글씨 크게 하는 법 — 설명', '5) 무릎 덜 아픈 계단 오르기 | x', '6. 겨울철 보일러 동파 막는 법 | 목록 안 겹침', '7. 예시 추천 시작 주제 | 고를 주제'].join('\n');
    await setVal(p, '#recoAns-chatgpt', ANS); await sleep(600);
    const rowT = g => g.$$eval('#recoList label', a => a.map(e => e.querySelector('.bulk-title').lastChild.textContent));
    const rows = await rowT(p);
    rec('답변에서 추천 주제만 뽑음 (번호·굵은 글씨·설명 제거, 목록 안 겹침 1개로)', rows.join('/') === '겨울철 보일러 동파 막는 법/휴대폰 글씨 크게 하는 법/무릎 덜 아픈 계단 오르기/예시 추천 시작 주제', rows.join('/'));
    rec('같은 제목·띄어쓰기·특수문자·해시태그만 다른 주제는 최종 목록에서 뺌 (뺀 개수 안내)', !rows.some(t => /예시.?주제 0[34]/.test(t)) && /이미 있는 주제 2개는 뺐어요/.test(await p.textContent('#recoPickNote')), await p.textContent('#recoPickNote'));
    rec('순위·선정 이유 표시 · 처음에는 아무것도 고르지 않음 · 시작 버튼 꺼짐', (await p.textContent('#recoList label:first-child')).includes('1위') && (await p.textContent('#recoList')).includes('기존과 다름') && (await p.$$eval('#recoList input:checked', a => a.length)) === 0 && await p.$eval('#recoStart', e => e.disabled));
    await p.click('#recoList label:nth-child(1) input'); await sleep(100);
    await p.click('#recoList label:nth-child(4) input'); await sleep(100);
    rec('주제는 하나만 고를 수 있음 (다른 것을 고르면 앞의 선택이 풀림)', (await p.$$eval('#recoList input:checked', a => a.length)) === 1 && await p.$eval('#recoList label:nth-child(4) input', e => e.checked) && !(await p.$eval('#recoStart', e => e.disabled)));
    await p.click('#recoStart'); await sleep(700);
    let st = await topics(p, 'senior-tips');
    const pidR = await curPid(p);
    rec('고른 주제 하나만 등록하고 바로 제작 시작 (프로젝트 열림 · 제작 중)', st.length === 63 && st[62].title === '예시 추천 시작 주제' && st[62].status === 'doing' && !!pidR, st.slice(-2).map(t => t.title + ':' + t.status).join(','));
    rec('고르지 않은 주제는 등록하지 않음', !st.some(t => ['겨울철 보일러 동파 막는 법', '휴대폰 글씨 크게 하는 법', '무릎 덜 아픈 계단 오르기'].includes(t.title)));
    rec('기존 주제는 지우거나 바꾸지 않음', SENIOR.every((t, i) => st[i].title === t && st[i].status === 'done'));
    await p.goto(BASE + '#channel/senior-tips'); await sleep(400);
    await restoreReco(p);
    rec('등록한 주제는 다시 열어도 최종 목록에서 빠짐 (다시 고를 수 없음)', !(await rowT(p)).includes('예시 추천 시작 주제') && (await rowT(p)).length === 3);
    // 다음 주제 제작 검사용으로 주제 3개를 직접 추가 (주제 직접 추가 기능)
    for (const t of ['겨울철 보일러 동파 막는 법', '휴대폰 글씨 크게 하는 법', '무릎 덜 아픈 계단 오르기']) {
      await p.fill('#topicInput', t); await p.click('#topicAddBtn'); await sleep(250);
      if (await p.isVisible('#dupAdd')) { await p.click('#dupAdd'); await sleep(250); }
    }
    // 다른 탭이 먼저 같은 제목을 등록해도 등록 직전에 다시 확인
    await setVal(p, '#recoAns-chatgpt', '1. 아주 새로운 주제 | y\n2. 다른 새 주제 | z'); await sleep(600);
    await p.click('#recoList label:nth-child(1) input'); await sleep(100);
    await p.evaluate(() => { const d = JSON.parse(localStorage.getItem('ats.topics.v1')); d.byCh['senior-tips'].push({ id: 'other-tab-2', title: '아주  새로운 주제!', memo: '', status: 'todo', prev: '', createdAt: Date.now(), updatedAt: Date.now(), doneAt: 0 }); d._rev++; localStorage.setItem('ats.topics.v1', JSON.stringify(d)); });
    await p.$eval('#recoStart', e => e.click()); await sleep(400);
    st = await topics(p, 'senior-tips');
    rec('등록 직전 다시 비교: 다른 탭에서 먼저 넣은 같은 제목은 등록하지 않고 안내', st.filter(t => t.title.replace(/[\s!]/g, '') === '아주새로운주제').length === 1 && st.length === 67 && await p.isVisible('#modal') && (await p.textContent('#modalTitle')).includes('같은 주제'), st.length + '');
    await closeModal(p);

    // 추천 결과 자동 저장 · 화면 복구
    const reco = await stored(p, KEY_RECO);
    rec('추천 답변 자동 저장 (채널별 · AI별 칸, 주제 목록과 별도 키)', reco && reco.byCh['senior-tips'] && reco.byCh['senior-tips'].answers.chatgpt.includes('아주 새로운 주제'));
    await p.goto(BASE); await sleep(400);
    rec('주소 없이 다시 열면 마지막 채널 화면으로 · 추천 답변 그대로', (await p.evaluate(() => location.hash)) === '#channel/senior-tips' && await p.isVisible('#recoCard') && (await p.inputValue('#recoAns-chatgpt')).includes('아주 새로운 주제'));

    // ===== 2. 다음 주제 제작: 등록 순서대로 '제작 예정' → 제작 중 → 이어하기 =====
    rec('다음 제작 주제 = 등록 순서상 첫 제작 예정 주제', (await p.textContent('#pgNext')) === '겨울철 보일러 동파 막는 법');
    await p.click('#nextTopic'); await sleep(700);
    const pidA = await curPid(p);
    st = await topics(p, 'senior-tips');
    rec('다음 주제 제작 → 프로젝트 열림 · 주제는 ‘제작 중’', !!pidA && pidA !== pidR && st.find(t => t.title === '겨울철 보일러 동파 막는 법').status === 'doing');
    rec('주제가 이미 정해져 있어 주제 추천 단계를 건너뜀', !/① 주제/.test(await p.textContent('#flowNow')), await p.textContent('#flowNow'));
    await p.goto(BASE + '#channel/senior-tips'); await sleep(400);
    rec('제작 중인 작업은 채널 ‘이어하기’에 표시', await p.isVisible('#chResume') && (await p.textContent('#chResumeList')).includes('겨울철 보일러 동파 막는 법'));
    rec('다음 제작 주제는 그다음 제작 예정 주제로', (await p.textContent('#pgNext')) === '휴대폰 글씨 크게 하는 법');
    const s1 = await p.evaluate(() => ['pgTotal', 'pgTodo', 'pgDoing', 'pgDone', 'pgLeft'].map(id => document.getElementById(id).textContent).join(',') + ',' + document.getElementById('pgRate').textContent);
    rec('진행 상황 자동 갱신 (전체·예정·제작 중·완료·남은 편수·완료율)', s1 === '67,3,2,62,5,완료율 93%', s1);
    await p.goto(BASE + '#home'); await sleep(300);
    rec('홈 이어하기에도 같은 작업 표시', await p.isVisible('#resumeCard') && (await p.textContent('#resumeList')).includes('겨울철 보일러 동파 막는 법'));

    // ===== 3. 최종 대본 · 전체 보기 · 전체 복사 · 제작 완료 → 채널 주제 자동 완료 =====
    await p.click('#resumeList button'); await sleep(500);
    await toFinal(p);
    rec('마지막 단계에는 비활성 ‘마지막 단계’ 버튼 없음', !(await p.isVisible('#flowNext')) && !(await p.textContent('#flowCard')).includes('🎉 마지막 단계'));
    rec('최종 대본 보기와 크게 보기 통합 (크게 보기 버튼 없음)', !(await p.$('#fbWide')) && await p.isVisible('#fbView'));
    rec('포멧 확인 및 변경 버튼이 질문 바로 위에 크게 표시', await p.isVisible('#fmEdit > summary.fmt-btn') && (await p.$eval('#fmEdit > summary', e => e.getBoundingClientRect().height)) >= 48 && (await p.evaluate(() => !!(document.querySelector('#fmEdit').compareDocumentPosition(document.querySelector('#fnPrompt')) & Node.DOCUMENT_POSITION_FOLLOWING))));
    const SCRIPT = '## 유튜브 제목\n겨울철 보일러 동파 막는 법\n## 썸네일 문구\n보일러 터지기 전에!\n## 대본\n[영상] 보일러실\n자막: 동파 막기\n내레이션: 추운 날에는 보일러를 외출 모드로 켜 두세요.\n내레이션: 수도꼭지를 조금 틀어 두면 얼지 않아요.\n## 설명란\n겨울철 동파 예방법\n## 해시태그\n#보일러 #동파\n마지막 줄 고정 문구 예시';
    await p.click('#fbDone'); await sleep(300);
    rec('대본 없이 ‘제작 완료’를 누르면 처리하지 않음', !(await proj(p, pidA)).scriptDoneAt && (await topics(p, 'senior-tips')).find(t => t.title === '겨울철 보일러 동파 막는 법').status === 'doing');
    await saveFinal(p, SCRIPT);
    const visCopy = await p.$$eval('#tab-project button', a => a.filter(e => e.offsetParent !== null && /전체 복사/.test(e.textContent)).map(e => e.id));
    rec('전체 복사 버튼은 하나만 보임 (중복 제거)', visCopy.length === 1 && visCopy[0] === 'fbCopy', visCopy.join(','));
    await p.click('#fbCopy'); await sleep(300);
    rec('전체 복사 = 제목부터 마지막 고정 문구까지 그대로', (await clip(p)) === SCRIPT);
    const y0 = await p.evaluate(() => scrollY);
    rec('복사 후 화면 유지', (await p.evaluate(() => location.hash)).includes(pidA) && Math.abs((await p.evaluate(() => scrollY)) - y0) < 5);
    await p.click('#fbView'); await sleep(300);
    rec('최종 대본 전체 보기: 넓은 화면 · 적용 포멧 표시 · 전체 내용', await p.$eval('#modal', e => e.classList.contains('modal-wide')) && (await p.textContent('#modalBody')).includes('🎞️ 채널 기본 포멧') && (await p.textContent('#finalView')) === SCRIPT);
    await p.evaluate(() => navigator.clipboard.writeText('x'));
    await p.click('#viewCopy'); await sleep(300);
    rec('전체 보기에서 복사 → 창은 열린 채로 · 전체 복사됨', await p.isVisible('#modal') && (await clip(p)) === SCRIPT);
    await closeModal(p);
    { const [dl0] = await Promise.all([p.waitForEvent('download'), p.click('#fbTxt')]); await dl0.path(); }
    await sleep(200);
    rec('대본 저장·전체 복사·보기·TXT만으로는 제작 완료로 바뀌지 않음 (버튼을 눌러야 함)', !(await proj(p, pidA)).scriptDoneAt && (await topics(p, 'senior-tips')).find(t => t.title === '겨울철 보일러 동파 막는 법').status === 'doing');
    await p.click('#fbDone'); await sleep(400);
    st = await topics(p, 'senior-tips');
    rec('최종 대본 저장 후 ‘제작 완료’ → 채널 주제도 자동 제작 완료', !!(await proj(p, pidA)).scriptDoneAt && st.find(t => t.title === '겨울철 보일러 동파 막는 법').status === 'done');
    rec('완료 버튼 표시가 바뀜', (await p.textContent('#fbDone')).includes('제작 완료됨'));
    await p.goto(BASE + '#channel/senior-tips'); await sleep(400);
    const s2 = await p.evaluate(() => ['pgTotal', 'pgTodo', 'pgDoing', 'pgDone', 'pgLeft'].map(id => document.getElementById(id).textContent).join(',') + ',' + document.getElementById('pgRate').textContent);
    rec('완료율 자동 갱신 (완료 63 · 남은 4)', s2 === '67,3,1,63,4,완료율 94%', s2);
    rec('완료한 프로젝트는 채널 이어하기에서 빠짐 (추천으로 시작한 미완성 작업만 남음)', await p.isVisible('#chResume') && !(await p.textContent('#chResumeList')).includes('겨울철 보일러 동파 막는 법') && (await p.textContent('#chResumeList')).includes('예시 추천 시작 주제'));
    await p.goto(BASE + '#home'); await sleep(300);
    rec('홈 이어하기에서도 빠짐 · 내 프로젝트·저장함에는 남음', !(await p.textContent('#resumeList')).includes('겨울철 보일러 동파 막는 법') && (await p.textContent('#projRecent')).includes('✅ 제작 완료'));
    rec('홈 채널 카드 완료율도 같은 값', (await p.textContent('[data-channel="senior-tips"] .ch-prog')).includes('63/67'));
    await p.click('#nav-saved'); await sleep(300);
    rec('저장함에서 완성 대본 바로 보기 (단계를 다시 거치지 않음)', await p.isVisible('#finalsCard') && (await p.textContent('#finalsList')).includes('✅ 제작 완료'));
    await p.click(`#finalsList [data-pid="${pidA}"] .fi-view`); await sleep(300);
    rec('저장함 전체 보기 = 같은 넓은 보기 화면 · 전체 대본', (await p.textContent('#finalView')) === SCRIPT && await p.isVisible('#viewTxt'));
    await closeModal(p);

    // 주제 목록에서 완료를 되돌리면 프로젝트 완료 표시도 풀림 (상태 일치)
    await p.goto(BASE + '#channel/senior-tips'); await sleep(300);
    const tidA = (await topics(p, 'senior-tips')).find(t => t.title === '겨울철 보일러 동파 막는 법').id;
    await p.click(`#topicList [data-topic="${tidA}"] .tp-edit`); await sleep(200);
    await p.click('#tpSt-doing'); await p.click('#tpSave'); await sleep(400); await closeModal(p);
    rec('주제를 제작 중으로 되돌리면 프로젝트 완료 표시도 풀림 · 대본은 그대로', !(await proj(p, pidA)).scriptDoneAt && (await proj(p, pidA)).steps.final.finalText === SCRIPT && await p.isVisible('#chResume'));
    // 프로젝트에서 완료 → 취소
    await p.goto(BASE + '#project/' + pidA); await sleep(500);
    await p.click('#fbDone'); await sleep(300);
    rec('다시 완료 → 주제 완료', (await topics(p, 'senior-tips')).find(t => t.id === tidA).status === 'done');
    await p.click('#fbDone'); await sleep(300);
    rec('완료 취소(확인 창) → 주제는 제작 중으로', (await topics(p, 'senior-tips')).find(t => t.id === tidA).status === 'doing' && !(await proj(p, pidA)).scriptDoneAt && p.dialogs.some(d => d.includes('제작 완료를 취소')));
    await p.click('#fbDone'); await sleep(300);

    // ===== 4. 포멧 변경으로 재작성이 필요한 상태 구분 · 기본 포멧 8가지 =====
    await addTopicStart(p, 'cooking-shorts', '예시 버섯 볶음');
    const pidC = await curPid(p);
    await toFinal(p);
    const COOKS = '## 유튜브 제목\n버섯 볶음\n## 대본\n[영상 · 정항공샷 90도]\n자막: 버섯 썰기\n내레이션: 버섯을 먹기 좋게 썰어 주세요.\n포멧 : 요리';
    await saveFinal(p, COOKS);
    await p.click('#fbDone'); await sleep(300);
    rec('요리 주제 완료', (await topics(p, 'cooking-shorts')).find(t => t.title === '예시 버섯 볶음').status === 'done');
    await p.evaluate(() => { document.querySelector('#fmEdit').open = true; }); await sleep(100);
    const opts = await p.$$eval('#fmPick option', a => a.map(o => o.textContent));
    rec('기본 포멧 8가지 제공 (실사·이미지 모션·모션그래픽·캐릭터·역사 재현·요리·혼합·사용자 지정)', ['실사 영상형', '이미지 모션형', '모션그래픽형', '캐릭터 애니메이션형', '역사 재현형', '요리형', '혼합형', '사용자 지정 포멧'].every((n, i) => opts.some(o => o.includes((i + 1) + '. ' + n))), opts.join('/'));
    const preVal = await p.$$eval('#fmPick option', a => a.find(o => o.textContent.includes('이미지 모션형')).value);
    await p.selectOption('#fmPick', preVal); await sleep(200);
    rec('기본 포멧을 고르면 규칙을 자동으로 불러옴 (채널 고정 문구는 그대로)', (await p.inputValue('#fmName')) === '이미지 모션형' && (await p.inputValue('#fmNote')).includes('사진·그림') && (await p.inputValue('#fmShoot')).includes('[영상 · 정항공샷 90도]') && (await p.inputValue('#fmLast')) === '포멧 : 요리');
    p.dialogs.length = 0;
    await p.click('#fmApply'); await sleep(600);
    rec('완료한 대본의 포멧을 바꾸면 확인 창 → 주제는 제작 중 · 완료 표시 풀림', p.dialogs.some(d => d.includes('제작 완료한 대본')) && (await topics(p, 'cooking-shorts')).find(t => t.title === '예시 버섯 볶음').status === 'doing' && !(await proj(p, pidC)).scriptDoneAt);
    rec('저장된 대본은 그대로 · 바꾸기 전 대본은 이전 버전에 보관', (await proj(p, pidC)).steps.final.finalText === COOKS && ((await stored(p, KEY_SV)) || { list: [] }).list.some(v => v.pid === pidC && v.reason === 'before-format'));
    const fq = await p.inputValue('#fnPrompt');
    rec('고른 기본 포멧이 최종 대본 질문에 자동 반영 · 고정 문구 유지', fq.includes('포멧 이름: 이미지 모션형') && fq.includes('사진·그림') && fq.includes('[영상 · 정항공샷 90도]') && fq.includes('포멧 : 요리'));
    rec('포멧 변경 후 재작성 필요 상태를 구분해 표시', (await p.textContent('#pjFinalFmt')).includes('새 포멧 대본을 받아') && (await p.textContent('#fbDoneNote')).includes('포멧이 바뀌었어요'));
    await p.click('#fbDone'); await sleep(300);
    rec('새 포멧 대본 저장 전에는 제작 완료 안 됨', !(await proj(p, pidC)).scriptDoneAt && (await topics(p, 'cooking-shorts')).find(t => t.title === '예시 버섯 볶음').status === 'doing');
    await p.goto(BASE + '#channel/cooking-shorts'); await sleep(400);
    rec('이어하기에 ‘포멧 변경 · 대본 다시 받기’로 표시', (await p.textContent('#chResumeList')).includes('포멧 변경'));
    await p.goto(BASE + '#project/' + pidC); await sleep(500);
    await saveFinal(p, COOKS.replace('버섯 볶음\n', '버섯 볶음 (이미지 모션)\n'));
    await p.click('#fbDone'); await sleep(300);
    rec('새 포멧 대본 저장 후 제작 완료 가능', !!(await proj(p, pidC)).scriptDoneAt && (await topics(p, 'cooking-shorts')).find(t => t.title === '예시 버섯 볶음').status === 'done');
    // AI 포멧 분석 붙여넣기 → 새 포멧
    await p.evaluate(() => { document.querySelector('#fmEdit').open = true; document.querySelectorAll('#fmEdit details').forEach(d => d.open = true); }); await sleep(100);
    await setVal(p, '#fmPasteText', '## 빠른 컷 레시피형\n- 3초마다 컷 전환\n- 완성 장면을 첫 컷에');
    await p.click('#fmFromPaste'); await sleep(200);
    rec('AI 포멧 분석 붙여넣기 → 새 포멧 이름·규칙 채움 (고정 문구 그대로)', (await p.inputValue('#fmName')) === '빠른 컷 레시피형' && (await p.inputValue('#fmNote')).includes('3초마다 컷 전환') && (await p.inputValue('#fmLast')) === '포멧 : 요리');
    await p.click('#fmSaveNew'); await sleep(600);
    const cch = ((await stored(p, KEY_CH)).list.find(c => c.id === 'cooking-shorts'));
    rec('새 포멧으로 저장 (채널 포멧 목록) · 채널 고정 문구 그대로', cch.formats.some(f => f.name === '빠른 컷 레시피형' && f.note.includes('3초마다')) && cch.lastLine === '포멧 : 요리' && cch.shooting.includes('[영상 · 정항공샷 90도]'));
    await p.click('#fbDone').catch(() => {}); await sleep(200);

    // ===== 5. 예전 데이터 이전: 예전에 '대본 제작 완료'로 표시한 대본의 주제 → 채널 제작 완료 =====
    await p.evaluate(({ a, c }) => {
      const d = JSON.parse(localStorage.getItem('ats.topics.v1'));
      d.byCh['senior-tips'].find(t => t.title === '휴대폰 글씨 크게 하는 법').status = 'doing';
      localStorage.setItem('ats.topics.v1', JSON.stringify(d));
    }, { a: pidA, c: pidC });
    await addTopicStart(p, 'senior-tips', '휴대폰 글씨 크게 하는 법');
    const pidB = await curPid(p);
    await toFinal(p); await saveFinal(p, SCRIPT.replace('겨울철', '예시'));
    await addTopicStart(p, 'senior-tips', '무릎 덜 아픈 계단 오르기');
    const pidD = await curPid(p);
    await toFinal(p); await saveFinal(p, SCRIPT.replace('겨울철', '무릎'));
    // 2.1 시절 데이터처럼: 프로젝트만 '대본 제작 완료'이고 주제는 제작 중 / 포멧이 바뀐 대본은 재작성 필요
    await p.goto(BASE + '#home'); await sleep(900); // 화면에 열린 대본 저장을 먼저 끝냄
    await p.evaluate(({ b, d }) => {
      const pj = JSON.parse(localStorage.getItem('ats.projects.v1'));
      pj.list.find(x => x.id === b).scriptDoneAt = Date.now() - 5000;
      const xd = pj.list.find(x => x.id === d); xd.scriptDoneAt = Date.now() - 5000; xd.finalFmtSig = 'c1:1'; // 다른 포멧으로 만든 대본
      localStorage.setItem('ats.projects.v1', JSON.stringify(pj));
    }, { b: pidB, d: pidD });
    const before = await topics(p, 'senior-tips');
    await p.reload(); await sleep(500);
    const after = await topics(p, 'senior-tips');
    rec('예전에 완료한 대본(포멧 맞음)의 주제 → 채널 제작 완료로 맞춤', after.find(t => t.title === '휴대폰 글씨 크게 하는 법').status === 'done');
    rec('포멧이 바뀌어 다시 받아야 하는 대본은 완료로 바꾸지 않음', after.find(t => t.title === '무릎 덜 아픈 계단 오르기').status === before.find(t => t.title === '무릎 덜 아픈 계단 오르기').status && after.find(t => t.title === '무릎 덜 아픈 계단 오르기').status !== 'done');
    rec('맞춤 뒤에도 주제 수·다른 주제 그대로 (기존 완료 기록 유지)', after.length === before.length && after.filter(t => t.status === 'done').length === before.filter(t => t.status === 'done').length + 1);
    const tp2 = await raw(p, KEY_TP);
    await p.reload(); await sleep(400);
    rec('한 번 맞춘 뒤 다시 열어도 더 바꾸지 않음', (await raw(p, KEY_TP)) === tp2);

    // 남은 주제가 없으면 추천으로 안내
    {
      const c3 = await newCtx(b); const g = await open(c3, '#channel/history-shorts');
      rec('미완성 작업이 없으면 채널 이어하기 숨김', !(await g.isVisible('#chResume')));
      rec('주제가 없으면 다음 주제 제작 버튼 대신 맨 위 주제 추천으로 안내', !(await g.isVisible('#nextTopic')) && (await g.textContent('#pgNext')).includes('추천'));
      await g.click('#recoOpen'); await sleep(300);
      rec('버튼을 누르면 주제 10개 추천이 열림', await g.isVisible('#recoCard'));
      rec('관련 없는 채널 주제를 질문에 넣지 않음 (역사 채널에 시니어 주제 없음)', !(await g.inputValue('#recoQ')).includes('시니어 예시'));
      await c3.close();
    }

    // ===== 6. 낭독 시간: 내레이션·대사만 =====
    const rt = await p.evaluate(() => {
      const C = window.ATS_CH;
      const a = C.readTime('## 유튜브 제목\n아주 긴 제목 글자 열 개 이상\n## 썸네일 문구\n썸네일 글자\n## 재료와 계량\n감자 두 개\n## 대본\n장면 1\n[영상 · 정항공샷 90도]\n화면: 감자 클로즈업\n자막: 감자\n내레이션: 감자를 갈아요\n## 설명란\n설명 글자 많이 많이\n## 해시태그\n#감자 #요리\n## 출처\n예시 기관\n포멧 : 요리', false);
      const dup = C.readTime('## 대본\n자막: 하나\n내레이션: 가나다라마\n자막: 둘\n내레이션: 바사아자차\n## 내레이션\n가나다라마\n바사아자차', false);
      const drama = C.readTime('## 등장인물\n순자: 60대 어머니\n## 대본\n[지문] 부엌, 그릇 깨지는 소리\n(한숨을 쉬며)\n순자: "가나다라마"\n효과음: 쨍그랑\n내레이션: 바사아자차\n지문: 문이 닫힌다', true);
      const guess = C.readTime('오늘은 가나다라마 바사아자차를 알아봅니다\n쇼츠포멧 : 3번', false);
      return { a, dup, drama, guess };
    });
    rec('제목·썸네일·촬영 지시·장면 번호·화면 구성·재료·설명란·해시태그·출처·포멧 문구 제외 → 내레이션만', rt.a.chars === 6 && rt.a.basis === 'narration', JSON.stringify(rt.a));
    rec('장면별 내레이션과 내레이션 통합본을 두 번 세지 않음', rt.dup.chars === 10, JSON.stringify(rt.dup));
    rec('오디오 드라마: 대사와 내레이션만 · 지문·효과음·인물 소개 제외', rt.drama.chars === 10 && rt.drama.basis === 'dialogue', JSON.stringify(rt.drama));
    rec('낭독 부분을 구분하기 어려우면 한 값 대신 범위(예상)로 표시', rt.guess.uncertain && /~/.test(rt.guess.label) && !String(rt.guess.chars).includes('NaN'), JSON.stringify(rt.guess));
    await p.goto(BASE + '#project/' + pidA); await sleep(500);
    rec('최종 화면 낭독 시간: 예상·참고용 · 무엇을 셌는지 표시', /예상 낭독 시간 약 \d+초 \(내레이션만 · 약 \d+음절 · 참고용 추정치, 실제 음성 재생 시간이 아닌 예상\)/.test(await p.textContent('#pjFinalTime')), await p.textContent('#pjFinalTime'));

    // ===== 7. 여러 탭: 추천 등록·완료 상태 =====
    {
      const t2 = await ctx.newPage(); t2.on('dialog', d => d.accept()); t2.errs = []; t2.on('pageerror', e => t2.errs.push(e.message));
      await t2.goto(BASE + '#channel/salary-lab'); await sleep(400);
      await p.goto(BASE + '#channel/salary-lab'); await sleep(400);
      await p.click('#recoOpen'); await sleep(300); if (await t2.isVisible('#recoOpen')) await t2.click('#recoOpen'); await sleep(200);
      rec('한 탭에서 연 추천 화면이 다른 탭에도 반영', await t2.isVisible('#recoCard'));
      await setVal(p, '#recoAns-chatgpt', '1. 예시 복리 계산법 | a\n2. 예시 연말정산 | b'); await sleep(600);
      rec('한 탭에 붙여넣은 추천 답변이 다른 탭 화면에도 반영', (await t2.inputValue('#recoAns-chatgpt')).includes('예시 복리 계산법'));
      await t2.click('#recoList label:nth-child(1) input'); await sleep(100);
      await p.click('#recoList label:nth-child(1) input'); await sleep(100);
      await p.click('#recoStart'); await sleep(600);
      await t2.$eval('#recoStart', e => e.click()); await sleep(400);
      const sl = await topics(p, 'salary-lab');
      rec('두 탭에서 같은 추천 주제로 제작을 시작해도 한 번만 등록', sl.filter(t => t.title === '예시 복리 계산법').length === 1 && !sl.some(t => t.title === '예시 연말정산'), sl.map(t => t.title).join(','));
      await closeModal(t2);
      rec('다른 탭 화면에도 등록 결과 반영 (최종 목록에서 빠짐)', !(await t2.textContent('#recoList')).includes('예시 복리 계산법') && (await t2.textContent('#recoList')).includes('예시 연말정산'));
      rec('여러 탭 페이지 오류 없음', t2.errs.length === 0, t2.errs.join('|'));
      await t2.close();
      await p.goto(BASE + '#channel/salary-lab'); await sleep(400);
      await restoreReco(p);
    }

    // ===== 7-2. 저장된 프로젝트에만 있는 주제도 같은 제목 다시 등록 막기 =====
    {
      const c7 = await newCtx(b); const g = await open(c7);
      await addTopicStart(g, 'cooking-shorts', '예시 프로젝트 주제');
      const gpid = await curPid(g);
      // 주제 목록에서만 빠지고 프로젝트에는 남은 상태(예전 데이터·삭제한 주제) 재현
      await g.goto(BASE + '#home'); await sleep(800);
      await g.evaluate(() => { const d = JSON.parse(localStorage.getItem('ats.topics.v1')); d.byCh['cooking-shorts'] = d.byCh['cooking-shorts'].filter(t => t.title !== '예시 프로젝트 주제'); d._rev++; localStorage.setItem('ats.topics.v1', JSON.stringify(d)); });
      await g.goto(BASE + '#channel/cooking-shorts'); await g.reload(); await sleep(400);
      const n0 = (await topics(g, 'cooking-shorts')).length;
      rec('(준비) 주제 목록에는 없고 저장된 프로젝트에만 있음', !(await topics(g, 'cooking-shorts')).some(t => t.title === '예시 프로젝트 주제') && !!(await proj(g, gpid)));
      await g.fill('#topicInput', '#예시  프로젝트-주제!'); await g.click('#topicAddBtn'); await sleep(300);
      rec('직접 추가: 프로젝트에만 있는 같은 제목(띄어쓰기·특수문자·해시태그 차이)도 등록 막음 · 프로젝트 열기 안내', await g.isVisible('#dupPick') && (await g.textContent('#dupPick')).includes('저장된 프로젝트') && (await g.textContent('#modalBody')).includes('저장된 프로젝트에만 있음'));
      await g.click('#dupPick'); await sleep(500);
      rec('‘저장된 프로젝트 열기’ → 그 프로젝트가 열림 · 주제는 추가되지 않음', (await curPid(g)) === gpid && (await topics(g, 'cooking-shorts')).length === n0);
      await g.goto(BASE + '#channel/cooking-shorts'); await sleep(300);
      await g.fill('#topicInput', '예시 프로젝트 주제'); await g.click('#topicAddStart'); await sleep(300);
      rec('추가하고 바로 제작: 같은 제목이면 등록하지 않고 저장된 프로젝트로', await g.isVisible('#dupUseOld') && (await g.textContent('#dupUseOld')).includes('저장된 프로젝트'));
      await closeModal(g);
      await g.click('#topicBulkBtn'); await sleep(150);
      await g.fill('#bulkText', '예시 프로젝트 주제\n완전히 새 주제 하나'); await g.click('#bulkNext'); await sleep(200);
      rec('여러 주제 등록: 프로젝트에만 있는 같은 제목은 선택 불가', await g.$eval('#bulk-0', e => e.disabled && !e.checked) && await g.$eval('#bulk-1', e => !e.disabled && e.checked));
      await closeModal(g);
      await g.click('#recoOpen'); await sleep(200);
      await setVal(g, '#recoAns-chatgpt', '1. 예시 프로젝트 주제 | x\n2. 추천 새 주제 | y'); await sleep(600);
      const rr = await g.$$eval('#recoList label', a => a.map(e => e.textContent));
      rec('주제 추천: 프로젝트에만 있는 같은 제목은 최종 목록에서 뺌 (뺀 개수 안내)', rr.length === 1 && rr[0].includes('추천 새 주제') && /이미 있는 주제 1개는 뺐어요/.test(await g.textContent('#recoPickNote')), JSON.stringify(rr));
      await g.click('#recoList label:nth-child(1) input'); await sleep(100); await g.click('#recoStart'); await sleep(600);
      const tl = await topics(g, 'cooking-shorts');
      rec('추천 등록 후에도 프로젝트 주제와 같은 제목은 주제 목록에 들어가지 않음', !tl.some(t => t.title === '예시 프로젝트 주제') && tl.some(t => t.title === '추천 새 주제') && tl.length === n0 + 1);
      rec('오류 없음 (프로젝트 주제 중복)', g.errs.length === 0, g.errs.join('|'));
      await c7.close();
    }

    // ===== 8. 기존 백업 복원 · 새 백업 =====
    {
      await p.click('#nav-saved'); await sleep(200);
      const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
      const bp = path.join(OUT, 'v211-backup.json'); await dl.saveAs(bp);
      const data = JSON.parse(fs.readFileSync(bp, 'utf8'));
      const tc = Object.values(data.topics.byCh || data.topics).reduce((n, l) => n + l.length, 0);
      rec('전체 백업에 주제·제작 상태·프로젝트 완료 표시 포함', tc >= 139 + 4 && data.projects.list.some(x => x.id === pidA));
      const c2 = await newCtx(b); const q2 = await open(c2, '#saved');
      await q2.setInputFiles('#importFile', bp); await sleep(400);
      await q2.click('#modalOk'); await sleep(400); await closeModal(q2);
      const r2 = (await stored(q2, KEY_TP)).byCh;
      rec('백업 복원 → 주제 수·제작 상태 그대로', r2['senior-policy'].length === 62 && r2['senior-policy'].every(t => t.status === 'done') && r2['senior-tips'].some(t => t.title === '휴대폰 글씨 크게 하는 법' && t.status === 'done'));
      await q2.setInputFiles('#importFile', bp); await sleep(400);
      await q2.click('#modalOk').catch(() => {}); await sleep(400); await closeModal(q2);
      const r3 = (await stored(q2, KEY_TP)).byCh;
      rec('같은 백업을 다시 불러와도 주제가 두 번 들어가지 않음', r3['senior-policy'].length === 62);
      rec('전체 백업에 주제 추천 질문·답변 포함 (채널별)', !!(data.reco && data.reco.byCh['senior-tips'] && data.reco.byCh['senior-tips'].answers.chatgpt.includes('아주 새로운 주제') && data.reco.byCh['senior-tips'].q.includes('새로운 주제 10개')));
      const rc2 = await stored(q2, KEY_RECO);
      rec('백업 복원 → 주제 추천 질문·답변도 복원', !!(rc2 && rc2.byCh['senior-tips'] && rc2.byCh['senior-tips'].answers.chatgpt === data.reco.byCh['senior-tips'].answers.chatgpt && rc2.byCh['senior-tips'].q === data.reco.byCh['senior-tips'].q));
      await q2.goto(BASE + '#channel/senior-tips'); await sleep(400);
      if (await q2.isVisible('#recoOpen')) { await q2.click('#recoOpen'); await sleep(200); }
      rec('복원한 추천 답변이 채널 화면에 그대로 보임', (await q2.inputValue('#recoAns-chatgpt')) === data.reco.byCh['senior-tips'].answers.chatgpt);
      // 지금 추천 기록이 있는 채널은 덮어쓰지 않음
      const c6 = await newCtx(b); const q6 = await open(c6, '#saved');
      await q6.evaluate(() => localStorage.setItem('ats.reco.v1', JSON.stringify({ v: 1, byCh: { 'senior-tips': { q: '지금 질문', qAuto: '', qSig: '', ans: '1. 지금 답변 | x', at: Date.now(), open: true } } })));
      await q6.reload(); await sleep(300);
      await q6.setInputFiles('#importFile', bp); await sleep(400);
      const pv = await q6.textContent('#modalBody');
      await q6.click('#modalOk'); await sleep(400); await closeModal(q6);
      const rc6 = (await stored(q6, KEY_RECO)).byCh;
      rec('복원할 때 지금 추천 기록은 바꾸지 않음 (기록 없는 채널만 더함) · 미리보기 안내', rc6['senior-tips'].ans === '1. 지금 답변 | x' && !!rc6['salary-lab'] && pv.includes('지금 것 유지'), pv.slice(0, 120));
      await c6.close();
      // 2.1 형식(추천 저장 키 없음) 백업도 그대로
      const old = JSON.parse(JSON.stringify(data)); delete old.reco;
      const op = path.join(OUT, 'v211-old-backup.json'); fs.writeFileSync(op, JSON.stringify(old));
      const c4 = await newCtx(b); const q4 = await open(c4, '#saved');
      await q4.setInputFiles('#importFile', op); await sleep(400);
      await q4.click('#modalOk'); await sleep(400); await closeModal(q4);
      rec('2.1 백업 파일 복원', ((await stored(q4, KEY_TP)).byCh['cooking-shorts'] || []).length >= 9 && q4.errs.length === 0, q4.errs.join('|'));
      await c2.close(); await c4.close();
    }

    // ===== 9. 서비스 워커 v14 → v15 업데이트 후 데이터 보존 =====
    {
      const c5 = await newCtx(b, { serviceWorkers: 'allow' }); const g = await open(c5);
      // 예전 버전(v14) 캐시가 남은 상태에서 새 서비스 워커가 설치·활성화되는 상황을 재현
      await g.evaluate(() => navigator.serviceWorker.ready); await sleep(300);
      await g.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); for (const k of await caches.keys()) await caches.delete(k); const c = await caches.open('ai-triple-studio-v14'); await c.put('old-file', new Response('x')); });
      await g.evaluate(({ tp }) => { localStorage.setItem('ats.topics.v1', JSON.stringify(tp)); }, { tp: seedTopics(Date.now()) });
      const t0 = await raw(g, KEY_TP), c0 = await raw(g, KEY_CH);
      await g.reload(); await sleep(300);
      await g.evaluate(() => navigator.serviceWorker.ready); await sleep(800);
      const keys = await g.evaluate(async () => caches.keys());
      rec('서비스 워커 v15 설치 · 예전 v14 캐시 삭제', keys.includes('ai-triple-studio-v15') && !keys.includes('ai-triple-studio-v14'), keys.join(','));
      rec('업데이트 후 주제·채널 데이터 그대로', (await raw(g, KEY_TP)) === t0 && (await raw(g, KEY_CH)) === c0);
      await c5.close();
    }

    // ===== 10. 화면 (갤럭시 · 폴드 · 라이트/다크) =====
    {
      const sizes = [['Z Fold 접은 화면', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼친 화면', 884, 1104]];
      for (const [label, w, h] of sizes) for (const theme of ['light', 'dark']) {
        const c = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: theme });
        const g = await open(c);
        const check = async (scope) => g.evaluate(sc => {
          const out = [];
          if (document.documentElement.scrollWidth > innerWidth + 1) out.push('가로넘침 ' + document.documentElement.scrollWidth);
          document.querySelectorAll(sc + ' button, ' + sc + ' summary, ' + sc + ' input, ' + sc + ' select').forEach(e => {
            const r = e.getBoundingClientRect(); if (!r.width || e.offsetParent === null) return;
            if (r.right > innerWidth + 1) out.push('잘림 ' + (e.id || e.tagName));
            if ((e.tagName === 'BUTTON' || e.tagName === 'SUMMARY') && r.height < 44 && !e.classList.contains('link-btn')) out.push('44px 미만 ' + (e.id || e.className || e.tagName) + ' ' + Math.round(r.height));
            if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) out.push('글자잘림 ' + (e.id || e.textContent.slice(0, 10)));
          });
          return out;
        }, scope);
        const bad = await check('#tab-home');
        await g.click('[data-channel="senior-tips"]'); await sleep(250);
        await g.click('#recoOpen'); await sleep(200);
        await setVal(g, '#recoAns-chatgpt', '1. 아주 긴 추천 주제 제목이 화면을 넘지 않는지 확인하는 예시 주제입니다 | 이유\n2. 짧은 주제 | x'); await sleep(500);
        await g.evaluate(() => { document.querySelector('#chInfo').open = true; document.querySelector('#chTools').open = true; });
        const bad2 = await check('#tab-channel');
        if (w === 360 || w === 884) await g.screenshot({ path: path.join(OUT, `v211-channel-${w}-${theme}.png`), fullPage: false });
        await addTopicStart(g, 'cooking-shorts', '감자전');
        await toFinal(g);
        await saveFinal(g, '## 유튜브 제목\n감자전\n## 대본\n내레이션: 감자를 갈아요\n포멧 : 요리');
        const bad3 = await check('#tab-project #flowFinalSlot, #tab-project #flowFinBar');
        if (w === 360 || w === 884) await g.screenshot({ path: path.join(OUT, `v211-final-${w}-${theme}.png`), fullPage: false });
        const all3 = bad.concat(bad2.map(x => '채널 ' + x), bad3.map(x => '최종 ' + x));
        rec(`화면 ${label} ${w}px ${theme === 'dark' ? '다크' : '라이트'}: 홈·채널(추천 열림)·최종 화면 가로 넘침·잘림 없음, 버튼 44px 이상`, all3.length === 0 && g.errs.length === 0, all3.concat(g.errs).join(' | ').slice(0, 300));
        await c.close();
      }
    }
    rec('페이지 오류 없음', p.errs.length === 0, p.errs.join(' | ').slice(0, 200));
  } catch (e) {
    console.error(e);
    rec('테스트 실행 오류', false, String(e).slice(0, 300));
  }
  await b.close();
  finish(results, 'v211');
})();
