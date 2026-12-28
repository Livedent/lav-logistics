/**
 * 라브 물류 · AI 상호 검증 (LogiAI) v0.2 · 2026-12-28  (설계안 v3 13·14장)
 *
 * 대상: 점검표 보류 중 매칭 문제(NO_MATCH 매칭 없음, MULTI_MATCH 매칭 여러 개)만.
 * 순서: A 규칙 엔진(코드) · B Claude · C Gemini 가 서로 답을 모른 채 따로 고름(블라인드, 동시 호출)
 *       → 다르면 반박 최대 2라운드 (답을 바꾸려면 후보 원문 인용 필수, 근거 없이 따라가면 무효)
 *       → LogiCore.consensus 로 판정 → SUGGEST(AI 제안 승인 요청) / HUMAN(사람 판정)은 FLOW 본사 물류 검수방 알림
 *       → 사람이 검수 화면에서 승인하면 상품 매핑 '신규 매칭' 요청(ProdMap.reqSave)으로 자동 등록
 * AI는 보류를 스스로 풀지 않는다. 수량·재고·금액은 AI에 묻지 않는다(코드 이중 계산만).
 * AI에 보내는 것: 판매처, 판매처 상품코드, 상품명, 옵션, 수량, 후보 매칭(상품명·옵션·구성 품목명). 이름·주소·연락처 없음.
 *
 * 켜기: Config logiAiOn = on + 스크립트 속성 CLAUDE_API_KEY, GEMINI_API_KEY (둘 다 있어야 상호 검증)
 * 모델: Config logiClaudeModel (기본 claude-sonnet-4-5), logiGeminiModel (기본 gemini-2.5-flash) — 확인 필요: 회사 계약 모델명
 * 한도: Config logiAiMax (배치당 최대 건수, 기본 10), 배치당 3분
 */
