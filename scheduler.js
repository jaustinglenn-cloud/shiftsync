// ShiftSync Core Scheduling Engine (pure JS, browser + JavaScriptCore compatible)
(function (root) {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function parseISO(str) {
    const parts = str.split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function toISO(dt) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function addDays(dt, n) {
    return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n);
  }

  function snapToSunday(str) {
    const dt = parseISO(str);
    const diff = dt.getDay();
    return toISO(addDays(dt, -diff));
  }

  function fmtShort(dt) {
    return `${MONTHS[dt.getMonth()]} ${dt.getDate()}`;
  }

  function fmtRange(startStr) {
    const start = parseISO(startStr);
    const end = addDays(start, 27);
    if (start.getFullYear() === end.getFullYear()) {
      return `${fmtShort(start)} - ${fmtShort(end)}, ${end.getFullYear()}`;
    }
    return `${fmtShort(start)}, ${start.getFullYear()} - ${fmtShort(end)}, ${end.getFullYear()}`;
  }

  function getPeriodDays(startStr) {
    const base = parseISO(startStr);
    const days = [];
    for (let i = 0; i < 28; i++) days.push(addDays(base, i));
    return days;
  }

  function defaultRules() {
    return {
      shiftsPerWeek: 3,
      classWeekShifts: 2,
      minWeekends: 4,
      minFridays: 1,
      minStreak: 2,
      maxStreak: 3,
      protectPreClass: true
    };
  }

  function defaultSeed() {
    return {
      startDateStr: '2027-01-24',
      rules: defaultRules(),
      dayStates: {
        '2027-01-18': 'shift',
        '2027-01-19': 'shift',
        '2027-01-23': 'shift',
        '2027-02-05': 'class',
        '2027-02-19': 'booked',
        '2027-02-20': 'booked'
      }
    };
  }

  function getState(dayStates, iso) {
    return dayStates[iso] || 'off';
  }

  function analyzePeriod(startStr, dayStates, rules) {
    const r = Object.assign(defaultRules(), rules || {});
    const base = parseISO(startStr);
    const days = getPeriodDays(startStr);

    let totalWorked = 0;
    let totalPto = 0;
    let totalCredited = 0;
    let totalTarget = 0;
    let wkndCount = 0;
    let satCount = 0;
    let sunCount = 0;
    let friCount = 0;
    let thuCount = 0;
    const preClassViolations = [];

    // Streaks count ONLY worked shifts (PTO does not bridge or form work streaks)
    const shiftIndices = [];
    for (const off of [-2, -1]) {
      if (getState(dayStates, toISO(addDays(base, off))) === 'shift') {
        shiftIndices.push(off);
      }
    }

    const weekSummary = [];
    for (let w = 0; w < 4; w++) {
      let shifts = 0;
      let pto = 0;
      let hasClass = false;
      for (let d = 0; d < 7; d++) {
        const idx = w * 7 + d;
        const dt = days[idx];
        const iso = toISO(dt);
        const st = getState(dayStates, iso);
        if (st === 'class') hasClass = true;
        if (st === 'pto') {
          pto++;
          totalPto++;
        }
        if (st === 'shift') {
          shifts++;
          totalWorked++;
          shiftIndices.push(idx);
          const wd = dt.getDay();
          if (wd === 0 || wd === 6) wkndCount++;
          if (wd === 6) satCount++;
          if (wd === 0) sunCount++;
          if (wd === 5) friCount++;
          if (wd === 4) thuCount++;

          const nextIso = toISO(addDays(dt, 1));
          if (r.protectPreClass && getState(dayStates, nextIso) === 'class') {
            preClassViolations.push(iso);
          }
        }
      }
      const credited = shifts + pto;
      const target = hasClass ? r.classWeekShifts : r.shiftsPerWeek;
      totalCredited += credited;
      totalTarget += target;
      weekSummary.push({ week: w + 1, shifts, pto, credited, target, hasClass });
    }

    for (const off of [28, 29]) {
      if (getState(dayStates, toISO(addDays(base, off))) === 'shift') {
        shiftIndices.push(off);
      }
    }

    const streaks = [];
    if (shiftIndices.length > 0) {
      let cur = [shiftIndices[0]];
      for (let i = 1; i < shiftIndices.length; i++) {
        if (shiftIndices[i] === cur[cur.length - 1] + 1) {
          cur.push(shiftIndices[i]);
        } else {
          streaks.push(cur);
          cur = [shiftIndices[i]];
        }
      }
      streaks.push(cur);
    }

    const periodStreaks = streaks.filter(s => s.some(idx => idx >= 0 && idx < 28));
    const badStreakIndices = new Set();
    const streakByDay = {};

    periodStreaks.forEach(st => {
      const bad = st.length < r.minStreak || st.length > r.maxStreak;
      st.forEach((idx, pos) => {
        if (idx >= 0 && idx < 28) {
          if (bad) badStreakIndices.add(idx);
          streakByDay[idx] = {
            length: st.length,
            pos,
            isStart: pos === 0,
            isEnd: pos === st.length - 1,
            bad
          };
        }
      });
    });

    let freeFriSat = 0;
    for (let w = 0; w < 4; w++) {
      const fIdx = w * 7 + 5;
      const sIdx = w * 7 + 6;
      if (getState(dayStates, toISO(days[fIdx])) !== 'shift' &&
          getState(dayStates, toISO(days[sIdx])) !== 'shift') {
        freeFriSat++;
      }
    }

    const badStreaks = periodStreaks.filter(s => s.length < r.minStreak || s.length > r.maxStreak);
    const weeksValid = weekSummary.every(w => w.credited === w.target);
    const allValid = weeksValid &&
      wkndCount >= r.minWeekends &&
      friCount >= r.minFridays &&
      badStreaks.length === 0 &&
      preClassViolations.length === 0;

    return {
      totalWorked,
      totalPto,
      totalCredited,
      totalTarget,
      wkndCount,
      satCount,
      sunCount,
      friCount,
      thuCount,
      freeFriSat,
      weekSummary,
      periodStreaks,
      badStreaks,
      badStreakIndices,
      streakByDay,
      preClassViolations,
      weeksValid,
      allValid
    };
  }

  function combinations(arr, k) {
    if (k === 0) return [[]];
    if (k < 0 || k > arr.length) return [];
    const res = [];
    function bt(start, cur) {
      if (cur.length === k) {
        res.push(cur.slice());
        return;
      }
      for (let i = start; i <= arr.length - (k - cur.length); i++) {
        cur.push(arr[i]);
        bt(i + 1, cur);
        cur.pop();
      }
    }
    bt(0, []);
    return res;
  }

  function optimizePeriod(startStr, dayStates, rules, maxResults) {
    const r = Object.assign(defaultRules(), rules || {});
    const limit = maxResults || 12;
    const base = parseISO(startStr);
    const days = getPeriodDays(startStr);

    const prevOn = [];
    for (const off of [-2, -1]) {
      if (getState(dayStates, toISO(addDays(base, off))) === 'shift') prevOn.push(off);
    }
    const nextOn = [];
    for (const off of [28, 29]) {
      if (getState(dayStates, toISO(addDays(base, off))) === 'shift') nextOn.push(off);
    }

    const weekChoices = [];
    for (let w = 0; w < 4; w++) {
      const avail = [];
      let hasClass = false;
      let ptoCount = 0;
      for (let d = 0; d < 7; d++) {
        const idx = w * 7 + d;
        const dt = days[idx];
        const iso = toISO(dt);
        const st = getState(dayStates, iso);
        if (st === 'class') hasClass = true;
        if (st === 'pto') { ptoCount++; continue; }
        if (st === 'class' || st === 'booked') continue;

        const nextIso = toISO(addDays(dt, 1));
        if (r.protectPreClass && getState(dayStates, nextIso) === 'class') continue;
        avail.push(idx);
      }
      const weekTarget = hasClass ? r.classWeekShifts : r.shiftsPerWeek;
      const neededWorked = Math.max(0, weekTarget - ptoCount);
      const combos = combinations(avail, neededWorked);
      if (combos.length === 0) {
        return { error: `Week ${w + 1} needs ${neededWorked} open days for shifts.`, solutions: [] };
      }
      weekChoices.push(combos);
    }

    const found = [];
    for (let i0 = 0; i0 < weekChoices[0].length; i0++) {
      const c0 = weekChoices[0][i0];
      for (let i1 = 0; i1 < weekChoices[1].length; i1++) {
        const c1 = weekChoices[1][i1];
        for (let i2 = 0; i2 < weekChoices[2].length; i2++) {
          const c2 = weekChoices[2][i2];
          for (let i3 = 0; i3 < weekChoices[3].length; i3++) {
            const c3 = weekChoices[3][i3];
            const sched = c0.concat(c1, c2, c3);

            let wknd = 0, fri = 0, thu = 0, sat = 0, sun = 0;
            for (let k = 0; k < sched.length; k++) {
              const wd = sched[k] % 7;
              if (wd === 0) { wknd++; sun++; }
              else if (wd === 6) { wknd++; sat++; }
              else if (wd === 5) fri++;
              else if (wd === 4) thu++;
            }
            if (wknd < r.minWeekends || fri < r.minFridays) continue;

            const full = prevOn.concat(sched, nextOn);
            let blocks = 0;
            let validStreaks = true;
            if (full.length > 0) {
              let runLen = 1;
              let runInPeriod = full[0] >= 0 && full[0] < 28;
              for (let k = 1; k < full.length; k++) {
                if (full[k] === full[k - 1] + 1) {
                  runLen++;
                  if (full[k] >= 0 && full[k] < 28) runInPeriod = true;
                } else {
                  if (runInPeriod) {
                    blocks++;
                    if (runLen < r.minStreak || runLen > r.maxStreak) {
                      validStreaks = false;
                      break;
                    }
                  }
                  runLen = 1;
                  runInPeriod = full[k] >= 0 && full[k] < 28;
                }
              }
              if (validStreaks && runInPeriod) {
                blocks++;
                if (runLen < r.minStreak || runLen > r.maxStreak) validStreaks = false;
              }
            }
            if (!validStreaks) continue;

            const schedSet = new Set(sched);
            let freeFriSat = 0;
            for (let w = 0; w < 4; w++) {
              if (!schedSet.has(w * 7 + 5) && !schedSet.has(w * 7 + 6)) freeFriSat++;
            }

            found.push({ sched, wknd, fri, thu, sat, sun, blocks, freeFriSat });
          }
        }
      }
    }

    if (found.length === 0) {
      return {
        error: 'No valid schedule meets all rules with 2-3 day streaks. Try freeing a day or adjusting PTO.',
        solutions: []
      };
    }

    found.sort((a, b) =>
      a.thu - b.thu ||
      (a.wknd - r.minWeekends) - (b.wknd - r.minWeekends) ||
      (a.fri - r.minFridays) - (b.fri - r.minFridays) ||
      a.sat - b.sat ||
      b.freeFriSat - a.freeFriSat ||
      a.blocks - b.blocks
    );

    const picked = [];
    const seenSig = new Set();
    for (let i = 0; i < found.length && picked.length < limit; i++) {
      const f = found[i];
      const sig = `${f.thu}|${f.sat}|${f.sun}|${f.blocks}|${f.sched.filter(x => x % 7 === 0 || x % 7 === 5 || x % 7 === 6).join(',')}`;
      if (!seenSig.has(sig) || picked.length < 4) {
        seenSig.add(sig);
        picked.push(f);
      }
    }

    return { error: null, totalFound: found.length, solutions: picked };
  }

  function encodeShareHash(startStr, dayStates) {
    const base = parseISO(startStr);
    const map = { off: '0', shift: '1', class: '2', booked: '3', pto: '4' };
    let bits = '';
    for (let off = -2; off <= 29; off++) {
      const iso = toISO(addDays(base, off));
      bits += map[getState(dayStates, iso)] || '0';
    }
    return `#p=${startStr}&d=${bits}`;
  }

  function decodeShareHash(hashStr) {
    if (!hashStr || !hashStr.includes('p=')) return null;
    const clean = hashStr.replace(/^#/, '');
    const params = {};
    clean.split('&').forEach(pair => {
      const [k, v] = pair.split('=');
      if (k && v) params[k] = decodeURIComponent(v);
    });
    if (!params.p || !/^\d{4}-\d{2}-\d{2}$/.test(params.p) || !params.d || params.d.length !== 32) {
      return null;
    }
    const startStr = snapToSunday(params.p);
    const base = parseISO(startStr);
    const rev = { '0': 'off', '1': 'shift', '2': 'class', '3': 'booked', '4': 'pto' };
    const dayStates = {};
    for (let i = 0; i < 32; i++) {
      const off = i - 2;
      const st = rev[params.d[i]] || 'off';
      if (st !== 'off') {
        dayStates[toISO(addDays(base, off))] = st;
      }
    }
    return { startDateStr: startStr, dayStates };
  }

  function buildCopySummary(startStr, dayStates, rules) {
    const days = getPeriodDays(startStr);
    const stats = analyzePeriod(startStr, dayStates, rules);
    const lines = [`ShiftSync (${fmtRange(startStr)})`];
    for (let w = 0; w < 4; w++) {
      const shifts = [];
      const notes = [];
      for (let d = 0; d < 7; d++) {
        const dt = days[w * 7 + d];
        const st = getState(dayStates, toISO(dt));
        if (st === 'shift') shifts.push(`${WDAYS[dt.getDay()]} ${fmtShort(dt)}`);
        else if (st === 'pto') notes.push(`PTO ${WDAYS[dt.getDay()]} ${fmtShort(dt)}`);
        else if (st === 'class') notes.push(`Class ${WDAYS[dt.getDay()]} ${fmtShort(dt)}`);
      }
      const wk = stats.weekSummary[w];
      const suffix = notes.length ? ` (${notes.join(', ')})` : '';
      lines.push(`Wk ${w + 1} [${wk.credited}/${wk.target}]: ${shifts.join(', ') || 'None'}${suffix}`);
    }
    const lens = stats.periodStreaks.map(s => s.length).join('-') || 'None';
    lines.push(`Weekends: ${stats.wkndCount}/${rules.minWeekends} | Fridays: ${stats.friCount}/${rules.minFridays} | Streaks: ${lens}`);
    return lines.join('\n');
  }

  function buildICS(startStr, dayStates) {
    const days = getPeriodDays(startStr);
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//ShiftSync//4-Week Shift Planner//EN',
      'CALSCALE:GREGORIAN'
    ];
    const pad = n => String(n).padStart(2, '0');
    const stamp = dt => `${dt.getFullYear()}${pad(dt.getMonth() + 1)}${pad(dt.getDate())}`;

    days.forEach(dt => {
      const iso = toISO(dt);
      const st = getState(dayStates, iso);
      if (st === 'shift') {
        const nextDt = addDays(dt, 1);
        lines.push(
          'BEGIN:VEVENT',
          `UID:shiftsync-shift-${iso}@local`,
          `DTSTART:${stamp(dt)}T190000`,
          `DTEND:${stamp(nextDt)}T073000`,
          'SUMMARY:Liz Shift',
          'END:VEVENT'
        );
      } else if (st === 'class') {
        lines.push(
          'BEGIN:VEVENT',
          `UID:shiftsync-class-${iso}@local`,
          `DTSTART:${stamp(dt)}T080000`,
          `DTEND:${stamp(dt)}T170000`,
          'SUMMARY:Liz Class Day',
          'END:VEVENT'
        );
      } else if (st === 'pto') {
        const nextDt = addDays(dt, 1);
        lines.push(
          'BEGIN:VEVENT',
          `UID:shiftsync-pto-${iso}@local`,
          `DTSTART;VALUE=DATE:${stamp(dt)}`,
          `DTEND;VALUE=DATE:${stamp(nextDt)}`,
          'SUMMARY:Liz PTO',
          'END:VEVENT'
        );
      }
    });

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  const api = {
    MONTHS,
    WDAYS,
    parseISO,
    toISO,
    addDays,
    snapToSunday,
    fmtShort,
    fmtRange,
    getPeriodDays,
    defaultRules,
    defaultSeed,
    getState,
    analyzePeriod,
    optimizePeriod,
    encodeShareHash,
    decodeShareHash,
    buildCopySummary,
    buildICS
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.ShiftSync = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
