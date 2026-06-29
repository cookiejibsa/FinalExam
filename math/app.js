/* app.js — 시험 진행 / 채점 / 저장 / 그래프 / 틀린 유형 */
(function () {
  'use strict';
  const { DEFS, EXAM_COUNT } = window.PROBLEMS;
  const STORE_KEY = 'mathExam:v1';
  const $ = sel => document.querySelector(sel);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

  /* ---------- 저장소 ---------- */
  function load() { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || { exams: {} }; } catch (e) { return { exams: {} }; } }
  function save(d) { localStorage.setItem(STORE_KEY, JSON.stringify(d)); }

  // 시험지 1 폐기 + 번호 1씩 당기기: 저장된 기록을 한 번만 옛 2~5 → 새 1~4 로 이전한다.
  function migrateDropExam1() {
    const MK = 'mathExam:migrated:dropExam1';
    if (localStorage.getItem(MK)) return;
    const d = load(); const old = d.exams || {};
    const ne = {};
    for (let k = 1; k <= 4; k++) if (old[k + 1]) ne[k] = old[k + 1];   // 옛 (k+1) → 새 k, 옛 1은 버림
    d.exams = ne; save(d);
    localStorage.setItem(MK, '1');
  }
  // 통계(최고점/추이/응시횟수)에는 '전체 시험' 응시만 사용하고, '틀린 문제 다시 풀기'(partial)는 제외한다.
  function fullAttempts(exam) { return (load().exams[exam] || []).filter(a => !a.partial); }
  function bestOf(exam) { const h = fullAttempts(exam); return h.length ? Math.max(...h.map(a => a.score)) : null; }
  function latestOf(exam) { const h = fullAttempts(exam); return h.length ? h[h.length - 1].score : null; }
  function lastFull(exam) { const h = fullAttempts(exam); return h.length ? h[h.length - 1] : null; }

  /* ---------- 채점용 정규화 ---------- */
  function norm(s) {
    return String(s).toLowerCase()
      .replace(/\s+/g, '')
      .replace(/[−–—]/g, '-')
      .replace(/[×·*]/g, '')
      .replace(/\\/g, '')
      .replace(/cm\^?2?/g, '').replace(/개|가지|원|점/g, '');
  }
  function eqNum(a, b) {
    const fa = toNum(a), fb = toNum(b);
    return fa != null && fb != null && Math.abs(fa - fb) < 1e-9;
  }
  function toNum(s) {
    s = String(s).replace(/\s/g, '');
    if (/^-?\d+\/\d+$/.test(s)) { const [p, q] = s.split('/').map(Number); return p / q; }
    if (/^-?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
    return null;
  }
  function checkBlank(user, blank) {
    const u = norm(user);
    if (u === '') return false;
    for (const acc of blank.accept) { if (norm(acc) === u) return true; }
    // 숫자/분수 동등 비교
    for (const acc of blank.accept) { if (eqNum(user, acc)) return true; }
    return false;
  }

  /* ---------- 상태 ---------- */
  let cur = null;           // {exam, items:[{def,gen,inputs:[el]}], startTime, timerId}
  const app = $('#app');

  /* ======================= 화면: 홈 ======================= */
  function renderHome() {
    stopTimer();
    app.innerHTML = '';
    const intro = el('div', 'card');
    intro.innerHTML = `<h2>📐 수학 시험지 (총 ${DEFS.length}유형 · 시험지 ${EXAM_COUNT}개)</h2>
      <p class="muted">원본 문제집의 <b>개념(유형)</b>은 그대로 유지하되, 숫자만 바꾼 클론이 아니라
      같은 개념을 다른 방식으로 묻는 새 문제로 재구성했습니다.
      시험지를 골라 풀면 <b>시간 측정 · 자동 채점 · 점수 저장 · 향상 그래프 · 틀린 유형 분석</b>이 제공됩니다.</p>`;
    app.appendChild(intro);

    const sel = el('div', 'card');
    sel.innerHTML = '<h2>시험지 선택</h2>';
    const grid = el('div', 'exam-grid');
    for (let i = 1; i <= EXAM_COUNT; i++) {
      const best = bestOf(i), cnt = fullAttempts(i).length;
      const tile = el('div', 'exam-tile');
      tile.innerHTML = `<div class="num">시험지 ${i}</div>` +
        (best != null
          ? `<div class="best">${best}<small>점</small></div><div class="cnt">최고점 · 응시 ${cnt}회</div>`
          : `<div class="dash">미응시</div><div class="cnt">아직 풀지 않음</div>`);
      tile.onclick = () => (bestOf(i) != null ? reviewExam(i) : startExam(i));
      grid.appendChild(tile);
    }
    sel.appendChild(grid);
    app.appendChild(sel);

    renderDashboard(app);

    const tools = el('div', 'card center');
    tools.innerHTML = '<button class="btn ghost sm" id="reset">🗑 모든 기록 초기화</button>';
    tools.querySelector('#reset').onclick = () => {
      if (confirm('저장된 모든 점수·기록을 삭제할까요? 되돌릴 수 없습니다.')) {
        localStorage.removeItem(STORE_KEY);
        renderHome();
      }
    };
    app.appendChild(tools);

    const foot = el('footer', null, '점수는 이 브라우저(localStorage)에 저장됩니다.');
    app.appendChild(foot);
  }

  /* ======================= 대시보드(그래프+틀린유형) ======================= */
  function renderDashboard(root) {
    const data = load();
    const hasAny = Object.values(data.exams).some(h => h && h.length);
    const dash = el('div', 'card');
    dash.innerHTML = '<h2>📈 시험지별 점수 · 향상 그래프</h2>';
    if (!hasAny) {
      dash.appendChild(el('p', 'muted', '아직 응시 기록이 없습니다. 시험지를 풀면 그래프가 표시됩니다.'));
      root.appendChild(dash);
      return;
    }
    const cv = el('canvas'); cv.width = 860; cv.height = 320;
    dash.appendChild(cv);
    dash.appendChild(el('div', 'legend',
      '<span><i class="dot" style="background:#38bdf8"></i>시험지별 최고점</span>' +
      '<span><i class="dot" style="background:#818cf8"></i>전체 응시 순서(향상 추이)</span>'));
    root.appendChild(dash);
    drawChart(cv);

    // 틀린 유형 집계(전체 누적)
    const agg = aggregateWrong(data);
    const wc = el('div', 'card');
    wc.innerHTML = '<h2>❌ 자주 틀리는 유형 (전체 누적)</h2>';
    if (!agg.length) { wc.appendChild(el('p', 'muted', '틀린 기록이 없습니다. 완벽해요!')); }
    else agg.forEach(c => wc.appendChild(catBlock(c)));
    root.appendChild(wc);
  }

  function aggregateWrong(data) {
    // 같은 유형(카테고리)끼리 묶고 개수 표시
    const byCat = {};
    Object.values(data.exams).forEach(h => (h || []).forEach(a => {
      if (a.partial) return;   // '틀린 문제 다시 풀기' 연습은 누적 분석에서 제외
      (a.wrong || []).forEach(w => {
        byCat[w.cat] = byCat[w.cat] || { cat: w.cat, count: 0, names: {} };
        byCat[w.cat].count++;
        byCat[w.cat].names[w.name] = (byCat[w.cat].names[w.name] || 0) + 1;
      });
    }));
    return Object.values(byCat).sort((a, b) => b.count - a.count);
  }
  function catBlock(c) {
    const b = el('div', 'wrong-cat');
    const names = Object.entries(c.names).sort((a, b) => b[1] - a[1])
      .map(([nm, k]) => `<li>${nm} <span class="muted">— ${k}회</span></li>`).join('');
    b.innerHTML = `<div class="ch"><b>${c.cat}</b><span class="badge">${c.count}회 틀림</span></div><ul>${names}</ul>`;
    return b;
  }

  function drawChart(cv) {
    const ctx = cv.getContext('2d');
    const W = cv.width, H = cv.height, padL = 46, padB = 40, padT = 20, padR = 16;
    const data = load();
    ctx.clearRect(0, 0, W, H);
    const plotW = W - padL - padR, plotH = H - padT - padB;

    // y축 범위: 평균을 가운데에 두고, 폭은 [최하점-20, 최고점+20]을 포함하도록 (전체 응시 기준)
    const allScores = [];
    Object.values(data.exams).forEach(h => (h || []).forEach(a => { if (!a.partial) allScores.push(a.score); }));
    let yMin = 0, yMax = 100, avg = 50;
    if (allScores.length) {
      const mn = Math.min(...allScores), mx = Math.max(...allScores);
      avg = allScores.reduce((s, v) => s + v, 0) / allScores.length;
      const half = Math.max(avg - (mn - 20), (mx + 20) - avg);
      yMin = avg - half; yMax = avg + half;
    }
    if (yMax - yMin < 1) { yMin -= 20; yMax += 20; }
    yMin = Math.max(0, yMin); yMax = Math.min(100, yMax);   // 0~100 범위를 벗어나지 않게
    const map = v => padT + plotH * (1 - (v - yMin) / (yMax - yMin));

    // 가로 눈금선 (동적)
    ctx.strokeStyle = '#243049'; ctx.fillStyle = '#64748b'; ctx.font = '12px sans-serif'; ctx.lineWidth = 1;
    const N = 5;
    for (let k = 0; k <= N; k++) {
      const v = yMin + (yMax - yMin) * k / N;
      const y = map(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.fillText(Math.round(v), 12, y + 4);
    }
    // 평균선 (가운데, 점선)
    if (allScores.length) {
      const y = map(avg);
      ctx.save(); ctx.strokeStyle = '#64748b'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.fillStyle = '#94a3b8'; ctx.font = '11px sans-serif';
      ctx.fillText('평균 ' + Math.round(avg), W - padR - 60, y - 5); ctx.restore();
    }
    // 시험지별 최고점 (파랑)
    const xsBest = [];
    for (let i = 1; i <= EXAM_COUNT; i++) {
      const x = padL + plotW * ((i - 0.5) / EXAM_COUNT);
      xsBest.push({ x, v: bestOf(i), i });
      ctx.fillStyle = '#64748b';
      ctx.fillText('시험' + i, x - 16, H - padB + 20);
    }
    drawLine(ctx, xsBest.filter(p => p.v != null), '#38bdf8', map);
    // 전체 응시 순서 (보라) — 향상 추이 (전체 응시만)
    let seq = [];
    Object.keys(data.exams).sort().forEach(k => (data.exams[k] || []).forEach(a => { if (!a.partial) seq.push(a); }));
    seq.sort((a, b) => a.t - b.t);
    if (seq.length > 1) {
      const pts = seq.map((a, idx) => ({ x: padL + plotW * idx / (seq.length - 1), v: a.score }));
      drawLine(ctx, pts, '#818cf8', map, true);
    }
  }
  function drawLine(ctx, pts, color, map, dashed) {
    if (!pts.length) return;
    ctx.save();
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 2.4;
    if (dashed) ctx.setLineDash([6, 5]);
    ctx.beginPath();
    pts.forEach((p, i) => {
      const y = map(p.v);
      i ? ctx.lineTo(p.x, y) : ctx.moveTo(p.x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    pts.forEach(p => {
      const y = map(p.v);
      ctx.beginPath(); ctx.arc(p.x, y, 4, 0, 7); ctx.fill();
      ctx.fillStyle = '#e2e8f0'; ctx.font = 'bold 11px sans-serif';
      ctx.fillText(p.v, p.x - 8, y - 9); ctx.fillStyle = color;
    });
    ctx.restore();
  }

  /* ======================= 시험 진행 ======================= */
  function startExam(exam, onlyIds) {
    stopTimer();
    const n = exam - 1;
    const ids = (onlyIds && onlyIds.length) ? new Set(onlyIds) : null;
    const defsToUse = ids ? DEFS.filter(d => ids.has(d.id)) : DEFS;
    cur = { exam, items: [], startTime: Date.now(), timerId: null, partial: !!ids };
    app.innerHTML = '';

    const bar = el('div', 'exam-bar');
    bar.innerHTML = `<div class="row"><button class="btn ghost sm" id="back">← 목록</button>
      <b>시험지 ${exam}${ids ? ' · 틀린 문제 다시 풀기' : ''}</b></div>
      <div class="timer" id="timer">00:00</div>
      <div class="row"><span class="progress" id="prog"></span>
      <button class="btn" id="submit">제출하고 채점</button></div>`;
    app.appendChild(bar);

    const list = el('div');
    defsToUse.forEach((def, idx) => {
      const g = def.gen(n);
      const q = el('div', 'q'); q.dataset.idx = idx;
      const inputs = [];
      const head = el('div', 'qhead');
      head.innerHTML = `<span class="qno">${idx + 1}</span><span class="qcat">${def.cat}</span><span class="qname">${def.name}</span><span class="state"></span>`;
      q.appendChild(head);
      q.appendChild(el('div', 'prompt', g.prompt));
      g.blanks.forEach(bl => {
        const row = el('div', 'blank');
        const lab = el('label', null, bl.label);
        row.appendChild(lab);
        let inp;
        if (bl.kind === 'select') {
          inp = el('select');
          inp.appendChild(el('option', null, '— 선택 —')).value = '';
          bl.options.forEach(o => { const op = el('option', null, o); op.value = o; inp.appendChild(op); });
        } else {
          inp = el('input'); inp.type = 'text'; inp.placeholder = '답 입력';
          inp.autocomplete = 'off';
        }
        row.appendChild(inp);
        inputs.push({ inp, blank: bl });
        q.appendChild(row);
      });
      list.appendChild(q);
      cur.items.push({ def, qEl: q, inputs });
    });
    app.appendChild(list);

    const bottom = el('div', 'center');
    bottom.innerHTML = '<button class="btn alt" id="submit2">제출하고 채점</button>';
    app.appendChild(bottom);

    $('#back').onclick = () => { if (confirm('목록으로 나가면 현재 풀이가 사라집니다. 계속할까요?')) renderHome(); };
    $('#submit').onclick = grade;
    $('#submit2').onclick = grade;
    updateProgress();
    list.addEventListener('input', updateProgress);
    list.addEventListener('change', updateProgress);

    // 엔터 → 다음 입력칸으로 포커스 이동 + 자동 스크롤
    const flat = cur.items.flatMap(it => it.inputs.map(x => x.inp));
    list.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      const i = flat.indexOf(e.target);
      if (i === -1) return;
      e.preventDefault();
      const next = flat[i + 1];
      if (next) {
        next.focus();
        next.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        // 마지막 칸에서 엔터 → 제출 버튼으로
        const sub = $('#submit'); if (sub) { sub.focus(); sub.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      }
    });

    startTimer();
    typeset();
    window.scrollTo(0, 0);
  }

  function updateProgress() {
    if (!cur) return;
    let filled = 0, total = 0, doneQ = 0;
    cur.items.forEach(it => {
      let f = 0;
      it.inputs.forEach(x => {
        total++;
        const has = x.inp.value.trim() !== '';
        if (has) { filled++; f++; }
        x.inp.classList.toggle('has-val', has);
      });
      // 채점이 끝난 문제(정답/오답)는 건드리지 않음
      if (!it.qEl.classList.contains('correct') && !it.qEl.classList.contains('wrong')) {
        const all = f === it.inputs.length;
        it.qEl.classList.toggle('answered', all);
        it.qEl.classList.toggle('partial', f > 0 && !all);
        const st = it.qEl.querySelector('.state');
        if (st) { st.className = 'state ' + (all ? 's-done' : f > 0 ? 's-partial' : ''); st.textContent = all ? '작성 완료' : f > 0 ? '작성 중' : ''; }
      }
      if (f === it.inputs.length) doneQ++;
    });
    const p = $('#prog'); if (p) p.textContent = `입력 ${filled}/${total} · 푼 문제 ${doneQ}/${cur.items.length}`;
  }

  /* ---------- 타이머 ---------- */
  function startTimer() {
    const t = $('#timer');
    cur.timerId = setInterval(() => {
      const s = Math.floor((Date.now() - cur.startTime) / 1000);
      const mm = String(Math.floor(s / 60)).padStart(2, '0');
      const ss = String(s % 60).padStart(2, '0');
      if (t) t.textContent = `${mm}:${ss}`;
    }, 250);
  }
  function stopTimer() { if (cur && cur.timerId) { clearInterval(cur.timerId); cur.timerId = null; } }

  /* ---------- 채점 ---------- */
  function grade() {
    if (!cur) return;
    stopTimer();
    const elapsed = Math.floor((Date.now() - cur.startTime) / 1000);
    let correct = 0;
    const wrong = [];
    const answers = {};
    cur.items.forEach(it => {
      answers[it.def.id] = it.inputs.map(x => x.inp.value);
      const ok = it.inputs.every(x => checkBlank(x.inp.value, x.blank));
      it.qEl.classList.remove('correct', 'wrong', 'partial', 'answered');
      it.qEl.classList.add(ok ? 'correct' : 'wrong');
      const stState = it.qEl.querySelector('.state'); if (stState) stState.remove();
      // 헤드에 태그 + 정답 표시
      const oldTag = it.qEl.querySelector('.tag'); if (oldTag) oldTag.remove();
      it.qEl.querySelector('.qhead').appendChild(el('span', 'tag ' + (ok ? 'ok' : 'bad'), ok ? '정답' : '오답'));
      it.inputs.forEach(x => {
        x.inp.disabled = true;
        const prev = x.inp.parentElement.querySelector('.ansline'); if (prev) prev.remove();
        if (!checkBlank(x.inp.value, x.blank))
          x.inp.parentElement.appendChild(el('span', 'ansline', '정답: ' + x.blank.answer));
      });
      if (ok) correct++;
      else wrong.push({ id: it.def.id, cat: it.def.cat, name: it.def.name });
    });
    const total = cur.items.length;
    const score = Math.round(correct / total * 100);

    // 저장
    const data = load();
    data.exams[cur.exam] = data.exams[cur.exam] || [];
    data.exams[cur.exam].push({ t: Date.now(), score, correct, total, elapsed, wrong, answers, partial: cur.partial });
    save(data);

    showResult(cur.exam, { score, correct, total, elapsed, wrong });
    typeset();
  }

  /* ======================= 결과 ======================= */
  function showResult(exam, r) {
    const card = el('div', 'card');
    const mm = String(Math.floor(r.elapsed / 60)).padStart(2, '0');
    const ss = String(r.elapsed % 60).padStart(2, '0');
    card.innerHTML = `<h2>✅ 시험지 ${exam} 채점 결과</h2>
      <div class="score-big">${r.score}<small> / 100점</small></div>
      <div class="result-meta">
        <span>맞은 문제 ${r.correct} / ${r.total}</span>
        <span>걸린 시간 ${mm}:${ss}</span>
        <span>최고점 ${bestOf(exam)}점</span>
      </div>
      <div class="row center" style="justify-content:center;margin-top:14px">
        <button class="btn" id="retry">${r.wrong.length ? '틀린 문제 다시 풀기' : '다시 풀기'}</button>
        <button class="btn ghost" id="home">목록 / 그래프 보기</button>
      </div>`;
    app.insertBefore(card, app.children[1]);

    // 이번 시험 틀린 유형 (같은 유형 묶기 + 개수)
    const wc = el('div', 'card');
    wc.innerHTML = '<h2>❌ 이번 시험에서 틀린 유형</h2>';
    if (!r.wrong.length) wc.appendChild(el('p', 'muted', '모두 맞혔습니다! 🎉'));
    else {
      const byCat = {};
      r.wrong.forEach(w => { byCat[w.cat] = byCat[w.cat] || { cat: w.cat, count: 0, names: {} }; byCat[w.cat].count++; byCat[w.cat].names[w.name] = (byCat[w.cat].names[w.name] || 0) + 1; });
      Object.values(byCat).sort((a, b) => b.count - a.count).forEach(c => wc.appendChild(catBlock(c)));
    }
    app.insertBefore(wc, app.children[2]);

    $('#retry').onclick = () => startExam(exam, r.wrong.map(w => w.id));
    $('#home').onclick = renderHome;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ======================= 채점 결과 복습 ======================= */
  function reviewExam(exam) {
    stopTimer();
    const n = exam - 1;
    const fulls = fullAttempts(exam);
    if (!fulls.length) return startExam(exam);   // 전체 응시 기록 없으면 새로 풀기
    const last = fulls[fulls.length - 1];
    const wrongIds = new Set((last.wrong || []).map(w => w.id));
    cur = null;
    app.innerHTML = '';

    const bar = el('div', 'exam-bar');
    bar.innerHTML = `<div class="row"><button class="btn ghost sm" id="back">← 목록</button>
      <b>시험지 ${exam} · 채점 결과</b></div>
      <div class="row"><button class="btn" id="retry">🔄 ${wrongIds.size ? '틀린 문제 다시 풀기' : '다시 풀기'}</button></div>`;
    app.appendChild(bar);

    const mm = String(Math.floor(last.elapsed / 60)).padStart(2, '0');
    const ss = String(last.elapsed % 60).padStart(2, '0');
    const card = el('div', 'card');
    card.innerHTML = `<h2>✅ 시험지 ${exam} 채점 결과 (최근 응시)</h2>
      <div class="score-big">${last.score}<small> / 100점</small></div>
      <div class="result-meta">
        <span>맞은 문제 ${last.correct} / ${last.total}</span>
        <span>걸린 시간 ${mm}:${ss}</span>
        <span>최고점 ${bestOf(exam)}점</span>
        <span>응시 ${fulls.length}회</span>
      </div>
      <p class="muted">아래는 최근 응시의 <b>내가 쓴 답</b>과 <b>정답/오답</b>입니다. 틀린 문제만 다시 풀려면 위의 <b>다시 풀기</b>를 누르세요.</p>`;
    app.appendChild(card);

    const list = el('div');
    DEFS.forEach((def, idx) => {
      const g = def.gen(n);
      const isWrong = wrongIds.has(def.id);
      const userVals = last.answers ? last.answers[def.id] : null;
      const q = el('div', 'q ' + (isWrong ? 'wrong' : 'correct'));
      const head = el('div', 'qhead');
      head.innerHTML = `<span class="qno">${idx + 1}</span><span class="qcat">${def.cat}</span><span class="qname">${def.name}</span>`;
      head.appendChild(el('span', 'tag ' + (isWrong ? 'bad' : 'ok'), isWrong ? '오답' : '정답'));
      q.appendChild(head);
      q.appendChild(el('div', 'prompt', g.prompt));
      g.blanks.forEach((bl, bi) => {
        const row = el('div', 'blank');
        row.appendChild(el('label', null, bl.label));
        const inp = el('input'); inp.type = 'text'; inp.disabled = true;
        if (userVals) {
          const uv = userVals[bi] != null ? userVals[bi] : '';
          const ok = checkBlank(uv, bl);
          inp.value = uv; inp.placeholder = '(미입력)';
          inp.style.fontWeight = '600';
          inp.style.color = ok ? '#16a34a' : '#dc2626';
          row.appendChild(inp);
          if (!ok) row.appendChild(el('span', 'ansline', '정답: ' + bl.answer));
        } else {
          // 입력값 기록이 없는 예전 응시 기록 → 정답만 표시
          inp.value = bl.answer;
          row.appendChild(inp);
          row.appendChild(el('span', 'ansline', '정답: ' + bl.answer));
        }
        q.appendChild(row);
      });
      list.appendChild(q);
    });
    app.appendChild(list);

    $('#back').onclick = renderHome;
    $('#retry').onclick = () => startExam(exam, (last.wrong || []).map(w => w.id));
    typeset();
    window.scrollTo(0, 0);
  }

  /* ---------- MathJax ---------- */
  function typeset() {
    if (window.MathJax && window.MathJax.typesetPromise) {
      window.MathJax.typesetPromise().catch(() => { });
    }
  }

  /* ---------- 초기화 ---------- */
  migrateDropExam1();
  renderHome();
})();
