'use strict';

const fs = require('node:fs');
const path = require('node:path');

const port = Number(process.argv[2] || 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('사용법: node scripts/check-fraud-queries.js [포트]');
  process.exit(2);
}

const dataPath = path.join(__dirname, '..', 'fraud-patterns.json');
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const { types } = data;

(async () => {
  console.log('유형\t검색어\t건수');
  let zeroCount = 0;
  let failedCount = 0;
  for (const type of types) {
    for (const query of type.caseQueries || []) {
      const url = `http://127.0.0.1:${port}/api/cases?compact=1&limit=1&q=${encodeURIComponent(query)}`;
      let count = 0;
      let error = '';
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const result = await response.json();
        count = Number(result.totalInfo?.count ?? result.total ?? (result.items?.length || 0));
      } catch (cause) {
        error = cause.message;
        failedCount++;
      }
      if (count === 0) zeroCount++;
      console.log(`${type.name}\t${query}\t${error ? `오류: ${error}` : count}${count === 0 ? '\t0건' : ''}`);
    }
  }
  if (zeroCount === 0 && failedCount === 0) {
    for (const type of types) {
      if (!type.addedAt) continue;
      type.verified = true;
      type.note = `caseQueries를 법제처 판례 검색 API로 검증함 (${type.addedAt}).`;
    }
    fs.writeFileSync(dataPath, JSON.stringify(data, null, 2) + String.fromCharCode(10), 'utf8');
  }
  console.log(`검증 완료: ${zeroCount}개 검색어가 0건, ${failedCount}개 호출 실패`);
  if (zeroCount || failedCount) process.exitCode = 1;
})().catch(error => {
  console.error(`검색 검증 실패: ${error.message}`);
  process.exitCode = 1;
});
