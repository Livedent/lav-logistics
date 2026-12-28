/* 라브 전자결재 · 물류 화면 (#/logi) v0.2 · 2026-12-28  (설계안 v3)
 * 탭: 오늘 · 올리기 · 재고 · 실사 · AI 검수 · 일일 대조 · 품목 설정
 * 배치 상세: #/logi/b/<배치번호> (점검표 처리 · 피킹리스트(로트) 인쇄 · AI 검수 · 진행기록 · 취소)
 * 계산: web/logi-core.js (= server/LogiCore.gs 같은 파일) 을 먼저 불러와 window.LogiCore 사용
 * app.js 가 window.LA 로 공통 도구(api, run, esc, toast, S)를 넘겨준다. 클릭은 data-g.
 * 개인정보: 엑셀은 브라우저에서만 읽는다. 받는 분·연락처·주소·메모·송장번호는 표시(flag)와 짧은 키로만 바꿔 보낸다.
 */
(function () {
  'use strict';
  const L = () => window.LA;
  const C = () => window.LogiCore;
  const esc = s => L().esc(s);
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const G = { tab: 'today', d: null, b: null, up: null, count: null, ai: null };
  const TABS = [['today', '오늘'], ['up', '올리기'], ['stock', '재고'], ['count', '실사'], ['ai', 'AI 검수'], ['report', '일일 대조'], ['items', '품목 설정']];
  const FIELDS = [['orderNo', '주문번호', 1], ['line', '줄번호', 0], ['shop', '판매처', 1], ['sc', '판매처 상품코드', 0], ['sname', '상품명', 0], ['opt', '옵션', 0], ['qty', '수량', 1], ['ez', '이지어드민 상품코드', 0]];
  const LOCALNAME = { rname: '받는 분', phone: '연락처', addr: '주소', region: 'CJ 지역코드', memo: '메모', inv: '송장번호' };
  const SHORT = { BAD_QTY: '수량 오류', NO_MATCH: '매칭 없음', MULTI_MATCH: '매칭 여러 개', QTY0: '구성 수량 0', NO_LINK: '이카운트 연결 없음', BAD_EC: '이카운트 품목 없음', DUP: '파일 안 중복', DUP_BATCH: '다른 배치와 중복', ADDR_EMPTY: '주소 없음', ADDR_SHORT: '주소 확인', NO_REGION: '지역코드 없음', HOLD_MEMO: '보류 메모', SAME_RECIPIENT: '같은 받는 분', DUP_INVOICE: '송장 중복' };
  const WHO = { sys: '시스템', scm: 'SCM', field: '현장' };
  const AIRES = { SUGGEST: 'AI 제안', HUMAN: '사람 판정', AUTO: '자동 일치' };
  const JUDGE = { approve: '승인(매핑 요청)', manual: '직접 처리', reject: '기각' };
  const tm = v => { const d = new Date(v); if (isNaN(d)) return String(v || ''); const k = new Date(d.getTime() + 9 * 3600000); return k.toISOString().slice(0, 16).replace('T', ' '); };
  const todayK = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  // 실장님 사이트 공통 대화상자 LA.ask(title, { text, placeholder, line, required, input:false, ok, bad }) → 문자열 또는 null
  const ask = (title, o) => L().ask ? L().ask(title, o || {}) : Promise.resolve(window.prompt(title, ''));
  const yes = async (title, text, ok, bad) => (await ask(title, { input: false, text, ok, bad })) !== null;
  const me = () => (L().S.boot && L().S.boot.logi) || {};
  const loading = () => body('<div class="empty"><div class="spin" style="margin:auto"></div><p>불러오는 중…</p></div>');
  const tbl = (heads, rows) => `<div class="lg-tw"><table class="lg-t"><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr>${rows.join('') || `<tr><td colspan="${heads.length}" class="lg-mut">없음</td></tr>`}</table></div>`;

  // ---------- 진입 ----------
  async function render(sub) {
    const m = $('#main');
    if (sub === 'b') { const no = decodeURIComponent(location.hash.split('/')[3] || ''); m.innerHTML = shell(''); return openBatch(no); }
    if (sub && TABS.some(t => t[0] === sub)) G.tab = sub;
    m.innerHTML = shell('');
    loading();
    return ({ today: loadToday, up: drawUpload, stock: loadStock, count: loadCount, ai: loadAi, report: loadReport, items: loadItems })[G.tab]();
  }
  function shell(inner) {
    return `<div class="lg"><div class="lg-head"><h2>물류 <small>이지어드민 파일 → 출력 전 점검 → SCM 승인 → 배송처리 → 재고 차감</small></h2>
      <div class="lg-tabs">${TABS.map(x => `<a href="#/logi/${x[0]}" class="${G.tab === x[0] ? 'on' : ''}">${x[1]}</a>`).join('')}</div></div><div id="lg-body">${inner}</div></div>`;
  }
  const body = h => { const el = $('#lg-body'); if (el) el.innerHTML = h; };

  // ---------- 오늘 ----------
  async function loadToday() {
    const d = await L().run(() => L().api('logiGet', {}));
    if (!d) return body('<div class="empty">불러오지 못했어요</div>');
    G.d = d;
    const alerts = [];
    if (d.openHolds) alerts.push(`<span class="lg-b err">열린 보류 ${d.openHolds}</span>`);
    if (d.aiOpen) alerts.push(`<a class="lg-b warn" href="#/logi/ai">AI 검수 대기 ${d.aiOpen}</a>`);
    if (d.short.length) alerts.push(`<span class="lg-b err">재고 부족 ${d.short.length}품목</span>`);
    if (d.expiring) alerts.push(`<a class="lg-b warn" href="#/logi/stock">유통기한 임박 ${d.expiring}로트</a>`);
    if (d.negative) alerts.push(`<a class="lg-b err" href="#/logi/report">마이너스 재고 ${d.negative}</a>`);
    const card = (ch, name) => {
      const bs = d.batches.filter(b => b.ch === ch && b.kind === 'order'), steps = d.steps[ch];
      return `<section class="lg-card"><h3>${esc(name)} <small>${bs.length ? bs.length + '건' : '배치 없음'}</small></h3>${bs.map(b => batchTile(b, steps)).join('')}</section>`;
    };
    const ships = d.batches.filter(b => b.kind === 'ship');
    body(`<div class="lg-sum"><span>${esc(d.day)}</span>${alerts.join('') || '<span class="lg-b ok">이상 없음</span>'}<a href="${esc(d.sheetUrl)}" target="_blank" rel="noopener" class="lg-mut">물류 DB 시트</a></div>
      ${d.short.length ? `<section class="lg-card lg-warn"><h3>재고 부족 <small>진행 중 배치 피킹 수량 > 현재고 (입고 누락·발주 확인)</small></h3>${tbl(['품목코드', '품목명', '필요', '현재고', '부족'], d.short.map(s => `<tr><td>${esc(s.ec)}</td><td>${esc(s.name)}</td><td>${s.need}</td><td>${s.have}</td><td class="err">${s.short}</td></tr>`))}</section>` : ''}
      <div class="lg-grid">${d.channels.map(c => card(c[0], c[1])).join('')}
      <section class="lg-card"><h3>배송처리 <small>재고 차감 ${ships.length}건</small></h3>${ships.map(b => `<a class="lg-batch" href="#/logi/b/${encodeURIComponent(b.no)}"><div class="lg-row"><b>${esc(b.title)}</b><span class="lg-mut">${esc(tm(b.at))}</span></div><div class="lg-row lg-mut">${esc(b.memo)}</div></a>`).join('') || '<p class="lg-mut">오늘 올린 배송처리 파일 없음</p>'}</section></div>`);
  }
  function batchTile(b, steps) {
    const done = b.step >= steps.length, nx = steps[b.step], cancel = b.status === '취소';
    return `<a class="lg-batch ${cancel ? 'lg-done' : ''}" href="#/logi/b/${encodeURIComponent(b.no)}">
      <div class="lg-row"><b>${esc(b.title)}</b><span class="lg-mut">${esc(b.no)}</span></div>
      <div class="lg-bar"><i style="width:${Math.round(b.step / steps.length * 100)}%"></i></div>
      <div class="lg-row"><span>${cancel ? '취소됨' : b.step + '/' + steps.length + ' · ' + (done ? '완료' : '다음: ' + esc(nx[1]) + ' <em>(' + WHO[nx[2]] + ')</em>')}</span>
      <span>${b.holds ? `<span class="lg-b err">보류 ${b.holds}</span>` : ''}${b.warns ? `<span class="lg-b warn">주의 ${b.warns}</span>` : ''}${b.verify === 'OK' ? '' : '<span class="lg-b err">수량 불일치</span>'}${b.outLines && b.step > 2 ? `<span class="lg-b">차감 ${b.shipped || 0}/${b.outLines}</span>` : ''}</span></div></a>`;
  }

  // ---------- 배치 상세 ----------
  async function openBatch(no) {
    loading();
    const d = await L().run(() => L().api('logiBatch', { no }));
    if (!d) return body('<div class="empty">불러오지 못했어요</div>');
    G.b = d;
    const b = d.batch, edit = !!me().edit, ship = b.kind === 'ship', nx = !ship && b.status !== '취소' ? d.steps[b.step] : null;
    const holds = d.holds.filter(h => h.type === '보류'), warns = d.holds.filter(h => h.type === '주의');
    const openH = holds.filter(h => h.st !== '처리'), openW = warns.filter(h => h.st !== '확인함');
    const gate = nx ? C().canAdvance(b.ch, b.step, b) : { ok: true };
    const aiCand = openH.filter(h => /NO_MATCH|MULTI_MATCH/.test(h.reason)).length;
    body(`<p><a href="#/logi/today">← 오늘</a></p>
      <section class="lg-card"><h3>${esc(b.title)} <small>${esc(b.no)} · ${esc(b.source)} · ${esc(b.by)} ${esc(tm(b.at))}</small>${b.status === '취소' ? '<span class="lg-b err">취소됨</span>' : ''}</h3>
      <div class="lg-kpi"><div><b>${b.orderLines}</b>주문줄</div><div><b>${b.outLines}</b>${ship ? '차감 대상 줄' : '출고줄'}</div><div><b>${b.total}</b>총수량</div><div class="${openH.length ? 'err' : ''}"><b>${openH.length}</b>열린 보류</div><div><b>${openW.length}</b>주의</div><div class="${b.verify === 'OK' ? 'ok' : 'err'}"><b>${b.verify === 'OK' ? '일치' : '불일치'}</b>수량 이중 계산</div>${ship ? '' : `<div><b>${b.shipped || 0}/${b.outLines}</b>배송처리 차감</div>`}</div>
      ${ship ? `<p class="lg-mut">${esc(b.memo)} · 같은 주문줄·품목은 다시 올려도 두 번 차감하지 않습니다.</p>` : `
      <ol class="lg-steps">${d.steps.map((s, i) => `<li class="${i < b.step ? 'done' : i === b.step ? 'cur' : ''}">${esc(s[1])} <em>${WHO[s[2]]}</em></li>`).join('')}</ol>
      ${nx && edit && nx[2] !== 'sys' ? `<button class="btn pri" data-g="step" ${gate.ok ? '' : 'disabled'}>「${esc(nx[1])}」 완료</button>` : ''}
      ${nx && nx[2] === 'sys' && nx[3] === 'ship' ? `<p class="lg-mut">이 단계는 사람이 누르지 않아요. 이지어드민 배송처리 파일을 <a href="#/logi/up">올리기</a>에서 올리면 출고줄이 모두 차감될 때 자동으로 넘어갑니다.</p>` : ''}
      ${nx && !gate.ok ? `<p class="err">${esc(gate.why)}</p>` : ''}
      ${nx && nx[0] === 'invoice' ? '<p class="lg-mut">자사몰 송장은 당일 파링 업무공유방의 CJ 지역코드 출력 순서 공지를 확인한 뒤 이지어드민에서 출력합니다 (시스템은 순서를 정하지 않음).</p>' : ''}
      ${edit && b.status !== '취소' && !(b.shipped > 0) ? '<button class="btn lg-r" data-g="cancel">배치 취소</button>' : ''}`}</section>
      <section class="lg-card"><h3>점검표 <small>보류 ${openH.length}/${holds.length} · 주의 ${openW.length}/${warns.length} — 보류는 이지어드민에서 정리(보류·취소·주소 수정)한 뒤 처리 메모를 남깁니다</small>
        ${edit && aiCand && me().ai ? `<button class="btn" data-g="airun">AI 매칭 검수 (${aiCand}건)</button>` : ''}</h3>
      ${tbl(['구분', '주문번호', '판매처', '상품명 / 옵션', '수량', '사유', '상태', ''], d.holds.map(h => {
        const closed = h.st === '처리' || h.st === '확인함';
        return `<tr class="${closed ? 'lg-done' : ''}"><td><span class="lg-b ${h.type === '보류' ? 'err' : 'warn'}">${esc(h.type)}</span></td><td>${esc(h.orderNo)}${h.line ? '#' + esc(h.line) : ''}</td><td>${esc(h.shop)}</td><td>${esc(h.sname)}<br><small>${esc(h.opt)}</small></td><td>${esc(h.qty)}</td>
          <td><b>${esc(SHORT[h.reason] || h.reason)}</b><br><small>${esc(h.detail)}</small></td><td>${esc(h.st)}${h.memo ? '<br><small>' + esc(h.memo) + ' · ' + esc(h.by) + '</small>' : ''}</td>
          <td>${!closed && edit ? `<button class="btn" data-g="hold" data-t="${esc(h.type)}" data-o="${esc(h.orderNo)}" data-l="${esc(h.line)}">${h.type === '보류' ? '처리' : '확인'}</button>` : ''}</td></tr>`;
      }))}
      ${holds.some(h => /MATCH|LINK|EC|QTY0/.test(h.reason)) ? '<p class="lg-mut">매칭 문제는 <a href="#/map">상품 매핑</a>에서 고친 뒤, 이지어드민 주문을 정리하고 처리합니다.</p>' : ''}</section>
      ${d.ai.length ? `<section class="lg-card"><h3>AI 검수 ${d.ai.length}건 <small>Claude·Gemini가 따로 고른 결과 · 판정은 사람</small></h3>${aiTable(d.ai, edit)}</section>` : ''}
      ${ship ? `<section class="lg-card"><h3>차감 내역 ${(d.out || []).length}줄 <small>로트는 유통기한 빠른 순으로 자동 배정</small></h3>${tbl(['주문', '품목코드', '품목명', '수량', '로트', '유통기한'], (d.out || []).map(o => `<tr><td>${esc(o.ref.split('#').slice(0, 2).join('#'))}</td><td>${esc(o.ec)}</td><td>${esc(o.name)}</td><td>${o.qty}</td><td class="${o.lot ? '' : 'err'}">${esc(o.lot || '로트 없음(재고 부족)')}</td><td>${esc(o.exp)}</td></tr>`))}</section>` : `<section class="lg-card"><h3>피킹리스트 ${d.pick.length}품목 <button class="btn" data-g="print">인쇄</button></h3>
      ${tbl(['품목코드', '품목명', '수량', '주문 수', '로트 배정(유통기한 빠른 순)'], d.pick.map(p => `<tr><td>${esc(p.ec)}</td><td>${esc(p.name)}</td><td><b>${p.qty}</b></td><td>${p.orders}</td><td><small class="${/부족/.test(p.lots) ? 'err' : ''}">${esc(p.lots)}</small></td></tr>`))}</section>`}
      <section class="lg-card"><h3>진행 기록</h3><ul class="lg-log">${d.log.map(x => `<li>${esc(tm(x.at))} · ${esc(x.step)} · ${esc(x.act)} · ${esc(x.by)} ${x.memo ? '· ' + esc(x.memo) : ''}</li>`).join('')}</ul></section>`);
  }

  function printPick() {
    const d = G.b; if (!d) return;
    const w = window.open('', '_blank'); if (!w) return L().toast('팝업이 막혔어요');
    w.document.write(`<html><head><meta charset="utf-8"><title>피킹리스트 ${esc(d.batch.no)}</title><style>body{font-family:sans-serif;font-size:16px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #333;padding:8px}td.q{text-align:right;font-size:24px;font-weight:700}td.c{width:60px}small{font-size:13px}</style></head><body>
      <h2>피킹리스트 · ${esc(d.batch.title)}</h2><p>${esc(d.batch.no)} · ${d.pick.length}품목 · 총 ${d.batch.total}개 · 인쇄 ${new Date().toLocaleString('ko-KR')}</p>
      <table><tr><th>품목명</th><th>수량</th><th>로트(먼저 꺼낼 것)</th><th>확인</th></tr>${d.pick.map(p => `<tr><td>${esc(p.name)}<br><small>${esc(p.ec)}</small></td><td class="q">${p.qty}</td><td><small>${esc(p.lots)}</small></td><td class="c"></td></tr>`).join('')}</table>
      <script>window.print()<\/script></body></html>`);
    w.document.close();
  }

  // ---------- 올리기 ----------
  function drawUpload() {
    const u = G.up || { kind: 'order', ch: 'jasamol', title: '' };
    const chs = (G.d ? G.d.channels : C().CHANNELS);
    body(`<section class="lg-card"><h3>1. 무엇을 올리나요</h3>
      <div class="lg-form"><label>종류 <select data-f="kind"><option value="order" ${u.kind === 'order' ? 'selected' : ''}>주문 (출력 전 점검)</option><option value="ship" ${u.kind === 'ship' ? 'selected' : ''}>배송처리 (재고 차감)</option></select></label>
      <label>채널 <select data-f="ch" ${u.kind === 'ship' ? 'disabled' : ''}>${chs.map(c => `<option value="${c[0]}" ${u.ch === c[0] ? 'selected' : ''}>${esc(c[1])}</option>`).join('')}</select></label>
      <label>제목 <input data-f="title" placeholder="예) 12/29 오전 1차" value="${esc(u.title)}"></label>
      <label>이지어드민 엑셀·CSV <input type="file" data-f="file" accept=".xlsx,.xls,.csv"></label></div>
      <p class="lg-mut">받는 분·연락처·주소·메모·송장번호 열은 이 화면에서만 읽어 점검 표시(주소 없음·지역코드 없음·보류 메모·같은 받는 분)로 바꾸고, 원문은 서버로 보내지 않습니다.<br>
      드라이브 '물류 받은 파일' 폴더에 <b>자사몰_ / 쇼피_ / 올리브영_ / B2B_ / 배송처리_</b>로 시작하는 이름으로 넣으면 10분 안에 자동으로 읽습니다.</p></section>
      ${u.t ? mapView(u) : ''}`);
  }
  function mapView(u) {
    const t = u.t, flagN = {}, rk = {};
    t.rows.forEach(r => { (r.flags || []).forEach(f => { flagN[f] = (flagN[f] || 0) + 1; }); if (r.rk) rk[r.rk] = (rk[r.rk] || 0) + 1; });
    const same = Object.values(rk).filter(n => n > 1).length;
    const sample = t.rows.slice(0, 5);
    return `<section class="lg-card"><h3>2. 열 확인 <small>${esc(u.fileName)} · ${t.rows.length}줄</small></h3>
      <div class="lg-form">${FIELDS.map(([f, name, req]) => `<label>${name}${req ? ' *' : ''} <select data-map="${f}"><option value="">(없음)</option>${t.head.map((h, i) => C().isPrivate(h) ? '' : `<option value="${i}" ${t.map[f] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`).join('')}</div>
      <p class="lg-mut">판매처+판매처 상품코드+옵션으로 매칭하고, 이지어드민 상품코드 열이 있으면 그 코드를 씁니다.</p>
      <div class="lg-kpi"><div><b>${t.priv.length}</b>보내지 않는 열</div><div><b>${t.local.length}</b>점검에 쓴 열</div>${Object.keys(flagN).map(f => `<div class="err"><b>${flagN[f]}</b>${esc(SHORT[f])}</div>`).join('')}${same ? `<div class="warn"><b>${same}</b>같은 받는 분 묶음</div>` : ''}</div>
      <p class="lg-mut">보내지 않는 열: ${esc(t.priv.join(', ') || '없음')} · 점검에 쓴 열: ${esc(t.local.map(k => LOCALNAME[k]).join(', ') || '없음')}${u.kind === 'order' && u.ch === 'jasamol' && t.local.indexOf('region') < 0 ? ' · <span class="err">CJ 지역코드 열이 없어 지역코드 점검을 못 합니다</span>' : ''}</p>
      ${tbl(FIELDS.map(f => f[1]).concat(['점검']), sample.map(r => `<tr>${FIELDS.map(([f]) => `<td>${esc(r[f] || '')}</td>`).join('')}<td>${(r.flags || []).map(f => `<span class="lg-b err">${esc(SHORT[f])}</span>`).join('')}</td></tr>`))}
      <button class="btn pri" data-g="send">${u.kind === 'ship' ? '재고 차감하기' : '점검·계산하기'} (${t.rows.length}줄)</button></section>`;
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
  function formState() { const g = f => ($(`[data-f="${f}"]`) || {}).value || ''; return { kind: g('kind') || 'order', ch: g('ch') || 'jasamol', title: g('title') }; }
  function analyze(u, map) { u.t = C().rowsFromTable(u.table, { kind: u.kind, requireRegion: u.kind === 'order' && u.ch === 'jasamol', map }); }
  async function onFile(input) {
    const f = input.files[0]; if (!f) return;
    let table;
    try { table = await readFile(f); } catch (e) { return L().toast(e.message); }
    if (table.length < 2) return L().toast('주문 줄이 없어요');
    G.up = Object.assign(formState(), { fileName: f.name, table });
    analyze(G.up);
    drawUpload();
  }
  async function send() {
    const u = G.up; if (!u || !u.t) return;
    Object.assign(u, formState());
    const map = {};
    $$('[data-map]').forEach(s => { if (s.value !== '') map[s.dataset.map] = Number(s.value); });
    analyze(u, map);
    for (const [f, name, req] of FIELDS) if (req && u.t.map[f] == null) return L().toast(name + ' 열을 골라 주세요');
    if (u.t.map.sc == null && u.t.map.ez == null) return L().toast('판매처 상품코드 또는 이지어드민 상품코드 열을 골라 주세요');
    const cols = Object.keys(u.t.map).map(k => u.t.head[u.t.map[k]]);
    if (cols.some(C().isPrivate)) return L().toast('개인정보 열은 고를 수 없어요');
    const rows = C().cleanRows(u.t.rows);
    if (!(await yes(u.kind === 'ship' ? '배송처리 파일로 재고를 차감할까요?' : '주문을 점검·계산할까요?', rows.length + '줄 · ' + u.fileName + (u.kind === 'ship' ? ' · 같은 주문줄은 두 번 차감하지 않아요' : ''), u.kind === 'ship' ? '재고 차감' : '점검·계산'))) return;
    const r = await L().run(() => L().api('logiUpload', { kind: u.kind, ch: u.ch, title: u.title, rows, cols, fileKey: u.t.fileKey, fileName: u.fileName }));
    if (!r) return;
    L().toast(u.kind === 'ship' ? `차감 ${r.deducted}줄 · 이미 차감 ${r.skipped}${r.short && r.short.length ? ' · 재고 부족 ' + r.short.length : ''}${r.autoDone && r.autoDone.length ? ' · 출고 완료 ' + r.autoDone.join(', ') : ''}` : `출고줄 ${r.outLines} · 보류 ${r.holds} · 주의 ${r.warns} · 수량 ${r.verify === 'OK' ? '일치' : '불일치'}`);
    G.up = null;
    if (u.kind === 'order' && r.holds && me().ai) L().api('logiAiRun', { no: r.no }).catch(() => {});
    location.hash = '#/logi/b/' + encodeURIComponent(r.no);
  }

  // ---------- 재고 ----------
  async function loadStock() {
    const d = await L().run(() => L().api('logiStock', {}));
    if (!d) return body('<div class="empty">불러오지 못했어요</div>');
    const edit = !!me().edit;
    body(`${edit ? `<section class="lg-card"><h3>입고·조정 <small>출고는 배송처리 파일로만 자동 차감 (직접 입력 없음)</small></h3><div class="lg-form">
      <label>구분 <select data-f="type"><option value="IN">입고</option><option value="ADJ">조정(+/-)</option><option value="OPEN">기초재고</option></select></label>
      <label>이카운트 품목코드 <input data-f="ec"></label><label>수량 <input data-f="qty" inputmode="numeric"></label>
      <label>로트 <input data-f="lot" placeholder="제조번호"></label><label>유통기한 <input data-f="exp" type="date"></label>
      <label>근거 <input data-f="why" placeholder="입고 문서번호·메모"></label><button class="btn pri" data-g="ledger">기록</button></div></section>` : ''}
      ${d.reorder.length ? `<section class="lg-card lg-warn"><h3>발주 알림 ${d.reorder.length}품목 <small>최근 14일 배송처리 평균 × (리드타임+커버일) + 안전재고 − 현재고, 발주단위 올림 · 발주는 사람이 결정</small></h3>
      ${tbl(['품목코드', '품목명', '현재고', '하루 평균', '남은 일수', '발주점', '제안 수량'], d.reorder.map(r => `<tr><td>${esc(r.ec)}</td><td>${esc(r.name)}</td><td>${r.have}</td><td>${r.avg}${r.days < 3 ? ' <small>(기록 부족)</small>' : ''}</td><td>${r.daysLeft == null ? '-' : r.daysLeft + '일'}</td><td>${r.point}</td><td><b>${r.suggest}</b></td></tr>`))}</section>` : ''}
      ${d.expiring.length ? `<section class="lg-card lg-warn"><h3>유통기한 임박·지남 ${d.expiring.length}로트</h3>${tbl(['품목코드', '로트', '유통기한', '남은 일수', '수량'], d.expiring.map(x => `<tr><td>${esc(x.ec)}</td><td>${esc(x.lot)}</td><td>${esc(x.exp)}</td><td class="${x.left < 0 ? 'err' : ''}">${x.left < 0 ? '지남 ' + (-x.left) + '일' : x.left + '일'}</td><td>${x.qty}</td></tr>`))}</section>` : ''}
      <section class="lg-card"><h3>현재고 ${d.rows.length}품목 <small>재고원장 합계 · 로트는 유통기한 빠른 순</small></h3>
      ${tbl(['품목코드', '품목명', '현재고', '로트'], d.rows.map(r => `<tr><td>${esc(r.ec)}</td><td>${esc(r.name)}</td><td class="${r.qty < 0 ? 'err' : ''}"><b>${r.qty}</b></td><td><small>${r.lots.map(l => esc(l.lot) + (l.exp ? ' (' + esc(l.exp) + ')' : '') + ' ' + l.qty).join(' · ')}</small></td></tr>`))}</section>
      <section class="lg-card"><h3>최근 기록</h3>${tbl(['시각', '구분', '품목', '수량', '로트', '근거', '입력'], d.recent.map(r => `<tr><td>${esc(tm(r.at))}</td><td>${esc(r.type)}</td><td>${esc(r.ec)} ${esc(r.name)}</td><td>${r.qty}</td><td>${esc(r.lot)}${r.exp ? '<br><small>' + esc(r.exp) + '</small>' : ''}</td><td>${esc(r.why)} ${esc(r.no)}</td><td>${esc(r.by)}</td></tr>`))}</section>`);
  }

  // ---------- 실사 ----------
  async function loadCount(id) {
    const d = await L().run(() => L().api('logiCountGet', { id: id || (G.count && G.count.id) || '' }));
    if (!d) return body('<div class="empty">불러오지 못했어요</div>');
    G.count = d;
    const edit = !!me().edit, rows = d.rows, approved = rows.length && rows.every(r => r.st === '승인');
    body(`<section class="lg-card"><h3>재고 실사 <small>실사표에는 시스템 수량을 인쇄하지 않습니다 (센 숫자만 적기)</small></h3>
      <div class="lg-form"><label>실사 <select data-f="cid"><option value="">(고르기)</option>${d.list.map(x => `<option value="${esc(x.id)}" ${x.id === d.id ? 'selected' : ''}>${esc(x.id)} · ${esc(x.st)}</option>`).join('')}</select></label>
      ${edit ? '<label>품목만 (선택) <input data-f="cecs" placeholder="비우면 전체"></label><button class="btn pri" data-g="cnew">새 실사 시작</button>' : ''}</div></section>
      ${rows.length ? `<section class="lg-card"><h3>${esc(d.id)} <small>${rows.length}줄${approved ? ' · 승인 완료' : ''}</small><button class="btn" data-g="cprint">실사표 인쇄</button></h3>
      ${tbl(['품목코드', '품목명', '로트', '센 수량', '시스템', '차이', '상태'], rows.map(r => `<tr><td>${esc(r.ec)}</td><td>${esc(r.name)}</td><td>${esc(r.lot)}</td>
        <td>${edit && !approved ? `<input class="lg-in" data-c="${esc(r.ec + '|' + r.lot)}" inputmode="numeric" value="${r.counted == null ? '' : r.counted}">` : (r.counted == null ? '' : r.counted)}</td>
        <td>${r.counted == null ? '<small class="lg-mut">입력 후 표시</small>' : r.system}</td><td class="${r.diff ? 'err' : ''}">${r.diff == null ? '' : (r.diff > 0 ? '+' : '') + r.diff}</td><td>${esc(r.st)}</td></tr>`))}
      ${edit && !approved ? '<div class="lg-form"><label>메모 <input data-f="cmemo" placeholder="누가 셌는지 (현장 전화 확인 등)"></label><button class="btn" data-g="csave">센 수량 저장</button><button class="btn pri" data-g="capprove">차이 승인 → 재고 조정</button></div>' : ''}</section>` : ''}`);
  }
  function printCount() {
    const d = G.count; if (!d || !d.rows.length) return;
    const w = window.open('', '_blank'); if (!w) return L().toast('팝업이 막혔어요');
    w.document.write(`<html><head><meta charset="utf-8"><title>실사표 ${esc(d.id)}</title><style>body{font-family:sans-serif;font-size:17px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #333;padding:10px}td.w{width:120px}</style></head><body>
      <h2>재고 실사표 · ${esc(d.id)}</h2><p>센 개수를 적어 주세요. 날짜: ______ 센 사람: ______</p>
      <table><tr><th>품목명</th><th>로트</th><th>센 수량</th></tr>${d.rows.map(r => `<tr><td>${esc(r.name)}<br><small>${esc(r.ec)}</small></td><td>${esc(r.lot)}</td><td class="w"></td></tr>`).join('')}</table>
      <script>window.print()<\/script></body></html>`);
    w.document.close();
  }

  // ---------- AI 검수 ----------
  function aiTable(list, edit) {
    return tbl(['주문', '상품명 / 옵션', '규칙', 'Claude', 'Gemini', '결과', '판정'], list.map(x => {
      const open = /SUGGEST|HUMAN/.test(x.result) && !x.judge;
      return `<tr class="${open ? '' : 'lg-done'}"><td>${esc(x.no)}<br><small>${esc(x.orderNo)}#${esc(x.line)}</small></td><td>${esc(x.sname)}<br><small>${esc(x.shop)} · ${esc(x.sc)} · ${esc(x.opt)}</small></td><td>${esc(x.A)}</td>
        <td><small>${esc(x.B)}</small></td><td><small>${esc(x.C)}</small></td><td><span class="lg-b ${x.result === 'SUGGEST' ? 'warn' : 'err'}">${esc(AIRES[x.result] || x.result)}</span>${x.choice ? ' ' + esc(x.choice) : ''}<br><small>${esc(x.why)}${x.rounds ? ' · 반박 ' + x.rounds + '회' : ''}</small></td>
        <td>${x.judge ? esc(JUDGE[x.judge] || x.judge) + '<br><small>' + esc(x.memo) + ' · ' + esc(x.by) + (x.reqId ? ' · 요청 ' + esc(x.reqId) : '') + '</small>'
          : open && edit ? `<button class="btn" data-g="judge" data-j="approve" data-k="${esc(JSON.stringify({ no: x.no, orderNo: x.orderNo, line: x.line, choice: x.choice }))}">승인</button> <button class="btn" data-g="judge" data-j="manual" data-k="${esc(JSON.stringify({ no: x.no, orderNo: x.orderNo, line: x.line }))}">직접</button> <button class="btn" data-g="judge" data-j="reject" data-k="${esc(JSON.stringify({ no: x.no, orderNo: x.orderNo, line: x.line }))}">기각</button>` : ''}</td></tr>`;
    }));
  }
  async function loadAi() {
    const d = await L().run(() => L().api('logiAiList', {}));
    if (!d) return body('<div class="empty">불러오지 못했어요</div>');
    G.ai = d;
    const s = d.stats;
    body(`<section class="lg-card"><h3>AI 매칭 검수 <small>규칙 엔진·Claude·Gemini가 서로 모른 채 따로 고름 → 다르면 반박 2라운드 → 사람 판정. AI는 매핑표를 바꾸지 않고, 승인하면 상품 매핑 '신규 매칭' 요청만 만듭니다.</small></h3>
      <div class="lg-kpi"><div><b>${d.open.length}</b>판정 대기</div><div><b>${s.month}</b>이번 달 검수</div><div><b>${s.judged}</b>사람 판정</div><div><b>${s.judged ? Math.round(s.claudeHit / s.judged * 100) + '%' : '-'}</b>Claude 일치</div><div><b>${s.judged ? Math.round(s.geminiHit / s.judged * 100) + '%' : '-'}</b>Gemini 일치</div></div>
      ${d.on ? '' : '<p class="err">AI 검증 꺼짐: Config logiAiOn=on, 스크립트 속성 CLAUDE_API_KEY·GEMINI_API_KEY 필요 (관리자)</p>'}</section>
      <section class="lg-card"><h3>판정 대기 ${d.open.length}건 <small>30분 넘으면 FLOW 재알림 + 책임자 멘션</small></h3>${aiTable(d.open, d.edit)}</section>
      <section class="lg-card"><h3>최근 50건</h3>${aiTable(d.recent, false)}</section>`);
  }

  // ---------- 일일 대조 ----------
  async function loadReport(day) {
    const d = await L().run(() => L().api('logiReport', { day: day || todayK() }));
    if (!d) return body('<div class="empty">불러오지 못했어요</div>');
    const r = d.reconcile, ok = v => v ? '<span class="lg-b ok">일치</span>' : '<span class="lg-b err">확인 필요</span>';
    body(`<section class="lg-card"><h3>일일 대조 <small>주문(점검 승인) = 배송처리(차감) · 재고 이중 계산 · 마이너스 재고 · 송장 중복 — 매일 17시 자동 점검, 불일치면 FLOW 알림</small></h3>
      <div class="lg-form"><label>날짜 <input type="date" data-f="rday" value="${esc(d.day)}"></label><button class="btn" data-g="rgo">보기</button></div>
      <div class="lg-kpi"><div class="${d.ok ? 'ok' : 'err'}"><b>${d.ok ? '정상' : '확인 필요'}</b>종합</div><div><b>${d.batches}</b>배치</div><div><b>${d.plannedLines}</b>승인된 출고줄</div><div><b>${d.shippedLines}</b>오늘 차감 줄</div><div><b>${d.openHolds}</b>열린 보류</div></div></section>
      <section class="lg-card"><h3>주문 = 배송처리 ${ok(r.ok)}</h3>
      ${r.notShipped.length ? '<h4>승인됐지만 배송처리 안 된 줄 <small class="lg-mut">(오늘 배송처리 파일을 올리기 전이면 정상, 17시 점검 때 남아 있으면 알림)</small></h4>' + tbl(['배치', '주문', '품목', '수량'], r.notShipped.map(x => `<tr><td>${esc(x.batch)}</td><td>${esc(x.orderNo)}#${esc(x.line)}</td><td>${esc(x.ec)}</td><td>${x.qty}</td></tr>`)) : ''}
      ${r.unplanned.length ? '<h4>점검 없이 배송처리된 줄</h4>' + tbl(['참조', '수량'], r.unplanned.map(x => `<tr><td>${esc(x.ref)}</td><td>${x.qty}</td></tr>`)) : ''}
      ${r.qtyDiff.length ? '<h4>수량이 다른 줄</h4>' + tbl(['배치', '참조', '계획', '차감'], r.qtyDiff.map(x => `<tr><td>${esc(x.batch)}</td><td>${esc(x.ref)}</td><td>${x.plan}</td><td>${x.shipped}</td></tr>`)) : ''}</section>
      <section class="lg-card"><h3>재고 이중 계산 ${d.stockCheck.ok == null ? '<span class="lg-b">전날 스냅샷 없음</span>' : ok(d.stockCheck.ok)} <small>${d.stockCheck.snapDay ? esc(d.stockCheck.snapDay) + ' 마감 + 오늘 원장 vs 원장 전체 합산' : '23:50 스냅샷이 쌓이면 다음 날부터 비교'}</small></h3>
      ${d.stockCheck.diff.length ? tbl(['품목', '전날+오늘', '원장 합산'], d.stockCheck.diff.map(x => `<tr><td>${esc(x.ec)}</td><td>${x.byDay}</td><td>${x.byLedger}</td></tr>`)) : ''}</section>
      ${d.negative.length ? `<section class="lg-card lg-warn"><h3>마이너스 재고 ${d.negative.length}품목 <small>입고 누락·실사 필요</small></h3>${tbl(['품목', '수량'], d.negative.map(x => `<tr><td>${esc(x.ec)}</td><td class="err">${x.qty}</td></tr>`))}</section>` : ''}
      ${d.dupInvoice.length ? `<section class="lg-card lg-warn"><h3>송장번호 중복 의심 ${d.dupInvoice.length}건</h3>${tbl(['배치', '주문'], d.dupInvoice.map(x => `<tr><td>${esc(x.no)}</td><td>${esc(x.orders)}</td></tr>`))}</section>` : ''}`);
  }

  // ---------- 품목 설정 ----------
  async function loadItems() {
    const d = await L().run(() => L().api('logiItems', {}));
    if (!d) return body('<div class="empty">불러오지 못했어요</div>');
    const ed = d.admin, inp = (ec, f, v) => ed ? `<input class="lg-in" data-it="${esc(ec)}" data-fld="${f}" value="${esc(v)}">` : esc(v);
    body(`<section class="lg-card"><h3>품목 설정 ${d.items.length}품목 <small>발주 알림 기준 (안전재고·리드타임·커버일·발주단위). 바꾸면 사유와 함께 변경 이력에 남습니다.</small></h3>
      ${tbl(['품목코드', '품목명', '안전재고', '리드타임(일)', '커버일', '발주단위', '메모', ''], d.items.map(x => `<tr><td>${esc(x.ec)}</td><td>${esc(x.name)}</td><td>${inp(x.ec, 'safety', x.safety)}</td><td>${inp(x.ec, 'lead', x.lead)}</td><td>${inp(x.ec, 'cover', x.cover)}</td><td>${inp(x.ec, 'unit', x.unit)}</td><td>${inp(x.ec, 'memo', x.memo)}</td><td>${ed ? `<button class="btn" data-g="itsave" data-ec="${esc(x.ec)}">저장</button>` : ''}</td></tr>`))}</section>
      <section class="lg-card"><h3>변경 이력</h3>${tbl(['시각', '대상', '항목', '이전', '이후', '처리자', '사유'], d.history.map(h => `<tr><td>${esc(tm(h.at))}</td><td>${esc(h.target)}</td><td>${esc(h.field)}</td><td>${esc(h.from)}</td><td>${esc(h.to)}</td><td>${esc(h.by)}</td><td>${esc(h.why)}</td></tr>`))}</section>`);
  }

  // ---------- 클릭 ----------
  document.addEventListener('click', async e => {
    const t = e.target.closest('[data-g]'); if (!t || !document.querySelector('.lg') || t.disabled) return;
    const a = t.dataset.g, v = f => ($(`[data-f="${f}"]`) || {}).value || '';
    if (a === 'print') return printPick();
    if (a === 'cprint') return printCount();
    if (a === 'send') return send();
    if (a === 'step') {
      const b = G.b.batch, nx = G.b.steps[b.step];
      let memo = '';
      if (nx[2] === 'field') { memo = await ask('「' + nx[1] + '」 완료', { text: '현장에 어떻게 확인했는지 적어 주세요 (진행 기록에 남아요)', placeholder: '예) 김포 현장 전화 확인, 출력 장수 사진 받음', line: true, required: true, ok: '완료' }); if (!memo) return; }
      else if (!(await yes('「' + nx[1] + '」 완료할까요?', '다음 단계로 넘어가고 진행 기록에 남아요.', '완료'))) return;
      const r = await L().run(() => L().api('logiStep', { no: b.no, step: b.step, memo }));
      if (r) openBatch(b.no);
    }
    if (a === 'cancel') {
      const memo = await ask('배치를 취소할까요?', { text: '취소하면 이 배치의 주문을 새 파일로 다시 올릴 수 있어요.', placeholder: '취소 사유', line: true, required: true, ok: '배치 취소', bad: true }); if (!memo) return;
      const r = await L().run(() => L().api('logiCancel', { no: G.b.batch.no, memo }));
      if (r) openBatch(G.b.batch.no);
    }
    if (a === 'hold') {
      const type = t.dataset.t;
      const memo = await ask(type === '보류' ? '보류 처리' : '주의 확인', { text: type === '보류' ? '이지어드민에서 어떻게 정리했는지 적어 주세요. 이 주문은 이번 출고에서 빠져요.' : '확인한 내용을 적어 주세요.', placeholder: type === '보류' ? '예) 이지어드민 보류 처리, 주소 확인 후 다음 차수' : '예) 합포 확인함', line: true, required: true, ok: type === '보류' ? '처리' : '확인' }); if (!memo) return;
      const r = await L().run(() => L().api('logiHold', { no: G.b.batch.no, type, orderNo: t.dataset.o, line: t.dataset.l, memo }));
      if (r) openBatch(G.b.batch.no);
    }
    if (a === 'airun') {
      L().toast('AI 검수 중… (최대 3분)');
      const r = await L().run(() => L().api('logiAiRun', { no: G.b.batch.no }));
      if (r) { L().toast(r.skipped || `검수 ${r.checked}건 · 제안 ${r.suggest || 0} · 사람 판정 ${r.human || 0}`); openBatch(G.b.batch.no); }
    }
    if (a === 'judge') {
      const k = JSON.parse(t.dataset.k), j = t.dataset.j;
      let choice = k.choice || '';
      if (j === 'approve') { choice = await ask('AI 제안 승인', { text: '이 매칭번호의 구성으로 상품 매핑 「신규 매칭」 요청을 만들어요. 다르면 매칭번호를 고쳐 주세요.', value: choice, line: true, required: true, ok: '다음' }); if (!choice) return; }
      const memo = await ask(j === 'approve' ? '승인 근거' : j === 'manual' ? '직접 처리' : '기각', { placeholder: j === 'approve' ? '예) 판매처 상세페이지 구성 확인' : j === 'manual' ? '예) 이지어드민에서 직접 매칭 등록함' : '예) 다른 상품, 신규 상품 등록 필요', line: true, required: true, ok: j === 'reject' ? '기각' : '저장', bad: j === 'reject' }); if (!memo) return;
      const r = await L().run(() => L().api('logiAiJudge', Object.assign(k, { judge: j, choice, memo })));
      if (r) { L().toast(r.reqId ? '매핑 요청 ' + r.reqId + ' 생성 (SCM이 이지어드민 등록 후 등록완료)' : '판정했어요'); G.b && location.hash.indexOf('/b/') > 0 ? openBatch(G.b.batch.no) : loadAi(); }
    }
    if (a === 'ledger') {
      const r = await L().run(() => L().api('logiLedgerAdd', { type: v('type'), ec: v('ec'), qty: v('qty'), lot: v('lot'), exp: v('exp'), why: v('why') }));
      if (r) { L().toast('기록했어요'); loadStock(); }
    }
    if (a === 'cnew') {
      if (!(await yes('새 실사를 시작할까요?', '지금 재고원장 수량을 기준으로 잡아요. 실사표에는 시스템 수량이 인쇄되지 않아요.', '시작'))) return;
      const r = await L().run(() => L().api('logiCountNew', { ecs: v('cecs') }));
      if (r) { L().toast('실사 ' + r.id + ' · ' + r.n + '줄'); loadCount(r.id); }
    }
    if (a === 'csave' || a === 'capprove') {
      const counted = {}; $$('[data-c]').forEach(i => { if (i.value.trim() !== '') counted[i.dataset.c] = i.value.trim(); });
      const id = G.count.id, memo = v('cmemo');
      const s = await L().run(() => L().api('logiCountSave', { id, counted, memo }));
      if (!s) return;
      if (a === 'capprove') {
        if (!memo) return L().toast('승인 메모(차이 원인)를 적어 주세요');
        if (!(await yes('차이 ' + s.diffs + '줄을 재고에 반영할까요?', '재고원장에 조정(ADJ)으로 기록되고 되돌리려면 반대 조정을 넣어야 해요.', '반영'))) return;
        const r = await L().run(() => L().api('logiCountApprove', { id, memo }));
        if (r) L().toast('조정 ' + r.adjusted + '줄 반영');
      } else L().toast('저장 ' + s.saved + '줄 · 차이 ' + s.diffs + '줄');
      loadCount(id);
    }
    if (a === 'rgo') { loading(); loadReport(v('rday')); }
    if (a === 'itsave') {
      const ec = t.dataset.ec, d = { ec };
      $$(`[data-it="${CSS.escape(ec)}"]`).forEach(i => { d[i.dataset.fld] = i.value; });
      d.why = await ask(ec + ' 설정 변경', { text: '바꾸는 이유는 변경 이력에 남아요.', placeholder: '예) 리드타임 제조사 회신 반영', line: true, required: true, ok: '저장' }) || ''; if (!d.why) return;
      const r = await L().run(() => L().api('logiItemSet', d));
      if (r) { L().toast(r.changed ? r.changed + '개 항목 변경' : '바뀐 값이 없어요'); loadItems(); }
    }
  });
  document.addEventListener('change', e => {
    if (!document.querySelector('.lg')) return;
    if (e.target.matches('[data-f="file"]')) return onFile(e.target);
    if (e.target.matches('[data-f="kind"]')) { G.up = Object.assign(G.up || {}, formState()); if (G.up.table) analyze(G.up); drawUpload(); }
    if (e.target.matches('[data-f="ch"]') && G.up && G.up.table) { Object.assign(G.up, formState()); analyze(G.up); drawUpload(); }
    if (e.target.matches('[data-f="cid"]') && e.target.value) { loading(); loadCount(e.target.value); }
  });

  window.LogiUI = { render, _G: G };
})();
