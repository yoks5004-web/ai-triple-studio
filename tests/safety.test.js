/* 정적 안전 검사 (브라우저 없이): 개인정보·비밀 정보, 고정 표기, 제작 원칙, 캐시 제외
 * 실행: node tests/run-all.js safety  (README의 '테스트 실행 방법' 참고) */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ROOT, finish } = require('./lib');

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok, detail }); console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (detail ? ' | ' + detail : '')); }
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

// 검사 대상: 저장소에 올라가는 텍스트 파일 전체 (git 이 없으면 폴더를 직접 훑음)
function listFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
    return out.split('\n').filter(Boolean);
  } catch (e) {
    const acc = [];
    (function walk(d) {
      for (const n of fs.readdirSync(path.join(ROOT, d))) {
        if (n === '.git' || n === 'node_modules' || n === '.output') continue;
        const rel = path.join(d, n);
        if (fs.statSync(path.join(ROOT, rel)).isDirectory()) walk(rel); else acc.push(rel);
      }
    })('');
    return acc;
  }
}
const files = listFiles().filter(f => /\.(js|html|css|json|webmanifest|md|svg|txt)$/.test(f) || f === '.gitignore');

// ---- 1. 개인정보·비밀 정보 ----
const PATTERNS = [
  ['개인 세션 주소', /claude\.ai\/code|session_[0-9A-Za-z]{10,}/],
  ['API 키 형식', /\bsk-[A-Za-z0-9_-]{16,}|\bAIza[0-9A-Za-z_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bxox[abp]-[A-Za-z0-9-]{10,}/],
  ['인증 헤더·비밀 값', /Authorization:\s*Bearer\s+[A-Za-z0-9._-]{10,}|(api[_-]?key|secret|password|token)\s*[:=]\s*['"][^'"]{6,}['"]/i],
  ['이메일 주소', /[A-Za-z0-9._%+-]+@(?!example\.)[A-Za-z0-9-]+\.[A-Za-z.]{2,}/],
  ['개인 컴퓨터 경로', /\/home\/[a-z][a-z0-9_-]*\/|\/Users\/[A-Za-z][^/\s]*\/|[A-Z]:\\Users\\/],
  ['전화번호', /\b01[016789]-?\d{3,4}-?\d{4}\b/],
  ['주민등록번호 형식', /\b\d{6}-[1-4]\d{6}\b/]
];
for (const [label, re] of PATTERNS) {
  const hits = [];
  for (const f of files) {
    const lines = read(f).split('\n');
    lines.forEach((line, i) => {
      if (f === 'tests/safety.test.js' && line.includes('[\'')) return; // 이 파일의 검사 규칙 자체는 제외
      if (re.test(line)) hits.push(`${f}:${i + 1}`);
    });
  }
  rec(`개인정보 검사 – ${label} 없음`, hits.length === 0, hits.slice(0, 5).join(', ') || `${files.length}개 파일`);
}
const testFiles = files.filter(f => f.startsWith('tests/'));
rec('tests 폴더 파일이 검사 대상에 포함됨', testFiles.length >= 6, testFiles.join(', '));
rec('테스트 결과 폴더는 저장소에서 제외(.gitignore)', read('.gitignore').includes('tests/.output/'));

// ---- 2. 앱 코드: 외부 통신·외부 스크립트 없음 (유료 API·서버 없음) ----
const appCode = ['js/app.js', 'js/channels.js', 'sw.js'].map(read).join('\n');
rec('앱 코드에 외부 통신(fetch/XHR/WebSocket/sendBeacon) 없음', !/XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(appCode) && (appCode.match(/fetch\(/g) || []).length === 1 && /fetch\(req\)/.test(read('sw.js')));
const html = read('index.html');
const ext = (html.match(/(src|href)="https?:[^"]+"/g) || []);
rec('index.html에 외부 스크립트·스타일·글꼴 없음', ext.length === 0, ext.join(','));
rec('콘텐츠 보안 정책(CSP) 유지', /Content-Security-Policy" content="default-src 'self'; script-src 'self'/.test(html));

// ---- 3. 고정 표기 (변경 금지) ----
const ch = read('js/channels.js');
rec('표기 유지: [영상 · 정항공샷 90도]', ch.includes('[영상 · 정항공샷 90도]'));
rec('표기 유지: 쇼츠포멧 : 3번', ch.includes('쇼츠포멧 : 3번'));
rec('표기 유지: 포멧 : 요리', ch.includes('포멧 : 요리'));
rec('표기 변형 없음(포맷·정면 항공샷 등)', !/포맷|정면 ?항공샷|쇼츠 ?포맷|쇼츠포멧:|포멧:요리/.test(ch));

// ---- 4. 오디오 드라마: 전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작 ----
global.window = {};
require(path.join(ROOT, 'js/channels.js'));
const drama = window.ATS_CHANNELS.find(c => c.id === 'audio-drama');
const script = drama.tasks.find(t => t.id === 'script').prompt;
rec('오디오 드라마 규칙: 전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작', drama.rules.includes('전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작'));
rec('오디오 드라마 대본 질문: 전체 완결본 먼저 작성', script.includes('먼저 처음부터 결말까지 이어지는 전체 완결본을 작성'));
rec('오디오 드라마 대본 질문: 승인 전 분할 금지', script.includes('내 승인을 기다려') && script.includes('승인 전에는 회차별 분할본을 쓰지 마'));
rec('채널 6개 × 작업 4개 유지', window.ATS_CHANNELS.length === 6 && window.ATS_CHANNELS.every(c => c.tasks.length === 4));
// 2-1단계: 기본 채널 설정값에 고정 문구가 정확히 들어 있는지 (설정 → 질문으로 만들어짐)
const D = id => window.ATS_CH.defaultById(id);
rec('기본 설정값: 경제사전 마지막 줄 = 쇼츠포멧 : 3번', D('salary-lab').lastLine === '쇼츠포멧 : 3번');
rec('기본 설정값: 요리 마지막 줄 = 포멧 : 요리, 촬영 = [영상 · 정항공샷 90도]', D('cooking-shorts').lastLine === '포멧 : 요리' && D('cooking-shorts').shooting.includes('[영상 · 정항공샷 90도]'));
rec('기본 설정값: 오디오 드라마 제작 원칙 문구', D('audio-drama').custom.split('\n').includes('전체 완결본 먼저 작성 → 사용자 승인 → 회차별 분할 제작'));
const ui = read('js/app.js') + read('index.html') + read('README.md');
rec('화면·안내 문서에도 표기 변형 없음', !/포맷|정면 ?항공샷|쇼츠포멧:|포멧:요리/.test(ui));
rec('채널 설정은 별도 저장 키(ats.channels.v1), 기존 키 이름 유지', /KEY_CHANNELS = 'ats\.channels\.v1'/.test(read('js/app.js')) && ['ats.draft.v1', 'ats.saved.v1', 'ats.prefs.v1', 'ats.undo.v1', 'ats.recover.v1'].every(k => read('js/app.js').includes("'" + k + "'")));
rec('앱 코드에 기존 저장 키 삭제 코드 없음', !/removeItem\((KEY_SAVED|KEY_DRAFT|KEY_PREFS|KEY_CHANNELS|KEY_RECOVER|KEY_TOPICS)\)/.test(read('js/app.js')) && !/localStorage\.clear\(/.test(read('js/app.js')));
rec('주제 목록은 별도 저장 키(ats.topics.v1)', /KEY_TOPICS = 'ats\.topics\.v1'/.test(read('js/app.js')));
rec('주제 완료는 사용자 버튼으로만 (저장·질문 만들기 코드에서 완료 처리 없음)', (() => {
  const app = read('js/app.js');
  const body = (mark, end) => { const i = app.indexOf(mark); return i < 0 ? null : app.slice(i, app.indexOf(end, i)); };
  const parts = [body('function applyTemplate(', '\n  }\n'), body("$('#saveResult').addEventListener", '\n  });\n'), body('function commitDraft(', '\n')];
  return parts.every(x => x !== null && x.length > 20 && !/'done'|mutateTopics|setTopicStatus/.test(x)) && !/'done'/.test(read('js/channels.js'));
})());

rec('프로젝트·내 프롬프트는 별도 저장 키(ats.projects.v1, ats.prompts.v1)', /KEY_PROJECTS = 'ats\.projects\.v1'/.test(read('js/app.js')) && /KEY_PROMPTS = 'ats\.prompts\.v1'/.test(read('js/app.js')) && !/removeItem\((KEY_PROJECTS|KEY_PROMPTS)\)/.test(read('js/app.js').replace(/removeItem\(k\)/g, '')));
rec('프로젝트 코드에서 주제 완료 처리 없음 (단계 이동·자동 저장·프로젝트 저장)', (() => {
  const app = read('js/app.js');
  const i = app.indexOf('function pushDraftToProject('), j = app.indexOf('// ---------- 다른 탭과 동기화 ----------');
  const mod = i > 0 && j > i ? app.slice(i, j) : '';
  return mod.length > 1000 && !/'done'|mutateTopics|setTopicStatus|\.status\s*=(?!=)/.test(mod);
})());
rec('2.1.1 주제 자동 완료는 ‘제작 완료’ 버튼(markScriptDone)에서만 · 대본 저장·단계 이동·복사·다운로드에서는 완료 처리 없음', (() => {
  const app = read('js/app.js');
  const calls = app.split('completeTopicByUser(').length - 1; // 정의 1 + 호출 1
  const fnBody = (name) => { const i = app.indexOf('function ' + name + '('); if (i < 0) return null; const j = app.indexOf('\n  function ', i + 10); return app.slice(i, j); };
  const mk = fnBody('markScriptDone');
  const none = ['finSave', 'goStage', 'finTxt', 'showFinal', 'pushDraftToProject'].map(fnBody);
  return calls === 2 && mk && mk.includes('completeTopicByUser(') && mk.includes('scriptFmtOk(') && none.every(x => x !== null && !/completeTopicByUser|'done'|setTopicStatus/.test(x));
})());
rec('외부 AI 사이트 자동 조작·자동 로그인 코드 없음', !/postMessage\(|\.contentWindow|document\.cookie|XMLHttpRequest|fetch\(['"]https?:/.test(read('js/app.js')));

rec('종합·검증·출처는 별도 저장 키(ats.review.v1), 삭제 코드 없음', /KEY_REVIEW = 'ats\.review\.v1'/.test(read('js/app.js')) && !/removeItem\(KEY_REVIEW\)/.test(read('js/app.js')));
rec('출처 확인 완료는 사용자 확인 창을 거쳐서만 (자동 승인 코드 없음)', (() => {
  const app = read('js/app.js');
  const i = app.indexOf('function editSource('), j = app.indexOf("$('#srcAdd')", i);
  const body = i > 0 && j > i ? app.slice(i, j) : '';
  const rest = app.slice(0, i) + app.slice(j);
  return body.includes("status === 'verified' && cur !== 'verified'") && body.includes('confirm(') && !/status:\s*'verified'/.test(app) && !/['"]verified['"]\s*[;,)]\s*\/\/?\s*자동/.test(rest);
})());
rec('종합·검증 질문 만들기는 앱이 직접 분석·조사하지 않음 (외부 요청 없음)', !/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(read('js/app.js') + read('js/channels.js')));

// ---- 5. 서비스 워커 캐시 ----
const sw = read('sw.js');
const pre = (sw.match(/var FILES = \[([\s\S]*?)\];/) || [])[1] || '';
rec('서비스 워커 캐시 이름 v14', /var CACHE = 'ai-triple-studio-v14';/.test(sw));
rec('미리 캐시 목록에 tests 폴더 없음', !pre.includes('tests'));
const NO_CACHE = eval((sw.match(/var NO_CACHE = (\/.*\/);/) || [])[1]);
rec('실행 중 캐시 제외 규칙: tests·README·package', ['/ai-triple-studio/tests/lib.js', '/ai-triple-studio/tests/.output/x.json', '/ai-triple-studio/README.md', '/ai-triple-studio/tests/package.json'].every(p => NO_CACHE.test(p))
  && !['/ai-triple-studio/index.html', '/ai-triple-studio/js/app.js', '/ai-triple-studio/js/channels.js'].some(p => NO_CACHE.test(p)));

finish(results, 'safety');
