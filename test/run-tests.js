// 골든셋 테스트: node test/run-tests.js
// LogiCore.gs 를 그대로 불러와(서버·화면과 같은 코드) golden/*.json 의 기대값과 비교한다.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'src', 'server', 'LogiCore.gs'), 'utf8');
const box = { module: { exports: {} } };
vm.runInNewContext(src, box);
const C = box.module.exports;

let fail = 0, pass = 0;
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) pass++; else { fail++; console.log('  ✗ ' + name + '\n    기대 ' + w + '\n    결과 ' + g); }
}
const sortObj = o => Object.fromEntries(Object.entries(o).sort());

// 화면용 복사본이 서버 원본과 같은지 (배포 때 한쪽만 고치는 실수 방지)
const webCopy = path.join(root, 'src', 'web', 'logi-core.js');
if (fs.existsSync(webCopy)) eq('web/logi-core.js = server/LogiCore.gs', fs.readFileSync(webCopy, 'utf8') === src, true);

// ---------- 단위 ----------
eq('normOpt 가격문구', C.normOpt('기본 (+1,000원)'), C.normOpt('기본'));
eq('normOpt 공백·기호', C.normOpt('민트 / 2개입'), C.normOpt('민트2개입'));
eq('num 콤마', C.num('1,200'), 1200);
eq('hash 같은 값', C.hash('abc'), C.hash('abc'));
eq('hash 다른 값', C.hash('abc') !== C.hash('abd'), true);
eq('hash 형식', /^[0-9a-f]{13}$/.test(C.hash('가나다')), true);
eq('개인정보 열', ['수령자명', '수령자 주소', '연락처', '주문자 이름', '배송메모', '송장번호', '판매처 상품명', '상품명', '판매처'].map(C.isPrivate), [true, true, true, true, true, true, false, false, false]);
eq('주소 점검', [C.addrFlags(''), C.addrFlags('서울'), C.addrFlags('서울특별시 가상구 가상로 12')], [['ADDR_EMPTY'], ['ADDR_SHORT'], []]);
eq('cleanRows: 허용 칸만·표시 값 제한', C.cleanRows([{ orderNo: '1', qty: '2', addr: '주소', name: '이름', flags: ['ADDR_EMPTY', 'HACK'], rk: 'zzz' }]), [{ orderNo: '1', qty: '2', flags: ['ADDR_EMPTY'] }]);

// 단계 게이트
eq('gate hold: 보류 있으면 막힘', C.canAdvance('jasamol', 2, { holds: 1, verify: 'OK' }).ok, false);
eq('gate hold: 이중계산 불일치면 막힘', C.canAdvance('jasamol', 2, { holds: 0, verify: 'NG' }).ok, false);
eq('gate hold: 통과', C.canAdvance('jasamol', 2, { holds: 0, verify: 'OK' }).ok, true);
eq('gate ship: 차감 덜 됐으면 막힘', C.canAdvance('jasamol', 6, { shipped: 3, outLines: 5 }).ok, false);
eq('gate ship: 다 차감되면 통과', C.canAdvance('jasamol', 6, { shipped: 5, outLines: 5 }).ok, true);
eq('취소 배치는 못 넘김', C.canAdvance('jasamol', 3, { status: '취소' }).ok, false);

// 이중 계산
const linesX = [{ ec: 'A', qty: 2, orderNo: '1' }, { ec: 'B', qty: 3, orderNo: '2' }, { ec: 'A', qty: 1, orderNo: '3' }];
eq('pickVerify 정상', C.pickVerify(linesX).ok, true);
eq('pickB 합계', C.pickB(linesX), [{ ec: 'A', qty: 3 }, { ec: 'B', qty: 3 }]);

// AI 합의 판정
eq('합의: 3개 일치 → AUTO', C.consensus('M1', 'M1', 'M1').result, 'AUTO');
eq('합의: AI 둘 같고 규칙 없음 → SUGGEST', C.consensus('NONE', 'M2', 'M2').result, 'SUGGEST');
eq('합의: 여러 개 중 AI 둘이 같은 것 → SUGGEST', C.consensus('AMBIG', 'M3', 'M3').result, 'SUGGEST');
eq('합의: AI 불일치 → HUMAN', C.consensus('NONE', 'M2', 'M3').result, 'HUMAN');
eq('합의: 응답 실패 → HUMAN', C.consensus('NONE', 'M2', null).result, 'HUMAN');
eq('합의: AI 둘 다 없음 → HUMAN', C.consensus('NONE', 'NONE', 'NONE').result, 'HUMAN');
eq('합의: AI 둘과 규칙이 다름 → HUMAN', C.consensus('M1', 'M2', 'M2').result, 'HUMAN');
const cands = [{ no: 'M2', sname: '치약1+칫솔2 세트', opt: '기본' }];
eq('반박: 근거 없이 따라가면 무효', C.validChange('NONE', 'M2', '상대 의견에 동의합니다', cands), false);
eq('반박: 매칭번호+원문 인용이면 유효', C.validChange('NONE', 'M2', 'M2 후보의 상품명 "치약1+칫솔2 세트"가 주문 상품명과 같음', cands), true);

// 실사 차이
eq('실사 차이', C.countDiff([{ ec: 'A', lot: 'L1', qty: 10 }, { ec: 'B', lot: 'L2', qty: 5 }], { 'A|L1': '8' }), [{ ec: 'A', lot: 'L1', system: 10, counted: 8, diff: -2 }, { ec: 'B', lot: 'L2', system: 5, counted: null, diff: null }]);

