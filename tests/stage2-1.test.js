/* 2.0 2-1단계 테스트: 채널 관리 · 채널별 설정 · 기본 질문 반영 · 데이터 보호 · 여러 탭 · 백업/복원 · 화면
 * 실행: node tests/run-all.js stage2-1  (README의 '테스트 실행 방법' 참고)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터 없음) */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { BASE, ORIGIN, OUT, fileUrl, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_CH = 'ats.channels.v1', KEY_SAVED = 'ats.saved.v1', KEY_DRAFT = 'ats.draft.v1', KEY_PREFS = 'ats.prefs.v1';
const DEFAULT_IDS = ['senior-tips', 'senior-policy', 'salary-lab', 'cooking-shorts', 'history-shorts', 'audio-drama'];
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
  p.setDefaultTimeout(8000); // 한 단계가 막혀도 전체가 오래 멈추지 않게
  p.errs = []; p.dialogs = []; p.dialogAnswer = true;
  p.on('pageerror', e => p.errs.push(e.message));
  p.on('console', m => (m.type() === 'error' || /Content.Security.Policy|Refused to/i.test(m.text())) && p.errs.push(m.text()));
  p.on('dialog', d => { p.dialogs.push(d.message()); p.dialogAnswer ? d.accept() : d.dismiss(); });
  await p.goto(BASE + hash); await p.waitForTimeout(300);
  return p;
}
const stored = (p, k) => p.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), k);
const chs = async p => (await stored(p, KEY_CH)).list;
const activeTab = p => p.$eval('.tab-panel.active', e => e.id);
const homeNames = p => p.$$eval('#channelGrid .ch-card:not(.ch-add) .ch-name', es => es.map(e => e.textContent));
const toast = p => p.textContent('#toast');

async function goHome(p) { await p.click('#nav-home'); await sleep(120); }
async function goManage(p) { await goHome(p); await p.click('#openManage'); await sleep(150); }
// 설정 화면의 항목 채우기 (접힌 묶음은 펼침)
async function setField(p, k, v) {
  const id = '#f-' + k.replace(/\./g, '-');
  const sec = await p.$(`[data-wrap="${k}"]`);
  const secId = await sec.evaluate(e => e.closest('.fold-sec').id);
  if ((await p.getAttribute(`#${secId} .fold-btn`, 'aria-expanded')) !== 'true') await p.click(`#${secId} .fold-btn`);
  const tag = await p.$eval(id, e => e.tagName + ':' + (e.type || ''));
  if (tag.startsWith('SELECT')) await p.selectOption(id, v);
  else if (tag.endsWith('checkbox')) await p.setChecked(id, v);
  else await p.fill(id, v);
}
async function createChannel(p, fields) {
  await goManage(p);
  await p.click('#manageAdd'); await sleep(150);
  for (const [k, v] of Object.entries(fields)) await setField(p, k, v);
  await p.click('#chEditSave'); await sleep(250);
}
async function openChannelHash(p, id) { await p.evaluate(h => { location.hash = h; }, '#channel/' + id); await sleep(200); }
async function promptFor(p, id, task, topic = '테스트주제') {
  await openChannelHash(p, id);
  await openTools(p); await p.fill('#chTopic', topic);
  await openTools(p); await p.click(`.task-btn[data-task="${task}"]`); await sleep(150);
  return p.inputValue('#question');
}
async function importFile(p, file, opts = {}) {
  await p.setInputFiles('#importFile', file); await sleep(300);
}
async function modalText(p) { return (await p.isVisible('#modal')) ? (await p.textContent('#modalTitle')) + ' ' + (await p.textContent('#modalBody')) : ''; }
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }

