/* 라브 전자결재 · 물류 화면 (#/logi) v0.1 · 2026-12-28
 * 탭: 오늘 현황(채널별 배치·단계) · 주문 올리기(엑셀 → 계산) · 재고(원장·입고·조정)
 * 배치 상세: #/logi/b/<배치번호> (보류 처리 · 피킹리스트 인쇄 · 진행기록)
 * 서버: server/Logi.gs (logiGet, logiBatch, logiUpload, logiStep, logiHold, logiStock, logiLedgerAdd)
 * app.js 가 window.LA 로 공통 도구(api, run, esc, toast, $, S)를 넘겨준다. 클릭은 data-g (다른 화면과 겹치지 않게).
 * 개인정보: 엑셀의 받는 분·주소·연락처 열은 브라우저에서 버리고, 상품·수량 칸만 서버로 보낸다.
 */
(function () {
  'use strict';
  const L = () => window.LA;
  const esc = s => L().esc(s);
  const $ = (s, el) => (el || document).querySelector(s);
  const G = { tab: 'today', d: null, b: null, stock: null, up: null };
  const FIELDS = [['orderNo', '주문번호', 1], ['line', '줄번호', 0], ['shop', '판매처', 1], ['sc', '판매처 상품코드', 0], ['sname', '상품명', 0], ['opt', '옵션', 0], ['qty', '수량', 1], ['ez', '이지어드민 상품코드', 0]];
  // LogiCore.COLS / PRIVATE 와 같은 목록 (서버도 한 번 더 확인)
  const COLS = {
    orderNo: ['관리번호', '주문번호', 'Order ID', 'order_sn', '발주번호'], line: ['주문상세번호', '상세번호', '순번', '줄번호'],
    shop: ['판매처', '쇼핑몰', '판매처명', '채널'], sc: ['판매처 상품코드', '판매처상품코드', '쇼핑몰상품코드', '상품번호', 'Product ID'],
    sname: ['판매처 상품명', '판매처상품명', '상품명', 'Product Name'], opt: ['판매처 옵션', '판매처옵션', '옵션', '옵션명', 'Variation Name'],
    qty: ['수량', '주문수량', '상품수량', 'Quantity', '발주수량'], ez: ['이지어드민 상품코드', '상품코드(이지)', '어드민상품코드']
  };
  const PRIVATE = /(수령|수취|받는|주문자|구매자|이름|성명|연락처|전화|휴대|핸드폰|주소|우편|이메일|메일|배송메모|배송 메시지|요청사항|recipient|phone|address|buyer|name$)/i;
  const isPrivate = h => PRIVATE.test(String(h).trim()) && !/상품명|Product Name/i.test(String(h));
  const REASON = { BAD_QTY: '수량 오류', NO_MATCH: '매칭 없음', MULTI_MATCH: '매칭 중복', QTY0: '구성 수량 0', NO_LINK: '이카운트 연결 없음', BAD_EC: '이카운트 품목 없음', DUP: '중복 줄' };
  const WHO = { sys: '시스템', scm: 'SCM', field: '현장' };
  // 서버는 UTC(ISO)로 저장 → 화면은 한국 시간 'YYYY-MM-DD HH:mm'
  const tm = v => { const d = new Date(v); if (isNaN(d)) return String(v || ''); const k = new Date(d.getTime() + 9 * 3600000); return k.toISOString().slice(0, 16).replace('T', ' '); };

  // ---------- 진입 ----------
  async function render(sub) {
    const m = $('#main');
    if (sub === 'b') { const no = decodeURIComponent((location.hash.split('/')[3] || '')); return openBatch(no); }
    if (sub && ['today', 'up', 'stock'].includes(sub)) G.tab = sub;
    m.innerHTML = shell('<div class="empty"><div class="spin" style="margin:auto"></div><p>불러오는 중…</p></div>');
    if (G.tab === 'today') return loadToday();
    if (G.tab === 'up') return drawUpload();
    if (G.tab === 'stock') return loadStock();
  }
  function shell(body) {
    const t = [['today', '오늘 현황'], ['up', '주문 올리기'], ['stock', '재고']];
    return `<div class="lg"><div class="lg-head"><h2>물류 <small>이지어드민 엑셀 → 매칭·세트 분해·수량 이중 계산 → 단계 확인</small></h2>
      <div class="lg-tabs">${t.map(x => `<a href="#/logi/${x[0]}" class="${G.tab === x[0] ? 'on' : ''}">${x[1]}</a>`).join('')}</div></div><div id="lg-body">${body}</div></div>`;
  }
  const body = h => { const el = $('#lg-body'); if (el) el.innerHTML = h; };

  // ---------- 오늘 현황 ----------
  async function loadToday() {
    const d = await L().run(() => L().api('logiGet', {}));
    if (!d) return body('<div class="empty">불러오지 못했어요</div>');
    G.d = d;
    const cards = d.channels.map(([ch, name]) => {
      const bs = d.batches.filter(b => b.ch === ch);
      const steps = d.steps[ch];
      return `<section class="lg-card"><h3>${esc(name)} <small>${bs.length ? bs.length + '건' : '오늘 배치 없음'}</small></h3>
        ${bs.map(b => {
          const done = b.step >= steps.length, nx = steps[b.step];
          return `<a class="lg-batch" href="#/logi/b/${encodeURIComponent(b.no)}">
            <div class="lg-row"><b>${esc(b.title)}</b><span class="lg-mut">${esc(b.no)}</span></div>
            <div class="lg-bar"><i style="width:${Math.round(b.step / steps.length * 100)}%"></i></div>
            <div class="lg-row"><span>${b.step}/${steps.length} · ${done ? '완료' : '다음: ' + esc(nx[1]) + ' <em>(' + WHO[nx[2]] + ')</em>'}</span>
            <span>${b.holds ? `<span class="lg-b err">보류 ${b.holds}</span>` : ''}${b.verify === 'OK' ? '<span class="lg-b ok">수량 일치</span>' : '<span class="lg-b err">수량 불일치</span>'}</span></div></a>`;
        }).join('')}</section>`;
    }).join('');
    const short = d.short.length ? `<section class="lg-card lg-warn"><h3>재고 부족 ${d.short.length}품목 <small>진행 중 배치 피킹 수량 > 현재고</small></h3>
      <table class="lg-t"><tr><th>품목코드</th><th>품목명</th><th>필요</th><th>현재고</th><th>부족</th></tr>${d.short.map(s => `<tr><td>${esc(s.ec)}</td><td>${esc(s.name)}</td><td>${s.need}</td><td>${s.have}</td><td class="err">${s.short}</td></tr>`).join('')}</table></section>` : '';
    body(`<p class="lg-mut">${esc(d.day)} · 열린 보류 ${d.openHolds}건 · <a href="${esc(d.sheetUrl)}" target="_blank" rel="noopener">물류 DB 시트</a></p>${short}<div class="lg-grid">${cards}</div>`);
  }

  // ---------- 배치 상세 ----------
  async function openBatch(no) {
    const m = $('#main');
    m.innerHTML = shell('<div class="empty"><div class="spin" style="margin:auto"></div></div>');
    const d = await L().run(() => L().api('logiBatch', { no }));
    if (!d) return body('<div class="empty">불러오지 못했어요</div>');
    G.b = d;
    const b = d.batch, edit = !!(L().S.boot.logi && L().S.boot.logi.edit), nx = d.steps[b.step];
    const open = d.holds.filter(h => h.st !== '처리');
    body(`<p><a href="#/logi/today">← 오늘 현황</a></p>
      <section class="lg-card"><h3>${esc(b.title)} <small>${esc(b.no)} · 주문줄 ${b.orderLines} · 출고줄 ${b.outLines} · 총수량 ${b.total}</small></h3>
      <ol class="lg-steps">${d.steps.map((s, i) => `<li class="${i < b.step ? 'done' : i === b.step ? 'cur' : ''}">${esc(s[1])} <em>${WHO[s[2]]}</em></li>`).join('')}</ol>
      ${nx && edit ? `<button class="btn pri" data-g="step">「${esc(nx[1])}」 완료 처리</button>` : ''}
      ${nx && nx[3] === 'gate' && (open.length || b.verify !== 'OK') ? `<p class="err">보류 ${open.length}건 · 수량 ${b.verify === 'OK' ? '일치' : '불일치'}: 이 단계는 보류 0건·수량 일치일 때만 넘어갑니다</p>` : ''}</section>
      <section class="lg-card"><h3>보류 ${open.length}건 <small>매칭은 상품 매핑에서 고친 뒤 같은 엑셀을 다시 올리면 새 배치로 계산됩니다</small></h3>
      ${d.holds.length ? `<table class="lg-t"><tr><th>주문번호</th><th>판매처</th><th>상품명 / 옵션</th><th>수량</th><th>사유</th><th>상태</th><th></th></tr>
      ${d.holds.map(h => `<tr class="${h.st === '처리' ? 'lg-done' : ''}"><td>${esc(h.orderNo)}#${esc(h.line)}</td><td>${esc(h.shop)}</td><td>${esc(h.sname)}<br><small>${esc(h.opt)}</small></td><td>${esc(h.qty)}</td>
        <td><b>${esc(REASON[h.reason] || h.reason)}</b><br><small>${esc(h.detail)}</small></td><td>${esc(h.st)}${h.memo ? '<br><small>' + esc(h.memo) + ' · ' + esc(h.by) + '</small>' : ''}</td>
        <td>${h.st !== '처리' && edit ? `<button class="btn" data-g="hold" data-o="${esc(h.orderNo)}" data-l="${esc(h.line)}">처리</button>` : ''}</td></tr>`).join('')}</table>
        <p><a href="#/map">상품 매핑 열기 →</a></p>` : '<p class="lg-mut">보류 없음</p>'}</section>
      <section class="lg-card"><h3>피킹리스트 ${d.pick.length}품목 <button class="btn" data-g="print">인쇄</button></h3>
      <table class="lg-t"><tr><th>품목코드</th><th>품목명</th><th>수량</th><th>주문 수</th></tr>${d.pick.map(p => `<tr><td>${esc(p.ec)}</td><td>${esc(p.name)}</td><td><b>${p.qty}</b></td><td>${p.orders}</td></tr>`).join('')}</table></section>
      <section class="lg-card"><h3>진행 기록</h3><ul class="lg-log">${d.log.map(x => `<li>${esc(tm(x.at))} · ${esc(x.step)} · ${esc(x.act)} · ${esc(x.by)} ${x.memo ? '· ' + esc(x.memo) : ''}</li>`).join('')}</ul></section>`);
  }

  function printPick() {
    const d = G.b; if (!d) return;
    const w = window.open('', '_blank'); if (!w) return L().toast('팝업이 막혔어요');
    w.document.write(`<html><head><meta charset="utf-8"><title>피킹리스트 ${esc(d.batch.no)}</title><style>body{font-family:sans-serif;font-size:15px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #333;padding:6px 8px}td:nth-child(3){text-align:right;font-size:20px;font-weight:700}td:last-child{width:60px}</style></head><body>
      <h2>피킹리스트 · ${esc(d.batch.title)}</h2><p>${esc(d.batch.no)} · ${d.pick.length}품목 · 총 ${d.batch.total}개 · 인쇄 ${new Date().toLocaleString('ko-KR')}</p>
      <table><tr><th>품목코드</th><th>품목명</th><th>수량</th><th>확인</th></tr>${d.pick.map(p => `<tr><td>${esc(p.ec)}</td><td>${esc(p.name)}</td><td>${p.qty}</td><td></td></tr>`).join('')}</table>
      <script>window.print()<\/script></body></html>`);
    w.document.close();
  }

  // ---------- 주문 올리기 ----------
  function drawUpload() {
    const u = G.up;
    body(`<section class="lg-card"><h3>1. 채널과 파일</h3>
      <div class="lg-form"><label>채널 <select data-f="ch">${(G.d ? G.d.channels : [['jasamol', '자사몰·스마트스토어'], ['shopee', '쇼피'], ['oliveyoung', '올리브영'], ['b2b', 'B2B·샘플']]).map(c => `<option value="${c[0]}" ${u && u.ch === c[0] ? 'selected' : ''}>${esc(c[1])}</option>`).join('')}</select></label>
      <label>제목 <input data-f="title" placeholder="예) 12/29 오전 발주" value="${esc(u ? u.title : '')}"></label>
      <label>엑셀·CSV <input type="file" data-f="file" accept=".xlsx,.xls,.csv"></label></div>
      <p class="lg-mut">받는 분·주소·연락처 열은 이 화면에서 버리고 서버로 보내지 않습니다.</p></section>
      ${u && u.head ? mapView(u) : ''}`);
  }
  function mapView(u) {
    const sample = u.data.slice(0, 5);
    return `<section class="lg-card"><h3>2. 열 맞추기 <small>${u.data.length}줄 · 버린 개인정보 열 ${u.priv.length}개${u.priv.length ? ' (' + esc(u.priv.join(', ')) + ')' : ''}</small></h3>
      <div class="lg-form">${FIELDS.map(([f, name, req]) => `<label>${name}${req ? ' *' : ''} <select data-map="${f}"><option value="">(없음)</option>${u.head.map((h, i) => isPrivate(h) ? '' : `<option value="${i}" ${u.map[f] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`).join('')}</div>
      <p class="lg-mut">판매처 상품코드+옵션으로 매칭하거나, 이지어드민 상품코드가 있으면 그걸 바로 씁니다. 둘 중 하나는 있어야 합니다.</p>
      <table class="lg-t"><tr>${FIELDS.map(f => `<th>${f[1]}</th>`).join('')}</tr>${sample.map(r => `<tr>${FIELDS.map(([f]) => `<td>${u.map[f] != null ? esc(r[u.map[f]]) : ''}</td>`).join('')}</tr>`).join('')}</table>
      <button class="btn pri" data-g="send">계산하기 (${u.data.length}줄)</button></section>`;
  }
  async function readFile(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.csv')) {
      const buf = await file.arrayBuffer();
      let txt = new TextDecoder('utf-8').decode(buf);
      if (txt.includes('\uFFFD')) txt = new TextDecoder('euc-kr').decode(buf); // 이지어드민 CSV는 EUC-KR인 경우가 있음
      return parseCsv(txt);
    }
    await needXlsx();
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
    return window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
  }
  function needXlsx() {
    if (window.XLSX) return Promise.resolve();
    return new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js'; s.onload = ok; s.onerror = () => no(new Error('엑셀 읽기 도구를 불러오지 못했어요. CSV로 저장해 올려 주세요')); document.head.appendChild(s); });
  }
  function parseCsv(t) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += ch;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(r => r.some(v => String(v).trim()));
  }
  async function onFile(input) {
    const f = input.files[0]; if (!f) return;
    let rows;
    try { rows = await readFile(f); } catch (e) { return L().toast(e.message); }
    if (rows.length < 2) return L().toast('주문 줄이 없어요');
    // 머리줄 = 위에서 10줄 안에 '수량'류 열이 있는 첫 줄
    let hi = rows.slice(0, 10).findIndex(r => r.some(h => COLS.qty.includes(String(h).trim())));
    if (hi < 0) hi = 0;
    const head = rows[hi].map(h => String(h).trim());
    const map = {};
    Object.keys(COLS).forEach(fld => { const i = head.findIndex(h => COLS[fld].some(c => c.toLowerCase() === h.toLowerCase())); if (i >= 0) map[fld] = i; });
    const priv = head.filter(isPrivate);
    G.up = { ch: $('[data-f="ch"]').value, title: $('[data-f="title"]').value, head, map, priv, data: rows.slice(hi + 1) };
    drawUpload();
  }
  async function send() {
    const u = G.up;
    document.querySelectorAll('[data-map]').forEach(s => { const v = s.value; if (v === '') delete u.map[s.dataset.map]; else u.map[s.dataset.map] = Number(v); });
    for (const [f, name, req] of FIELDS) if (req && u.map[f] == null) return L().toast(name + ' 열을 골라 주세요');
    if (u.map.sc == null && u.map.ez == null) return L().toast('판매처 상품코드 또는 이지어드민 상품코드 열을 골라 주세요');
    const cols = Object.values(u.map).map(i => u.head[i]);
    if (cols.some(isPrivate)) return L().toast('개인정보 열은 고를 수 없어요');
    const rows = u.data.map(r => { const o = {}; FIELDS.forEach(([f]) => { if (u.map[f] != null) o[f] = String(r[u.map[f]] == null ? '' : r[u.map[f]]).trim(); }); return o; }).filter(o => o.orderNo || o.qty);
    u.ch = $('[data-f="ch"]').value; u.title = $('[data-f="title"]').value;
    const r = await L().run(() => L().api('logiUpload', { ch: u.ch, title: u.title, rows, cols }));
    if (!r) return;
    L().toast(`계산 완료: 출고줄 ${r.outLines} · 보류 ${r.holds} · 수량 ${r.verify === 'OK' ? '일치' : '불일치'}`);
    G.up = null;
    location.hash = '#/logi/b/' + encodeURIComponent(r.no);
  }

  // ---------- 재고 ----------
  async function loadStock() {
    const d = await L().run(() => L().api('logiStock', {}));
    if (!d) return body('<div class="empty">불러오지 못했어요</div>');
    G.stock = d;
    const edit = !!(L().S.boot.logi && L().S.boot.logi.edit);
    body(`${edit ? `<section class="lg-card"><h3>입고·조정 기록 <small>출고는 배치의 「출고 완료」에서 자동 기록</small></h3><div class="lg-form">
      <label>구분 <select data-f="type"><option value="IN">입고</option><option value="ADJ">조정(+/-)</option><option value="OPEN">기초재고</option></select></label>
      <label>이카운트 품목코드 <input data-f="ec"></label><label>수량 <input data-f="qty" inputmode="numeric"></label>
      <label>근거 <input data-f="why" placeholder="입고 문서번호·실사 메모"></label><button class="btn pri" data-g="ledger">기록</button></div></section>` : ''}
      <section class="lg-card"><h3>현재고 ${d.rows.length}품목 <small>재고원장 합계</small></h3><table class="lg-t"><tr><th>품목코드</th><th>품목명</th><th>현재고</th></tr>
      ${d.rows.map(r => `<tr><td>${esc(r.ec)}</td><td>${esc(r.name)}</td><td class="${r.qty < 0 ? 'err' : ''}"><b>${r.qty}</b></td></tr>`).join('')}</table></section>
      <section class="lg-card"><h3>최근 기록</h3><table class="lg-t"><tr><th>시각</th><th>구분</th><th>품목</th><th>수량</th><th>근거</th><th>입력</th></tr>
      ${d.recent.map(r => `<tr><td>${esc(tm(r.at))}</td><td>${esc(r.type)}</td><td>${esc(r.ec)} ${esc(r.name)}</td><td>${r.qty}</td><td>${esc(r.why)} ${esc(r.no)}</td><td>${esc(r.by)}</td></tr>`).join('')}</table></section>`);
  }

  // ---------- 클릭 ----------
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-g]'); if (!t || !document.querySelector('.lg')) return;
    const a = t.dataset.g;
    if (a === 'print') return printPick();
    if (a === 'send') return send();
    if (a === 'step') {
      const b = G.b.batch, nx = G.b.steps[b.step];
      if (!confirm(`「${nx[1]}」 단계를 완료 처리할까요?`)) return;
      const memo = nx[2] === 'field' ? (prompt('현장 확인 내용 (예: 김포 ○○님 전화 확인)') || '') : '';
      if (nx[2] === 'field' && !memo) return L().toast('현장 확인 내용을 적어 주세요');
      const r = await L().run(() => L().api('logiStep', { no: b.no, step: b.step, memo }));
      if (r) openBatch(b.no);
    }
    if (a === 'hold') {
      const memo = prompt('어떻게 처리했나요? (예: 이지어드민에서 주문 취소, 이번 출고 제외)'); if (!memo) return;
      const r = await L().run(() => L().api('logiHold', { no: G.b.batch.no, orderNo: t.dataset.o, line: t.dataset.l, memo }));
      if (r) openBatch(G.b.batch.no);
    }
    if (a === 'ledger') {
      const v = f => ($(`[data-f="${f}"]`) || {}).value;
      const r = await L().run(() => L().api('logiLedgerAdd', { type: v('type'), ec: v('ec'), qty: v('qty'), why: v('why') }));
      if (r) { L().toast('기록했어요'); loadStock(); }
    }
  });
  document.addEventListener('change', e => { if (e.target.matches('.lg [data-f="file"]')) onFile(e.target); });

  window.LogiUI = { render, _G: G };
})();
