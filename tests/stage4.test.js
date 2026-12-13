/* 2.0 4단계 테스트: 답변 비교 강화 · 답변 종합 · 사실 검증 요청 · 출처 관리 · 프로젝트 연동 · 데이터 보호 · 여러 탭 · 백업 · 화면
 * 실행: node tests/run-all.js stage4  (README의 '테스트 실행 방법' 참고)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터 없음) */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { BASE, OUT, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_RV = 'ats.review.v1', KEY_PJ = 'ats.projects.v1', KEY_PR = 'ats.prompts.v1', KEY_TP = 'ats.topics.v1', KEY_CH = 'ats.channels.v1', KEY_SAVED = 'ats.saved.v1', KEY_DRAFT = 'ats.draft.v1';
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
const rvAll = async p => ((await stored(p, KEY_RV)) || { list: [] }).list;
const rvOf = async (p, kind) => (await rvAll(p)).filter(r => r.kind === kind);
const projects = async p => ((await stored(p, KEY_PJ)) || { list: [] }).list;
const topics = async (p, ch) => ((await stored(p, KEY_TP)) || { byCh: {} }).byCh[ch] || [];
const toast = p => p.textContent('#toast');
async function modalText(p) { return (await p.isVisible('#modal')) ? (await p.textContent('#modalTitle')) + ' ' + (await p.textContent('#modalBody')) : ''; }
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }
const card = ai => `.answer-card[data-ai="${ai}"]`;
async function setAns(p, ai, text) { await p.click('#nav-compare'); await sleep(80); await rv(p, 'compare'); await p.fill(`${card(ai)} textarea`, text); await sleep(420); }
async function rv(p, name) { await p.click(`#rvNav [data-rv="${name}"]`); await sleep(200); }
const clip = p => p.evaluate(() => navigator.clipboard.readText());
async function openCh(p, id) { await p.click('#nav-home'); await sleep(100); await p.click(`#channelGrid [data-channel="${id}"]`); await sleep(200); }
async function addTopic(p, title) { await p.fill('#topicInput', title); await p.click('#topicAddBtn'); await sleep(150); }
async function createProject(p, ch, topicIdx, custom) {
  await p.click('#nav-home'); await sleep(100); await p.click('#projNewHome'); await sleep(150);
  await p.selectOption('#npChannel', ch); await sleep(50);
  if (custom !== undefined) { await p.selectOption('#npTopic', '__custom'); await p.fill('#npTopicText', custom); }
  else await p.selectOption('#npTopic', { index: topicIdx + 1 });
  // 통합 개선 뒤: 기존 단계 화면을 그대로 검사하려고 ‘자유 진행(기존 방식)’으로 만듦 (사용자도 고를 수 있는 모드)
  await p.selectOption('#npMode', 'free');
  await p.click('#npCreate'); await sleep(300);
  return (await projects(p)).sort((a, b) => b.createdAt - a.createdAt)[0].id;
}
async function step(p, id) { await p.click(`#pjSteps [data-step="${id}"]`); await sleep(250); }
async function saveSynth(p, ai, answer, memo) {
  await rv(p, 'synth');
  await p.selectOption('#syAi', ai); await p.fill('#syAnswer', answer); if (memo) await p.fill('#syMemo', memo);
  await p.click('#sySave'); await sleep(250);
}

