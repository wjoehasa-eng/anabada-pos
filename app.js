(function () {
  'use strict';

  var KEY = 'anabada-pos-v1';
  var DEF_N = 26;
  var VER = '1.1.0';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var won = function (n) { return Math.round(n).toLocaleString('ko-KR'); };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  /* ---------------- state ---------------- */

  function defaultState(n) {
    var students = [];
    for (var i = 0; i < n; i++) {
      students.push({ id: 's' + (i + 1), name: (i + 1) + '번', bal: 0 });
    }
    return { v: 1, students: students, groups: [], seq: n + 1, sound: true, createdAt: Date.now() };
  }

  function sanitize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (!Array.isArray(raw.students) || !raw.students.length) return null;
    var students = [];
    var seen = {};
    raw.students.forEach(function (s, i) {
      if (!s || typeof s !== 'object') return;
      var id = typeof s.id === 'string' && s.id && !seen[s.id] ? s.id : 's' + (i + 1) + '_' + Math.random().toString(36).slice(2, 6);
      if (seen[id]) id = id + '_' + i;
      seen[id] = 1;
      var bal = Number(s.bal);
      students.push({
        id: id,
        name: String(s.name == null ? (i + 1) + '번' : s.name).slice(0, 20),
        bal: isFinite(bal) && bal >= 0 ? Math.round(bal) : 0
      });
    });
    if (!students.length) return null;
    var groups = Array.isArray(raw.groups) ? raw.groups.filter(function (g) {
      return g && Array.isArray(g.items);
    }) : [];
    return {
      v: 1,
      students: students,
      groups: groups,
      seq: Math.max(Number(raw.seq) || 0, students.length + 1),
      sound: raw.sound !== false,
      createdAt: raw.createdAt || Date.now()
    };
  }

  var S = load();
  var sheetSid = null;

  function load() {
    try {
      var txt = localStorage.getItem(KEY);
      if (!txt) return defaultState(DEF_N);
      var parsed = sanitize(JSON.parse(txt));
      return parsed || defaultState(DEF_N);
    } catch (e) {
      return defaultState(DEF_N);
    }
  }

  function save() {
    var ok = true;
    try {
      localStorage.setItem(KEY, JSON.stringify(S));
    } catch (e) {
      toast('저장 공간이 부족해 저장하지 못했어요');
      ok = false;
    }
    syncHash();
    return ok;
  }

  function totalBal() {
    return S.students.reduce(function (a, s) { return a + s.bal; }, 0);
  }

  function payStats() {
    var cnt = 0, sum = 0;
    S.groups.forEach(function (g) {
      if (g.kind !== 'pay') return;
      g.items.forEach(function (it) { cnt++; sum += Math.abs(it.delta); });
    });
    return { cnt: cnt, sum: sum };
  }

  function addGroup(kind, label, items) {
    if (!items.length) return null;
    var g = { id: 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), at: Date.now(), kind: kind, label: label, items: items };
    S.groups.push(g);
    if (S.groups.length > 400) S.groups = S.groups.slice(-400);
    return g;
  }

  /* ---------------- sound ---------------- */

  var audioCtx = null;
  function beep(freq, dur, vol) {
    if (!S.sound) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var o = audioCtx.createOscillator();
      var g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = freq || 880;
      var v = vol == null ? 0.05 : vol;
      g.gain.setValueAtTime(v, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + (dur || 0.09));
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + (dur || 0.09));
    } catch (e) { /* 소리는 없어도 됩니다 */ }
  }

  /* ---------------- render ---------------- */

  function render() {
    renderStats();
    renderGrid();
    var bUndo = $('#bUndo');
    if (bUndo) bUndo.disabled = S.groups.length === 0;
  }

  function renderStats() {
    var ps = payStats();
    $('#statBal').textContent = won(totalBal()) + '원';
    $('#statUse').textContent = ps.cnt + '건 · ' + won(ps.sum) + '원';
  }

  function renderGrid() {
    var grid = $('#grid');
    var started = S.groups.length > 0;
    var html = S.students.map(function (s, i) {
      var cls = 'card';
      if (s.bal === 0) cls += ' zero';
      else if (s.bal < 500) cls += ' low';
      var badge = s.bal === 0 ? (started ? '<span class="badge">다 씀</span>' : '')
        : (s.bal < 500 ? '<span class="badge">잔액 부족</span>' : '');
      return '<button type="button" class="' + cls + '" data-sid="' + esc(s.id) + '">' +
        '<span class="idx">' + (i + 1) + '</span>' + badge +
        '<span class="nm">' + esc(s.name) + '</span>' +
        '<span class="bal">' + won(s.bal) + '<span class="u">원</span></span>' +
        '</button>';
    }).join('');
    grid.innerHTML = html || '<div class="empty">학생이 없어요. 설정에서 이름을 넣어 주세요.</div>';
    layout();
  }

  var layoutRaf = 0;
  function scheduleLayout() {
    if (layoutRaf) return;
    layoutRaf = requestAnimationFrame(function () {
      layoutRaf = 0;
      layout();
    });
  }

  function layout() {
    var grid = $('#grid');
    if (!grid || !S.students.length) return;
    var W = grid.clientWidth, H = grid.clientHeight;
    if (!W || !H) return;
    var n = S.students.length;
    var gap = Math.max(5, Math.min(13, Math.min(W, H) * 0.012));
    var best = null;
    for (var c = 2; c <= 11; c++) {
      if (c > n) break;
      var rows = Math.ceil(n / c);
      var cw = (W - gap * (c - 1)) / c;
      var ch = (H - gap * (rows - 1)) / rows;
      if (cw < 84 || ch < 54) continue;
      var fill = n / (c * rows);
      var ratio = cw / ch;
      var aspect = ratio > 1.9 ? 0.85 : (ratio < 0.8 ? 0.92 : 1);
      var score = Math.min(cw, ch * 1.55) * (fill >= 0.9 ? 1 : 0.8) * aspect;
      if (!best || score > best.score) best = { c: c, rows: rows, cw: cw, ch: ch, score: score };
    }
    if (!best) {
      var cc = Math.max(2, Math.min(n, 4));
      var rr = Math.ceil(n / cc);
      best = { c: cc, rows: rr, cw: W / cc, ch: H / rr };
    }
    grid.style.gridTemplateColumns = 'repeat(' + best.c + ', minmax(0,1fr))';
    grid.style.gridTemplateRows = 'repeat(' + best.rows + ', minmax(0,1fr))';
    grid.style.gap = gap + 'px';
    var ch2 = best.ch, cw2 = best.cw;
    var nm = Math.max(11, Math.min(26, Math.min(ch2 * 0.21, cw2 * 0.17)));
    var ba = Math.max(12, Math.min(34, Math.min(ch2 * 0.27, cw2 * 0.155)));
    grid.style.setProperty('--nm', nm.toFixed(1) + 'px');
    grid.style.setProperty('--ba', ba.toFixed(1) + 'px');
    grid.style.setProperty('--ix', Math.max(9, Math.min(12, ch2 * 0.085)).toFixed(1) + 'px');
    grid.style.setProperty('--bd', Math.max(9, Math.min(11, ch2 * 0.08)).toFixed(1) + 'px');
    grid.style.setProperty('--cr', Math.max(10, Math.min(18, ch2 * 0.13)).toFixed(0) + 'px');
    grid.classList.toggle('compact', ch2 < 82);
  }

  function flash(sid) {
    var el = document.querySelector('.card[data-sid="' + sid + '"]');
    if (!el) return;
    el.classList.add('flash');
    setTimeout(function () { el.classList.remove('flash'); }, 650);
  }

  /* ---------------- toast ---------------- */

  var toastTimer = 0;
  function toast(msg, opt) {
    var t = $('#toast');
    opt = opt || {};
    clearTimeout(toastTimer);
    t.innerHTML = '<span>' + esc(msg) + '</span>' +
      (opt.label ? '<button type="button" id="toastBtn">' + esc(opt.label) + '</button>' : '');
    t.hidden = false;
    if (opt.fn) {
      $('#toastBtn').addEventListener('click', function () {
        t.hidden = true;
        opt.fn();
      });
    }
    toastTimer = setTimeout(function () { t.hidden = true; }, opt.ms || 5200);
  }

  /* ---------------- sheet & modal ---------------- */

  function showSheet(html) {
    $('#sheetBody').innerHTML = html;
    $('#sheet').hidden = false;
    document.body.classList.add('sheet-open');
    document.body.style.overflow = 'hidden';
    var first = $('#sheetBody .x') || $('#sheetBody button');
    if (first) first.focus({ preventScroll: true });
  }

  function closeSheet() {
    $('#sheet').hidden = true;
    document.body.classList.remove('sheet-open');
    document.body.style.overflow = '';
    sheetSid = null;
  }

  var modalResolve = null;
  function ask(opt) {
    return new Promise(function (resolve) {
      modalResolve = resolve;
      $('#modalBody').innerHTML =
        '<h3>' + esc(opt.title) + '</h3>' +
        '<p>' + esc(opt.msg) + '</p>' +
        '<div class="mrow">' +
        '<button type="button" class="btn" data-m="0">' + esc(opt.cancel || '취소') + '</button>' +
        '<button type="button" class="btn ' + (opt.danger ? 'danger' : 'primary') + '" data-m="1">' + esc(opt.ok || '확인') + '</button>' +
        '</div>';
      $('#modal').hidden = false;
      var okBtn = $('#modalBody [data-m="1"]');
      if (okBtn) okBtn.focus({ preventScroll: true });
    });
  }

  function answerModal(v) {
    if (!('#modal').hidden && modalResolve) {
      $('#modal').hidden = true;
      var r = modalResolve;
      modalResolve = null;
      r(v);
    } else if (!('#modal').hidden) {
      $('#modal').hidden = true;
    }
  }

  /* ---------------- student actions ---------------- */

  function findStudent(sid) {
    for (var i = 0; i < S.students.length; i++) if (S.students[i].id === sid) return S.students[i];
    return null;
  }

  function pay(sid, amt) {
    var st = findStudent(sid);
    if (!st) return;
    amt = Math.floor(Number(amt) || 0);
    if (amt <= 0) return toast('금액을 입력해 주세요');
    if (amt > st.bal) return toast('잔액이 부족해요 · 남은 돈 ' + won(st.bal) + '원');
    var before = st.bal;
    st.bal = before - amt;
    var g = addGroup('pay', st.name + ' 결제', [{ sid: st.id, name: st.name, delta: -amt, before: before, after: st.bal }]);
    save();
    render();
    flash(st.id);
    beep(980, 0.08);
    closeSheet();
    toast(st.name + ' · ' + won(amt) + '원 결제 · 남은 ' + won(st.bal) + '원', {
      label: '실행 취소',
      fn: function () { undoGroup(g.id, true); }
    });
  }

  function charge(sid, amt) {
    var st = findStudent(sid);
    if (!st) return;
    amt = Math.floor(Number(amt) || 0);
    if (!amt) return toast('금액을 입력해 주세요');
    var before = st.bal;
    st.bal = Math.max(0, before + amt);
    addGroup('charge', st.name + (amt > 0 ? ' 충전 +' : ' 차감 ') + won(Math.abs(amt)) + '원',
      [{ sid: st.id, name: st.name, delta: st.bal - before, before: before, after: st.bal }]);
    save();
    render();
    flash(st.id);
    beep(660, 0.06, 0.04);
    openPay(sid, true);
  }

  function setBalance(sid, amt) {
    var st = findStudent(sid);
    if (!st) return;
    amt = Math.floor(Number(amt));
    if (!isFinite(amt) || amt < 0) return toast('0원 이상으로 입력해 주세요');
    var before = st.bal;
    if (before === amt) { toast('이미 ' + won(amt) + '원이에요'); return; }
    st.bal = amt;
    addGroup('set', st.name + ' 잔액 ' + won(amt) + '원', [{ sid: st.id, name: st.name, delta: amt - before, before: before, after: amt }]);
    save();
    render();
    flash(st.id);
    openPay(sid, true);
  }

  function undoGroup(gid, quiet) {
    var idx = -1;
    for (var i = 0; i < S.groups.length; i++) if (S.groups[i].id === gid) idx = i;
    if (idx < 0) return;
    var g = S.groups[idx];
    var touched = [];
    g.items.forEach(function (it) {
      var st = findStudent(it.sid);
      if (!st) return;
      st.bal = Math.max(0, st.bal - it.delta);
      touched.push(st.id);
    });
    S.groups.splice(idx, 1);
    save();
    render();
    touched.slice(0, 3).forEach(flash);
    beep(520, 0.1, 0.04);
    if (!quiet) toast(g.label + ' 되돌렸어요');
  }

  function undoLast() {
    if (!S.groups.length) return toast('되돌릴 거래가 없어요');
    undoGroup(S.groups[S.groups.length - 1].id);
  }

  /* ---------------- payment sheet ---------------- */

  function openPay(sid, keepOpen) {
    var st = findStudent(sid);
    if (!st) return;
    sheetSid = sid;
    var idx = S.students.indexOf(st) + 1;
    var pill = st.name === idx + '번' ? '' : '<span class="no">' + idx + '번</span>';
    var amounts = [500, 1000, 1500, 2000, 2500, 3000];
    var quick = amounts.map(function (a) {
      var off = a > st.bal;
      return '<button type="button" data-pay="' + a + '"' + (off ? ' disabled' : '') + '>' + won(a) + '원</button>';
    }).join('');
    var blocked = amounts.some(function (a) { return a > st.bal; }) && st.bal > 0;
    var lowCls = st.bal < 500 ? ' low' : '';
    showSheet(
      '<div class="sh-head">' +
        '<div class="who">' + pill + '<h2>' + esc(st.name) + '</h2></div>' +
        '<button type="button" class="x" data-act="close" aria-label="닫기">✕</button>' +
      '</div>' +
      '<div class="bal-box' + lowCls + '"><span class="k">남은 돈</span><span class="v">' + won(st.bal) + '원</span></div>' +
      '<p class="lbl">결제 금액</p>' +
      '<div class="quick">' + quick + '</div>' +
      (blocked ? '<p class="hint">잔액보다 큰 금액은 누를 수 없어요.</p>' : '') +
      '<div class="custom">' +
        '<input id="payInput" type="number" inputmode="numeric" min="1" step="100" placeholder="직접 입력 (원)">' +
        '<button type="button" data-act="pay-custom">결제</button>' +
      '</div>' +
      '<div class="divider"></div>' +
      '<button type="button" class="acc" data-act="toggle-adj" aria-expanded="' + (keepOpen ? 'true' : 'false') + '">' +
        '<span>충전 · 잔액 조정</span><span class="arw">▼</span></button>' +
      '<div class="adj"' + (keepOpen ? '' : ' hidden') + '>' +
        '<div class="chips">' +
          '<button type="button" data-adj="500">+500</button>' +
          '<button type="button" data-adj="1000">+1,000</button>' +
          '<button type="button" data-adj="2000">+2,000</button>' +
          '<button type="button" data-adj="5000">+5,000</button>' +
        '</div>' +
        '<div class="custom">' +
          '<input id="balInput" type="number" inputmode="numeric" min="0" step="100" placeholder="잔액 직접 설정 (원)">' +
          '<button type="button" data-act="set-bal">적용</button>' +
        '</div>' +
        '<p class="hint">충전은 잔액에 더하고, <b>잔액 직접 설정</b>은 그 금액으로 바꿔요.</p>' +
      '</div>'
    );
    var pi = $('#payInput');
    if (pi) {
      pi.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); pay(st.id, pi.value); }
      });
    }
    var bi = $('#balInput');
    if (bi) {
      bi.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); setBalance(st.id, bi.value); }
      });
    }
  }

  /* ---------------- batch sheet ---------------- */

  function openBatch() {
    var n = S.students.length;
    showSheet(
      '<div class="sh-head">' +
        '<div class="who"><h2>일괄 부여</h2></div>' +
        '<button type="button" class="x" data-act="close" aria-label="닫기">✕</button>' +
      '</div>' +
      '<p class="hint" style="margin-top:2px">지금 <b>' + n + '명</b>에게 한 번에 적용해요.</p>' +
      '<div class="sec" style="margin-top:14px">' +
        '<h3>초기 예산 설정</h3>' +
        '<p>모두 같은 금액으로 바꿔요. 기존 잔액은 사라져요.</p>' +
        '<div class="opts">' +
          '<button type="button" data-bset="5000">5,000원</button>' +
          '<button type="button" data-bset="6000">6,000원</button>' +
          '<button type="button" data-bset="10000">10,000원</button>' +
        '</div>' +
        '<div class="custom">' +
          '<input id="bsetInput" type="number" inputmode="numeric" min="0" step="500" placeholder="직접 입력 (원)">' +
          '<button type="button" data-act="bset-custom">적용</button>' +
        '</div>' +
      '</div>' +
      '<div class="sec">' +
        '<h3>보너스 더하기</h3>' +
        '<p>지금 잔액에 똑같이 더해요.</p>' +
        '<div class="opts plus">' +
          '<button type="button" data-badd="500">+500</button>' +
          '<button type="button" data-badd="1000">+1,000</button>' +
          '<button type="button" data-badd="2000">+2,000</button>' +
        '</div>' +
        '<div class="custom">' +
          '<input id="baddInput" type="number" inputmode="numeric" min="1" step="500" placeholder="직접 입력 (원)">' +
          '<button type="button" data-act="badd-custom">더하기</button>' +
        '</div>' +
      '</div>' +
      '<div class="sec" style="margin-bottom:0">' +
        '<h3>전체 초기화</h3>' +
        '<p>이름은 그대로 두고 잔액만 0원으로 만들어요.</p>' +
        '<div class="row2"><button type="button" class="btn danger wide" data-act="reset-bal">모두 0원으로</button></div>' +
      '</div>'
    );
  }

  function batchSet(amt) {
    amt = Math.floor(Number(amt));
    if (!isFinite(amt) || amt < 0) return toast('0원 이상으로 입력해 주세요');
    var cur = totalBal();
    ask({
      title: '모두 ' + won(amt) + '원으로 바꿀까요?',
      msg: S.students.length + '명의 잔액을 전부 ' + won(amt) + '원으로 덮어써요.\n지금 총 잔액 ' + won(cur) + '원이 사라져요.',
      ok: '바꾸기',
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      var items = S.students.map(function (st) {
        var before = st.bal;
        st.bal = amt;
        return { sid: st.id, name: st.name, delta: amt - before, before: before, after: amt };
      });
      var g = addGroup('batch-set', '초기 예산 ' + won(amt) + '원 · 전체', items);
      save(); render(); closeSheet();
      beep(760, 0.12, 0.05);
      toast(S.students.length + '명 모두 ' + won(amt) + '원으로 설정했어요', {
        label: '실행 취소', fn: function () { undoGroup(g.id, true); }
      });
    });
  }

  function batchAdd(amt) {
    amt = Math.floor(Number(amt));
    if (!isFinite(amt) || amt <= 0) return toast('1원 이상으로 입력해 주세요');
    var items = S.students.map(function (st) {
      var before = st.bal;
      st.bal = before + amt;
      return { sid: st.id, name: st.name, delta: amt, before: before, after: st.bal };
    });
    var g = addGroup('batch-add', '보너스 +' + won(amt) + '원 · 전체', items);
    save(); render(); closeSheet();
    beep(760, 0.12, 0.05);
    toast(S.students.length + '명에게 ' + won(amt) + '원씩 더했어요', {
      label: '실행 취소', fn: function () { undoGroup(g.id, true); }
    });
  }

  function resetBalances() {
    ask({
      title: '모두 0원으로 만들까요?',
      msg: '이름과 거래 내역은 남고, 잔액만 0원이 돼요.',
      ok: '0원으로',
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      var items = S.students.map(function (st) {
        var before = st.bal;
        st.bal = 0;
        return { sid: st.id, name: st.name, delta: -before, before: before, after: 0 };
      });
      var g = addGroup('batch-reset', '잔액 0원 · 전체', items);
      save(); render(); closeSheet();
      toast('모두 0원으로 만들었어요', { label: '실행 취소', fn: function () { undoGroup(g.id, true); } });
    });
  }

  /* ---------------- history ---------------- */

  function kindText(g) {
    if (g.kind === 'pay') return '결제';
    if (g.kind === 'charge') return '충전';
    if (g.kind === 'set') return '잔액 변경';
    if (g.kind === 'batch-set') return '일괄 설정';
    if (g.kind === 'batch-add') return '일괄 보너스';
    if (g.kind === 'batch-reset') return '일괄 초기화';
    return '기록';
  }

  function timeText(at) {
    var d = new Date(at);
    if (isNaN(d.getTime())) return '';
    var today = new Date();
    var sameDay = d.toDateString() === today.toDateString();
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    if (sameDay) return hh + ':' + mm;
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hh + ':' + mm;
  }

  function openHistory() {
    var list = S.groups.slice().reverse().slice(0, 150);
    var body;
    if (!list.length) {
      body = '<div class="empty">아직 거래가 없어요.<br>학생 카드를 눌러 결제해 보세요.</div>';
    } else {
      body = list.map(function (g) {
        var sum = 0;
        g.items.forEach(function (it) { sum += it.delta; });
        var isBatch = g.kind.indexOf('batch') === 0;
        var amtTxt = isBatch ? g.items.length + '명' : (sum > 0 ? '+' : '') + won(sum) + '원';
        var cls = isBatch ? '' : (sum > 0 ? 'pos' : 'neg');
        return '<div class="hrow">' +
          '<div class="hl"><div class="hn">' + esc(g.label) + '</div>' +
          '<div class="ht">' + kindText(g) + ' · ' + timeText(g.at) + '</div></div>' +
          '<div class="ha ' + cls + '">' + amtTxt + '</div>' +
          '<button type="button" class="cx" data-undo="' + esc(g.id) + '">취소</button>' +
          '</div>';
      }).join('');
    }
    showSheet(
      '<div class="sh-head">' +
        '<div class="who"><h2>거래 내역</h2></div>' +
        '<button type="button" class="x" data-act="close" aria-label="닫기">✕</button>' +
      '</div>' +
      '<p class="hint" style="margin:2px 0 4px">최근 150건까지 보여요. 취소를 누르면 그 거래만 되돌려요.</p>' +
      body
    );
  }

  /* ---------------- settings ---------------- */

  function openSettings() {
    var names = S.students.map(function (s) { return s.name; }).join('\n');
    showSheet(
      '<div class="sh-head">' +
        '<div class="who"><h2>설정</h2></div>' +
        '<button type="button" class="x" data-act="close" aria-label="닫기">✕</button>' +
      '</div>' +
      '<div class="sec" style="margin-top:14px">' +
        '<h3>학생 이름</h3>' +
        '<p>한 줄에 한 명씩 붙여넣거나, 엑셀 파일로 한 번에 넣을 수 있어요.</p>' +
        '<textarea id="namesInput" class="field" spellcheck="false">' + esc(names) + '</textarea>' +
        '<p class="count">지금 <b>' + S.students.length + '명</b> · 줄 수만큼 학생이 만들어져요</p>' +
        '<div class="row2"><button type="button" class="btn primary wide" data-act="apply-names">이름 적용</button></div>' +
        '<div class="row2"><button type="button" class="btn wide" data-act="import-sheet">엑셀(.xlsx / .csv) 파일로 불러오기</button></div>' +
        '<input type="file" id="sheetInput" accept=".xlsx,.xlsm,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden>' +
        '<p class="hint" style="margin-top:8px">엑셀·CSV 파일은 <b>이 브라우저 안에서만</b> 읽어요. 어디로도 보내지 않아요.</p>' +
      '</div>' +
      '<div class="sec">' +
        '<h3>백업</h3>' +
        '<p>이름·잔액·내역을 파일로 저장해 두거나, 다른 기기에서 불러올 수 있어요.</p>' +
        '<div class="row2">' +
          '<button type="button" class="btn" data-act="export">JSON 내보내기</button>' +
          '<button type="button" class="btn" data-act="import">JSON 불러오기</button>' +
        '</div>' +
        '<input type="file" id="fileInput" accept=".json,application/json" hidden>' +
      '</div>' +
      '<div class="sec">' +
        '<h3>교실 PC로 옮기기</h3>' +
        '<p>집에서 미리 이름·금액을 세팅한 뒤 이 링크를 복사해 교실 PC에서 열면 그대로 이어집니다.</p>' +
        '<div class="row2"><button type="button" class="btn primary wide" data-act="copy-url">이 페이지 주소 복사</button></div>' +
        '<p class="hint" style="margin-top:10px">주소창에는 늘 <b>지금 명단과 잔액</b>이 함께 담겨 있어요. 즐겨찾기해 두면 브라우저 기록이 지워져도 이 주소로 그대로 되살아납니다.<br>학생 이름이 주소에 들어 있으니 <b>본인만</b> 쓰고 남에게 보내지 마세요.</p>' +
      '</div>' +
      '<div class="sec">' +
        '<h3>이 기기</h3>' +
        '<div class="kv"><span>결제 소리</span>' +
          '<button type="button" class="sw" data-act="sound" aria-pressed="' + (S.sound ? 'true' : 'false') + '" aria-label="결제 소리"></button></div>' +
        '<p class="hint" style="margin-top:10px">모든 이름과 잔액은 <b>이 브라우저에만</b> 저장돼요. 서버로 보내지 않아요.<br>PC와 TV는 같은 화면을 띄우면 돼요.</p>' +
      '</div>' +
      '<div class="sec" style="margin-bottom:0">' +
        '<h3>처음 상태로</h3>' +
        '<p>이름·잔액·내역을 모두 지우고 1번~' + DEF_N + '번으로 돌아가요.</p>' +
        '<div class="row2"><button type="button" class="btn danger wide" data-act="reset-all">전체 초기화</button></div>' +
      '</div>' +
      '<p class="hint" style="text-align:center;margin:18px 0 6px">우리 반 아나바다 포스기 v' + VER + '</p>'
    );
    var ta = $('#namesInput');
    if (ta) {
      var grow = function () {
        ta.style.height = 'auto';
        ta.style.height = Math.min(Math.max(ta.scrollHeight + 2, 150), 420) + 'px';
      };
      ta.addEventListener('input', grow);
      grow();
    }
  }

  function applyNames() {
    var el = $('#namesInput');
    if (!el) return;
    applyNameList(el.value.split('\n'));
  }

  function applyNameList(list) {
    var names = (list || []).map(function (s) { return String(s == null ? '' : s).trim(); }).filter(Boolean);
    if (!names.length) return toast('이름이 비어 있어요. 한 줄에 한 명씩 넣어 주세요');
    if (names.length > 60) return toast('60명까지 넣을 수 있어요. 지금 ' + names.length + '줄이에요');
    var dup = {};
    names.forEach(function (n) { dup[n] = (dup[n] || 0) + 1; });
    var dups = Object.keys(dup).filter(function (k) { return dup[k] > 1; });
    var apply = function () {
      var next = names.map(function (name, i) {
        var old = S.students[i];
        return { id: old ? old.id : 's' + (S.seq++), name: name.slice(0, 20), bal: old ? old.bal : 0 };
      });
      S.students = next;
      save(); render(); closeSheet();
      toast(names.length + '명 이름을 적용했어요');
    };
    if (dups.length) {
      ask({ title: '같은 이름이 있어요', msg: dups.slice(0, 3).join(', ') + (dups.length > 3 ? ' 외' : '') + '\n그대로 적용할까요?', ok: '적용' }).then(function (ok) { if (ok) apply(); });
      return;
    }
    if (names.length !== S.students.length) {
      var dropped = S.students.length - names.length;
      ask({
        title: names.length + '명으로 바뀌어요',
        msg: '지금 ' + S.students.length + '명 → ' + names.length + '명.\n' +
          (dropped > 0
            ? '앞에서부터 잔액이 이어지고, 뒤의 ' + dropped + '명은 잔액과 함께 지워져요.'
            : '앞의 ' + S.students.length + '명 잔액은 그대로 이어지고, 새로 추가된 학생은 0원으로 시작해요.'),
        ok: '적용'
      }).then(function (ok) { if (ok) apply(); });
      return;
    }
    apply();
  }

  function exportJSON() {
    var data = {
      app: 'anabada-pos',
      version: VER,
      exportedAt: new Date().toISOString(),
      students: S.students.map(function (s) { return { name: s.name, bal: s.bal }; }),
      groups: S.groups
    };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var d = new Date();
    var stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '-' + String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'anabada-pos-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast('백업 파일을 저장했어요');
  }

  function importJSON(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try { parsed = JSON.parse(String(reader.result)); } catch (e) { return toast('JSON 파일을 읽을 수 없어요'); }
      var st = sanitize(parsed);
      if (!st) return toast('백업 파일 형식이 아니에요');
      ask({
        title: '백업을 불러올까요?',
        msg: st.students.length + '명 · 내역 ' + st.groups.length + '건으로 바뀌어요.\n지금 데이터는 덮어써져요.',
        ok: '불러오기',
        danger: true
      }).then(function (ok) {
        if (!ok) return;
        S = st;
        save(); render(); closeSheet();
        toast(st.students.length + '명 백업을 불러왔어요');
      });
    };
    reader.onerror = function () { toast('파일을 읽지 못했어요'); };
    reader.readAsText(file);
  }

  function resetAll() {
    ask({
      title: '전체 초기화할까요?',
      msg: '이름·잔액·거래 내역이 모두 지워지고 1번~' + DEF_N + '번으로 돌아가요.\n되돌릴 수 없어요.',
      ok: '초기화',
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      var sound = S.sound;
      S = defaultState(DEF_N);
      S.sound = sound;
      save(); render(); closeSheet();
      toast('처음 상태로 돌아갔어요');
    });
  }

  function copyUrl() {
    syncHash();
    copyText(location.href, '명단·잔액이 담긴 주소를 복사했어요');
  }

  function copyText(text, okMsg) {
    var done = function () { toast(okMsg || '복사했어요'); };
    var fallback = function () {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      if (ok) done(); else showLinkBox(text);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();
  }

  function showLinkBox(text) {
    modalResolve = null;
    $('#modalBody').innerHTML =
      '<h3>주소를 직접 복사해 주세요</h3>' +
      '<p>아래 주소를 길게 누르거나 Ctrl+C로 복사하세요.</p>' +
      '<input id="linkBox" class="linkbox" readonly value="' + esc(text) + '">' +
      '<div class="mrow" style="margin-top:14px"><button type="button" class="btn primary wide" data-m="0">닫기</button></div>';
    $('#modal').hidden = false;
    var box = $('#linkBox');
    if (box) { box.focus(); box.select(); }
  }

  /* ---------------- 명단·잔액을 주소(#d=)에 담기 ---------------- */

  function b64u(u8) {
    var s = '';
    for (var i = 0; i < u8.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    }
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function unb64u(str) {
    var s = String(str).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
    while (s.length % 4) s += '=';
    var bin = atob(s);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function encodeState() {
    var data = { v: 1, s: S.students.map(function (s) { return [s.name, s.bal]; }) };
    return 'p' + b64u(new TextEncoder().encode(JSON.stringify(data)));
  }

  function decodeState(payload) {
    var kind = payload.charAt(0);
    var body;
    if (kind === 'z' || kind === 'p') { body = payload.slice(1); }
    else { kind = 'p'; body = payload; }
    var bytes = unb64u(body);
    var parse = function (bytes) {
      var obj = JSON.parse(new TextDecoder().decode(bytes));
      var list = obj && Array.isArray(obj.s) ? obj.s : [];
      var students = [];
      list.forEach(function (it, i) {
        if (!it) return;
        var name = Array.isArray(it) ? it[0] : it.name;
        var bal = Array.isArray(it) ? it[1] : it.bal;
        name = String(name == null ? '' : name).trim().slice(0, 20);
        bal = Math.round(Number(bal));
        if (!name) return;
        students.push({ name: name, bal: isFinite(bal) && bal > 0 ? bal : 0 });
      });
      return students;
    };
    if (kind !== 'z') return parse(bytes);
    if (!window.DecompressionStream) throw new Error('decompress unavailable');
    return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')))
      .arrayBuffer().then(function (buf) { return parse(new Uint8Array(buf)); });
  }

  /* 주소창 #d= 를 지금 상태로 맞춥니다(히스토리는 쌓지 않음) */
  function syncHash() {
    var payload;
    try { payload = encodeState(); } catch (e) { return; }
    var next = location.href.split('#')[0] + '#d=' + payload;
    try {
      if (location.href !== next) history.replaceState(null, '', next);
    } catch (e) {
      try { location.replace(next); } catch (e2) { /* 주소를 못 바꿔도 동작에는 지장 없음 */ }
    }
  }

  function hashPayload() {
    var m = /(?:^#|&)d=([A-Za-z0-9\-_]+)/.exec(location.hash || '');
    return m ? m[1] : null;
  }

  function isPristine() {
    if (S.groups.length) return false;
    for (var i = 0; i < S.students.length; i++) {
      if (S.students[i].bal !== 0) return false;
      if (S.students[i].name !== (i + 1) + '번') return false;
    }
    return true;
  }

  function hydrateFromHash() {
    var payload = hashPayload();
    if (!payload) { if (!isPristine()) syncHash(); return; }
    var apply = function (students) {
      var sum = students.reduce(function (a, s) { return a + s.bal; }, 0);
      var same = students.length === S.students.length && students.every(function (s, i) {
        return S.students[i] && S.students[i].name === s.name && S.students[i].bal === s.bal;
      });
      if (same) { syncHash(); return; }
      var open = function () {
        var sound = S.sound;
        S = {
          v: 1,
          students: students.map(function (s, i) { return { id: 's' + (i + 1), name: s.name, bal: s.bal }; }),
          groups: [],
          seq: students.length + 1,
          sound: sound,
          createdAt: Date.now()
        };
        save(); render();
        toast('주소에서 ' + students.length + '명 · ' + won(sum) + '원을 불러왔어요');
      };
      if (isPristine()) { open(); return; }
      ask({
        title: '주소에 담긴 명단을 불러올까요?',
        msg: students.length + '명 · 총 잔액 ' + won(sum) + '원\n지금 이 브라우저에 있는 명단·잔액·내역은 덮어써져요.',
        ok: '불러오기',
        cancel: '그냥 두기',
        danger: true
      }).then(function (ok) {
        if (ok) open();
        else toast('주소는 그대로 두었어요. 다시 열면 또 물어봐요', { ms: 4000 });
      });
    };
    var fail = function () {
      toast('주소에 담긴 명단을 읽지 못했어요');
      try { history.replaceState(null, '', location.href.split('#')[0]); } catch (e) { /* noop */ }
      syncHash();
    };
    var result;
    try { result = decodeState(payload); } catch (e) { fail(); return; }
    if (result && typeof result.then === 'function') {
      result.then(function (students) {
        if (!students || !students.length) fail(); else apply(students);
      }, fail);
    } else if (result && result.length) {
      apply(result);
    } else fail();
  }

  /* ---------------- 엑셀 · CSV 명단 읽기 ---------------- */

  var NAME_HEAD = /^(이\s*름|성\s*명|학생\s*이름|학생명|학\s*생|name|student|student\s*name)$/i;
  var LABEL_HEAD = /^(번\s*호|연\s*번|no\.?|#|반|성\s*별|금\s*액|잔\s*액|비\s*고|메\s*모|amount|balance|note|class)$/i;

  function cellText(v) {
    return String(v == null ? '' : v).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /* UTF-8 / UTF-16 / EUC-KR(CP949) 자동 판별 */
  function decodeBytes(u8) {
    if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) {
      return new TextDecoder('utf-8').decode(u8.subarray(3));
    }
    if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) {
      return new TextDecoder('utf-16le').decode(u8.subarray(2));
    }
    if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) {
      return new TextDecoder('utf-16be').decode(u8.subarray(2));
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(u8);
    } catch (e) {
      try { return new TextDecoder('euc-kr').decode(u8); }
      catch (e2) { return new TextDecoder('utf-8').decode(u8); }
    }
  }

  function parseDelimited(text) {
    text = String(text).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
    var head = text.split('\n').slice(0, 8).join('\n');
    var cand = [[',', (head.match(/,/g) || []).length], ['\t', (head.match(/\t/g) || []).length], [';', (head.match(/;/g) || []).length]];
    cand.sort(function (a, b) { return b[1] - a[1]; });
    var delim = cand[0][1] > 0 ? cand[0][0] : ',';
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (q) {
        if (ch === '"') {
          if (text.charAt(i + 1) === '"') { cell += '"'; i++; }
          else q = false;
        } else cell += ch;
        continue;
      }
      if (ch === '"') { q = true; continue; }
      if (ch === delim) { row.push(cell); cell = ''; continue; }
      if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
      cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  function cleanGrid(rows) {
    return (rows || []).map(function (r) { return (r || []).map(cellText); })
      .filter(function (r) { return r.some(function (c) { return c !== ''; }); });
  }

  function looksNumber(v) {
    return /^[-+]?[\d,]+(\.\d+)?\s*$/.test(v);
  }

  function guessLayout(rows) {
    var first = rows[0] || [];
    var col = -1, skip = 0;
    for (var i = 0; i < first.length; i++) {
      if (NAME_HEAD.test(first[i])) { col = i; skip = 1; break; }
    }
    if (col < 0 && rows.length > 1 && first.some(function (c) { return c && LABEL_HEAD.test(c); })) skip = 1;
    var data = rows.slice(skip);
    if (col < 0) {
      col = 0;
      for (var j = 0; j < (data[0] || []).length; j++) { if (data[0][j]) { col = j; break; } }
    }
    var vals = data.map(function (r) { return r[col] || ''; }).filter(Boolean);
    if (vals.length && vals.every(looksNumber)) {
      for (var k = 0; k < (data[0] || []).length; k++) {
        if (k === col) continue;
        var alt = data.map(function (r) { return r[k] || ''; }).filter(Boolean);
        if (alt.length && alt.every(function (v) { return !looksNumber(v); })) { col = k; break; }
      }
    }
    return { col: col, skip: skip };
  }

  function nameListFrom(rows, col, skip) {
    var out = [];
    rows.slice(skip).forEach(function (r) {
      var v = cellText(r[col]);
      if (!v) return;
      v = v.replace(/^\d{1,3}[.)]\s+/, '').trim();
      if (v) out.push(v.slice(0, 20));
    });
    return out;
  }

  function colLetter(i) {
    var s = '';
    i = Number(i) || 0;
    do { s = String.fromCharCode(65 + (i % 26)) + s; i = Math.floor(i / 26) - 1; } while (i >= 0);
    return s;
  }

  function readSheetFile(file) {
    if (!file) return;
    var name = String(file.name || '');
    var isCsv = /\.(csv|txt)$/i.test(name) || /csv|text\/plain/.test(String(file.type || ''));
    var fail = function () { toast('파일을 읽지 못했어요. 다른 파일로 다시 해 보세요'); };
    file.arrayBuffer().then(function (buf) {
      var u8 = new Uint8Array(buf);
      if (!u8.length) return fail();
      if (isCsv) { showNamePreview(parseDelimited(decodeBytes(u8)), name); return; }
      if (typeof XLSX === 'undefined') {
        toast('엑셀 읽기 기능을 불러오지 못했어요. 인터넷이 되는 곳에서 한 번 열어 주세요');
        return;
      }
      var wb = XLSX.read(u8, { type: 'array' });
      var sheetName = (wb.SheetNames || []).filter(function (n) {
        var ws = wb.Sheets[n];
        return ws && XLSX.utils.sheet_to_json(ws, { header: 1 }).length;
      })[0] || wb.SheetNames[0];
      var ws = wb.Sheets[sheetName];
      if (!ws) return fail();
      var rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: false });
      showNamePreview(rows, name);
    }).catch(fail);
  }

  function showNamePreview(rawRows, fileName) {
    var rows = cleanGrid(rawRows);
    if (!rows.length) return toast('파일에서 읽을 내용이 없어요');
    var lay = guessLayout(rows);
    var maxCols = rows.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
    var opts = '';
    for (var i = 0; i < Math.min(maxCols, 12); i++) {
      var sample = '';
      for (var k = 0; k < rows.length && k < 6; k++) { if (rows[k][i]) { sample = rows[k][i]; break; } }
      opts += '<option value="' + i + '"' + (i === lay.col ? ' selected' : '') + '>' + colLetter(i) + '열' +
        (sample ? ' · ' + esc(sample.slice(0, 10)) : ' (비어 있음)') + '</option>';
    }
    showSheet(
      '<div class="sh-head">' +
        '<div class="who"><h2>명단 미리보기</h2></div>' +
        '<button type="button" class="x" data-act="close" aria-label="닫기">✕</button>' +
      '</div>' +
      '<p class="hint" style="margin:2px 0 10px">' + esc(fileName) + ' · 이 브라우저 안에서만 읽었어요</p>' +
      '<div class="kv"><span>이름이 있는 열</span><select id="pvCol" class="sel">' + opts + '</select></div>' +
      '<label class="chk"><input type="checkbox" id="pvHead"' + (lay.skip ? ' checked' : '') + '> 첫 줄은 제목줄이라 빼기</label>' +
      '<p class="count">읽은 이름 <b id="pvCount">0</b>명</p>' +
      '<div class="pvlist" id="pvList"></div>' +
      '<div class="row2"><button type="button" class="btn wide" data-act="close">취소</button>' +
        '<button type="button" class="btn primary wide" data-act="pv-apply">이 이름들로 적용</button></div>' +
      '<p class="hint" style="margin-top:10px">이름이 다른 열에 있으면 위에서 열을 바꿔 보세요. 적용하면 지금 명단이 이 이름들로 바뀌어요.</p>'
    );
    var sel = $('#pvCol'), chk = $('#pvHead'), listEl = $('#pvList'), cntEl = $('#pvCount');
    var current = function () { return nameListFrom(rows, Number(sel.value) || 0, chk && chk.checked ? 1 : 0); };
    var paint = function () {
      var names = current();
      if (cntEl) cntEl.textContent = names.length;
      listEl.innerHTML = names.length
        ? names.slice(0, 10).map(function (n2, idx) {
            return '<div class="pvrow"><span class="pi">' + (idx + 1) + '</span>' + esc(n2) + '</div>';
          }).join('') + (names.length > 10 ? '<div class="pvmore">… 외 ' + (names.length - 10) + '명</div>' : '')
        : '<div class="pvmore">이 열에서는 이름을 찾지 못했어요. 다른 열을 골라 보세요.</div>';
      var btn = $('#sheetBody [data-act="pv-apply"]');
      if (btn) btn.disabled = names.length === 0;
    };
    if (sel) sel.addEventListener('change', paint);
    if (chk) chk.addEventListener('change', paint);
    paint();
    var applyBtn = $('#sheetBody [data-act="pv-apply"]');
    if (applyBtn) applyBtn.addEventListener('click', function () { applyNameList(current()); });
  }

  /* ---------------- events ---------------- */

  document.addEventListener('click', function (e) {
    var card = e.target.closest('.card[data-sid]');
    if (card) { openPay(card.getAttribute('data-sid')); return; }

    var actEl = e.target.closest('[data-act]');
    var undoEl = e.target.closest('[data-undo]');
    var payEl = e.target.closest('[data-pay]');
    var adjEl = e.target.closest('[data-adj]');
    var bsetEl = e.target.closest('[data-bset]');
    var baddEl = e.target.closest('[data-badd]');

    if (undoEl) { undoGroup(undoEl.getAttribute('data-undo')); return; }
    if (payEl) {
      var sid = currentSid();
      if (sid) pay(sid, Number(payEl.getAttribute('data-pay')));
      return;
    }
    if (adjEl) {
      var sid2 = currentSid();
      if (sid2) charge(sid2, Number(adjEl.getAttribute('data-adj')));
      return;
    }
    if (bsetEl) { batchSet(Number(bsetEl.getAttribute('data-bset'))); return; }
    if (baddEl) { batchAdd(Number(baddEl.getAttribute('data-badd'))); return; }

    if (!actEl) return;
    var act = actEl.getAttribute('data-act');

    if (act === 'close') { closeSheet(); return; }
    if (act === 'pay-custom') {
      var s3 = currentSid();
      var v = $('#payInput') ? $('#payInput').value : '';
      if (s3) pay(s3, v);
      return;
    }
    if (act === 'set-bal') {
      var s4 = currentSid();
      var v2 = $('#balInput') ? $('#balInput').value : '';
      if (s4) setBalance(s4, v2);
      return;
    }
    if (act === 'toggle-adj') {
      var adj = $('.adj');
      var open = actEl.getAttribute('aria-expanded') === 'true';
      adj.hidden = open;
      actEl.setAttribute('aria-expanded', open ? 'false' : 'true');
      return;
    }
    if (act === 'bset-custom') { batchSet($('#bsetInput') ? $('#bsetInput').value : ''); return; }
    if (act === 'badd-custom') { batchAdd($('#baddInput') ? $('#baddInput').value : ''); return; }
    if (act === 'reset-bal') { resetBalances(); return; }
    if (act === 'apply-names') { applyNames(); return; }
    if (act === 'import-sheet') { var si = $('#sheetInput'); if (si) si.click(); return; }
    if (act === 'export') { exportJSON(); return; }
    if (act === 'import') { var fi = $('#fileInput'); if (fi) fi.click(); return; }
    if (act === 'reset-all') { resetAll(); return; }
    if (act === 'copy-url') { copyUrl(); return; }
    if (act === 'sound') {
      S.sound = !S.sound;
      actEl.setAttribute('aria-pressed', S.sound ? 'true' : 'false');
      save();
      if (S.sound) beep(880, 0.08);
      return;
    }
    if (act === 'noop') return;
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || !t.id) return;
    if (t.id !== 'fileInput' && t.id !== 'sheetInput') return;
    var id = t.id;
    var f = t.files && t.files[0];
    t.value = '';
    if (id === 'sheetInput') readSheetFile(f);
    else importJSON(f);
  });

  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-close]')) closeSheet();
    if (e.target.closest('[data-m]')) answerModal(e.target.closest('[data-m]').getAttribute('data-m') === '1');
  });

  function currentSid() {
    if (sheetSid && findStudent(sheetSid)) return sheetSid;
    return null;
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (!('#modal').hidden) { answerModal(false); return; }
      if (!('#sheet').hidden) closeSheet();
      return;
    }
    if ((e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey) && e.shiftKey) {
      e.preventDefault();
      undoLast();
    }
  });

  ['bBatch', 'bUndo', 'bHist', 'bSet'].forEach(function (id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('click', function () {
      if (id === 'bBatch') openBatch();
      else if (id === 'bUndo') undoLast();
      else if (id === 'bHist') openHistory();
      else if (id === 'bSet') openSettings();
    });
  });

  window.addEventListener('hashchange', function () {
    var p = hashPayload();
    if (!p) return;
    var mine = null;
    try { mine = encodeState(); } catch (e) { mine = null; }
    if (mine && p === mine) return;
    hydrateFromHash();
  });

  window.addEventListener('resize', scheduleLayout);
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(function () { scheduleLayout(); });
    ro.observe($('#grid'));
  }

  /* ---------------- boot ---------------- */

  (function boot() {
    render();
    requestAnimationFrame(layout);
    setTimeout(layout, 120);
    hydrateFromHash();
    if (!S.groups.length && totalBal() === 0) {
      setTimeout(function () {
        toast('먼저 [일괄 부여]로 전원 시작 금액을 정해 주세요', { ms: 6000 });
      }, 500);
    }
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
  })();
})();
