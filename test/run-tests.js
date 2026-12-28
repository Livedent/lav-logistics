// 골든셋 테스트: node test/run-tests.js
// LogiCore.gs 를 그대로 불러와(서버와 같은 코드) golden/*.json 의 기대값과 비교한다.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'server', 'LogiCore.gs'), 'utf8');
const box = { module: { exports: {} } };
vm.runInNewContext(src, box);
const C = box.module.exports;

let fail = 0, pass = 0;
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; } else { fail++; console.log('  ✗ ' + name + '\n    기대 ' + w + '\n    결과 ' + g); }
}

// 단위 테스트
eq('normOpt 가격문구 제거', C.normOpt('기본 (+1,000원)'), C.normOpt('기본'));
eq('normOpt 공백·기호', C.normOpt('민트 / 2개입'), C.normOpt('민트2개입'));
eq('num 콤마', C.num('1,200'), 1200);
eq('num 글자', isNaN(C.num('abc')), true);
eq('개인정보 열 감지', ['수령자명', '수령자 주소', '연락처', '주문자 이름', '판매처 상품명', '상품명'].map(C.isPrivate), [true, true, true, true, false, false]);
eq('gate: 보류 있으면 못 넘김', C.canAdvance('jasamol', 1, { holds: 1, verify: 'OK' }).ok, false);
eq('gate: 불일치면 못 넘김', C.canAdvance('jasamol', 1, { holds: 0, verify: 'NG' }).ok, false);
eq('gate: 통과', C.canAdvance('jasamol', 1, { holds: 0, verify: 'OK' }).ok, true);
eq('일반 단계는 보류와 무관', C.canAdvance('jasamol', 3, { holds: 2, verify: 'NG' }).ok, true);

// 이중 계산이 틀리면 잡는지 (A를 일부러 망가뜨린 경우와 비교)
const linesX = [{ ec: 'A', qty: 2, orderNo: '1' }, { ec: 'B', qty: 3, orderNo: '2' }, { ec: 'A', qty: 1, orderNo: '3' }];
eq('pickVerify 정상', C.pickVerify(linesX).ok, true);
eq('pickB 합계', C.pickB(linesX), [{ ec: 'A', qty: 3 }, { ec: 'B', qty: 3 }]);

// 골든셋
const dir = path.join(__dirname, 'golden');
for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json'))) {
  const g = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const idx = C.buildIndex(g.pm);
  const ex = C.explode(g.orders, idx);
  const v = C.pickVerify(ex.lines);
  const pick = {}; v.pick.forEach(p => { pick[p.ec] = p.qty; });
  const holds = {}; ex.holds.forEach(h => { holds[h.orderNo] = h.reason; });
  const sortObj = o => Object.fromEntries(Object.entries(o).sort());
  eq(f + ' 이중계산 일치', v.ok, true);
  eq(f + ' 피킹 수량', sortObj(pick), sortObj(g.expect.pick));
  eq(f + ' 총수량', v.total, g.expect.total);
  eq(f + ' 보류 사유', sortObj(holds), sortObj(g.expect.holds));
  if (g.expect.ledger) {
    const stk = C.stock(g.expect.ledger);
    const short = {}; C.shortage(v.pick, stk).forEach(s => { short[s.ec] = s.short; });
    eq(f + ' 재고 부족', sortObj(short), sortObj(g.expect.short));
  }
  console.log('  · ' + f + ': 출고줄 ' + ex.lines.length + ' · 보류 ' + ex.holds.length + ' · 총수량 ' + v.total);
}

console.log((fail ? '실패 ' + fail + ' / ' : '') + '통과 ' + pass);
process.exit(fail ? 1 : 0);
