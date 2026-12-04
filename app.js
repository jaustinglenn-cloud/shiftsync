// ShiftSync UI Controller
(function () {
  const S = window.ShiftSync;
  const STORAGE_KEY = 'shiftsync_v2';

  let startDateStr = '2027-01-24';
  let dayStates = {};
  let rules = S.defaultRules();
  let tapMode = 'shift';
  let undoStack = [];
  let optSolutions = [];
  let optIndex = 0;

  function loadState() {
    const fromHash = S.decodeShareHash(window.location.hash);
    if (fromHash) {
      startDateStr = fromHash.startDateStr;
      dayStates = fromHash.dayStates;
      saveState();
      return;
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.startDateStr) startDateStr = S.snapToSunday(parsed.startDateStr);
        if (parsed.dayStates) dayStates = parsed.dayStates;
        if (parsed.rules) rules = Object.assign(S.defaultRules(), parsed.rules);
        return;
      }
    } catch (e) {}

    const seed = S.defaultSeed();
    startDateStr = seed.startDateStr;
    dayStates = seed.dayStates;
    rules = seed.rules;
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ startDateStr, dayStates, rules }));
    } catch (e) {}
  }

  function pushUndo() {
    undoStack.push(JSON.stringify(dayStates));
    if (undoStack.length > 30) undoStack.shift();
    updateUndoButton();
  }

  function updateUndoButton() {
    const btn = document.getElementById('undo-btn');
    if (btn) btn.disabled = undoStack.length === 0;
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('is-visible'), 2200);
  }

  function toggleDay(iso, mode) {
    pushUndo();
    const cur = S.getState(dayStates, iso);
    if (cur === mode) {
      delete dayStates[iso];
    } else {
      dayStates[iso] = mode;
    }
    optSolutions = [];
    saveState();
    render();
  }

  function render() {
    document.getElementById('start-date').value = startDateStr;
    document.getElementById('period-range').textContent = S.fmtRange(startDateStr);

    const base = S.parseISO(startDateStr);
    const days = S.getPeriodDays(startDateStr);
    const stats = S.analyzePeriod(startDateStr, dayStates, rules);

    // Boundary shifts (-2, -1, 28)
    const carryRoot = document.getElementById('carryover-pills');
    carryRoot.innerHTML = '';
    [-2, -1, 28].forEach(off => {
      const dt = S.addDays(base, off);
      const iso = S.toISO(dt);
      const isOn = S.getState(dayStates, iso) === 'shift';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `carry-btn ${isOn ? 'is-on' : ''}`;
      btn.textContent = `${S.WDAYS[dt.getDay()]} ${S.fmtShort(dt)}`;
      btn.setAttribute('aria-pressed', String(isOn));
      btn.addEventListener('click', () => {
        pushUndo();
        if (isOn) delete dayStates[iso];
        else dayStates[iso] = 'shift';
        optSolutions = [];
        saveState();
        render();
      });
      carryRoot.appendChild(btn);
    });

    // Compact 1-row metrics bar (Weekends, Fridays, Streaks)
    const setMetric = (id, text, cls) => {
      const el = document.getElementById(id);
      el.className = `metric-inline ${cls || ''}`;
      el.querySelector('.m-val').textContent = text;
    };

    setMetric(
      'm-wknd',
      `${stats.wkndCount}/${rules.minWeekends}`,
      stats.wkndCount >= rules.minWeekends ? 'is-ok' : 'is-warn'
    );
    setMetric(
      'm-fri',
      `${stats.friCount}/${rules.minFridays}`,
      stats.friCount >= rules.minFridays ? 'is-ok' : 'is-warn'
    );

    const lens = stats.periodStreaks.map(s => s.length);
    if (lens.length === 0) {
      setMetric('m-streaks', 'None', '');
    } else if (stats.badStreaks.length === 0) {
      setMetric('m-streaks', lens.join('-'), 'is-ok');
    } else {
      setMetric('m-streaks', lens.join('-'), 'is-bad');
    }

    // Calendar grid
    const gridRoot = document.getElementById('grid-root');
    gridRoot.innerHTML = '';

    for (let w = 0; w < 4; w++) {
      const wrap = document.createElement('div');
      wrap.className = 'week-row-wrap';

      const daysRow = document.createElement('div');
      daysRow.className = 'week-days';

      for (let d = 0; d < 7; d++) {
        const idx = w * 7 + d;
        const dt = days[idx];
        const iso = S.toISO(dt);
        const st = S.getState(dayStates, iso);
        const nextIso = S.toISO(S.addDays(dt, 1));
        const isPreClass = rules.protectPreClass && S.getState(dayStates, nextIso) === 'class';
        const streakInfo = stats.streakByDay[idx];

        const cell = document.createElement('button');
        cell.type = 'button';
        let classes = `day-cell state-${st}`;
        if (st === 'off' && isPreClass) classes += ' is-preclass';
        if (streakInfo && streakInfo.bad) classes += ' is-streak-bad';
        if (st === 'shift' && isPreClass) classes += ' is-streak-bad';
        if (d === 0 || d === 6) classes += ' is-wknd-col';
        cell.className = classes;

        if (st === 'shift') {
          const prevSameRow = d > 0 && S.getState(dayStates, S.toISO(days[idx - 1])) === 'shift';
          const nextSameRow = d < 6 && S.getState(dayStates, S.toISO(days[idx + 1])) === 'shift';
          if (prevSameRow) cell.classList.add('join-left');
          if (nextSameRow) cell.classList.add('join-right');
        }

        const top = document.createElement('span');
        top.className = 'day-top';

        const num = document.createElement('span');
        num.className = 'day-num';
        num.textContent = String(dt.getDate());
        top.appendChild(num);

        if (dt.getDate() === 1 || idx === 0) {
          const mon = document.createElement('span');
          mon.className = 'day-month';
          mon.textContent = S.MONTHS[dt.getMonth()];
          top.appendChild(mon);
        }

        const tag = document.createElement('span');
        tag.className = 'day-tag';
        if (st === 'shift') tag.textContent = isPreClass ? 'Pre-cls!' : 'Shift';
        else if (st === 'class') tag.textContent = 'Class';
        else if (st === 'pto') tag.textContent = 'PTO';
        else if (st === 'booked') tag.textContent = 'Busy';
        else if (isPreClass) tag.textContent = 'Pre-cls';
        else tag.textContent = '';

        const holdBar = document.createElement('span');
        holdBar.className = 'hold-progress';

        cell.appendChild(top);
        cell.appendChild(tag);
        cell.appendChild(holdBar);

        let holdTimer = null;
        let didHold = false;
        let startX = 0;
        let startY = 0;

        const cancelHold = () => {
          if (holdTimer) {
            clearTimeout(holdTimer);
            holdTimer = null;
          }
          cell.classList.remove('is-holding');
        };

        cell.addEventListener('pointerdown', (e) => {
          if (e.button === 2) return;
          didHold = false;
          startX = e.clientX;
          startY = e.clientY;
          cell.classList.add('is-holding');
          holdTimer = setTimeout(() => {
            didHold = true;
            cell.classList.remove('is-holding');
            if (navigator.vibrate) navigator.vibrate(15);
            toggleDay(iso, 'class');
            showToast(S.getState(dayStates, iso) === 'class'
              ? `Class set (${S.fmtShort(dt)}): week target ${rules.classWeekShifts}`
              : `Cleared class (${S.fmtShort(dt)})`);
          }, 400);
        });

        cell.addEventListener('pointermove', (e) => {
          if (!holdTimer) return;
          if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
            cancelHold();
          }
        });

        cell.addEventListener('pointerup', cancelHold);
        cell.addEventListener('pointerleave', cancelHold);
        cell.addEventListener('pointercancel', cancelHold);

        cell.addEventListener('click', () => {
          if (didHold) {
            didHold = false;
            return;
          }
          if (tapMode === 'shift' && (st === 'class' || st === 'booked' || st === 'pto')) {
            toggleDay(iso, st);
          } else {
            toggleDay(iso, tapMode);
          }
        });

        cell.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          cancelHold();
          toggleDay(iso, 'class');
        });

        daysRow.appendChild(cell);
      }

      const wk = stats.weekSummary[w];
      const tally = document.createElement('div');
      tally.className = `week-tally ${wk.credited === wk.target ? 'is-ok' : wk.credited > wk.target ? 'is-bad' : ''}`;
      tally.innerHTML = `<span class="wk-dot"></span><span>${wk.credited}/${wk.target}</span>`;
      tally.title = wk.pto > 0
        ? `${wk.shifts} worked + ${wk.pto} PTO / ${wk.target} target`
        : `${wk.shifts} shifts / ${wk.target} target`;

      wrap.appendChild(daysRow);
      wrap.appendChild(tally);
      gridRoot.appendChild(wrap);
    }

    // Summary block
    const streakBar = document.getElementById('streak-bar');
    if (stats.periodStreaks.length === 0 && stats.totalPto === 0) {
      streakBar.innerHTML = '<span>Tap any day to place a shift, or run Auto-Optimize.</span>';
    } else {
      const blocksText = stats.periodStreaks.length > 0
        ? stats.periodStreaks.map(st => {
            const a = S.addDays(base, st[0]);
            const b = S.addDays(base, st[st.length - 1]);
            const label = st.length === 1 ? S.fmtShort(a) : `${S.fmtShort(a)}-${S.fmtShort(b)}`;
            return `${label} (${st.length})`;
          }).join(' · ')
        : 'None';

      const issues = [];
      if (stats.badStreaks.length > 0) issues.push('Has 1-day solo or 4+ streak');
      if (stats.preClassViolations.length > 0) issues.push('Shift before class');
      if (!stats.weeksValid) issues.push(`Credited ${stats.totalCredited}/${stats.totalTarget}`);
      if (stats.wkndCount < rules.minWeekends) issues.push(`Need ${rules.minWeekends - stats.wkndCount} more wknd`);
      if (stats.friCount < rules.minFridays) issues.push(`Need ${rules.minFridays - stats.friCount} Fri`);

      const statusCls = issues.length === 0 ? 'is-ok' : 'is-warn';
      const ptoNote = stats.totalPto > 0 ? ` · ${stats.totalPto} PTO` : '';
      const statusText = issues.length === 0
        ? `All rules met · ${stats.satCount} Sat / ${stats.sunCount} Sun${ptoNote} · ${stats.freeFriSat}/4 Fri-Sats free`
        : issues.join(' · ');

      streakBar.innerHTML = `<div><strong>Blocks:</strong> ${blocksText}</div><div class="summary-status ${statusCls}">${statusText}</div>`;
    }

    const optBtn = document.getElementById('opt-btn');
    optBtn.textContent = optSolutions.length > 1
      ? `Next Fit (${optIndex + 1}/${optSolutions.length})`
      : 'Auto-Optimize';

    document.getElementById('rule-wknds').value = rules.minWeekends;
    document.getElementById('rule-fris').value = rules.minFridays;
    document.getElementById('rule-preclass').checked = rules.protectPreClass;
    updateUndoButton();
  }

  function applyOptimized(sol) {
    pushUndo();
    const days = S.getPeriodDays(startDateStr);
    const set = new Set(sol.sched);
    for (let i = 0; i < 28; i++) {
      const iso = S.toISO(days[i]);
      const st = S.getState(dayStates, iso);
      if (st !== 'class' && st !== 'booked' && st !== 'pto') {
        if (set.has(i)) dayStates[iso] = 'shift';
        else delete dayStates[iso];
      }
    }
    saveState();
    render();
    showToast(`Fit ${optIndex + 1}/${optSolutions.length}: ${sol.sat} Sat / ${sol.sun} Sun, ${sol.thu} Thu`);
  }

  function runOptimize() {
    if (optSolutions.length > 1) {
      optIndex = (optIndex + 1) % optSolutions.length;
      applyOptimized(optSolutions[optIndex]);
      return;
    }
    const res = S.optimizePeriod(startDateStr, dayStates, rules, 12);
    if (res.error) {
      showToast(res.error);
      return;
    }
    optSolutions = res.solutions;
    optIndex = 0;
    applyOptimized(optSolutions[0]);
  }

  document.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      tapMode = btn.dataset.mode;
    });
  });

  document.getElementById('start-date').addEventListener('change', (e) => {
    if (!e.target.value) return;
    const snapped = S.snapToSunday(e.target.value);
    if (snapped !== e.target.value) {
      showToast(`Snapped to Sunday ${S.fmtShort(S.parseISO(snapped))}`);
    }
    startDateStr = snapped;
    optSolutions = [];
    saveState();
    render();
  });

  document.getElementById('prev-btn').addEventListener('click', () => {
    startDateStr = S.toISO(S.addDays(S.parseISO(startDateStr), -28));
    optSolutions = [];
    saveState();
    render();
  });

  document.getElementById('next-btn').addEventListener('click', () => {
    startDateStr = S.toISO(S.addDays(S.parseISO(startDateStr), 28));
    optSolutions = [];
    saveState();
    render();
  });

  document.getElementById('opt-btn').addEventListener('click', runOptimize);

  document.getElementById('undo-btn').addEventListener('click', () => {
    if (undoStack.length === 0) return;
    dayStates = JSON.parse(undoStack.pop());
    optSolutions = [];
    saveState();
    render();
  });

  document.getElementById('clear-btn').addEventListener('click', () => {
    pushUndo();
    const days = S.getPeriodDays(startDateStr);
    days.forEach(dt => {
      const iso = S.toISO(dt);
      if (S.getState(dayStates, iso) === 'shift') delete dayStates[iso];
    });
    optSolutions = [];
    saveState();
    render();
    showToast('Cleared shifts for this 4-week period');
  });

  document.getElementById('rules-toggle-btn').addEventListener('click', (e) => {
    const panel = document.getElementById('rules-panel');
    const open = panel.classList.toggle('is-open');
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });

  document.getElementById('copy-btn').addEventListener('click', async () => {
    const text = S.buildCopySummary(startDateStr, dayStates, rules);
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied schedule summary');
    } catch (e) {
      showToast('Copy blocked by browser');
    }
  });

  document.getElementById('share-btn').addEventListener('click', async () => {
    const hash = S.encodeShareHash(startDateStr, dayStates);
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    window.history.replaceState(null, '', hash);
    try {
      await navigator.clipboard.writeText(url);
      showToast('Copied shareable schedule link');
    } catch (e) {
      showToast('Link updated in address bar');
    }
  });

  document.getElementById('ics-btn').addEventListener('click', () => {
    const ics = S.buildICS(startDateStr, dayStates);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shiftsync-${startDateStr}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Downloaded calendar (.ics) file');
  });

  document.getElementById('rule-wknds').addEventListener('change', (e) => {
    rules.minWeekends = Math.max(0, Math.min(8, parseInt(e.target.value, 10) || 0));
    optSolutions = [];
    saveState();
    render();
  });

  document.getElementById('rule-fris').addEventListener('change', (e) => {
    rules.minFridays = Math.max(0, Math.min(4, parseInt(e.target.value, 10) || 0));
    optSolutions = [];
    saveState();
    render();
  });

  document.getElementById('rule-preclass').addEventListener('change', (e) => {
    rules.protectPreClass = e.target.checked;
    optSolutions = [];
    saveState();
    render();
  });

  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  loadState();
  render();
})();