(async () => {
  const b = await chromium.launch();
  const ctx = await newCtx(b);
  const p = await open(ctx);

  // ===== 1. 기존 데이터 유지 · 처음 상태 =====
  {
    const oldSaved = [{ id: 'old1', createdAt: 1700000000000, question: '예전 질문', answers: { claude: '예전 답변', chatgpt: '', gemini: '' }, best: null, memo: '' }];
    await p.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify(v)), [KEY_SAVED, oldSaved]);
    // 3단계 형식의 작성 중 내용 (notes·unpick·rid 없음)
    await p.evaluate(k => localStorage.setItem(k, JSON.stringify({ id: null, question: '세금 환급은 언제 받나요?', answers: { claude: '5월에 신청하면 6월에 받아요.', chatgpt: '', gemini: '보통 6월 말에 들어와요.' }, best: 'claude', memo: '내 결론', channel: null, task: null, project: null, step: null, _rev: 3 })), KEY_DRAFT);
    const chBefore = await raw(p, KEY_CH);
    await p.reload(); await sleep(300);
    rec('처음 열 때 종합·검증 저장 키를 만들지 않음', (await raw(p, KEY_RV)) === null);
    const d = await stored(p, KEY_DRAFT);
    rec('기존 저장 기록·작성 중 내용·채널 설정 그대로 (3단계 형식 호환)', (await raw(p, KEY_SAVED)) === JSON.stringify(oldSaved) && d.question === '세금 환급은 언제 받나요?' && d.best === 'claude' && d._rev === 3 && (await raw(p, KEY_CH)) === chBefore);
    await p.click('#nav-compare'); await sleep(200);
    rec('비교 화면 메뉴 4개 (답변 비교·답변 종합·사실 검증·출처 관리) · 하단 메뉴 4개 유지', (await p.$$eval('#rvNav .rv-tab', es => es.map(e => e.textContent.trim()).join('|'))) === '⚖️ 답변 비교|🧩 답변 종합|✅ 사실 검증|📚 출처 관리' && (await p.$$('.bottom-nav .nav-btn')).length === 4);
    rec('기존 답변·⭐·메모가 비교 화면에 그대로', (await p.inputValue(`${card('claude')} textarea`)) === '5월에 신청하면 6월에 받아요.' && await p.$eval(card('claude'), e => e.classList.contains('best')) && (await p.inputValue('#memo')) === '내 결론');
  }

  // ===== 2. 답변 비교 강화 =====
  {
    rec('답변 글자 수 표시', (await p.textContent(`${card('claude')} .counter`)) === '17자');
    rec('비교 선택: 답변 있는 것은 기본 선택 · 2개만 있어도 표시', (await p.isChecked(`${card('claude')} .pick`)) && (await p.textContent('#pickInfo')).includes('답변 2개 중 2개 선택됨'));
    await p.fill(`${card('claude')} .note`, '날짜가 구체적임'); await sleep(420);
    rec('답변별 메모 저장 (작성 중 내용)', (await stored(p, KEY_DRAFT)).notes.claude === '날짜가 구체적임');
    await p.uncheck(`${card('gemini')} .pick`); await sleep(420);
    rec('비교할 답변 선택 해제 → 저장', (await stored(p, KEY_DRAFT)).unpick.join() === 'gemini' && (await p.textContent('#pickInfo')).includes('1개 선택됨'));
    await p.click('#copyPicked'); await sleep(200);
    let c = await clip(p);
    rec('선택한 답변 복사 (선택한 것만 + 답변 메모)', c.includes('【Claude 답변】') && c.includes('(내 메모) 날짜가 구체적임') && !c.includes('Gemini'), c.split('\n').length + '줄');
    await p.click('#copyResult'); await sleep(200);
    c = await clip(p);
    rec('전체 답변 통합 복사 (모든 답변 + 결론, 기존 형식 유지)', c.includes('【질문】\n세금 환급은 언제 받나요?') && c.includes('【Gemini 답변】') && c.includes('【Claude 답변】 ⭐최고') && c.includes('【나의 결론】'));
    await p.click('.seg-btn[data-view="single"]'); await sleep(150);
    rec('AI별 개별 보기 (기존 하나씩 보기) 유지', await p.isVisible('#singleTabs') && await p.isVisible(card('claude')) && !(await p.isVisible(card('gemini'))));
    await p.click('.seg-btn[data-view="stack"]'); await sleep(150);
    rec('답변 전체 보기 유지', await p.isVisible(card('gemini')) && await p.isVisible(card('claude')));
    await p.check(`${card('gemini')} .pick`); await sleep(420);
  }

  // ===== 3. 답변 종합 (빠른 질문) =====
  let quickRid;
  {
    await rv(p, 'synth');
    const picks = await p.$$eval('#syPick input', es => es.map(e => e.id + ':' + e.checked));
    rec('종합할 답변 목록 = 답변 있는 AI만 (2개)', picks.join() === 'syPick-claude:true,syPick-gemini:true', picks.join());
    const modes = await p.$$eval('#syMode option', es => es.map(e => e.textContent));
    rec('종합 방식 6가지 (답변 2개 → “두 AI”로 표시)', modes.length === 6 && modes.includes('두 AI 답변의 장점만 모으기') && !modes.some(m => m.includes('세 AI')) && modes.includes('공통점과 차이점 분석') && modes.includes('부족한 내용 보완') && modes.includes('잘못된 정보 및 모순 찾기') && modes.includes('가장 적합한 답변 선정 요청') && modes.includes('새로운 통합 답변 작성 요청'));
    await p.selectOption('#syMode', 'diff');
    await p.click('#syBuild'); await sleep(200);
    const q = await p.inputValue('#syPrompt');
    rec('종합 질문: 원래 질문 + 선택한 답변 포함', q.includes('세금 환급은 언제 받나요?') && q.includes('5월에 신청하면 6월에 받아요.') && q.includes('보통 6월 말에 들어와요.') && q.includes('공통점과 차이점 분석'));
    rec('종합 질문 필수 지시 6가지', ['장점과 단점', '서로 다른 주장과 수치', '임의로 추가하지 마', "'확인 필요'로 표시", '조건을 그대로 유지', '사실로 확정하지 마'].every(x => q.includes(x)));
    rec('요청하지 않은 이미지 지시 없음', !/이미지/.test(q));
    rec('실제 분석 결과처럼 표시하지 않음 (안내 문구 · 받은 답변 칸 비어 있음)', (await p.textContent('#rvPanel-synth')).includes('앱이 답변을 직접 분석하지 않아요') && (await p.inputValue('#syAnswer')) === '' && (await rvAll(p)).length === 0);
    await p.fill('#syPrompt', q + '\n(고친 줄)');
    const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-sy-open="chatgpt"]')]);
    await sleep(200);
    rec('원하는 AI 선택 → 고친 종합 질문을 복사하고 그 AI 열기', pop.url().startsWith('https://chatgpt.com') && (await clip(p)).endsWith('(고친 줄)') && (await p.inputValue('#syAi')) === 'chatgpt');
    await pop.close();
    await saveSynth(p, 'chatgpt', '[가짜 종합] 공통: 6월 지급. 차이: 신청 시기.', '좋음');
    let s = await rvOf(p, 'synth');
    const d = await stored(p, KEY_DRAFT);
    quickRid = d.rid;
    rec('종합 결과 저장: AI·방식·질문·참고 답변·요청 질문·답변·메모·날짜', s.length === 1 && s[0].ai === 'chatgpt' && s[0].mode === 'diff' && s[0].question === '세금 환급은 언제 받나요?' && s[0].refs.join() === 'claude,gemini' && s[0].refAnswers.gemini === '보통 6월 말에 들어와요.' && s[0].prompt.endsWith('(고친 줄)') && s[0].answer.includes('[가짜 종합]') && s[0].memo === '좋음' && s[0].createdAt > 0 && s[0].updatedAt > 0);
    rec('빠른 질문 묶음 번호(rid)로 저장 · 작성 중 내용에 기록', !!quickRid && s[0].scope === 'q:' + quickRid);
    rec('종합 저장해도 원본 AI 답변·메모 그대로', d.answers.claude === '5월에 신청하면 6월에 받아요.' && d.answers.gemini === '보통 6월 말에 들어와요.' && d.answers.chatgpt === '' && d.memo === '내 결론');
    // 두 번째 종합 → 각각 보관
    await p.selectOption('#syMode', 'merge'); await p.click('#syBuild'); await sleep(150);
    await saveSynth(p, 'claude', '[가짜 종합 2] 장점 모음');
    s = await rvOf(p, 'synth');
    rec('여러 번 종합 → 각각 보관 · 목록 표시', s.length === 2 && (await p.$$('#syList .rv-item')).length === 2 && (await p.textContent('#syCount')) === '2개');
    // 다시 열어 수정
    const first = s.find(x => x.mode === 'diff');
    await p.click(`#syList [data-rv="${first.id}"] .rv-open-btn`); await sleep(200);
    rec('저장된 종합 결과 다시 열기 (방식·AI·답변·요청 질문 복원)', (await p.inputValue('#syAnswer')).includes('[가짜 종합]') && (await p.inputValue('#syMode')) === 'diff' && (await p.inputValue('#syAi')) === 'chatgpt' && (await p.inputValue('#syPrompt')).endsWith('(고친 줄)') && (await p.textContent('#syEditing')).includes('참고한 답변: Claude, Gemini'));
    await p.fill('#syMemo', '수정한 메모'); await p.click('#sySave'); await sleep(250);
    s = await rvOf(p, 'synth');
    rec('연 기록 수정 → 그 기록만 바뀜 (새로 늘지 않음)', s.length === 2 && s.find(x => x.id === first.id).memo === '수정한 메모' && s.find(x => x.id !== first.id).memo === '');
    // 붙여넣기 버튼
    await p.click('#syNew'); await sleep(100);
    await p.evaluate(() => navigator.clipboard.writeText('[가짜] 클립보드 종합'));
    await p.click('#syPaste'); await sleep(250);
    rec('받은 종합 답변 붙여넣기 버튼', (await p.inputValue('#syAnswer')) === '[가짜] 클립보드 종합');
    await p.fill('#syAnswer', '');
    await p.click('#sySave'); await sleep(150);
    rec('빈 종합 답변은 저장하지 않음', (await rvOf(p, 'synth')).length === 2 && (await toast(p)).includes('붙여넣으세요'));
  }

  // ===== 4. 사실 검증 요청 =====
  {
    await rv(p, 'check');
    const opts = await p.$$eval('#ckTarget option', es => es.map(e => e.value + '=' + e.textContent));
    rec('검증 대상: 원래 질문·개별 답변·종합 답변·직접 입력', opts.some(o => o.startsWith('question=')) && opts.some(o => o.startsWith('ans-claude=')) && opts.some(o => o.startsWith('ans-gemini=')) && opts.filter(o => o.startsWith('synth-')).length === 2 && opts.some(o => o.startsWith('custom=')), opts.join(' / '));
    await p.selectOption('#ckTarget', 'ans-gemini');
    await p.click('#ckBuild'); await sleep(200);
    const q = await p.inputValue('#ckPrompt');
    rec('검증 질문: 검증 대상 내용 + 원래 질문', q.includes('보통 6월 말에 들어와요.') && q.includes('[검토할 내용: Gemini 답변]') && q.includes('세금 환급은 언제 받나요?'));
    rec('검증 항목 10가지', ['사실관계 확인', '최신 정보', '숫자와 금액', '날짜와 신청 기간', '법률과 정부 정책', '공식 출처', '과장되거나 잘못된 표현', '확정된 정보와 예정', '확인되지 않은 정보', '수정이 필요한 내용'].every(x => q.includes(x)));
    rec('최신 정보를 확인할 수 없으면 확인 불가 표시 지시 · 출처 지어내기 금지', q.includes("'확인 불가'라고 표시") && q.includes('출처나 URL을 지어내지 마'));
    await p.selectOption('#ckTarget', 'custom');
    rec('직접 입력 선택 시 입력칸 표시', await p.isVisible('#ckCustom'));
    await p.fill('#ckCustom', '기초연금은 만 65세부터 받을 수 있다');
    await p.click('#ckBuild'); await sleep(150);
    rec('직접 입력한 내용으로 검증 질문', (await p.inputValue('#ckPrompt')).includes('기초연금은 만 65세부터 받을 수 있다'));
    await p.selectOption('#ckAi', 'gemini'); await p.fill('#ckAnswer', '[가짜 검증] 확인 필요: 소득 기준'); await p.fill('#ckMemo', '공단 확인 예정');
    await p.click('#ckSave'); await sleep(250);
    const c = await rvOf(p, 'check');
    rec('검증 결과 저장 (대상·질문·결과·메모·AI)', c.length === 1 && c[0].target === 'custom' && c[0].targetText === '기초연금은 만 65세부터 받을 수 있다' && c[0].ai === 'gemini' && c[0].answer.includes('[가짜 검증]') && c[0].memo === '공단 확인 예정' && c[0].prompt.includes('기초연금'));
    rec('검증 결과 저장해도 출처는 생기거나 확인 완료되지 않음', (await rvOf(p, 'source')).length === 0 && (await toast(p)).includes('사실로 확정되지 않아요'));
  }

  // ===== 5. 출처 관리 · 자동 승인 방지 =====
  {
    await rv(p, 'sources');
    await p.click('#srcAdd'); await sleep(150);
    rec('새 출처 기본 상태 = 미확인', await p.isChecked('#srcSt-unchecked'));
    await p.fill('#src-claim', '기초연금 대상은 만 65세 이상');
    await p.fill('#src-title', '기초연금 안내 (예시)');
    await p.fill('#src-org', '예시 기관');
    await p.fill('#src-url', 'javascript:alert(1)');
    await p.click('#srcSave'); await sleep(150);
    rec('http(s)가 아닌 URL은 저장 거부', await p.isVisible('#modal') && (await rvOf(p, 'source')).length === 0);
    await p.fill('#src-url', 'https://example.org/basic-pension');
    await p.fill('#src-published', '2026-01-02');
    await p.fill('#src-content', '자료에서 대상 연령 확인');
    await p.fill('#src-memo', '소득 기준은 따로');
    await p.click('#srcSave'); await sleep(250);
    let src = await rvOf(p, 'source');
    rec('출처 저장 (주장·제목·기관·URL·발표일·검증 내용·메모·상태)', src.length === 1 && src[0].claim === '기초연금 대상은 만 65세 이상' && src[0].org === '예시 기관' && src[0].url === 'https://example.org/basic-pension' && src[0].published === '2026-01-02' && src[0].content === '자료에서 대상 연령 확인' && src[0].memo === '소득 기준은 따로' && src[0].status === 'unchecked');
    rec('출처 목록: 상태 배지 · 안전한 링크(새 창, noopener)', (await p.textContent('#srcList .src-st')) === '미확인' && (await p.getAttribute('#srcList a.src-url', 'rel')) === 'noopener noreferrer' && (await p.getAttribute('#srcList a.src-url', 'target')) === '_blank');
    // 확인 완료: 확인창에서 취소 → 바뀌지 않음
    await p.click('#srcList .src-edit'); await sleep(150);
    await p.check('#srcSt-verified');
    p.dialogAnswer = false; p.dialogs = [];
    await p.click('#srcSave'); await sleep(200);
    p.dialogAnswer = true;
    rec('‘출처 확인 완료’는 직접 확인 질문 → 취소하면 바뀌지 않음', p.dialogs.some(d => d.includes('직접 열어 내용을 확인했나요')) && (await rvOf(p, 'source'))[0].status === 'unchecked' && await p.isVisible('#modal'));
    await p.click('#srcSave'); await sleep(250);
    src = await rvOf(p, 'source');
    rec('사용자가 확인하면 출처 확인 완료 · 확인 날짜 자동 기록', src[0].status === 'verified' && /^\d{4}-\d{2}-\d{2}$/.test(src[0].checkedAt) && (await p.textContent('#srcList .src-st')) === '출처 확인 완료');
    await p.click('#srcList .src-edit'); await sleep(150);
    await p.check('#srcSt-fix'); await p.click('#srcSave'); await sleep(250);
    rec('수정 필요로 변경', (await rvOf(p, 'source'))[0].status === 'fix');
    await p.click('#srcAdd'); await sleep(150);
    await p.fill('#src-claim', '두 번째 주장'); await p.check('#srcSt-needs'); await p.click('#srcSave'); await sleep(250);
    rec('출처 여러 개 · 상태별 개수', (await p.textContent('#srcStats')).includes('확인 필요 1') && (await p.textContent('#srcStats')).includes('수정 필요 1') && (await p.textContent('#srcCount')) === '2개');
    const id2 = (await rvOf(p, 'source')).find(x => x.claim === '두 번째 주장').id;
    await p.click(`#srcList [data-rv="${id2}"] .src-del`); await sleep(200);
    rec('출처 삭제 (확인 후)', (await rvOf(p, 'source')).length === 1);
  }

  // ===== 6. 저장함 · 다시 불러오기 =====
  {
    await rv(p, 'compare');
    await p.click('#saveResult'); await sleep(250);
    const sv = (await stored(p, KEY_SAVED)).find(x => x.question === '세금 환급은 언제 받나요?');
    rec('저장함 저장: 답변 메모·묶음 번호 함께 저장, 기존 기록 유지', sv && sv.notes && sv.notes.claude === '날짜가 구체적임' && sv.rid === quickRid && (await stored(p, KEY_SAVED)).some(x => x.id === 'old1'));
    p.dialogAnswer = true;
    await p.click('#newSession'); await sleep(250);
    await p.click('#nav-compare'); await sleep(150); await rv(p, 'synth');
    rec('새로 시작 → 다른 묶음이라 이전 종합 결과가 섞이지 않음', (await p.$$('#syList .rv-item')).length === 0);
    await p.click('#nav-saved'); await sleep(150);
    await p.click(`#savedList .saved-item:has-text("세금 환급") button:has-text("불러오기")`); await sleep(300);
    await rv(p, 'synth');
    rec('저장함에서 불러오면 그 질문의 종합 결과가 다시 보임', (await p.$$('#syList .rv-item')).length === 2 && (await p.inputValue(`${card('claude')} .note`)) === '날짜가 구체적임');
  }

  // ===== 7. 프로젝트 연동 · 단계별 분리 · 채널 규칙 =====
  let A, B;
  {
    await openCh(p, 'cooking-shorts');
    await addTopic(p, '두부 계란 덮밥');
    A = await createProject(p, 'cooking-shorts', 0);
    await setAns(p, 'claude', 'A기획-Claude');
    await setAns(p, 'gemini', 'A기획-Gemini');
    await rv(p, 'synth');
    await p.selectOption('#syMode', 'new');
    await p.click('#syBuild'); await sleep(150);
    const q = await p.inputValue('#syPrompt');
    rec('프로젝트 종합 질문: 채널 제작 규칙·고정 문구 유지 · 주제 포함', q.includes('[채널 제작 규칙]') && q.includes('[영상 · 정항공샷 90도]') && q.includes('포멧 : 요리') && q.includes('두부 계란 덮밥') && q.includes('[채널 제작 규칙]을 그대로 유지'));
    rec('요리 채널 검토 기준 (계량·조리 시간·순서·식품 안전)', ['재료 계량', '조리 시간', '조리 순서', '식품 안전'].every(x => q.includes(x)));
    await saveSynth(p, 'claude', '[가짜] A 기획 종합');
    await rv(p, 'check'); await p.selectOption('#ckTarget', { index: 1 }); await p.click('#ckBuild'); await sleep(150);
    await p.fill('#ckAnswer', '[가짜] A 기획 검증'); await p.click('#ckSave'); await sleep(250);
    await rv(p, 'sources'); await p.click('#srcAdd'); await sleep(150);
    await p.fill('#src-claim', '두부는 단백질이 많다'); await p.fill('#src-title', '식품 자료(예시)'); await p.click('#srcSave'); await sleep(250);
    const all = await rvAll(p);
    rec('프로젝트 단계 범위로 저장 (p:프로젝트:단계)', all.filter(r => r.scope === `p:${A}:plan`).length === 3);
    await p.click('#projBarCmp'); await sleep(250);
    rec('프로젝트 화면에 이 단계 종합·검증·출처 수', (await p.textContent('#pjReviewInfo')).includes('종합 결과 1개 · 검증 결과 1개 · 출처 1개'));
    await step(p, 'research');
    await p.click('#pjSynth'); await sleep(250);
    rec('다른 단계 → 종합 결과가 섞이지 않음 · 프로젝트 화면에서 바로 답변 종합 열기', await p.isVisible('#rvPanel-synth') && (await p.$$('#syList .rv-item')).length === 0);
    await p.click('#projBarCmp'); await sleep(250);
    await step(p, 'script');
    rec('다음 단계 맞춤 질문 참고 목록에 이전 단계 종합·검증·출처', (await p.$$eval('#cpRefSrc-plan option', es => es.map(e => e.value))).join() .includes('synth,check,sources'));
    await p.check('#cpRef-plan'); await p.selectOption('#cpRefSrc-plan', 'synth');
    await p.click('#cpBuild'); await sleep(200);
    let cq = await p.inputValue('#cpPreview');
    rec('맞춤 질문에 이전 단계 종합 결과 선택 포함 · 고정 문구 유지', cq.includes('[가짜] A 기획 종합') && cq.includes('최근 종합 결과') && cq.includes('포멧 : 요리'));
    await p.selectOption('#cpRefSrc-plan', 'sources'); await p.click('#cpBuild'); await sleep(200);
    cq = await p.inputValue('#cpPreview');
    rec('맞춤 질문에 출처 목록 포함 (사용자가 정한 상태 그대로)', cq.includes('[미확인] 두부는 단백질이 많다'));
    // 다른 프로젝트
    B = await createProject(p, 'cooking-shorts', undefined, '참치 김밥');
    await p.click('#pjSynth'); await sleep(250);
    rec('다른 프로젝트 → 종합 결과 섞이지 않음', (await p.$$('#syList .rv-item')).length === 0);
    rec('프로젝트 단계 이동·종합·검증 저장으로 주제 제작 상태 그대로', (await topics(p, 'cooking-shorts'))[0].status === 'todo');
    // 복제
    await p.click('#nav-home'); await p.click('#projAll'); await sleep(150);
    await p.click(`#projList [data-project="${A}"] .pj-more`); await sleep(150); await p.click('#pmCopy'); await sleep(300);
    const C = (await projects(p)).find(x => x.id !== A && x.id !== B);
    const rvs = await rvAll(p);
    rec('프로젝트 복제 → 종합·검증·출처도 사본으로 (원본 유지)', rvs.filter(r => r.scope === `p:${C.id}:plan`).length === 3 && rvs.filter(r => r.scope === `p:${A}:plan`).length === 3);
    // 삭제해도 다른 데이터 보존
    const tpBefore = await raw(p, KEY_TP), svBefore = await raw(p, KEY_SAVED);
    await p.click(`#projList [data-project="${C.id}"] .pj-more`); await sleep(150); await p.click('#pmDelete'); await sleep(150); await p.click('#pdConfirm'); await sleep(250);
    rec('프로젝트 삭제 → 채널·주제·저장함·다른 프로젝트 종합 그대로', (await raw(p, KEY_TP)) === tpBefore && (await raw(p, KEY_SAVED)) === svBefore && (await rvAll(p)).filter(r => r.scope === `p:${A}:plan`).length === 3);
  }

  // ===== 8. 채널별 검증 기준 · 고정 규칙 =====
  {
    const r = await p.evaluate(() => {
      const X = window.ATS_CH, out = {};
      ['senior-tips', 'senior-policy', 'salary-lab', 'cooking-shorts', 'history-shorts', 'audio-drama'].forEach(id => {
        const ch = X.defaultById(id); ch.builtin = id;
        out[id] = { synth: X.SYNTH_MODES.map(m => X.buildSynthPrompt(ch, { mode: m.id, question: '질문', answers: [{ name: 'Claude', text: '답' }] })), check: X.buildCheckPrompt(ch, { label: '답변', text: '내용', question: '질문' }) };
      });
      const custom = { id: 'c-x', name: '내 채널', field: '건강', verify: true, format: 'shorts' };
      out.custom = X.buildCheckPrompt(custom, { label: '답변', text: '내용' });
      out.customNo = X.buildCheckPrompt({ id: 'c-y', name: '다른 채널', field: '여행', verify: false }, { label: '답변', text: '내용' });
      out.quick = X.buildSynthPrompt(null, { mode: 'merge', question: 'Q', answers: [{ name: 'Claude', text: 'A' }] });
      return out;
    });
    rec('시니어 생활꿀팁: 실생활 적용·안전성·쉬운 설명', ['실생활 적용', '안전성', '이해하기 쉬운'].every(x => r['senior-tips'].check.includes(x)));
    rec('정책·지원금: 최신 공식 자료·지원 금액·대상·신청 기간·확정/예정 구분', ['최신 공식 자료', '지원 금액', '지원 대상', '신청 기간', '확정된 정책과 예정'].every(x => r['senior-policy'].check.includes(x)));
    rec('경제사전: 용어 정확성·계산 오류·세금/금융 제도 + 쇼츠포멧 : 3번 유지', ['경제용어', '계산', '세금·금융 제도'].every(x => r['salary-lab'].check.includes(x)) && r['salary-lab'].synth.every(q => q.includes('쇼츠포멧 : 3번')) && r['salary-lab'].check.includes('쇼츠포멧 : 3번'));
    rec('요리: [영상 · 정항공샷 90도] · 포멧 : 요리 (모든 종합 방식·검증)', r['cooking-shorts'].synth.concat([r['cooking-shorts'].check]).every(q => q.includes('[영상 · 정항공샷 90도]') && q.includes('포멧 : 요리')));
    rec('역사: 사실·인물·연도·기록과 추측 구분', ['역사적 사실', '인물', '연도', '기록(사료)', '추측'].every(x => r['history-shorts'].check.includes(x)));
    const ad = r['audio-drama'];
    rec('오디오 드라마: 사실 검증 대신 설정 일관성 검토 (인물·사건·시간·모순)', ad.check.includes('허구의 이야기') && ['등장인물 설정', '사건 연결', '시간 흐름', '이야기 모순'].every(x => ad.check.includes(x)) && !ad.check.includes('사실관계 확인'));
    rec('오디오 드라마: 완결본 → 승인 → 분할 원칙 유지', ad.synth.concat([ad.check]).every(q => q.includes('전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작')));
    rec('새 채널: 사실 검증 필수 설정 반영', r.custom.includes('사실 검증 필수 채널') && r.custom.includes('건강') && !r.customNo.includes('사실 검증 필수 채널') && r.customNo.includes('여행'));
    rec('빠른 질문(채널 없음)도 종합 질문 생성', r.quick.includes('[원래 질문]') && !r.quick.includes('[채널 제작 규칙]'));
    const allText = Object.values(r).map(v => typeof v === 'string' ? v : v.synth.join('\n') + v.check).join('\n');
    rec('어느 질문에도 요청하지 않은 이미지 지시 없음', !/이미지/.test(allText));
  }

  // ===== 9. 여러 탭 =====
  {
    const p2 = await open(ctx, '#compare');
    await sleep(200);
    // 탭1: 프로젝트 A 기획 단계, 탭2도 같은 작성 내용을 따라감 → 같은 범위
    await p.click('#nav-home'); await p.click('#projAll'); await sleep(150);
    await p.click(`#projList [data-project="${A}"] .proj-item`); await sleep(250); await step(p, 'plan');
    await p.click('#pjSources'); await sleep(250);
    await p2.reload(); await sleep(300); await rv(p2, 'sources');
    rec('두 탭이 같은 단계의 출처 목록을 봄', (await p2.$$('#srcList .src-item')).length === 1);
    const sid = (await rvOf(p, 'source')).find(r => r.scope === `p:${A}:plan`).id;
    await p.click(`#srcList [data-rv="${sid}"] .src-edit`); await sleep(150);
    await p2.click(`#srcList [data-rv="${sid}"] .src-edit`); await sleep(150);
    await p2.fill('#src-memo', '탭2 메모'); await p2.click('#srcSave'); await sleep(250);
    p.dialogAnswer = false; p.dialogs = [];
    await p.fill('#src-memo', '탭1 메모'); await p.click('#srcSave'); await sleep(250);
    p.dialogAnswer = true;
    rec('같은 출처를 두 탭에서 고치면 확인창 → 취소하면 다른 탭 내용 유지', p.dialogs.some(d => d.includes('다른 탭에서 이 기록이 바뀌었어요')) && (await rvAll(p)).find(r => r.id === sid).memo === '탭2 메모');
    await closeModal(p);
    await sleep(200);
    rec('다른 탭에서 바꾼 출처가 이 탭 목록에도 반영', (await p.textContent(`#srcList [data-rv="${sid}"]`)).includes('탭2 메모'));
    const n0 = (await rvAll(p)).length;
    await saveSynth(p, 'claude', '[가짜] 탭1 종합');
    await saveSynth(p2, 'gemini', '[가짜] 탭2 종합');
    const l = await rvAll(p);
    rec('두 탭에서 각각 종합 결과를 저장해도 덮어쓰지 않음', l.length === n0 + 2 && l.some(r => r.answer === '[가짜] 탭1 종합') && l.some(r => r.answer === '[가짜] 탭2 종합'));
    await p2.close();
  }

  // ===== 10. 저장 실패 =====
  {
    const before = await raw(p, KEY_RV);
    await p.evaluate(k => { const o = Storage.prototype.setItem; window.__o = o; Storage.prototype.setItem = function (a, v) { if (a === k) throw new Error('QuotaExceededError'); return o.call(this, a, v); }; }, KEY_RV);
    await rv(p, 'synth'); await p.click('#syNew'); await p.fill('#syAnswer', '저장 실패 종합'); await p.click('#sySave'); await sleep(250);
    rec('저장 실패 → 기존 종합·검증·출처 그대로 + 안내 + 입력 내용 유지', (await raw(p, KEY_RV)) === before && (await toast(p)).includes('저장') && (await p.inputValue('#syAnswer')) === '저장 실패 종합');
    await p.evaluate(() => { Storage.prototype.setItem = window.__o; });
    await p.fill('#syAnswer', '');
  }

  // ===== 11. 백업 · 복원 =====
  {
    await p.click('#nav-saved'); await sleep(150);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
    const fullPath = path.join(OUT, 's4-full.json'); await dl.saveAs(fullPath);
    const data = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    const cur = await rvAll(p);
    rec('전체 백업에 종합·검증·출처 포함 (기존 항목도 그대로)', data.review && data.review.list.length === cur.length && data.review.list.some(r => r.kind === 'source' && r.status === 'fix') && data.projects.list.length >= 2 && data.items.some(s => s.id === 'old1') && data.channels.list.length >= 6);
    rec('백업 결과 표시에 종합·검증·출처 개수', (await p.textContent('#backupStatus')).includes('종합·검증·출처 ' + cur.length + '개'));
    const c2 = await newCtx(b);
    const q = await open(c2, '#saved');
    await q.setInputFiles('#importFile', fullPath); await sleep(300);
    const mt = await modalText(q);
    rec('불러오기 미리보기에 종합·검증·출처 표시', mt.includes('종합·검증·출처 ' + cur.length + '개') && await q.isChecked('#impReview'), mt.slice(0, 200));
    await q.click('#modalOk'); await sleep(300);
    const ql = await rvAll(q);
    rec('복원: 종합·검증·출처와 출처 상태 그대로', ql.length === cur.length && JSON.stringify(ql.map(r => [r.id, r.status || '', r.answer || ''])) === JSON.stringify(cur.map(r => [r.id, r.status || '', r.answer || ''])));
    await closeModal(q);
    await q.setInputFiles('#importFile', fullPath); await sleep(300);
    rec('같은 백업 다시 불러오기 → 새 내용 없음 (중복 추가 안 함)', (await modalText(q)).includes('새로 불러올 내용이 없어요') && (await rvAll(q)).length === cur.length);
    await closeModal(q);
    // 지금 내용과 다른 항목은 덮어쓰지 않음
    const changed = JSON.parse(JSON.stringify(data));
    const tgt = changed.review.list.find(r => r.kind === 'source');
    tgt.status = 'verified'; tgt.memo = '백업 속 다른 내용';
    changed.review.list.push({ id: 'ynewone1', kind: 'synth', scope: 'q:rtestscope', ai: 'claude', mode: 'merge', answer: '[가짜] 새로 온 종합', question: 'q', refs: ['claude'], refAnswers: { claude: 'a' } });
    changed.review.list.push({ id: 'ybadone1', kind: 'synth', scope: '../bad', answer: 'x' });
    const chPath = path.join(OUT, 's4-changed.json'); fs.writeFileSync(chPath, JSON.stringify(changed));
    await q.setInputFiles('#importFile', chPath); await sleep(300);
    await q.click('#modalOk'); await sleep(300);
    const ql2 = await rvAll(q);
    rec('불러오기는 추가만: 지금 출처 상태를 바꾸지 않고 새 항목만 더함 (잘못된 항목 무시)', ql2.find(r => r.id === tgt.id).status === 'fix' && ql2.length === cur.length + 1 && ql2.some(r => r.id === 'ynewone1') && !ql2.some(r => r.id === 'ybadone1'));
    await closeModal(q);
    // 3단계 백업(종합 없음) 호환
    const oldPath = path.join(OUT, 's4-v3.json');
    fs.writeFileSync(oldPath, JSON.stringify({ app: 'ai-triple-studio', version: 2, kind: 'full', exportedAt: new Date().toISOString(), items: [{ id: 'v3item', createdAt: 1700000004000, question: '3단계 백업 질문', answers: { claude: 'a', chatgpt: '', gemini: '' } }], channels: { list: [] }, projects: { list: [] }, prompts: { list: [] } }));
    const rvBefore = await raw(q, KEY_RV);
    await q.setInputFiles('#importFile', oldPath); await sleep(300); await q.click('#modalOk'); await sleep(300);
    rec('종합 없는 3단계 백업도 그대로 불러옴', (await stored(q, KEY_SAVED)).some(s => s.id === 'v3item') && (await raw(q, KEY_RV)) === rvBefore);
    await closeModal(q);
    const v1Path = path.join(OUT, 's4-v1.json');
    fs.writeFileSync(v1Path, JSON.stringify([{ id: 'v1item', createdAt: 1600000000000, question: '1.0 질문', answers: { claude: 'x', chatgpt: '', gemini: '' } }]));
    await q.setInputFiles('#importFile', v1Path); await sleep(300); await q.click('#modalOk'); await sleep(300);
    rec('1.0 백업도 그대로 불러옴', (await stored(q, KEY_SAVED)).some(s => s.id === 'v1item') && (await raw(q, KEY_RV)) === rvBefore);
    await closeModal(q);
    // 종합 저장 실패 → 모든 키 원래대로
    const snap = await q.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
    const fail = JSON.parse(JSON.stringify(data));
    fail.review.list.push({ id: 'yfailone', kind: 'synth', scope: 'q:rfail', ai: 'claude', mode: 'merge', answer: '[가짜] 실패', refs: [] });
    fail.items.push({ id: 'failitem', createdAt: 1700000005000, question: '실패 질문', answers: { claude: 'b', chatgpt: '', gemini: '' } });
    const failPath = path.join(OUT, 's4-fail.json'); fs.writeFileSync(failPath, JSON.stringify(fail));
    await q.setInputFiles('#importFile', failPath); await sleep(300);
    await q.evaluate(k => { const o = Storage.prototype.setItem; window.__o = o; Storage.prototype.setItem = function (a, v) { if (a === k) throw new Error('QuotaExceededError'); return o.call(this, a, v); }; }, KEY_RV);
    await q.click('#modalOk'); await sleep(300);
    await q.evaluate(() => { Storage.prototype.setItem = window.__o; });
    const snap2 = await q.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])));
    rec('불러오기 중 종합 저장 실패 → 모든 데이터 원래대로', snap === snap2);
    await closeModal(q);
    rec('불러오기 중 콘솔 오류 없음', q.errs.length === 0, q.errs.join(' / '));
    await c2.close();
  }

  // ===== 12. 손상된 데이터 =====
  {
    const c4 = await newCtx(b);
    const s = await open(c4);
    await s.evaluate(k => localStorage.setItem(k, '{깨진 종합'), KEY_RV);
    await s.reload(); await sleep(300);
    rec('읽을 수 없는 종합·검증 데이터 → 원본 따로 보관하고 안내', (await raw(s, 'ats.review.corrupt.v1')) === '{깨진 종합' && (await toast(s)).includes('종합·검증·출처'));
    await s.click('#nav-compare'); await sleep(150);
    await s.fill(`${card('claude')} textarea`, '답'); await sleep(400);
    await saveSynth(s, 'claude', '[가짜] 손상 후 종합');
    rec('손상 후에도 종합 저장 동작 · 오류 없음', (await rvAll(s)).length === 1 && s.errs.length === 0, s.errs.join('/'));
    await c4.close();
  }

  // ===== 13. 갤럭시 화면 크기별 · 라이트/다크 =====
  {
    const sizes = [['Z Fold 접은 화면', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼친 화면', 884, 1104]];
    const keys = [KEY_RV, KEY_PJ, KEY_TP, KEY_DRAFT];
    const vals = {}; for (const k of keys) vals[k] = await raw(p, k);
    for (const [name, w, h] of sizes) {
      for (const theme of ['light', 'dark']) {
        const c7 = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: theme });
        const g = await open(c7);
        await g.evaluate(v => { Object.keys(v).forEach(k => v[k] !== null && localStorage.setItem(k, v[k])); }, vals);
        await g.evaluate(k => { const t = JSON.parse(localStorage.getItem(k)); const s = t.list.find(r => r.kind === 'source'); if (s) { s.url = 'https://example.org/' + 'very-long-path-segment-'.repeat(6); s.claim = '아주 긴 주장 예시: 기초연금과 국민연금을 함께 받을 때 감액되는 기준과 예외 조건 총정리'; } localStorage.setItem(k, JSON.stringify(t)); }, KEY_RV);
        await g.reload(); await sleep(300);
        const issues = [];
        const check = async label => {
          const ov = await g.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          if (ov > 0) issues.push(label + ' 가로넘침 ' + ov + 'px');
          const bad = await g.$$eval('.tab-panel.active button, .tab-panel.active select, .tab-panel.active input[type=checkbox], .tab-panel.active input[type=text], .modal:not(.hidden) button, .modal:not(.hidden) input[type=radio]', es => es.filter(e => e.getClientRects().length && !e.closest('.hidden')).map(e => {
            const t = (e.type === 'checkbox' || e.type === 'radio') ? e.closest('label') : e;
            const r = t.getBoundingClientRect();
            return [(e.textContent || e.id || e.className).trim().slice(0, 14), Math.round(r.width), Math.round(r.height), e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1];
          }).filter(([, bw, bh, cut]) => bw < 44 || bh < 44 || cut));
          if (bad.length) issues.push(label + ': ' + bad.slice(0, 4).map(x => x.join(':')).join(', '));
        };
        await g.click('#nav-compare'); await sleep(200);
        await check('답변 비교');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s4-${theme}-compare.png`), fullPage: true });
        await rv(g, 'synth'); await g.click('#syBuild'); await sleep(150);
        await g.evaluate(() => window.scrollTo(0, 0));
        await check('답변 종합');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s4-${theme}-synth.png`), fullPage: true });
        await rv(g, 'check'); await g.click('#ckBuild'); await sleep(150);
        await check('사실 검증');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s4-${theme}-check.png`), fullPage: true });
        await rv(g, 'sources');
        await check('출처 관리');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s4-${theme}-sources.png`), fullPage: true });
        await g.click('#srcAdd'); await sleep(150);
        await check('출처 입력 창');
        if (w === 360) await g.screenshot({ path: path.join(OUT, `s4-${theme}-srcedit.png`) });
        await closeModal(g);
        rec(`화면 ${name} (${w}px, ${theme === 'light' ? '라이트' : '다크'}): 넘침·잘림·작은 버튼 없음`, issues.length === 0 && g.errs.length === 0, issues.concat(g.errs).join(' | ') || '이상 없음');
        await c7.close();
      }
    }
  }

  rec('콘솔 오류 없음(전체)', p.errs.length === 0, p.errs.join(' / '));
  await ctx.close();
  await b.close();
  finish(results, 'stage4');
})().catch(e => { console.error('TEST CRASH', e); finish(results, 'stage4'); process.exit(1); }); // 브라우저가 열린 채 멈추지 않게 바로 종료
