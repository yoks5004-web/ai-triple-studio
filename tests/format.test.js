/* 2.1 추가 개선 테스트: 최종 대본 단계의 '영상 포멧 확인 및 변경'
 *  채널 기본 포멧 자동 표시 · 이번 영상만 적용 · 새 포멧 저장 · 채널 기본 포멧으로 저장 · 되돌리기
 *  질문 자동 반영 · 단계 반복 없음 · 저장된 대본 보존 · 보기 화면 표시 · 고정 문구 유지 · 백업 · 여러 탭 · 저장 실패 · 화면
 * 실행: node tests/run-all.js format  (README의 '테스트 실행 방법' 참고)
 * 테스트 데이터는 모두 가짜 예시입니다. (실제 개인 데이터 없음) */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { BASE, OUT, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const KEY_PJ = 'ats.projects.v1', KEY_CH = 'ats.channels.v1', KEY_SV = 'ats.scripts.v1', KEY_RV = 'ats.review.v1';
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
const raw = (p, k) => p.evaluate(key => localStorage.getItem(key), k);
const stored = (p, k) => p.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), k);
const proj = async (p, id) => ((await stored(p, KEY_PJ)) || { list: [] }).list.find(x => x.id === id);
const chan = async (p, id) => ((await stored(p, KEY_CH)) || { list: [] }).list.find(x => x.id === id);
const curPid = p => p.evaluate(() => (location.hash.match(/#project\/(\w+)/) || [])[1] || '');
async function setVal(p, sel, v) { await p.$eval(sel, (e, val) => { e.value = val; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v); await sleep(120); }
async function modalText(p) { return (await p.isVisible('#modal')) ? (await p.textContent('#modalTitle')) + ' ' + (await p.textContent('#modalBody')) : ''; }
async function closeModal(p) { for (let i = 0; i < 3 && await p.isVisible('#modal'); i++) { await p.click('#modalActions button >> nth=-1'); await sleep(150); } }
async function addTopicStart(p, ch, title) {
  await p.goto(BASE + '#channel/' + ch); await sleep(300);
  await p.fill('#topicInput', title);
  await p.click('#topicAddStart'); await sleep(500);
}
async function toFinal(p) { await p.click('#flowStages [data-stage="final"]'); await sleep(500); }
async function openEdit(p) { await p.evaluate(() => { document.querySelector('#fmEdit').open = true; }); await sleep(100); }
const SCRIPT1 = '## 유튜브 제목\n두부 계란 덮밥\n## 대본\n자막: 두부를 으깨요\n내레이션: 두부를 으깨고 계란을 풀어요.\n[영상 · 정항공샷 90도]\n포멧 : 요리';
const SCRIPT2 = '## 유튜브 제목\n1분 두부 계란 덮밥\n## 대본\n자막: 1분이면 끝\n내레이션: 1분 만에 두부 계란 덮밥을 만들어요.\n[영상 · 정항공샷 90도]\n포멧 : 요리';

(async () => {
  const b = await chromium.launch();
  try {
    const ctx = await newCtx(b); const p = await open(ctx);
    await addTopicStart(p, 'cooking-shorts', '두부 계란 덮밥');
    const pid = await curPid(p);
    // 이전 단계 답변 (단계 반복 여부 확인용)
    await setVal(p, '#flA-chatgpt', '레시피 답변: 두부 150g, 계란 2개'); await sleep(800);
    const chBefore = await raw(p, KEY_CH);
    await toFinal(p);

    // ===== 1. 기본 포멧 자동 표시 · 화면 순서 =====
    rec('최종 대본 단계에 현재 영상 포멧 표시 (채널 기본 포멧 자동)', await p.isVisible('#fnFmtBox') && (await p.textContent('#fnFmtName')).includes('채널 기본 포멧'));
    const sum = await p.textContent('#fnFmtSum');
    rec('채널 기존 포멧 내용 자동 불러오기 (쇼츠 · 약 50초 · 포멧 : 요리 · 정항공샷 90도)', /쇼츠/.test(sum) && sum.includes('약 50초') && sum.includes('포멧 : 요리') && sum.includes('[영상 · 정항공샷 90도]'), sum);
    const order = await p.evaluate(() => {
      const ids = ['fnFmtBox', 'fnFmtLine', 'fnPrompt', 'fnCopy', 'pjFinal', 'fbView', 'fbCopy', 'fbTxt', 'fbDone'];
      const els = ids.map(id => document.getElementById(id));
      if (els.some(e => !e)) return 'missing:' + ids.filter((id, i) => !els[i]).join(',');
      for (let i = 1; i < els.length; i++) if (!(els[i - 1].compareDocumentPosition(els[i]) & Node.DOCUMENT_POSITION_FOLLOWING)) return 'bad:' + ids[i - 1] + '>' + ids[i];
      return 'ok';
    });
    rec('화면 순서: 포멧 → 질문 → 복사·AI → 대본 붙여넣기 → 보기 → 전체 복사 → TXT → 대본 제작 완료', order === 'ok', order);
    rec('질문 바로 위에 적용 포멧 한 줄 표시', (await p.textContent('#fnFmtLine')).includes('적용 포멧: 채널 기본 포멧'));
    const q0 = await p.inputValue('#fnPrompt');
    rec('포멧을 안 바꾸면 기존 질문 그대로 (포멧 블록 없음 · 고정 문구 유지)', q0.length > 0 && !q0.includes('[이번 영상 포멧]') && q0.includes('포멧 : 요리') && q0.includes('[영상 · 정항공샷 90도]') && q0.includes('약 50초 분량'));
    rec('포멧을 안 바꾸면 프로젝트에 포멧 정보가 생기지 않음', !('fmt' in (await proj(p, pid))));

    // ===== 2. 최종 대본 저장 =====
    await setVal(p, '#pjFinal', SCRIPT1); await sleep(1500);
    let pj = await proj(p, pid);
    rec('최종 대본 자동 저장 + 만든 포멧 이름 기록', pj.steps.final.finalText === SCRIPT1 && pj.finalFmt === '채널 기본 포멧', pj.finalFmt);
    rec('대본이 있어도 포멧 확인 칸은 보임', await p.isVisible('#fnFmtBox'));

    // ===== 3. 새 포멧 만들어 이번 영상에만 적용 =====
    const rvBefore = await raw(p, KEY_RV);
    await openEdit(p);
    await p.selectOption('#fmPick', 'new'); await sleep(150);
    rec('새 포멧 만들기: 지금 포멧 내용을 바탕으로 이름만 비움', (await p.inputValue('#fmName')) === '' && (await p.inputValue('#fmLast')) === '포멧 : 요리');
    await p.fill('#fmName', '1분 레시피');
    await p.fill('#fmLength', '약 60초');
    await p.fill('#fmNote', '첫 장면에 완성 요리를 먼저 보여 주기');
    await p.click('#fmApply'); await sleep(600);
    pj = await proj(p, pid);
    rec('이번 영상에만 적용 → 프로젝트에 포멧 저장', pj.fmt && pj.fmt.name === '1분 레시피' && pj.fmt.length === '약 60초');
    rec('이번 영상에만 적용해도 채널 설정은 그대로', (await raw(p, KEY_CH)) === chBefore);
    const q1 = await p.inputValue('#fnPrompt');
    rec('바뀐 포멧이 질문에 자동 반영 (포멧 이름·길이·추가 규칙)', q1.includes('[이번 영상 포멧]') && q1.includes('1분 레시피') && q1.includes('약 60초 분량') && q1.includes('첫 장면에 완성 요리를 먼저 보여 주기') && !q1.includes('약 50초 분량'));
    rec('포멧을 바꿔도 채널 고정 문구 유지 (포멧 : 요리 · 정항공샷 90도)', q1.includes('포멧 : 요리') && q1.includes('[영상 · 정항공샷 90도]'));
    rec('질문 위 포멧 표시도 새 포멧으로', (await p.textContent('#fnFmtLine')).includes('1분 레시피') && (await p.textContent('#fnFmtName')).includes('이번 영상만'));
    rec('저장된 최종 대본은 바뀌지 않음', pj.steps.final.finalText === SCRIPT1 && (await p.inputValue('#pjFinal')) === SCRIPT1);
    const sv = ((await stored(p, KEY_SV)) || { list: [] }).list.filter(v => v.pid === pid);
    rec('포멧 바꾸기 전 대본을 이전 버전에 보관', sv.some(v => v.reason === 'before-format' && v.text === SCRIPT1), sv.map(v => v.reason).join(','));
    rec('포멧만 바꿔도 이전 단계(자료·비교·검증)를 다시 하지 않음 (단계·답변·검증 기록 그대로)', pj.stage === 'final' && pj.steps.script.answers.chatgpt.startsWith('레시피 답변') && (await raw(p, KEY_RV)) === rvBefore && (await p.textContent('#flowNow')).includes('최종'));
    rec('길이가 바뀌면 새 내용이 생길 때만 추가 검증 안내', /길이가 바뀌었어요/.test(await p.textContent('#fmHint')) && /그 부분만/.test(await p.textContent('#fmHint')));
    rec('대본 칸 위: 지금 대본은 예전 포멧으로 만든 대본이라고 안내', (await p.textContent('#pjFinalFmt')).includes('‘채널 기본 포멧’ 포멧으로 만든 대본'));

    // ===== 4. 보기 화면 · 새 대본 붙여넣기 =====
    await p.click('#fbView'); await sleep(300);
    rec('최종 대본 보기 화면에 적용된 포멧 표시', (await p.textContent('#modalTitle')).includes('🎞️ 채널 기본 포멧'), await p.textContent('#modalTitle'));
    await closeModal(p);
    await setVal(p, '#pjFinal', SCRIPT2); await sleep(1500);
    pj = await proj(p, pid);
    rec('새 포멧 대본을 저장하면 포멧 이름도 새 포멧으로', pj.steps.final.finalText === SCRIPT2 && pj.finalFmt === '1분 레시피');
    rec('예전 대본은 이전 버전에 그대로 남음', ((await stored(p, KEY_SV)) || { list: [] }).list.some(v => v.pid === pid && v.text === SCRIPT1));
    await p.click('#fbView'); await sleep(300);
    rec('보기 화면도 새 포멧 이름', (await p.textContent('#modalTitle')).includes('🎞️ 1분 레시피'));
    await closeModal(p);

    // ===== 5. 구성만 바꾸면 다시 검증할 필요 없다는 안내 =====
    await openEdit(p);
    await p.selectOption('#fmPick', 'ch'); await sleep(150);
    await p.fill('#fmName', '자막 강조형');
    await p.fill('#fmStructure', '완성 장면 → 재료 → 조리 → 맛 표현');
    await p.click('#fmApply'); await sleep(600);
    rec('구성만 바뀌면 자료 조사·비교·검증을 다시 할 필요 없다고 안내', /구성·표기만 바뀌었어요/.test(await p.textContent('#fmHint')), await p.textContent('#fmHint'));
    rec('구성이 질문에 반영', (await p.inputValue('#fnPrompt')).includes('완성 장면 → 재료 → 조리 → 맛 표현'));

    // ===== 6. 새 포멧으로 저장 (채널 포멧 목록) =====
    await openEdit(p);
    await p.selectOption('#fmPick', 'cur'); await sleep(100);
    await p.fill('#fmName', '주말 특집');
    await p.fill('#fmLength', '약 45초');
    await p.click('#fmSaveNew'); await sleep(600);
    let ch = await chan(p, 'cooking-shorts');
    rec('새 포멧으로 저장 → 채널 포멧 목록에 추가', (ch.formats || []).some(f => f.name === '주말 특집' && f.length === '약 45초'));
    rec('새 포멧 저장은 채널 기본 설정을 바꾸지 않음', ch.length === '약 50초 (내레이션 약 250~300자)' && ch.lastLine === '포멧 : 요리');
    rec('저장한 포멧을 이번 영상에도 적용', (await proj(p, pid)).fmt.name === '주말 특집');
    // 다른 프로젝트에서 저장한 포멧 다시 쓰기
    await addTopicStart(p, 'cooking-shorts', '김치볶음밥');
    const pid2 = await curPid(p);
    await toFinal(p);
    rec('다른 영상은 채널 기본 포멧으로 시작', (await p.textContent('#fnFmtName')).includes('채널 기본 포멧') && !('fmt' in (await proj(p, pid2))));
    const opts = await p.$$eval('#fmPick option', os => os.map(o => o.textContent));
    rec('저장한 포멧을 목록에서 다시 고를 수 있음', opts.some(t => t.includes('주말 특집')), opts.join('|'));
    const fid = await p.$eval('#fmPick', s => [...s.options].find(o => o.textContent.includes('주말 특집')).value);
    await openEdit(p);
    await p.selectOption('#fmPick', fid); await sleep(150);
    rec('저장한 포멧을 고르면 내용 채워짐', (await p.inputValue('#fmLength')) === '약 45초');
    await p.click('#fmApply'); await sleep(600);
    rec('저장한 포멧을 다른 영상에 적용', (await proj(p, pid2)).fmt.name === '주말 특집' && (await p.inputValue('#fnPrompt')).includes('약 45초 분량'));

    // ===== 7. 되돌리기 =====
    await openEdit(p);
    await p.click('#fmReset'); await sleep(600);
    rec('채널 기본 포멧으로 되돌리기 → 질문도 원래대로', !('fmt' in (await proj(p, pid2))) && !(await p.inputValue('#fnPrompt')).includes('[이번 영상 포멧]'));

    // ===== 8. 채널 기본 포멧으로 저장 =====
    await openEdit(p);
    await p.selectOption('#fmPick', 'cur'); await sleep(100);
    await p.fill('#fmLength', '약 55초');
    p.dialogs.length = 0;
    await p.click('#fmSaveDefault'); await sleep(700);
    ch = await chan(p, 'cooking-shorts');
    rec('채널 기본 포멧으로 저장 전에 확인 창', p.dialogs.some(d => d.includes('다른 영상에도 적용')));
    rec('채널 기본 포멧 저장 → 채널 길이 변경 · 고정 문구는 그대로', ch.length === '약 55초' && ch.lastLine === '포멧 : 요리' && ch.shooting.includes('[영상 · 정항공샷 90도]'));
    rec('예전 기본 포멧은 포멧 목록에 보관 (되돌릴 수 있음)', (ch.formats || []).some(f => f.name.startsWith('이전 기본 포멧') && f.length.startsWith('약 50초') && f.lastLine === '포멧 : 요리'));
    rec('이 영상은 새 채널 기본 포멧으로 진행', !('fmt' in (await proj(p, pid2))) && (await p.inputValue('#fnPrompt')).includes('약 55초 분량'));
    rec('첫 영상의 ‘이번 영상만’ 포멧은 그대로', (await proj(p, pid)).fmt.name === '주말 특집');

    // ===== 9. 기본 채널 고정 문구 (경제사전 · 오디오 드라마) =====
    await addTopicStart(p, 'salary-lab', '복리');
    await toFinal(p);
    const qs = await p.inputValue('#fnPrompt');
    rec('경제사전: 기본 포멧 질문에 ‘쇼츠포멧 : 3번’ 유지', qs.includes('쇼츠포멧 : 3번') && (await p.textContent('#fnFmtSum')).includes('쇼츠포멧 : 3번'));
    await addTopicStart(p, 'audio-drama', '시어머니의 비밀');
    await toFinal(p);
    const qa = await p.inputValue('#fnPrompt');
    rec('오디오 드라마: 전체 완결본 먼저 → 승인 → 회차별 분할 원칙 유지', qa.includes('전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작'));
    await openEdit(p);
    await p.selectOption('#fmPick', 'new'); await sleep(100);
    await p.fill('#fmName', '30분 단편'); await p.fill('#fmLength', '약 30분 낭독');
    await p.click('#fmApply'); await sleep(600);
    const qa2 = await p.inputValue('#fnPrompt');
    rec('오디오 드라마 포멧을 바꿔도 완결본 원칙 유지 · 쇼츠 50초 규칙 없음', qa2.includes('전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작') && qa2.includes('약 30분 낭독 분량') && !qa2.includes('50초'));
    rec('오디오 드라마는 길이 변경 시 ‘최종 검토’로 안내', /최종 검토/.test(await p.textContent('#fmHint')));

    // ===== 10. 백업에 포멧 포함 · 복원 =====
    await p.click('#nav-saved'); await sleep(150);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#exportJson')]);
    const bp = path.join(OUT, 'fmt-backup.json'); await dl.saveAs(bp);
    const data = JSON.parse(fs.readFileSync(bp, 'utf8'));
    rec('전체 백업에 채널 포멧 목록과 프로젝트 포멧 포함', data.channels.list.find(c => c.id === 'cooking-shorts').formats.some(f => f.name === '주말 특집') && data.projects.list.find(x => x.id === pid).fmt.name === '주말 특집');
    const c2 = await newCtx(b); const q2 = await open(c2, '#saved');
    await q2.setInputFiles('#importFile', bp); await sleep(400);
    await q2.click('#modalOk'); await sleep(400);
    await closeModal(q2);
    const rp = await proj(q2, pid);
    rec('백업 복원 → 프로젝트 포멧·대본 그대로', rp && rp.fmt && rp.fmt.name === '주말 특집' && rp.steps.final.finalText === SCRIPT2);
    await c2.close();

    // ===== 11. 이전 데이터 (포멧 정보 없음) =====
    {
      const c3 = await newCtx(b); const g = await open(c3);
      const old = await raw(g, KEY_CH);
      await g.reload(); await sleep(300);
      rec('예전 채널 데이터는 열기만 해서는 바뀌지 않음', (await raw(g, KEY_CH)) === old && !(JSON.parse(old).list.some(c => 'formats' in c)));
      await addTopicStart(g, 'senior-tips', '무릎 스트레칭');
      await toFinal(g);
      rec('예전 방식 프로젝트도 기본 포멧으로 바로 진행 (추가 조작 없음)', (await g.textContent('#fnFmtName')).includes('채널 기본 포멧') && (await g.inputValue('#fnPrompt')).length > 0 && !(await g.inputValue('#fnPrompt')).includes('[이번 영상 포멧]'));
      await c3.close();
    }

    // ===== 12. 여러 탭 · 저장 실패 =====
    {
      await p.goto(BASE + '#project/' + pid2); await sleep(500);
      const p2 = await ctx.newPage(); p2.on('dialog', d => d.accept());
      await p2.goto(BASE + '#project/' + pid2); await sleep(600);
      await p2.evaluate(() => { document.querySelector('#fmEdit').open = true; });
      await p2.selectOption('#fmPick', 'new'); await p2.fill('#fmName', '다른 탭 포멧'); await p2.fill('#fmLength', '약 40초');
      await p2.click('#fmApply'); await sleep(700);
      await p.bringToFront(); await sleep(600);
      rec('다른 탭에서 바꾼 포멧이 이 탭 화면에도 반영', (await p.textContent('#fnFmtName')).includes('다른 탭 포멧'), await p.textContent('#fnFmtName'));
      await p2.close();
      const keep = await raw(p, KEY_PJ);
      await p.evaluate(() => { const o = Storage.prototype.setItem; window.__o = o; Storage.prototype.setItem = function (k, v) { if (k === 'ats.projects.v1') throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); }; });
      await openEdit(p);
      await p.selectOption('#fmPick', 'ch'); await sleep(100);
      await p.click('#fmApply'); await sleep(500);
      rec('저장 실패 → 안내 · 기존 포멧·데이터 그대로', (await raw(p, KEY_PJ)) === keep && /저장하지 못|저장 공간/.test(await p.textContent('#toast')));
      await p.evaluate(() => { Storage.prototype.setItem = window.__o; });
    }

    // ===== 12-2. 같은 이름 · 다른 세부 설정 / 포멧 변경 후 대본 제작 완료 / 비교·검증 결과 반영 =====
    {
      const c5 = await newCtx(b); const g = await open(c5);
      await addTopicStart(g, 'cooking-shorts', '계란말이');
      const gid = await curPid(g);
      await toFinal(g);
      await openEdit(g);
      await g.selectOption('#fmPick', 'new'); await g.fill('#fmName', '같은이름'); await g.fill('#fmLength', '약 40초');
      await g.click('#fmApply'); await sleep(600);
      await setVal(g, '#pjFinal', SCRIPT1); await sleep(1500);
      await g.click('#fbDone'); await sleep(400);
      let gp = await proj(g, gid);
      rec('새 포멧 대본 저장 후 대본 제작 완료 가능', gp.scriptDoneAt > 0 && !!gp.finalFmtSig);
      // 이름은 그대로, 길이만 바꿈
      await openEdit(g);
      await g.selectOption('#fmPick', 'cur'); await sleep(100);
      await g.fill('#fmLength', '약 70초');
      await g.click('#fmApply'); await sleep(600);
      gp = await proj(g, gid);
      const ffTxt = await g.textContent('#pjFinalFmt');
      rec('포멧 이름이 같아도 세부 설정이 바뀌면 이전 대본과 구분해 안내', gp.fmt.name === '같은이름' && gp.fmt.length === '약 70초' && ffTxt.includes('세부 설정') && ffTxt.includes('⚠️'), ffTxt.slice(0, 120));
      rec('포멧 변경 → 예전 포멧 대본의 ‘대본 제작 완료’ 표시 해제 · 대본은 그대로', !gp.scriptDoneAt && gp.steps.final.finalText === SCRIPT1);
      const prog = await g.$$eval('#flowProgress li', es => es.map(e => e.textContent).join('|'));
      rec('새 포멧 대본이 없으면 진행 상황에서 최종 단계·대본 제작 완료가 ⬜', /⬜ ③ 최종 대본/.test(prog) && prog.includes('⬜ 대본 제작 완료'), prog);
      await g.click('#fbDone'); await sleep(400);
      gp = await proj(g, gid);
      rec('새 포멧 대본 없이 ‘대본 제작 완료’를 누르면 막고 안내', !gp.scriptDoneAt && /새 포멧 대본이 아직/.test(await g.textContent('#toast')) && gp.steps.final.finalText === SCRIPT1);
      rec('바꾸기 전 대본은 이전 버전에 보관', ((await stored(g, KEY_SV)) || { list: [] }).list.some(v => v.pid === gid && v.reason === 'before-format' && v.text === SCRIPT1));
      await setVal(g, '#pjFinal', SCRIPT2); await sleep(1500);
      await g.click('#fbDone'); await sleep(400);
      gp = await proj(g, gid);
      rec('새 포멧 대본을 저장하면 다시 대본 제작 완료 가능', gp.scriptDoneAt > 0 && gp.steps.final.finalText === SCRIPT2 && !(await g.textContent('#pjFinalFmt')).includes('⚠️'));
      // 채널 기본 포멧이 바뀌면 그 포멧으로 만든 다른 영상의 대본도 구분
      await addTopicStart(g, 'cooking-shorts', '어묵볶음');
      const hid = await curPid(g);
      await toFinal(g);
      await setVal(g, '#pjFinal', SCRIPT1); await sleep(1500);
      await g.click('#fbDone'); await sleep(400);
      await addTopicStart(g, 'cooking-shorts', '토마토 달걀볶음');
      await toFinal(g);
      await openEdit(g);
      await g.selectOption('#fmPick', 'cur'); await g.fill('#fmLength', '약 45초');
      await g.click('#fmSaveDefault'); await sleep(700);
      await g.goto(BASE + '#project/' + hid); await sleep(600);
      const hp = await proj(g, hid);
      rec('채널 기본 포멧(이름 같음)이 바뀌면 다른 영상의 예전 대본도 구분 · 대본 그대로', (await g.textContent('#pjFinalFmt')).includes('세부 설정') && hp.steps.final.finalText === SCRIPT1);
      const hprog = await g.$$eval('#flowProgress li', es => es.map(e => e.textContent).join('|'));
      rec('그 영상도 대본 제작 완료로 잘못 표시하지 않음', hprog.includes('⬜ 대본 제작 완료'), hprog);
      await c5.close();
    }
    {
      // 비교·검증 결과가 최종 대본 질문에 정확히 들어가는지 (경제사전: 조사·비교 → 대본 → 사실 검증 → 최종)
      const c6 = await newCtx(b); const g = await open(c6);
      await addTopicStart(g, 'salary-lab', '복리 효과');
      const sid = await curPid(g);
      await setVal(g, '#flA-claude', '조사: 복리는 이자에 이자가 붙는 것'); await sleep(800);
      await setVal(g, '#flA-chatgpt', '조사: 72의 법칙'); await sleep(800);
      // 경제사전 기본값 = 정밀 제작: ③ 자료 조사 결과 종합 단계의 비교·종합란
      await g.click('#flowStages [data-stage="rsynth"]'); await sleep(600);
      await setVal(g, '#flCmpAns', '비교결과-가: 72의 법칙은 근사치 [확인 필요]'); await sleep(1200);
      await g.click('#flowStages [data-stage="script"]'); await sleep(600);
      await setVal(g, '#flA-claude', '대본: 복리는 눈덩이처럼 불어나요'); await sleep(800);
      await g.click('#flowStages [data-stage="check"]'); await sleep(600);
      await setVal(g, '#flCkAns', '검증결과-가: 72의 법칙 설명 정확'); await sleep(1200);
      await toFinal(g); await sleep(300);
      let fq = await g.inputValue('#fnPrompt');
      rec('최종 대본 질문에 AI 비교·종합 결과와 사실 검증 결과가 들어감', fq.includes('비교결과-가') && fq.includes('검증결과-가'), fq.length + '자');
      rec('최종 대본 질문에 고정 문구 유지 (쇼츠포멧 : 3번)', fq.includes('쇼츠포멧 : 3번'));
      // 질문을 만든 뒤 검증 결과를 고치면 → 돌아왔을 때 질문도 새 결과로
      await g.click('#flowStages [data-stage="check"]'); await sleep(600);
      await setVal(g, '#flCkAns', '검증결과-나: 72의 법칙은 근사치라고 밝혀야 함'); await sleep(1200);
      await toFinal(g); await sleep(300);
      fq = await g.inputValue('#fnPrompt');
      rec('검증 결과를 고친 뒤 최종 단계로 오면 질문이 새 결과로 바뀜 (예전 결과 섞이지 않음)', fq.includes('검증결과-나') && !fq.includes('검증결과-가'), fq.length + '자');
      // 직접 고친 질문은 지우지 않고 알림
      await setVal(g, '#fnPrompt', fq + '\n(내가 추가한 요청)');
      await g.click('#flowStages [data-stage="check"]'); await sleep(600);
      await setVal(g, '#flCkAns', '검증결과-다'); await sleep(1200);
      await toFinal(g); await sleep(300);
      rec('직접 고친 질문은 그대로 두고 자료가 바뀌었다고 알림', (await g.inputValue('#fnPrompt')).includes('(내가 추가한 요청)') && (await g.isVisible('#fnWarn')) && (await g.textContent('#fnWarn')).includes('바뀌었어요'));
      const sp = await proj(g, sid);
      rec('비교·검증 결과가 원래 답변을 덮어쓰지 않음', sp.steps.research.answers.claude.startsWith('조사: 복리') && sp.steps.research.answers.chatgpt === '조사: 72의 법칙');
      await c6.close();
    }

    // ===== 13. 화면 (갤럭시 · 폴드 · 라이트/다크) =====
    {
      const sizes = [['Z Fold 접은 화면', 344, 882], ['Galaxy S24', 360, 780], ['Galaxy S24 Ultra', 412, 915], ['Z Fold 펼친 화면', 884, 1104]];
      for (const [label, w, h] of sizes) for (const theme of ['light', 'dark']) {
        const c = await newCtx(b, { viewport: { width: w, height: h }, colorScheme: theme });
        const g = await open(c);
        await addTopicStart(g, 'cooking-shorts', '감자전');
        await toFinal(g);
        await g.evaluate(() => { document.querySelector('#fmEdit').open = true; });
        await sleep(200);
        const bad = await g.evaluate(() => {
          const out = [];
          if (document.documentElement.scrollWidth > innerWidth + 1) out.push('가로넘침 ' + document.documentElement.scrollWidth);
          document.querySelectorAll('#fnFmtBox button, #fnFmtBox select, #fnFmtBox input, #fnFmtBox summary').forEach(e => {
            const r = e.getBoundingClientRect(); if (!r.width) return;
            if (r.right > innerWidth + 1) out.push('잘림 ' + (e.id || e.tagName));
            if ((e.tagName === 'BUTTON' || e.tagName === 'SUMMARY') && r.height < 44) out.push('44px 미만 ' + (e.id || e.tagName) + ' ' + Math.round(r.height));
            if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) out.push('글자잘림 ' + e.id);
          });
          return out;
        });
        rec(`포멧 화면 ${label} ${w}px ${theme === 'dark' ? '다크' : '라이트'}: 가로 넘침·잘림 없음, 버튼 44px 이상`, bad.length === 0 && g.errs.length === 0, bad.concat(g.errs).join(' | ').slice(0, 200));
        if (w === 360 || w === 884) await g.screenshot({ path: path.join(OUT, `fmt-${w}-${theme}.png`), fullPage: false });
        await c.close();
      }
    }
    rec('페이지 오류 없음', p.errs.length === 0, p.errs.join(' | ').slice(0, 200));
  } catch (e) {
    console.error(e);
    rec('테스트 실행 오류', false, String(e).slice(0, 200));
  }
  await b.close();
  finish(results, 'format');
})();
