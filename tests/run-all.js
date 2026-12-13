/* 모든 테스트 실행: node tests/run-all.js            (전체)
 *                   node tests/run-all.js stage1     (이름에 stage1 이 들어간 파일만) */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { start } = require('./serve');

(async () => {
  const filter = process.argv[2] || '';
  const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js') && f.includes(filter)).sort();
  if (!files.length) { console.error('실행할 테스트가 없습니다.'); process.exit(2); }
  const { server, base } = await start(Number(process.env.ATS_PORT) || 0);
  console.log('테스트 서버: ' + base + '\n');
  const summary = [];
  for (const f of files) {
    console.log(`━━━━━━━━ ${f} ━━━━━━━━`);
    // 지난 실행 결과를 지워서, 중간에 멈춘 테스트가 예전 결과로 보고되지 않게 함
    const resultFile = path.join(process.env.ATS_OUT || path.join(__dirname, '.output'), f.replace('.test.js', '') + '-results.json');
    try { fs.unlinkSync(resultFile); } catch (e) { /* 없음 */ }
    // 서버가 같은 프로세스에 있으므로 반드시 비동기로 실행 (동기 실행 시 서버가 멈춤)
    const r = await new Promise(resolve => {
      const child = spawn(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit', env: { ...process.env, ATS_BASE: base } });
      child.on('close', code => resolve({ status: code }));
    });
    let total = '?', fail = '?';
    try {
      const res = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
      total = res.length; fail = res.filter(x => !x.ok).length;
    } catch (e) { /* 결과 파일 없음 = 실행 중 오류 */ }
    summary.push({ f, code: r.status, total, fail });
  }
  server.close();
  console.log('\n════════ 요약 ════════');
  summary.forEach(s => console.log(`${s.code === 0 ? '✅' : '❌'} ${s.f}: ` + (s.total === '?' ? '실행 중 오류로 중단됨' : `${s.total}개 중 실패 ${s.fail}`)));
  process.exit(summary.every(s => s.code === 0) ? 0 : 1);
})();