async function openTools(p, sel) { // 2.1.1: 접어 둔 칸(채널 작업 메뉴·채널 정보·더 보기)을 사용자처럼 펼친 뒤 사용
  if (!sel) sel = '#chTools';
  for (let i = 0; i < 3; i++) {
    const s = await p.evaluate(q => { const e = document.querySelector(q); if (!e) return ''; const ds = []; for (let d = e.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) if (!d.open) ds.unshift(d); if (e.tagName === 'DETAILS' && !e.open) ds.push(e); const d = ds[0]; if (!d || !d.id && !d.querySelector('summary')) return ''; if (!d.id) d.id = 'x-fold-' + Math.random().toString(36).slice(2, 8); return d.offsetParent !== null ? '#' + d.id + ' > summary' : ''; }, sel);
    if (!s) return; await p.click(s); await p.waitForTimeout(80);
  }
}
(async () => {
  const b = await chromium.launch();

  // ===== 1. 처음 실행: 기본 채널 6개 등록, 기존 저장 데이터 유지 =====
  {
    const oldDraft = { question: '예전 작성 중 질문', answers: { claude: '답' }, memo: '', best: null };
    const oldSaved = [{ id: 'old1', createdAt: 1765000000000, question: '예전 저장 질문', answers: { claude: 'a' }, best: null, memo: '' },
      { id: 'old2', createdAt: 1765000001000, question: '1단계 채널 기록', answers: {}, best: null, memo: '', channel: 'history-shorts', task: 'idea' }];
    const oldPrefs = { theme: 'dark', prefill: false, enabled: { claude: true, chatgpt: false, gemini: true }, view: 'stack', single: 'claude' };
    const ctx = await newCtx(b, { storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [
      { name: KEY_DRAFT, value: JSON.stringify(oldDraft) }, { name: KEY_SAVED, value: JSON.stringify(oldSaved) }, { name: KEY_PREFS, value: JSON.stringify(oldPrefs) }] }] } });
    const p = await open(ctx);
    const st = await stored(p, KEY_CH);
    rec('처음 실행: 채널 설정을 별도 키(ats.channels.v1)에 등록', !!st && Array.isArray(st.list));
    rec('기본 채널 6개 그대로 등록 (순서 유지)', JSON.stringify(st.list.map(c => c.id)) === JSON.stringify(DEFAULT_IDS), st.list.map(c => c.name).join(','));
    rec('기본 채널은 기본값 표시(builtin)·처음 한 번 등록 기록', st.list.every(c => c.builtin === c.id) && JSON.stringify(st.seeded) === JSON.stringify(DEFAULT_IDS));
    rec('기존 작성 중 내용 유지', (await stored(p, KEY_DRAFT)).question === '예전 작성 중 질문');
    rec('기존 저장 기록 유지', JSON.stringify((await stored(p, KEY_SAVED)).map(i => i.id)) === '["old1","old2"]');
    rec('기존 설정 유지', JSON.stringify(await stored(p, KEY_PREFS)) === JSON.stringify(oldPrefs));
    rec('홈에 채널 6개 + 새 채널 추가 카드', (await homeNames(p)).length === 6 && await p.isVisible('#chAddCard'));
    rec('1단계 채널 기록 이름 표시 유지', (await p.textContent('#recentList')).includes('역사 쇼츠'));
    const keysBefore = await p.evaluate(() => Object.keys(localStorage).sort().join(','));
    await p.reload(); await sleep(250);
    rec('다시 열어도 기본 채널을 또 등록하지 않음', (await chs(p)).length === 6 && (await stored(p, KEY_CH))._rev === st._rev);
    // 2.1: 화면 위치만 기억하는 새 키(ats.ui.v1)는 다시 열 때 생길 수 있음 → 기존 키는 그대로인지 비교
    rec('기존 저장소 키를 지우거나 바꾸지 않음', (await p.evaluate(() => Object.keys(localStorage).filter(k => k !== 'ats.ui.v1').sort().join(','))) === keysBefore.split(',').filter(k => k !== 'ats.ui.v1').join(',') && keysBefore.includes(KEY_SAVED) && keysBefore.includes(KEY_DRAFT), keysBefore);
    rec('콘솔 오류 없음(1)', p.errs.length === 0, p.errs.join(' / '));
    await ctx.close();
  }

  // ===== 2. 기본 채널 제작 규칙: 정확한 문구와 1단계 규칙 유지 =====
  const ctx = await newCtx(b);
  let p = await open(ctx);
  {
    const q1 = await promptFor(p, 'salary-lab', 'script');
    rec('경제사전 대본: 마지막 줄 “쇼츠포멧 : 3번” 정확히', q1.includes('대본의 마지막 줄은 반드시 다음 문구 그대로: 쇼츠포멧 : 3번') && q1.includes('20~30대 직장인') && q1.includes('50~60초'));
    const q2 = await promptFor(p, 'cooking-shorts', 'script');
    rec('요리 대본: “[영상 · 정항공샷 90도]”·“포멧 : 요리” 정확히', q2.includes('모든 촬영 지시는 반드시 다음 표기 그대로: [영상 · 정항공샷 90도]') && q2.includes('반드시 다음 문구 그대로: 포멧 : 요리') && q2.includes('5분 이내'));
    const q3 = await promptFor(p, 'audio-drama', 'script');
    rec('오디오 드라마: “전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작”', q3.includes('전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작') && q3.includes('승인 전에는 회차별 분할본을 쓰지 마') && q3.includes('50~65세 여성 중심'));
    rec('오디오 드라마 채널 화면에 원칙 표시', (await p.$$eval('#chRules li', es => es.map(e => e.textContent))).includes('전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작'));
    const q4 = await promptFor(p, 'history-shorts', 'script');
    rec('역사 대본: 5단계·사실 검증·검증 완료 단정 금지', q4.includes('1) 후킹  2) 배경  3) 전개  4) 정리  5) 엔딩') && q4.includes('[확인 필요]') && q4.includes('"검증 완료"'));
    const q5 = await promptFor(p, 'senior-policy', 'research');
    rec('정책 자료 조사: 확정/예정 구분·공식 출처', q5.includes('[확정] 또는 [예정]') && q5.includes('공식 확인처') && q5.includes('기준 날짜'));
    // 1단계 원본 질문의 모든 줄이 새 질문에 남아 있는지 (역할 소개 등 공통 형식으로 바뀐 첫 문장만 예외)
    const orig = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'stage1-prompts.json'), 'utf8')).prompts;
    const reworded = /^(너는 .*(기획자|작가)야\.|".*".*(만들기 위해|위해 아래|제작을 위해|대본을 써 줘|제목과 썸네일 문구를 만들어 줘)|아래 .*정리해 줘\.|아래 오디오 드라마의 인물과 전체 구성을 설계해 줘\.|대상: 50~65세 여성, 현실적인 가족 갈등과 통쾌한 반전\.|목표: 약 50분 낭독 분량|확정된 정책과 예정 정책을 대본 안에서|출처·메모·\[확인 필요\] 설명은 대본 앞에|재료 목록·메모 등 대본 밖의 내용은 대본 앞에)/;
    const norm = l => l.trim().replace(/^(- |\d+[.)] ?)/, '').trim();
    const missing = [];
    const built = await p.evaluate(() => { const o = {}; window.ATS_CH.defaults().forEach(c => { o[c.id] = {}; window.ATS_CH.TASK_IDS.forEach(t => { o[c.id][t] = window.ATS_CH.buildPrompt(c, t, '{주제}'); }); }); return o; });
    for (const id of Object.keys(orig)) for (const t of Object.keys(orig[id])) {
      const now = built[id][t].split('\n').map(norm).join('\n');
      orig[id][t].split('\n').map(norm).filter(Boolean).forEach(l => {
        if (now.includes(l)) return;
        if (reworded.test(l)) return;
        // 한 줄에 합쳐져 있던 문장은 나뉘어 있어도 각각 있으면 통과
        if (l.split(/(?<=[.다요])\s+/).every(part => now.includes(part.trim()))) return;
        missing.push(id + '/' + t + ': ' + l);
      });
    }
    rec('1단계 기본 질문의 제작 규칙 줄 누락 없음 (24개 질문)', missing.length === 0, missing.slice(0, 5).join(' | ') || '누락 0');
    const tasks = await p.evaluate(() => window.ATS_CHANNELS.map(c => c.tasks.map(t => t.title).join('/')));
    rec('기본 채널 작업 이름 유지 (예: 역사 주제 아이디어 10개)', tasks[4].includes('역사 주제 아이디어 10개') && tasks[5].includes('전체 완결본 대본'));
  }

  // ===== 3. 새 채널 추가 (이름만 필수) =====
  {
    await goManage(p);
    await p.click('#manageAdd'); await sleep(150);
    rec('새 채널 설정 화면 열림', (await activeTab(p)) === 'tab-chedit' && (await p.textContent('#chEditTitle')).includes('새 채널'));
    await p.click('#chEditSave'); await sleep(150);
    rec('이름 없이 저장 → 안내하고 저장하지 않음', (await activeTab(p)) === 'tab-chedit' && (await p.textContent('#chEditNotice')).includes('채널 이름') && (await chs(p)).length === 6);
    await p.fill('#f-name', '건강 상식 쇼츠');
    await p.click('#chEditSave'); await sleep(250);
    const list = await chs(p);
    const nc = list[list.length - 1];
    rec('이름만 입력해도 새 채널 저장', list.length === 7 && nc.name === '건강 상식 쇼츠' && !nc.builtin);
    rec('저장 후 새 채널 화면으로 이동 + 작업 4가지', (await activeTab(p)) === 'tab-channel' && (await p.$$('.task-btn')).length === 4 && (await p.textContent('#chName')) === '건강 상식 쇼츠');
    const titles = await p.$$eval('.task-btn .t-title', es => es.map(e => e.textContent));
    rec('새 채널 작업: 주제 아이디어·자료 조사·대본 초안·제목·썸네일 문구', JSON.stringify(titles) === JSON.stringify(['주제 아이디어', '자료 조사', '대본 초안', '제목·썸네일 문구']), titles.join(','));
    const qs = [];
    for (const t of ['idea', 'research', 'script', 'title']) qs.push(await promptFor(p, nc.id, t, '혈압 관리'));
    rec('새 채널 작업 4가지 모두 질문 생성 (채널 이름·주제 포함)', qs.every(q => q.includes('"건강 상식 쇼츠"') && q.includes('혈압 관리')));
    await goHome(p);
    rec('홈에 새 채널 표시 (맨 끝)', (await homeNames(p)).slice(-1)[0] === '건강 상식 쇼츠');
    await p.reload(); await sleep(250);
    rec('새로고침해도 새 채널 유지', (await homeNames(p)).includes('건강 상식 쇼츠'));
  }

  // ===== 4. 채널별 설정 22개 항목 → 저장·기본 질문 반영 =====
  let full;
  {
    const F = {
      name: '테스트 채널 A', desc: '설명 문구 A', emoji: '🐶', topicLabel: '소재', highlights: '포인트 하나',
      age: '40~60대', gender: 'female', field: '반려동물', purpose: '목적 문구 A',
      format: 'other', formatOther: '브이로그', length: '약 3분', media: 'image',
      tone: '다정한 존댓말', structure: '인사 → 본론 → 마무리', subtitle: '자막 한 줄 15자', shooting: '손만 나오게 촬영',
      mustInclude: '필수 문구 가', forbidden: '금지 표현 나', lastLine: '마지막 고정 문구 다',
      verify: true, warning: '주의 문구 라', descRule: '설명란 규칙 마', hashtagRule: '해시태그 규칙 바', custom: '기타 규칙 사',
      'tasks.script.title': '나만의 대본 작업', 'tasks.script.note': '대본 추가 지시 아', 'tasks.idea.note': '아이디어 5개를 제안해 줘.'
    };
    await createChannel(p, F);
    const list = await chs(p);
    full = list.find(c => c.name === '테스트 채널 A');
    const keys = ['desc', 'emoji', 'age', 'gender', 'field', 'purpose', 'format', 'formatOther', 'length', 'media', 'tone', 'structure', 'subtitle', 'shooting', 'mustInclude', 'forbidden', 'lastLine', 'warning', 'descRule', 'hashtagRule', 'custom', 'topicLabel', 'highlights'];
    const bad = keys.filter(k => full[k] !== F[k]);
    rec('설정 항목 모두 채널별로 저장', !!full && bad.length === 0 && full.verify === true && /^#[0-9a-f]{6}$/.test(full.color), bad.join(','));
    rec('작업별 이름·추가 지시 저장', full.tasks.script.title === '나만의 대본 작업' && full.tasks.script.note === '대본 추가 지시 아');
    const sc = await promptFor(p, full.id, 'script', '산책');
    const need = ['소재: 산책', '설명 문구 A', '반려동물', '목적 문구 A', '40~60대 여성 중심', '브이로그', '약 3분', '장면마다 필요한 이미지 설명', '다정한 존댓말', '인사 → 본론 → 마무리', '자막 한 줄 15자', '손만 나오게 촬영', '필수 문구 가', '금지 표현 나', '기타 규칙 사', '대본 추가 지시 아', '반드시 다음 문구 그대로: 마지막 고정 문구 다', '[확인 필요]'];
    const lack = need.filter(n => !sc.includes(n));
    rec('대본 초안 질문에 설정 반영', lack.length === 0, lack.join(','));
    const ti = await promptFor(p, full.id, 'title', '산책');
    rec('제목·썸네일 질문에 설명란·해시태그 규칙·금지 표현 반영', ti.includes('설명란 규칙 마') && ti.includes('해시태그 규칙 바') && ti.includes('금지 표현 나'));
    const id1 = await promptFor(p, full.id, 'idea', '산책');
    rec('주제 아이디어 질문에 작업별 지시 반영', id1.includes('아이디어 5개를 제안해 줘.') && !id1.includes('주제 아이디어 10개를 제안'));
    rec('채널 화면: 이름·아이콘·핵심 포인트·주의 문구·작업 이름', (await p.textContent('#chName')) === '테스트 채널 A' && (await p.textContent('#chEmoji')) === '🐶'
      && (await p.$$eval('#chRules li', es => es.map(e => e.textContent))).includes('포인트 하나') && (await p.textContent('#chWarn')).includes('주의 문구 라')
      && (await p.textContent('.task-btn[data-task="script"] .t-title')) === '나만의 대본 작업');
    rec('대표 색상 적용', (await p.$eval('#chHero', (e) => e.style.getPropertyValue('--c'))) === full.color);
  }

  // ===== 5. 채널 수정 → 기본 질문에 바로 반영, 기본 채널 수정·기본값 복원 =====
  {
    await openChannelHash(p, 'salary-lab');
    await openTools(p, '#chSettings'); await p.click('#chSettings'); await sleep(150);
    rec('채널 화면 → 채널 설정 열기', (await activeTab(p)) === 'tab-chedit' && (await p.inputValue('#f-name')) === '월급연구소 경제사전');
    rec('기본 채널: 기본값으로 복원 버튼 표시', await p.isVisible('#chEditReset'));
    await setField(p, 'length', '약 45초');
    await setField(p, 'hashtagRule', '#경제 포함');
    rec('질문 미리보기에 수정 내용 즉시 반영', (await p.textContent('#chEditPreview')).includes('약 45초'));
    await p.click('#chEditSave'); await sleep(250);
    rec('저장 후 채널 화면으로 돌아감', (await activeTab(p)) === 'tab-channel');
    const q = await promptFor(p, 'salary-lab', 'script');
    rec('수정한 규칙이 기본 질문에 반영 (마지막 줄 문구는 그대로)', q.includes('약 45초') && !q.includes('50~60초 (읽었을') && q.includes('쇼츠포멧 : 3번'));
    await p.reload(); await sleep(250);
    const s1 = (await chs(p)).find(c => c.id === 'salary-lab');
    rec('수정한 기본 채널은 다시 열어도 기본값으로 되돌아가지 않음', s1.length === '약 45초' && s1.hashtagRule === '#경제 포함');
    await openChannelHash(p, 'salary-lab'); await openTools(p, '#chSettings'); await p.click('#chSettings'); await sleep(150);
    p.dialogs.length = 0;
    await p.click('#chEditReset'); await sleep(250);
    const s2 = (await chs(p)).find(c => c.id === 'salary-lab');
    rec('기본값으로 복원 (확인창 → 원래 규칙)', p.dialogs.some(d => d.includes('기본값')) && s2.length === '50~60초 (읽었을 때 약 280~350자)' && s2.hashtagRule === '' && s2.lastLine === '쇼츠포멧 : 3번');
    await p.click('#chEditCancel'); await sleep(200);
  }

  // ===== 6. 복제 · 순서 변경 · 보관 · 복원 =====
  {
    await goManage(p);
    const before = (await chs(p)).length;
    await p.click('#manageList [data-channel="cooking-shorts"] .mg-copy'); await sleep(250);
    const list = await chs(p);
    const copy = list[list.findIndex(c => c.id === 'cooking-shorts') + 1];
    rec('채널 복제: 바로 뒤에 사본, 설정 같고 새 번호', list.length === before + 1 && copy.name === '요리 쇼츠 (복사본)' && copy.id !== 'cooking-shorts' && copy.shooting.includes('[영상 · 정항공샷 90도]') && copy.lastLine === '포멧 : 요리' && !copy.builtin);
    rec('복제 후 사본 설정 화면 열림', (await activeTab(p)) === 'tab-chedit' && (await p.inputValue('#f-name')) === '요리 쇼츠 (복사본)');
    await p.fill('#f-name', '간식 쇼츠'); await p.click('#chEditSave'); await sleep(250);
    await goManage(p);
    const order0 = (await chs(p)).filter(c => !c.archived).map(c => c.id);
    await p.click('#manageList [data-channel="senior-policy"] .mg-down'); await sleep(150);
    const order1 = (await chs(p)).filter(c => !c.archived).map(c => c.id);
    rec('순서 변경 ▼', order1.indexOf('senior-policy') === order0.indexOf('senior-policy') + 1 && order1.indexOf('salary-lab') === order0.indexOf('senior-policy'));
    await p.click('#manageList [data-channel="audio-drama"] .mg-up'); await sleep(150);
    const order2 = (await chs(p)).filter(c => !c.archived).map(c => c.id);
    rec('순서 변경 ▲', order2.indexOf('audio-drama') === order1.indexOf('audio-drama') - 1);
    rec('맨 위 ▲·맨 아래 ▼ 비활성', await p.$eval('#manageList .mg-item:first-child .mg-up', e => e.disabled) && await p.$eval('#manageList .mg-item:last-child .mg-down', e => e.disabled));
    await goHome(p);
    const names = await homeNames(p);
    const expect = (await chs(p)).filter(c => !c.archived).map(c => c.name);
    rec('홈 화면 순서 = 채널 관리 순서', JSON.stringify(names) === JSON.stringify(expect));
    await goManage(p);
    p.dialogs.length = 0;
    await p.click('#manageList [data-channel="history-shorts"] .mg-archive'); await sleep(200);
    rec('보관: 확인창 + 보관 상태', p.dialogs.some(d => d.includes('보관')) && (await chs(p)).find(c => c.id === 'history-shorts').archived === true);
    rec('보관한 채널은 보관 목록에 표시', (await p.textContent('#archivedList')).includes('역사 쇼츠') && !(await p.textContent('#manageList')).includes('역사 쇼츠'));
    await goHome(p);
    rec('보관한 채널은 홈에서 숨김 + 보관 안내', !(await homeNames(p)).includes('역사 쇼츠') && (await p.textContent('#archivedNote')).includes('보관된 채널 1개'));
    await openChannelHash(p, 'history-shorts');
    rec('보관한 채널 화면: 보관 안내 + 작업은 계속 사용 가능', await p.isVisible('#chArchived') && (await p.$$('.task-btn')).length === 4);
    await p.click('#chUnarchive'); await sleep(200);
    rec('채널 화면에서 복원', (await chs(p)).find(c => c.id === 'history-shorts').archived === false && !(await p.isVisible('#chArchived')));
    await goManage(p);
    await p.click('#manageList [data-channel="history-shorts"] .mg-archive'); await sleep(150);
    await p.click('#archivedList [data-channel="history-shorts"] .mg-restore'); await sleep(150);
    rec('보관된 채널 목록에서 복원', (await chs(p)).find(c => c.id === 'history-shorts').archived === false && (await homeNames(p).catch(() => [])) !== null);
  }

  // ===== 7. 삭제: 보관 우선, 기록 보호, 기본 채널 되살리지 않음 =====
  {
    // 이 채널로 만든 기록·작성 중 내용 준비
    await promptFor(p, 'senior-tips', 'idea', '김장 꿀팁');
    await p.click('#nav-compare'); await p.fill('.answer-card[data-ai="claude"] textarea', '꿀팁 답변'); await sleep(400);
    await p.click('#saveResult'); await sleep(200);
    const savedItem = (await stored(p, KEY_SAVED))[0];
    rec('저장 기록에 채널 이름도 함께 저장', savedItem.channel === 'senior-tips' && savedItem.channelName === '시니어 생활꿀팁');
    await goManage(p);
    rec('사용 중 채널 목록에는 삭제 버튼이 없음 (보관 우선)', (await p.$$('#manageList .mg-delete')).length === 0);
    await openChannelHash(p, 'senior-tips'); await openTools(p, '#chSettings'); await p.click('#chSettings'); await sleep(150);
    await p.click('#chEditDelete'); await sleep(150);
    const mt = await modalText(p);
    rec('설정 화면 삭제 → 보관 권유 창 (기록 보호 안내)', mt.includes('보관하면') && mt.includes('지워지지 않아요') && await p.isVisible('#delArchive') && await p.isVisible('#delConfirm'));
    await p.click('#delArchive'); await sleep(200);
    rec('보관하기 선택 → 삭제 대신 보관', (await chs(p)).find(c => c.id === 'senior-tips').archived === true);
    await p.click('#chEditCancel'); await sleep(150);
    await goManage(p);
    await p.click('#archivedList [data-channel="senior-tips"] .mg-delete'); await sleep(150);
    await p.click('#delConfirm'); await sleep(250);
    const st = await stored(p, KEY_CH);
    rec('보관된 채널 삭제 → 설정만 삭제, 이름은 남김', !st.list.some(c => c.id === 'senior-tips') && st.removed['senior-tips'] && st.removed['senior-tips'].name === '시니어 생활꿀팁');
    rec('채널 삭제해도 저장 기록 유지', (await stored(p, KEY_SAVED)).some(i => i.id === savedItem.id && i.channel === 'senior-tips'));
    rec('채널 삭제해도 작성 중 내용 유지', (await stored(p, KEY_DRAFT)).channel === 'senior-tips' && (await stored(p, KEY_DRAFT)).answers.claude === '꿀팁 답변');
    await p.click('#nav-saved'); await sleep(150);
    rec('저장함: 삭제된 채널 기록도 채널 이름 표시', (await p.textContent('.saved-item .saved-ch')).includes('시니어 생활꿀팁 (삭제된 채널)'));
    await p.click('#nav-ask'); await sleep(100);
    rec('질문 탭: 삭제된 채널 표시 유지', (await p.textContent('#taskLabel')).includes('시니어 생활꿀팁'));
    await p.reload(); await sleep(300);
    rec('지운 기본 채널은 다시 열어도 되살아나지 않음', !(await chs(p)).some(c => c.id === 'senior-tips') && !(await homeNames(p)).includes('시니어 생활꿀팁'));
    await goManage(p);
    rec('지운 기본 채널 다시 추가 버튼 (사용자가 누를 때만)', await p.isVisible('#readdDefaults'));
    await p.click('#readdDefaults'); await sleep(150);
    await p.click('#readdOk'); await sleep(250);
    const re = (await chs(p)).find(c => c.id === 'senior-tips');
    rec('기본 채널 다시 추가 → 원래 기본값', !!re && re.builtin === 'senior-tips' && re.age === '50~70대' && !(await stored(p, KEY_CH)).removed['senior-tips']);
    rec('콘솔 오류 없음(2~7)', p.errs.length === 0, p.errs.join(' / '));
  }

  // ===== 8. 채널 개수 제한 없음 =====
  {
    await p.evaluate(k => {
      const st = JSON.parse(localStorage.getItem(k));
      for (let i = 0; i < 60; i++) st.list.push({ id: 'bulk-' + i, name: '대량 채널 ' + i, emoji: '📺', color: '#2563eb', tasks: {} });
      st._rev++;
      localStorage.setItem(k, JSON.stringify(st));
    }, KEY_CH);
    await p.reload(); await sleep(300);
    await goHome(p);
    const n = (await homeNames(p)).length;
    const total = (await chs(p)).filter(c => !c.archived).length;
    rec('채널 수 제한 없음 (60개 추가 → 모두 표시)', n === total && n >= 66, n + '개');
    await p.click('#chAddCard'); await sleep(150);
    await p.fill('#f-name', '61번째 이후 채널'); await p.click('#chEditSave'); await sleep(250);
    rec('많은 채널이 있어도 새 채널 추가', (await chs(p)).some(c => c.name === '61번째 이후 채널'));
    await p.evaluate(k => { const st = JSON.parse(localStorage.getItem(k)); st.list = st.list.filter(c => !/^bulk-/.test(c.id)); st._rev++; localStorage.setItem(k, JSON.stringify(st)); }, KEY_CH);
    await p.reload(); await sleep(250);
  }

  // ===== 9. 저장 실패 시 기존 데이터 유지 =====
  {
    const before = JSON.stringify(await stored(p, KEY_CH));
    await goManage(p);
    await p.click('#manageAdd'); await sleep(150);
    await p.fill('#f-name', '저장 실패 채널');
    await p.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'ats.channels.v1') throw new DOMException('full', 'QuotaExceededError'); return window.__set.call(this, k, v); }; });
    await p.click('#chEditSave'); await sleep(200);
    const notice = await p.textContent('#chEditNotice');
    rec('채널 저장 실패 → 안내, 화면 유지', (await activeTab(p)) === 'tab-chedit' && notice.includes('저장하지 않았어요'), notice);
    rec('채널 저장 실패 → 기존 채널 설정 그대로', JSON.stringify(await stored(p, KEY_CH)) === before);
    await p.click('#chEditCancel'); await sleep(150);
    await goManage(p);
    await p.click('#manageList [data-channel="audio-drama"] .mg-archive'); await sleep(150);
    rec('보관 실패 → 기존 상태 그대로', (await chs(p)).find(c => c.id === 'audio-drama').archived === false);
    await p.evaluate(() => { Storage.prototype.setItem = window.__set; });
  }

  // ===== 10. 저장하지 않은 설정 보호 =====
  {
    await goManage(p);
    await p.click('#manageList [data-channel="salary-lab"] .mg-edit'); await sleep(150);
    await setField(p, 'custom', '아직 저장 안 한 규칙');
    p.dialogAnswer = false; p.dialogs.length = 0;
    await p.click('#nav-home'); await sleep(150);
    rec('저장 안 한 설정 → 다른 메뉴로 갈 때 확인 (취소하면 그대로)', p.dialogs.some(d => d.includes('저장하지 않은')) && (await activeTab(p)) === 'tab-chedit' && (await p.inputValue('#f-custom')) === '아직 저장 안 한 규칙');
    p.dialogAnswer = true;
    await p.reload(); await sleep(300);
    rec('설정 화면에서 앱이 닫혀도 작성하던 설정 복원', (await activeTab(p)) === 'tab-chedit' && (await p.inputValue('#f-custom')) === '아직 저장 안 한 규칙' && (await p.textContent('#chEditNotice')).includes('다시 불러왔어요'));
    rec('복원된 설정은 저장 전에는 채널에 반영 안 됨', (await chs(p)).find(c => c.id === 'salary-lab').custom === '');
    await p.click('#chEditCancel'); await sleep(200);
  }

  // ===== 11. 읽을 수 없는 채널 설정 → 원본 보관 후 기본값 =====
  {
    const c2 = await newCtx(b, { storageState: { cookies: [], origins: [{ origin: ORIGIN, localStorage: [{ name: KEY_CH, value: '{broken json' }, { name: KEY_SAVED, value: '[{"id":"k1","createdAt":1,"question":"유지","answers":{}}]' }] }] } });
    const p2 = await open(c2);
    rec('손상된 채널 설정: 원본을 따로 보관', (await p2.evaluate(() => localStorage.getItem('ats.channels.corrupt.v1'))) === '{broken json');
    rec('손상된 채널 설정: 기본 채널로 다시 시작 + 안내', (await chs(p2)).length === 6 && (await toast(p2)).includes('채널 설정을 읽을 수 없어'));
    rec('손상된 채널 설정이 있어도 저장 기록 유지', (await stored(p2, KEY_SAVED))[0].question === '유지');
    await c2.close();
  }

  // ===== 12. 여러 탭에서 동시에 채널 수정 =====
  {
    const c3 = await newCtx(b);
    const A = await open(c3), B = await open(c3);
    await createChannel(A, { name: '탭A 새 채널' });
    await sleep(200);
    rec('A 탭에서 추가한 채널이 B 탭 홈에 바로 표시', (await homeNames(B)).includes('탭A 새 채널'));
    // 같은 채널을 두 탭에서 동시에 수정
    for (const P of [A, B]) { await goManage(P); await P.click('#manageList [data-channel="history-shorts"] .mg-edit'); await sleep(150); }
    await setField(A, 'custom', 'A 탭 규칙'); await A.click('#chEditSave'); await sleep(250);
    rec('B 탭: 다른 탭이 바꿨다는 안내', (await B.textContent('#chEditNotice')).includes('다른 탭'));
    await setField(B, 'custom', 'B 탭 규칙');
    B.dialogAnswer = false; B.dialogs.length = 0;
    await B.click('#chEditSave'); await sleep(250);
    let h = (await chs(B)).find(c => c.id === 'history-shorts');
    rec('충돌 → 확인창, 취소하면 저장 안 함 (A 내용 유지)', B.dialogs.some(d => d.includes('먼저 바뀌었어요')) && h.custom === 'A 탭 규칙');
    B.dialogAnswer = true;
    await B.click('#chEditSave'); await sleep(250);
    const list = await chs(B);
    h = list.find(c => c.id === 'history-shorts');
    const kept = list.find(c => c.name === '역사 쇼츠 (다른 탭 수정본)');
    rec('충돌 → 내 수정 저장, 다른 탭 수정본은 보관된 사본으로 남김', h.custom === 'B 탭 규칙' && !!kept && kept.archived && kept.custom === 'A 탭 규칙');
    // 서로 다른 작업을 동시에: 덮어쓰지 않음
    await goManage(A); await goManage(B);
    await A.click('#manageList [data-channel="cooking-shorts"] .mg-archive'); await sleep(150);
    await B.click('#manageList [data-channel="salary-lab"] .mg-down'); await sleep(150);
    const l2 = await chs(A);
    rec('A 보관 + B 순서 변경이 서로 덮어쓰지 않음', l2.find(c => c.id === 'cooking-shorts').archived === true && l2.findIndex(c => c.id === 'salary-lab') > l2.findIndex(c => c.id === 'senior-policy'));
    // B가 고치는 중에 A가 삭제
    await goManage(B); await B.click('#manageList [data-channel="탭A"]').catch(() => {});
    const newId = l2.find(c => c.name === '탭A 새 채널').id;
    await B.click(`#manageList [data-channel="${newId}"] .mg-edit`); await sleep(150);
    await setField(B, 'desc', 'B 탭 설명');
    await goManage(A);
    await A.click(`#manageList [data-channel="${newId}"] .mg-archive`); await sleep(150);
    await A.click(`#archivedList [data-channel="${newId}"] .mg-delete`); await sleep(150);
    await A.click('#delConfirm'); await sleep(200);
    rec('B 탭: 다른 탭에서 삭제했다는 안내', (await B.textContent('#chEditNotice')).includes('삭제'));
    B.dialogs.length = 0;
    await B.click('#chEditSave'); await sleep(250);
    const re = (await chs(B)).find(c => c.id === newId);
    rec('삭제된 채널 저장 → 확인 후 내 수정 내용으로 다시 만듦', B.dialogs.some(d => d.includes('삭제되었어요')) && !!re && re.desc === 'B 탭 설명');
    rec('콘솔 오류 없음(여러 탭)', A.errs.length + B.errs.length === 0, A.errs.concat(B.errs).join(' / '));
    await c3.close();
  }

  // ===== 13. 백업 · 복원 =====
  {
    // 전체 백업에 채널 포함
    await p.click('#nav-saved'); await sleep(150);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
    const fullPath = OUT + '/s21-full.json'; await dl.saveAs(fullPath);
    const fullData = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    rec('전체 백업: 기록 + 채널 설정 포함', fullData.version === 2 && fullData.kind === 'full' && fullData.items.length >= 1 && fullData.channels.list.length >= 7 && fullData.channels.list.some(c => c.name === '테스트 채널 A'));
    rec('전체 백업 결과 표시 (화면에 남음)', (await p.textContent('#backupStatus')).includes('백업 파일을 내려받았습니다') && await p.isVisible('#backupStatus'));
    // 채널 하나만 백업
    await openChannelHash(p, full.id); await openTools(p, '#chSettings'); await p.click('#chSettings'); await sleep(150);
    const [dl2] = await Promise.all([p.waitForEvent('download'), p.click('#chEditBackup')]);
    const onePath = OUT + '/s21-one.json'; await dl2.saveAs(onePath);
    const one = JSON.parse(fs.readFileSync(onePath, 'utf8'));
    rec('채널별 개별 백업 (채널 1개, 기록 없음)', one.kind === 'channels' && one.channels.list.length === 1 && one.channels.list[0].name === '테스트 채널 A' && !one.items, dl2.suggestedFilename());
    await p.click('#chEditCancel'); await sleep(150);

    // 새 브라우저(빈 상태)에서 불러오기
    const c4 = await newCtx(b);
    const n = await open(c4, '#saved');
    await importFile(n, onePath);
    const mt = await modalText(n);
    rec('불러오기 전 미리보기 표시 (채널 이름·새 채널 수)', mt.includes('미리보기') && mt.includes('테스트 채널 A') && mt.includes('새 채널: 1개'), mt.slice(0, 120));
    await n.click('#modalOk'); await sleep(250);
    rec('채널별 개별 불러오기 → 채널 추가 + 완료 창', (await chs(n)).some(c => c.name === '테스트 채널 A') && (await modalText(n)).includes('불러오기 완료'));
    await closeModal(n);
    rec('불러오기 결과가 화면에 남음', (await n.textContent('#backupStatus')).includes('채널 1개'));
    await importFile(n, onePath);
    rec('같은 채널 다시 불러오기 → 중복 감지, 바뀐 것 없음', (await modalText(n)).includes('새로 불러올 내용이 없어요') && (await chs(n)).filter(c => c.name === '테스트 채널 A').length === 1);
    await closeModal(n);
    // 설정이 다른 같은 채널
    const changed = JSON.parse(JSON.stringify(one)); changed.channels.list[0].custom = '바뀐 규칙';
    fs.writeFileSync(OUT + '/s21-changed.json', JSON.stringify(changed));
    await importFile(n, OUT + '/s21-changed.json');
    rec('설정이 다른 같은 채널 감지', (await modalText(n)).includes('설정이 다른 것: 1개'));
    await n.click('#modalOk'); await sleep(200); await closeModal(n);
    rec('기본: 설정이 다른 채널은 건너뜀 (지금 채널 그대로)', (await chs(n)).find(c => c.name === '테스트 채널 A').custom === '기타 규칙 사');
    await importFile(n, OUT + '/s21-changed.json');
    await n.check('#impChCopies'); await n.click('#modalOk'); await sleep(200); await closeModal(n);
    const cp = (await chs(n)).find(c => c.name === '테스트 채널 A (가져옴)');
    rec('사본으로 추가 선택 → 보관된 사본, 원래 채널 유지', !!cp && cp.archived && cp.custom === '바뀐 규칙' && (await chs(n)).find(c => c.name === '테스트 채널 A').custom === '기타 규칙 사');
    // 전체 백업에서 채널 골라 불러오기 + 이름 겹침
    await importFile(n, fullPath);
    const ids = await n.$$eval('#modalBody input[id^="impCh-"]', es => es.map(e => e.id));
    rec('전체 백업: 채널마다 선택 상자', ids.length >= 1);
    for (const id of ids) if (!id.endsWith(full.id)) { /* 그대로 */ }
    const target = ids.find(id => !id.includes('history') && !id.includes('salary')) || ids[0];
    for (const id of ids) if (id !== target) await n.uncheck('#' + id);
    rec('전체 백업 미리보기: 기록 수 표시', (await modalText(n)).includes('저장 기록'));
    await n.click('#modalOk'); await sleep(250); await closeModal(n);
    const st4 = await chs(n);
    rec('고른 채널만 불러옴', st4.length === 6 + 2 + 1, st4.length + '개');
    // 취소
    const before = JSON.stringify(await stored(n, KEY_CH)) + JSON.stringify(await stored(n, KEY_SAVED));
    await importFile(n, fullPath);
    await n.click('#modalCancel'); await sleep(150);
    rec('미리보기에서 취소 → 아무것도 안 바뀜 + 취소 안내', (JSON.stringify(await stored(n, KEY_CH)) + JSON.stringify(await stored(n, KEY_SAVED))) === before && (await n.textContent('#backupStatus')).includes('취소'));
    // 파일 선택 취소
    await n.evaluate(() => document.getElementById('importBtn').click()).catch(() => {});
    await n.evaluate(() => { const i = document.getElementById('importFile'); i.dispatchEvent(new Event('cancel')); });
    await sleep(100);
    rec('파일 선택 창에서 취소 → “취소했어요” 표시', (await n.textContent('#backupStatus')).includes('파일 선택을 취소했어요') && (await toast(n)).includes('취소'));
    // 실패
    fs.writeFileSync(OUT + '/s21-notbackup.json', JSON.stringify({ hello: 'world' }));
    await importFile(n, OUT + '/s21-notbackup.json');
    rec('백업 형식이 아닌 파일 → 실패 창 + 기존 데이터 그대로', (await modalText(n)).includes('불러오지 못했어요') && (await n.textContent('#backupStatus')).includes('그대로'));
    await closeModal(n);
    // 저장 공간 부족으로 실패 → 둘 다 원래대로
    const b2 = JSON.stringify(await stored(n, KEY_SAVED)) + JSON.stringify(await stored(n, KEY_CH));
    const extra = { app: 'ai-triple-studio', version: 2, kind: 'full', items: [{ id: 'quota1', createdAt: 5, question: '용량', answers: {} }], channels: { list: [{ id: 'quota-ch', name: '용량 채널', tasks: {} }] } };
    fs.writeFileSync(OUT + '/s21-quota.json', JSON.stringify(extra));
    await importFile(n, OUT + '/s21-quota.json');
    await n.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'ats.channels.v1') throw new DOMException('full', 'QuotaExceededError'); return window.__set.call(this, k, v); }; });
    await n.click('#impItems').catch(() => {});
    await n.check('#impItems'); await n.click('#modalOk'); await sleep(250);
    await n.evaluate(() => { Storage.prototype.setItem = window.__set; });
    rec('불러오기 중 저장 실패 → 기록·채널 모두 원래대로 + 실패 표시', (JSON.stringify(await stored(n, KEY_SAVED)) + JSON.stringify(await stored(n, KEY_CH))) === b2 && (await modalText(n)).includes('불러오지 못했어요'));
    await closeModal(n);
    rec('콘솔 오류 없음(백업)', n.errs.length === 0, n.errs.join(' / '));
    await c4.close();

    // 1.0 / 1단계 백업 호환
    const c5 = await newCtx(b);
    const o = await open(c5, '#saved');
    fs.writeFileSync(OUT + '/s21-v1.json', JSON.stringify({ app: 'ai-triple-studio', version: 1, items: [{ id: 'v1a', createdAt: 1765000000000, question: '1.0 기록', answers: { claude: 'x' } }, { id: 'v1b', createdAt: 1765000001000, question: '1단계 기록', answers: {}, channel: 'cooking-shorts', task: 'script' }] }));
    await importFile(o, OUT + '/s21-v1.json');
    rec('1.0·1단계 백업: 미리보기에 기록 2개', (await modalText(o)).includes('새 기록: 2개') && (await modalText(o)).includes('예전 백업'));
    await o.click('#modalOk'); await sleep(250); await closeModal(o);
    const sv = await stored(o, KEY_SAVED);
    rec('1.0·1단계 백업 불러오기 (채널 정보 유지)', sv.length === 2 && sv.find(i => i.id === 'v1b').channel === 'cooking-shorts' && (await o.textContent('#savedList')).includes('요리 쇼츠'));
    fs.writeFileSync(OUT + '/s21-arr.json', JSON.stringify([{ id: 'arr1', createdAt: 1, question: '배열 백업', answers: {} }]));
    await importFile(o, OUT + '/s21-arr.json'); await o.click('#modalOk'); await sleep(200); await closeModal(o);
    rec('아주 예전 형식(배열) 백업 호환', (await stored(o, KEY_SAVED)).some(i => i.id === 'arr1'));
    await importFile(o, OUT + '/s21-v1.json');
    rec('같은 기록 다시 불러오기 → 중복 없음 + 안내', (await modalText(o)).includes('새로 불러올 내용이 없어요') && (await stored(o, KEY_SAVED)).length === 3);
    await closeModal(o);
    // 같은 기록인데 내용이 다른 경우: 덮어쓰지 않음
    fs.writeFileSync(OUT + '/s21-v1diff.json', JSON.stringify({ items: [{ id: 'v1a', createdAt: 1765000000000, question: '1.0 기록 (바뀜)', answers: {} }] }));
    await importFile(o, OUT + '/s21-v1diff.json');
    rec('같은 기록인데 내용이 다른 것 감지', (await modalText(o)).includes('내용이 다른 것: 1개'));
    await o.click('#modalOk'); await sleep(200); await closeModal(o);
    rec('기존 기록을 덮어쓰지 않음', (await stored(o, KEY_SAVED)).find(i => i.id === 'v1a').question === '1.0 기록');
    await c5.close();
  }

  // ===== 14. 홈 화면 추가 안내 버튼 · 브라우저 옮기기 안내 =====
  for (const [name, ua] of Object.entries(UA)) {
    const c6 = await newCtx(b, { userAgent: ua });
    const g = await open(c6);
    await g.tap('#installToggle'); await sleep(200);
    const okOpen = (await g.getAttribute('#installToggle', 'aria-expanded')) === 'true' && await g.isVisible('#installEnv') && await g.isVisible('.install-list');
    await g.tap('#installToggle'); await sleep(100);
    const okClose = (await g.getAttribute('#installToggle', 'aria-expanded')) === 'false' && !(await g.isVisible('#installEnv'));
    rec(`${name}: ‘홈 화면에 추가하는 방법’ 눌러서 펼치기/접기`, okOpen && okClose);
    await g.click('#nav-saved'); await sleep(150);
    await g.tap('#moveToggle'); await sleep(150);
    const here = await g.textContent('#moveHere');
    const expectName = { samsung: '삼성 인터넷', chrome: '크롬', naver: '네이버 앱' }[name];
    rec(`${name}: 브라우저별 저장 분리·옮기는 방법 안내`, here.includes(expectName) && (await g.textContent('#moveBody')).includes('백업 파일 받기') && (await g.textContent('#moveBody')).includes('백업 불러오기') && (await g.textContent('#moveUrl')).includes('/ai-triple-studio/'), here);
    await c6.close();
  }

  // ===== 15. 갤럭시 화면 크기별 · 라이트/다크 =====
  const sizes = [['Z Fold 접은 화면', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy S24+', 384, 832], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼친 화면', 884, 1104]];
  for (const [name, w, h] of sizes) {
    for (const theme of ['light', 'dark']) {
      const c7 = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: theme });
      const g = await open(c7);
      const issues = [];
      const check = async label => {
        const ov = await g.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (ov > 0) issues.push(label + ' 가로넘침 ' + ov + 'px');
        const bad = await g.$$eval('.tab-panel.active button, .modal:not(.hidden) button, .tab-panel.active select, .tab-panel.active input[type=checkbox]', es => es.filter(e => e.getClientRects().length).map(e => {
          const t = e.type === 'checkbox' ? e.closest('label') : e;
          const r = t.getBoundingClientRect();
          return [(e.textContent || e.id || e.className).trim().slice(0, 14), Math.round(r.width), Math.round(r.height), e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1];
        }).filter(([, bw, bh, cut]) => bw < 44 || bh < 44 || cut));
        if (bad.length) issues.push(label + ': ' + bad.slice(0, 4).map(x => x.join(':')).join(', '));
      };
      await check('홈');
      await g.click('#openManage'); await sleep(150);
      await check('채널 관리');
      if (w === 360) await g.screenshot({ path: path.join(OUT, `s21-${theme}-manage.png`), fullPage: true });
      await g.click('#manageList [data-channel="cooking-shorts"] .mg-edit'); await sleep(150);
      for (const btn of await g.$$('.fold-btn[aria-expanded="false"]')) await btn.click();
      await sleep(350); // ▾ 회전 애니메이션(0.15초)이 끝난 뒤 검사
      await check('채널 설정(모두 펼침)');
      if (w === 360) await g.screenshot({ path: path.join(OUT, `s21-${theme}-edit.png`), fullPage: true });
      await g.click('#chEditDelete'); await sleep(150);
      await check('삭제 확인 창');
      if (w === 360) await g.screenshot({ path: path.join(OUT, `s21-${theme}-modal.png`) });
      await closeModal(g);
      await g.click('#chEditCancel'); await sleep(150);
      await g.click('#nav-saved'); await sleep(100);
      await g.click('#moveToggle'); await sleep(350);
      await check('저장함(옮기기 안내)');
      rec(`화면 ${name} (${w}px, ${theme === 'light' ? '라이트' : '다크'}): 넘침·잘림·작은 버튼 없음`, issues.length === 0 && g.errs.length === 0, issues.concat(g.errs).join(' | ') || '이상 없음');
      await c7.close();
    }
  }

  // ===== 16. file:// 로 직접 열어도 채널 관리 동작 =====
  {
    const c8 = await b.newContext({ viewport: { width: 360, height: 780 } });
    const fp = await c8.newPage(); const fe = [];
    fp.on('pageerror', e => fe.push(e.message)); fp.on('dialog', d => d.accept());
    await fp.goto(fileUrl()); await sleep(300);
    await fp.click('#chAddCard'); await sleep(150);
    await fp.fill('#f-name', '파일로 연 채널'); await fp.click('#chEditSave'); await sleep(250);
    rec('file:// 열기: 채널 추가 동작', fe.length === 0 && (await fp.textContent('#chName')) === '파일로 연 채널', fe.join('/'));
    await c8.close();
  }

  rec('콘솔 오류 없음(전체)', p.errs.length === 0, p.errs.join(' / '));
  await ctx.close();
  await b.close();
  finish(results, 'stage2-1');
})().catch(e => { console.error('TEST CRASH', e); process.exitCode = 1; });