var LogiAI = (function () {
  var C = LogiCore, L = function () { return Logi._; };
  var str = C.str;
  var SYS = [
    '너는 물류 상품 매칭 검수자다.',
    '주문 줄(판매처 상품명·옵션·상품코드)이 후보 매칭 중 어느 것과 같은 상품·같은 구성인지 하나만 고른다.',
    '같은 것이 없거나 확실하지 않으면 NONE. 추정·짐작 금지. 수량 계산은 하지 않는다.',
    '근거에는 고른 매칭번호와 그 후보의 상품명 또는 옵션 원문을 그대로 인용한다.',
    '반드시 JSON 한 줄만 출력: {"choice":"매칭번호 또는 NONE","evidence":"근거"}'
  ].join('\n');

  function on() { return String(Db.cfg('logiAiOn', '') || '') === 'on' && !!prop_('CLAUDE_API_KEY') && !!prop_('GEMINI_API_KEY'); }

  function ask_(o, cands) {
    return '주문 줄\n' + JSON.stringify({ 판매처: o.shop, 판매처상품코드: o.sc, 상품명: o.sname, 옵션: o.opt, 수량: o.qty }) +
      '\n\n후보 매칭 (매칭번호: 상품명 / 옵션 / 구성)\n' + cands.map(function (c) {
        return c.no + ': ' + c.sname + ' / ' + (c.opt || '(옵션 없음)') + ' / ' + c.items.map(function (i) { return (i.name || i.ez) + ' x' + i.qty; }).join(' + ');
      }).join('\n');
  }
  function rebut_(mine, other) {
    return '\n\n다른 검수자의 답: ' + other.choice + '\n그 근거: ' + other.evidence + '\n너의 이전 답: ' + mine.choice + '\n너의 이전 근거: ' + mine.evidence +
      '\n\n후보 원문을 다시 보고 유지하거나 바꿔라. 바꾸려면 새 매칭번호와 그 후보 원문을 근거에 인용해야 한다. 상대 의견이라는 이유만으로 바꾸지 마라.';
  }
  function reqClaude_(text) {
    return {
      url: 'https://api.anthropic.com/v1/messages', method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-api-key': prop_('CLAUDE_API_KEY'), 'anthropic-version': '2023-06-01' },
      payload: JSON.stringify({ model: String(Db.cfg('logiClaudeModel', '') || 'claude-sonnet-4-5'), max_tokens: 400, temperature: 0, system: SYS, messages: [{ role: 'user', content: text }] })
    };
  }
  function reqGemini_(text) {
    var model = String(Db.cfg('logiGeminiModel', '') || 'gemini-2.5-flash');
    return {
      url: 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-goog-api-key': prop_('GEMINI_API_KEY') },
      payload: JSON.stringify({ systemInstruction: { parts: [{ text: SYS }] }, contents: [{ role: 'user', parts: [{ text: text }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } })
    };
  }
  function parse_(res, which, cands) {
    try {
      if (res.getResponseCode() >= 300) return null;
      var j = JSON.parse(res.getContentText()), t = which === 'B' ? (j.content && j.content[0] && j.content[0].text) : (j.candidates && j.candidates[0].content.parts[0].text);
      var m = String(t || '').match(/\{[\s\S]*\}/); if (!m) return null;
      var o = JSON.parse(m[0]), ch = str(o.choice);
      if (ch !== 'NONE' && !cands.some(function (c) { return c.no === ch; })) return null; // 후보에 없는 번호 = 무효
      return { choice: ch, evidence: str(o.evidence).slice(0, 400) };
    } catch (e) { return null; }
  }

  /** 한 건: 블라인드 → 반박 최대 2라운드. 돌려줌 { B, C, rounds, cands } */
  function judgeOne_(o, cands, deadline) {
    var base = ask_(o, cands);
    var rs = UrlFetchApp.fetchAll([reqClaude_(base), reqGemini_(base)]);
    var b = parse_(rs[0], 'B', cands), g = parse_(rs[1], 'C', cands), rounds = 0;
    while (b && g && b.choice !== g.choice && rounds < 2 && Date.now() < deadline) {
      rounds++;
      var rr = UrlFetchApp.fetchAll([reqClaude_(base + rebut_(b, g)), reqGemini_(base + rebut_(g, b))]);
      var b2 = parse_(rr[0], 'B', cands), g2 = parse_(rr[1], 'C', cands);
      if (b2 && C.validChange(b.choice, b2.choice, b2.evidence, cands)) b = b2;
      if (g2 && C.validChange(g.choice, g2.choice, g2.evidence, cands)) g = g2;
    }
    return { B: b, C: g, rounds: rounds };
  }

  /** 배치 하나의 매칭 보류를 검수. d = { no }. 사람 ctx가 없으면(트리거) 권한 검사 생략 */
  function run(d, c) {
    if (c) L().needEdit(c);
    if (!on()) return { skipped: 'AI 검증 꺼짐 (Config logiAiOn·API 키 확인)' };
    var no = str(d.no), max = Number(Db.cfg('logiAiMax', 10)) || 10, deadline = Date.now() + 180000;
    var done = {}; L().read('ai').forEach(function (r) { if (str(r[1]) === no) done[C.lineKey(r[2], r[3])] = 1; });
    var holds = L().read('hold').filter(function (r) { return str(r[0]) === no && str(r[1]) === '보류' && /^(NO_MATCH|MULTI_MATCH)$/.test(str(r[9])) && str(r[11]) !== '처리' && !done[C.lineKey(r[2], r[3])]; }).slice(0, max);
    if (!holds.length) return { checked: 0 };
    var idx = L().index(), rows = [], sum = { SUGGEST: 0, HUMAN: 0, AUTO: 0 };
    holds.forEach(function (r) {
      if (Date.now() > deadline) return;
      var o = { orderNo: str(r[2]), line: str(r[3]), shop: str(r[4]), sc: str(r[5]), sname: str(r[6]), opt: str(r[7]), qty: str(r[8]) };
      var A = str(r[9]) === 'NO_MATCH' ? 'NONE' : 'AMBIG';
      var cands = C.candidates(idx, o, 15);
      var j = cands.length ? judgeOne_(o, cands, deadline) : { B: { choice: 'NONE', evidence: '같은 판매처 후보 없음' }, C: { choice: 'NONE', evidence: '같은 판매처 후보 없음' }, rounds: 0 };
      var k = C.consensus(A, j.B && j.B.choice, j.C && j.C.choice);
      // 매칭 여러 개: 고른 후보와 상품명·옵션 글자가 같은데 구성만 다른 후보가 있으면 AI는 글자로 구분할 수 없다 → 사람 판정
      if (k.result === 'SUGGEST') {
        var pick = cands.filter(function (x) { return x.no === k.choice; })[0];
        var twins = pick ? cands.filter(function (x) { return x.no !== pick.no && C.normOpt(x.sname) === C.normOpt(pick.sname) && C.normOpt(x.opt) === C.normOpt(pick.opt); }) : [];
        if (twins.length) k = { result: 'HUMAN', choice: null, why: '상품명·옵션이 같고 구성만 다른 매칭(' + [pick.no].concat(twins.map(function (x) { return x.no; })).join(', ') + ')이 있어 글자로는 고를 수 없음 → 판매처 구성 확인 필요' };
      }
      sum[k.result] = (sum[k.result] || 0) + 1;
      var fmt = function (x) { return x ? x.choice + ' | ' + x.evidence : '(응답 실패)'; };
      rows.push([nowIso_(), no, o.orderNo, o.line, o.shop, o.sc, o.sname, o.opt, A, fmt(j.B), fmt(j.C), j.rounds, k.result, k.choice || '', k.why || '', '', '', '', '', '', '']);
    });
    L().appendRows('ai', rows);
    L().log(no, 'ai', 'AI 상호 검증', c || { name: 'AI 검증' }, rows.length + '건 · 제안 ' + (sum.SUGGEST || 0) + ' · 사람 판정 ' + (sum.HUMAN || 0));
    if (sum.SUGGEST || sum.HUMAN) {
      L().notify('[물류] 매칭 검수 요청 ' + rows.length + '건', '배치 ' + no + '\nAI 제안 승인 요청 ' + (sum.SUGGEST || 0) + '건 · 사람 판정 ' + (sum.HUMAN || 0) + '건\n' +
        rows.slice(0, 8).map(function (x) { return '· ' + x[2] + ' ' + x[6] + ' ' + x[7] + ' → ' + (x[12] === 'SUGGEST' ? 'AI 제안 ' + x[13] : '판정 필요'); }).join('\n') + '\n(고객 정보 없이 주문번호만 표시)', 'ai');
    }
    return { checked: rows.length, suggest: sum.SUGGEST || 0, human: sum.HUMAN || 0 };
  }

  function list(d, c) {
    L().needView(c);
    var all = L().read('ai').map(L().aiObj);
    var open = all.filter(function (x) { return /SUGGEST|HUMAN/.test(x.result) && !x.judge; });
    var month = all.filter(function (x) { return x.at.slice(0, 7) === String(d.month || nowIso_().slice(0, 7)); });
    // 월간 일치율: 사람 판정과 AI 답이 같았던 비율 (규칙 개선용)
    var judged = month.filter(function (x) { return x.judge; });
    var hit = function (who) { return judged.filter(function (x) { return x.judge === 'approve' ? String(x[who]).split(' | ')[0] === x.choice : false; }).length; };
    return { open: open, recent: all.slice(-50).reverse(), stats: { month: month.length, judged: judged.length, claudeHit: hit('B'), geminiHit: hit('C') }, edit: L().canEdit(c), on: on() };
  }

  /**
   * 사람 판정. d = { at, orderNo, line, no, judge: 'approve'|'manual'|'reject', choice?, memo }
   * approve: 제안(또는 사람이 고른 매칭번호)의 구성으로 상품 매핑 신규 매칭 요청 생성 → SCM이 이지어드민에 등록 후 '등록완료'
   */
  function judge(d, c) {
    L().needEdit(c);
    var rows = L().read('ai'), i = -1, j = str(d.judge), memo = str(d.memo);
    for (var k = 0; k < rows.length; k++) if (str(rows[k][1]) === str(d.no) && str(rows[k][2]) === str(d.orderNo) && str(rows[k][3]) === str(d.line) && !str(rows[k][15])) i = k;
    if (i < 0) throw err_('not_found', '열린 검수 건을 찾을 수 없어요');
    if (['approve', 'manual', 'reject'].indexOf(j) < 0) throw err_('invalid', '판정을 골라 주세요');
    if (!memo) throw err_('invalid', '판정 메모를 적어 주세요');
    var r = rows[i], reqId = '';
    if (j === 'approve') {
      var choice = str(d.choice) || str(r[13]);
      var o = { shop: str(r[4]), sc: str(r[5]), sname: str(r[6]), opt: str(r[7]) };
      var cand = C.candidates(L().index(), o, 50).filter(function (x) { return x.no === choice; })[0];
      if (!cand) throw err_('invalid', '고른 매칭번호를 후보에서 찾을 수 없어요: ' + choice);
      var res = ProdMap.reqSave({ shop: o.shop, shopCode: o.sc, shopName: o.sname, shopOpt: o.opt, items: cand.items.map(function (x) { return { ez: x.ez, qty: x.qty }; }), memo: '물류 AI 검수 승인 (' + str(r[1]) + ' ' + str(r[2]) + ', ' + choice + ' 구성) ' + memo }, c);
      reqId = res.reqId;
    }
    L().setCells('ai', i, 15, [j, memo, L().who(c), nowIso_()]);
    if (reqId) L().setCells('ai', i, 20, [reqId]);
    L().log(str(r[1]), 'ai', 'AI 검수 판정 ' + j, c, str(r[2]) + ' ' + memo + (reqId ? ' · 매핑 요청 ' + reqId : ''));
    return { judge: j, reqId: reqId };
  }

  /** 10분마다: 30분 넘게 판정 안 된 건 재알림 + Config logiEscalate(실장) 멘션, 한 번만 */
  function remind() {
    var rows = L().read('ai'), now = Date.now(), late = [];
    rows.forEach(function (r, i) {
      if (!/SUGGEST|HUMAN/.test(str(r[12])) || str(r[15]) || str(r[19])) return;
      var t = new Date(str(r[0])).getTime(); if (isNaN(t) || now - t < 30 * 60000) return;
      late.push({ i: i, no: str(r[1]), orderNo: str(r[2]) });
    });
    if (!late.length) return 0;
    late.forEach(function (x) { L().setCells('ai', x.i, 19, [nowIso_()]); });
    L().notify('[물류] 매칭 검수 30분 무응답 ' + late.length + '건', late.slice(0, 10).map(function (x) { return '· ' + x.no + ' ' + x.orderNo; }).join('\n'), 'ai', 'logiEscalate');
    return late.length;
  }

  return { on: on, run: run, list: list, judge: judge, remind: remind };
})();
