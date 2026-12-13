/* 테스트 공용 설정: 주소·결과 폴더·file:// 주소·결과 기록 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
const BASE = process.env.ATS_BASE;
if (!BASE) {
  console.error('ATS_BASE 가 없습니다. 테스트는 "node tests/run-all.js" 로 실행하세요.');
  process.exit(2);
}
const ORIGIN = new URL(BASE).origin;
const OUT = process.env.ATS_OUT || path.join(__dirname, '.output');
fs.mkdirSync(OUT, { recursive: true });

function fileUrl(hash = '') {
  return pathToFileURL(path.join(ROOT, 'index.html')).href + hash;
}

function finish(results, name) {
  fs.writeFileSync(path.join(OUT, name + '-results.json'), JSON.stringify(results, null, 1));
  const fail = results.filter(r => !r.ok).length;
  console.log(`\n총 ${results.length}개 / 통과 ${results.length - fail} / 실패 ${fail}`);
  process.exitCode = fail ? 1 : 0;
}

module.exports = { ROOT, BASE, ORIGIN, OUT, fileUrl, finish };