// 발주 알림: 하루 평균 2개(3일 이상 기록), 리드타임 5일, 안전재고 4 → 발주점 14, 재고 10 → 제안 = 2×(5+14)+4−10 = 32 → 발주단위 10 → 40
const outs = ['2026-12-20', '2026-12-22', '2026-12-24', '2026-12-26'].map(d => ({ day: d, ec: 'TP-001', qty: 2 }));
eq('발주 제안', C.reorder({ 'TP-001': 10 }, outs, { 'TP-001': { safety: 4, lead: 5, unit: 10 } }, '2026-12-28').map(r => [r.ec, r.avg, r.point, r.suggest]), [['TP-001', 2, 14, 40]]);
eq('발주: 기록 3일 미만이면 평균 안 냄(안전재고만)', C.reorder({ X: 1 }, [{ day: '2026-12-27', ec: 'X', qty: 50 }], { X: { safety: 3, lead: 5 } }, '2026-12-28').map(r => [r.avg, r.suggest]), [[0, 2]]);

// ---------- 골든셋 ----------
const dir = path.join(__dirname, 'golden');
for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
  const g = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const idx = C.buildIndex(g.pm);
  let orders = g.orders;
  if (g.table) {
    const t = C.rowsFromTable(g.table, { kind: 'order', requireRegion: true });
    orders = C.cleanRows(t.rows);
    const keys = [...new Set(orders.flatMap(o => Object.keys(o)))].sort();
    eq(f + ' 서버로 보내는 칸', keys, g.expect.sentKeys);
    const blob = JSON.stringify(orders);
    eq(f + ' 개인정보 원문 없음', /가상[일삼사오육칠]|000-0000|가상로|문 앞|보류 부탁/.test(blob), false);
    eq(f + ' 같은 파일 = 같은 키', C.fileKey(g.table), C.rowsFromTable(JSON.parse(JSON.stringify(g.table))).fileKey);
  }
  const ex = C.explode(orders, idx, { existing: g.existing || {} });
  const v = C.pickVerify(ex.lines);
  const pick = {}; v.pick.forEach(p => { pick[p.ec] = p.qty; });
  const holds = {}; ex.holds.forEach(h => { holds[h.orderNo] = h.reason; });
  eq(f + ' 이중계산 일치', v.ok, true);
  eq(f + ' 피킹 수량', sortObj(pick), sortObj(g.expect.pick));
  eq(f + ' 총수량', v.total, g.expect.total);
  eq(f + ' 보류 사유', sortObj(holds), sortObj(g.expect.holds));
  if (g.expect.warnSame) eq(f + ' 같은 받는 분 묶음', (ex.warns.find(w => w.type === 'SAME_RECIPIENT') || {}).orders, g.expect.warnSame);
  if (g.expect.ledger) {
    const stk = C.stock(g.expect.ledger);
    const short = {}; C.shortage(v.pick, stk).forEach(s => { short[s.ec] = s.short; });
    eq(f + ' 재고 부족', sortObj(short), sortObj(g.expect.short));
  }
  if (g.ledger) {
    const d = C.shipDeduct(ex.lines, {}, g.ledger, g.today);
    const lotsTP = {}; d.out.filter(o => o.ec === 'TP-001').forEach(o => { lotsTP[o.lot] = (lotsTP[o.lot] || 0) + o.qty; });
    eq(f + ' 차감 로트(유통기한 빠른 순, 지난 로트 제외)', sortObj(lotsTP), sortObj(g.expectDeduct.lotsTP));
    eq(f + ' 차감 부족', (d.short.find(s => s.ec === 'TB-001') || {}).qty, g.expectDeduct.shortTB);
    const outLedger = d.out.map(o => ({ ec: o.ec, type: 'OUT', qty: o.qty, lot: o.lot, exp: o.exp }));
    const after = C.stock(g.ledger.concat(outLedger));
    eq(f + ' 차감 후 재고', sortObj(after), sortObj(g.expectDeduct.stockAfter));
    const refs = {}; d.out.forEach(o => { refs[o.ref] = 1; });
    const again = C.shipDeduct(ex.lines, refs, g.ledger.concat(outLedger), g.today);
    eq(f + ' 재차감 방지', [again.out.length, again.skipped], [0, ex.lines.length]);
    const prev = C.stock(g.ledger);
    eq(f + ' 재고 이중 계산 일치', C.stockVerify(prev, outLedger, after).ok, true);
    eq(f + ' 재고 이중 계산 불일치 감지', C.stockVerify(prev, outLedger, Object.assign({}, after, { 'TP-001': 99 })).ok, false);
    const planned = ex.lines.map(l => ({ batch: 'B1', orderNo: l.orderNo, line: l.line, ec: l.ec, qty: l.qty }));
    const shipped = d.out.map(o => ({ ref: o.ref, ec: o.ec, qty: o.qty }));
    eq(f + ' 대조 일치', C.reconcile(planned, shipped).ok, true);
    const r2 = C.reconcile(planned, shipped.slice(1).concat([{ ref: 'ZZ#1#TP-001', ec: 'TP-001', qty: 1 }]));
    eq(f + ' 대조: 미출고·계획 외 출고 감지', [r2.ok, r2.unplanned.length > 0, r2.notShipped.length + r2.qtyDiff.length > 0], [false, true, true]);
    eq(f + ' 유통기한 임박', C.expiring(C.lotStock(g.ledger), g.today, 90).map(x => x.lot), ['L-EXP', 'L-OLD']);
  }
  console.log('  · ' + f + ': 출고줄 ' + ex.lines.length + ' · 보류 ' + ex.holds.length + ' · 주의 ' + ex.warns.length + ' · 총수량 ' + v.total);
}

console.log((fail ? '실패 ' + fail + ' / ' : '') + '통과 ' + pass);
process.exit(fail ? 1 : 0);
