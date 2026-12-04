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
    showToast._t = setTimeout(() => el.classList.remove('is-visible'), 2400);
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

  function renderGoogleCalPanel() {
    const listRoot = document.getElementById('gcal-list');
    const blocks = S.buildGoogleCalBlocks(startDateStr, dayStates);
    listRoot.innerHTML = '';
    if (blocks.length === 0) {
      listRoot.innerHTML = '<div class="gcal-row"><span>No shifts scheduled yet.</span></div>';
      return;
    }
    blocks.forEach(b => {
      const row = document.createElement('div');
      row.className = 'gcal-row';
      const info = document.createElement('span');
      info.textContent = `${b.label} (${b.count})`;

      const link = document.createElement('a');
      link.className = 'gcal-link';
      link.href = b.url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'Add';
      link.addEventListener('click', () => {
        link.classList.add('is-added');
        link.textContent = 'Opened';
      });

      row.appendChild(info);
      row.appendChild(link);
      listRoot.appendChild(row);
    });
  }

  function renderEdgeLinks(base) {
    const root = document.getElementById('edge-links');
    root.innerHTML = '';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'edge-group';

    const prevSatDt = S.addDays(base, -1);
    const prevSatIso = S.toISO(prevSatDt);
    const prevSatOn = S.getState(dayStates, prevSatIso) === 'shift';

    const prevFriDt = S.addDays(base, -2);
    const prevFriIso = S.toISO(prevFriDt);
    const prevFriOn = S.getState(dayStates, prevFriIso) === 'shift';

    // Only show Fri carryover pill when Sat carryover is active (keeps default super clean)
    if (prevSatOn || prevFriOn) {
      const friBtn = document.createElement('button');
      friBtn.type = 'button';
      friBtn.className = `edge-pill ${prevFriOn ? 'is-on' : ''}`;
      friBtn.textContent = `← ${S.WDAYS[prevFriDt.getDay()]} ${prevFriDt.getDate()}`;
      friBtn.setAttribute('aria-pressed', String(prevFriOn));
      friBtn.addEventListener('click', () => {
        pushUndo();
        if (prevFriOn) delete dayStates[prevFriIso];
        else dayStates[prevFriIso] = 'shift';
        optSolutions = [];
        saveState();
        render();
      });
      leftGroup.appendChild(friBtn);
    }

    const satBtn = document.createElement('button');
    satBtn.type = 'button';
    satBtn.className = `edge-pill ${prevSatOn ? 'is-on' : ''}`;
    satBtn.textContent = `← ${S.WDAYS[prevSatDt.getDay()]} ${S.fmtShort(prevSatDt)}`;
    satBtn.setAttribute('aria-pressed', String(prevSatOn));
    satBtn.addEventListener('click', () => {
      pushUndo();
      if (prevSatOn) delete dayStates[prevSatIso];
      else dayStates[prevSatIso] = 'shift';
      optSolutions = [];
      saveState();
      render();
    });
    leftGroup.appendChild(satBtn);

    const nextSunDt = S.addDays(base, 28);
    const nextSunIso = S.toISO(nextSunDt);
    const nextSunOn = S.getState(dayStates, nextSunIso) === 'shift';

    const sunBtn = document.createElement('button');
    sunBtn.type = 'button';
    sunBtn.className = `edge-pill ${nextSunOn ? 'is-on' : ''}`;
    sunBtn.textContent = `${S.WDAYS[nextSunDt.getDay()]} ${S.fmtShort(nextSunDt)} →`;
    sunBtn.setAttribute('aria-pressed', String(nextSunOn));
    sunBtn.addEventListener('click', () => {
      pushUndo();
      if (nextSunOn) delete dayStates[nextSunIso];
      else dayStates[nextSunIso] = 'shift';
      optSolutions = [];
      saveState();
      render();
    });

    root.appendChild(leftGroup);
    root.appendChild(sunBtn);
  }

  function render() {
    document.getElementById('start-date').value = startDateStr;
    document.getElementById('period-range').textContent = S.fmtRange(startDateStr);

    const base = S.parseISO(startDateStr);
    const days = S.getPeriodDays(startDateStr);
    const stats = S.analyzePeriod(startDateStr, dayStates, rules);

    renderEdgeLinks(base);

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
    } else if (stats.badStreaks.length === 0 && stats.classInto3Violations.length === 0) {
      setMetric('m-streaks', lens.join('-'), 'is-ok');
    } else {
      setMetric('m-streaks', lens.join('-'), 'is-bad');
    }

    setMetric(
      'm-grade',
      stats.gradeLetter,
      stats.gradeTier ? `is-${stats.gradeTier}` : ''
    );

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
        if (st === 'shift') {
          if (isPreClass) tag.textContent = 'Pre-class!';
          else if (streakInfo && streakInfo.classInto3) tag.textContent = 'Cls->3!';
          else tag.textContent = 'Shift';
        } else if (st === 'class') tag.textContent = 'Class';
        else if (st === 'pto') tag.textContent = 'PTO';
        else if (st === 'booked') tag.textContent = 'Busy';
        else if (isPreClass) tag.textContent = 'Pre-class';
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

    const gradeEl = document.getElementById('m-grade');
    gradeEl.style.cursor = 'pointer';
    gradeEl.onclick = () => {
      if (stats.totalCredited === 0) {
        showToast('No shifts scheduled yet');
      } else if (!stats.allValid) {
        showToast(stats.hardViolations.join(' · '));
      } else if (stats.gradeNotes.length > 0) {
        showToast(`Grade ${stats.gradeLetter} (${stats.score}/100): ${stats.gradeNotes.join(' · ')}`);
      } else {
        showToast(`Grade ${stats.gradeLetter} (${stats.score}/100): 2+ day recovery gaps, no conflicts`);
      }
    };

    // Toggle between Auto-Optimize button and ‹ X / N › fit stepper pill
    const optBtn = document.getElementById('opt-btn');
    const stepper = document.getElementById('fit-stepper');
    if (optSolutions.length > 0) {
      optBtn.style.display = 'none';
      stepper.classList.add('is-active');
      document.getElementById('fit-count').textContent = `${optIndex + 1} / ${optSolutions.length}`;
    } else {
      optBtn.style.display = '';
      stepper.classList.remove('is-active');
    }

    document.getElementById('rule-wknds').value = rules.minWeekends;
    document.getElementById('rule-fris').value = rules.minFridays;
    document.getElementById('rule-preclass').checked = rules.protectPreClass;
    updateUndoButton();

    if (document.getElementById('gcal-panel').classList.contains('is-open')) {
      renderGoogleCalPanel();
    }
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
    showToast(`Fit ${optIndex + 1}/${optSolutions.length}: Grade ${sol.gradeLetter} (${sol.score}/100)`);
  }

  function runOptimize() {
    const res = S.optimizePeriod(startDateStr, dayStates, rules, 12);
    if (res.error) {
      showToast(res.error);
      return;
    }
    optSolutions = res.solutions;
    optIndex = 0;
    applyOptimized(optSolutions[0]);
  }

  function stepFit(delta) {
    if (optSolutions.length === 0) return;
    optIndex = (optIndex + delta + optSolutions.length) % optSolutions.length;
    applyOptimized(optSolutions[optIndex]);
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
  document.getElementById('fit-prev').addEventListener('click', () => stepFit(-1));
  document.getElementById('fit-next').addEventListener('click', () => stepFit(1));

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

  document.getElementById('gcal-toggle-btn').addEventListener('click', (e) => {
    const panel = document.getElementById('gcal-panel');
    const open = panel.classList.toggle('is-open');
    e.currentTarget.setAttribute('aria-expanded', String(open));
    if (open) renderGoogleCalPanel();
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
    a.download = `night-shifts-${startDateStr}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Downloaded Night Shift .ics');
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
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => { reg.update().catch(() => {}); }).catch(() => {});
  }

  loadState();
  render();
})();
