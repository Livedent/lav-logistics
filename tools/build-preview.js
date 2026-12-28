// 테스트 사이트 만들기: node tools/build-preview.js
// 실장님 사이트에 붙일 원본(src/)을 그대로 preview/ 로 복사한다. preview 쪽 파일은 직접 고치지 않는다.
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), P = (...a) => path.join(root, ...a);
const copy = (a, b) => { fs.mkdirSync(path.dirname(b), { recursive: true }); fs.copyFileSync(a, b); console.log('  ' + path.relative(root, a) + ' → ' + path.relative(root, b)); };
// 1) 화면용 계산 엔진 = 서버 계산 엔진과 같은 파일
copy(P('src/server/LogiCore.gs'), P('src/web/logi-core.js'));
// 2) 서버 코드 (.gs 는 브라우저가 안 읽으니 .js 이름으로)
['Logi', 'LogiAI'].forEach(n => copy(P('src/server', n + '.gs'), P('preview/gas', n + '.js')));
// 3) 화면 코드
['logi.js', 'logi.css', 'logi-core.js'].forEach(n => copy(P('src/web', n), P('preview/web', n)));
console.log('완료: preview/index.html 을 열면 됩니다');