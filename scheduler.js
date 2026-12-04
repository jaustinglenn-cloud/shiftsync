// ShiftSync Core Scheduling & Grading Engine (pure JS, browser + JavaScriptCore compatible)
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

  function scoreToLetter(score) {
    if (score >= 97) return 'A+';
    if (score >= 93) return 'A';
    if (score >= 90) return 'A-';
    if (score >= 87) return 'B+';
    if (score >= 83) return 'B';
    if (score >= 80) return 'B-';
    if (score >= 75) return 'C+';
    if (score >= 70) return 'C';
    if (score >= 60) return 'D';
    return 'F';
  }

  function evaluateStreaksAndRecovery(base, dayStates, shiftIndices, rules) {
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
    const badStreaks = [];
    const badStreakIndices = new Set();
    const streakByDay = {};
    const classInto3Violations = [];
    const classInto2Warnings = [];

    periodStreaks.forEach(st => {
      const badLen = st.length < rules.minStreak || st.length > rules.maxStreak;
      // Check if the day immediately before this streak was a Class Day
      const dayBeforeStartIso = toISO(addDays(base, st[0] - 1));
      const followsClass = getState(dayStates, dayBeforeStartIso) === 'class';
      const isClassInto3 = followsClass && st.length >= 3;
      const isClassInto2 = followsClass && st.length === 2;

      if (isClassInto3) classInto3Violations.push(st);
      if (isClassInto2) classInto2Warnings.push(st);

      const isBad = badLen || isClassInto3;
      if (badLen) badStreaks.push(st);

      st.forEach((idx, pos) => {
        if (idx >= 0 && idx < 28) {
          if (isBad) badStreakIndices.add(idx);
          streakByDay[idx] = {
            length: st.length,
            pos,
            isStart: pos === 0,
            isEnd: pos === st.length - 1,
            bad: isBad,
            classInto3: isClassInto3,
            classInto2: isClassInto2
          };
        }
      });
    });

    // Recovery gaps between consecutive streaks
    const tight3Gaps = []; // gap < 2 adjacent to a 3+ streak
    const tight2Gaps = []; // gap === 1 between two 2-streaks
    for (let i = 0; i < periodStreaks.length - 1; i++) {
      const a = periodStreaks[i];
      const b = periodStreaks[i + 1];
      const gap = b[0] - a[a.length - 1] - 1;
      if (gap < 2) {
        if (a.length >= 3 || b.length >= 3) {
          tight3Gaps.push({ a, b, gap });
        } else if (a.length === 2 && b.length === 2) {
          tight2Gaps.push({ a, b, gap });
        }
      }
    }

    return {
      periodStreaks,
      badStreaks,
      badStreakIndices,
      streakByDay,
      classInto3Violations,
      classInto2Warnings,
      tight3Gaps,
      tight2Gaps
    };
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

    const rec = evaluateStreaksAndRecovery(base, dayStates, shiftIndices, r);

    let freeFriSat = 0;
    for (let w = 0; w < 4; w++) {
      const fIdx = w * 7 + 5;
      const sIdx = w * 7 + 6;
      if (getState(dayStates, toISO(days[fIdx])) !== 'shift' &&
          getState(dayStates, toISO(days[sIdx])) !== 'shift') {
        freeFriSat++;
      }
    }

    const weeksValid = weekSummary.every(w => w.credited === w.target);
    const hardViolations = [];
    if (!weeksValid) hardViolations.push(`Shifts ${totalCredited}/${totalTarget}`);
    if (wkndCount < r.minWeekends) hardViolations.push(`Need ${r.minWeekends - wkndCount} more wknd`);
    if (friCount < r.minFridays) hardViolations.push(`Need ${r.minFridays - friCount} Fri`);
    if (rec.badStreaks.length > 0) hardViolations.push('Solo 1-day or 4+ streak');
    if (preClassViolations.length > 0) hardViolations.push('Shift before class');
    if (rec.classInto3Violations.length > 0) hardViolations.push('Class into 3-in-a-row');

    const allValid = hardViolations.length === 0;

    // Grading engine (0-100)
    let score = 100;
    const gradeNotes = [];

    if (rec.tight3Gaps.length > 0) {
      score -= rec.tight3Gaps.length * 18;
      gradeNotes.push(`${rec.tight3Gaps.length} tight gap (<2d) by a 3-in-a-row (-${rec.tight3Gaps.length * 18})`);
    }
    if (rec.tight2Gaps.length > 0) {
      score -= rec.tight2Gaps.length * 6;
      gradeNotes.push(`${rec.tight2Gaps.length} 1-day gap between 2-in-a-rows (-${rec.tight2Gaps.length * 6})`);
    }
    if (rec.classInto2Warnings.length > 0) {
      score -= rec.classInto2Warnings.length * 8;
      gradeNotes.push(`Class into 2-in-a-row (-${rec.classInto2Warnings.length * 8})`);
    }
    if (thuCount > 0) {
      score -= thuCount * 5;
      gradeNotes.push(`${thuCount} Thursday${thuCount > 1 ? 's' : ''} (-${thuCount * 5})`);
    }
    if (satCount > 1) {
      const extraSat = satCount - 1;
      score -= extraSat * 4;
      gradeNotes.push(`${satCount} Saturdays (-${extraSat * 4})`);
    }
    if (wkndCount > r.minWeekends) {
      const extraWknd = wkndCount - r.minWeekends;
      score -= extraWknd * 3;
      gradeNotes.push(`${extraWknd} extra wknd (-${extraWknd * 3})`);
    }
    if (friCount > r.minFridays) {
      const extraFri = friCount - r.minFridays;
      score -= extraFri * 3;
      gradeNotes.push(`${extraFri} extra Fri (-${extraFri * 3})`);
    }
    if (rec.periodStreaks.length > 4) {
      const extraBlocks = rec.periodStreaks.length - 4;
      score -= extraBlocks * 2;
    }

    score = Math.max(0, Math.min(100, score));

    let gradeLetter = '--';
    let gradeTier = ''; // 'ok' | 'warn' | 'bad'
    if (totalCredited === 0) {
      gradeLetter = '--';
      gradeTier = '';
    } else if (!allValid) {
      score = Math.min(score, 58);
      gradeLetter = !weeksValid && totalCredited < totalTarget ? 'Inc' : 'F';
      gradeTier = gradeLetter === 'Inc' ? 'warn' : 'bad';
    } else {
      gradeLetter = scoreToLetter(score);
      gradeTier = score >= 87 ? 'ok' : score >= 75 ? 'warn' : 'bad';
    }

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
      periodStreaks: rec.periodStreaks,
      badStreaks: rec.badStreaks,
      badStreakIndices: rec.badStreakIndices,
      streakByDay: rec.streakByDay,
      preClassViolations,
      classInto3Violations: rec.classInto3Violations,
      classInto2Warnings: rec.classInto2Warnings,
      tight3Gaps: rec.tight3Gaps,
      tight2Gaps: rec.tight2Gaps,
      hardViolations,
      weeksValid,
      allValid,
      score,
      gradeLetter,
      gradeTier,
      gradeNotes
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

    // Precompute class-day indices (including -1..28) so streak check is O(1)
    const classIdxSet = new Set();
    for (let off = -2; off <= 28; off++) {
      if (getState(dayStates, toISO(addDays(base, off))) === 'class') classIdxSet.add(off);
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

        if (r.protectPreClass && classIdxSet.has(idx + 1)) continue;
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
            // Build streaks quickly
            const pStreaks = [];
            let valid = true;
            if (full.length > 0) {
              let startIdx = full[0];
              let prevIdx = full[0];
              let inPeriod = full[0] >= 0 && full[0] < 28;
              for (let k = 1; k < full.length; k++) {
                if (full[k] === prevIdx + 1) {
                  prevIdx = full[k];
                  if (full[k] >= 0 && full[k] < 28) inPeriod = true;
                } else {
                  if (inPeriod) {
                    const len = prevIdx - startIdx + 1;
                    if (len < r.minStreak || len > r.maxStreak) { valid = false; break; }
                    if (len >= 3 && classIdxSet.has(startIdx - 1)) { valid = false; break; }
                    pStreaks.push({ start: startIdx, end: prevIdx, len });
                  }
                  startIdx = full[k];
                  prevIdx = full[k];
                  inPeriod = full[k] >= 0 && full[k] < 28;
                }
              }
              if (valid && inPeriod) {
                const len = prevIdx - startIdx + 1;
                if (len < r.minStreak || len > r.maxStreak) valid = false;
                else if (len >= 3 && classIdxSet.has(startIdx - 1)) valid = false;
                else pStreaks.push({ start: startIdx, end: prevIdx, len });
              }
            }
            if (!valid) continue;

            // Compute exact grade score
            let tight3 = 0, tight2 = 0, classInto2 = 0;
            for (let s = 0; s < pStreaks.length; s++) {
              if (pStreaks[s].len === 2 && classIdxSet.has(pStreaks[s].start - 1)) classInto2++;
              if (s < pStreaks.length - 1) {
                const gap = pStreaks[s + 1].start - pStreaks[s].end - 1;
                if (gap < 2) {
                  if (pStreaks[s].len >= 3 || pStreaks[s + 1].len >= 3) tight3++;
                  else tight2++;
                }
              }
            }

            let score = 100
              - tight3 * 18
              - tight2 * 6
              - classInto2 * 8
              - thu * 5
              - Math.max(0, sat - 1) * 4
              - Math.max(0, wknd - r.minWeekends) * 3
              - Math.max(0, fri - r.minFridays) * 3
              - Math.max(0, pStreaks.length - 4) * 2;
            score = Math.max(0, Math.min(100, score));

            found.push({
              sched,
              score,
              gradeLetter: scoreToLetter(score),
              wknd,
              fri,
              thu,
              sat,
              sun,
              blocks: pStreaks.length,
              tight3,
              tight2,
              classInto2
            });
          }
        }
      }
    }

    if (found.length === 0) {
      return {
        error: 'No valid schedule meets all rules. Try freeing a day or adjusting PTO.',
        solutions: []
      };
    }

    found.sort((a, b) =>
      b.score - a.score ||
      a.tight3 - b.tight3 ||
      a.thu - b.thu ||
      a.sat - b.sat ||
      a.blocks - b.blocks
    );

    const picked = [];
    const seenSig = new Set();
    for (let i = 0; i < found.length && picked.length < limit; i++) {
      const f = found[i];
      const sig = `${f.score}|${f.thu}|${f.sat}|${f.sun}|${f.blocks}|${f.sched.filter(x => x % 7 === 0 || x % 7 === 5 || x % 7 === 6).join(',')}`;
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
    const lines = [`ShiftSync (${fmtRange(startStr)}) — Grade ${stats.gradeLetter} (${stats.score}/100)`];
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

  // ICS with "Lil night shift", 6:30 PM - 7:00 AM, and ZERO VALARM reminders
  function buildICS(startStr, dayStates) {
    const days = getPeriodDays(startStr);
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//ShiftSync//4-Week Shift Planner//EN',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:Lil night shift'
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
          `DTSTART:${stamp(dt)}T183000`,
          `DTEND:${stamp(nextDt)}T070000`,
          'SUMMARY:Lil night shift',
          'TRANSP:OPAQUE',
          'END:VEVENT'
        );
      } else if (st === 'class') {
        lines.push(
          'BEGIN:VEVENT',
          `UID:shiftsync-class-${iso}@local`,
          `DTSTART:${stamp(dt)}T080000`,
          `DTEND:${stamp(dt)}T170000`,
          'SUMMARY:Lil class',
          'END:VEVENT'
        );
      } else if (st === 'pto') {
        const nextDt = addDays(dt, 1);
        lines.push(
          'BEGIN:VEVENT',
          `UID:shiftsync-pto-${iso}@local`,
          `DTSTART;VALUE=DATE:${stamp(dt)}`,
          `DTEND;VALUE=DATE:${stamp(nextDt)}`,
          'SUMMARY:Lil PTO',
          'END:VEVENT'
        );
      }
    });

    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }

  // Build Google Calendar deep links (1 per contiguous shift block inside the 28-day period)
  function buildGoogleCalBlocks(startStr, dayStates) {
    const days = getPeriodDays(startStr);
    const pad = n => String(n).padStart(2, '0');
    const stamp = dt => `${dt.getFullYear()}${pad(dt.getMonth() + 1)}${pad(dt.getDate())}`;

    const periodShiftIndices = [];
    for (let i = 0; i < 28; i++) {
      if (getState(dayStates, toISO(days[i])) === 'shift') periodShiftIndices.push(i);
    }

    const blocks = [];
    if (periodShiftIndices.length === 0) return blocks;

    let cur = [periodShiftIndices[0]];
    for (let i = 1; i < periodShiftIndices.length; i++) {
      if (periodShiftIndices[i] === cur[cur.length - 1] + 1) cur.push(periodShiftIndices[i]);
      else { blocks.push(cur); cur = [periodShiftIndices[i]]; }
    }
    blocks.push(cur);

    return blocks.map(st => {
      const firstDt = days[st[0]];
      const lastDt = days[st[st.length - 1]];
      const nextMorning = addDays(firstDt, 1);
      const datesParam = `${stamp(firstDt)}T183000/${stamp(nextMorning)}T070000`;
      const params = [
        'action=TEMPLATE',
        `text=${encodeURIComponent('Lil night shift')}`,
        `dates=${datesParam}`
      ];
      if (st.length > 1) {
        params.push(`recur=${encodeURIComponent(`RRULE:FREQ=DAILY;COUNT=${st.length}`)}`);
      }
      const label = st.length === 1
        ? `${WDAYS[firstDt.getDay()]} ${fmtShort(firstDt)}`
        : `${WDAYS[firstDt.getDay()]} ${fmtShort(firstDt)} - ${WDAYS[lastDt.getDay()]} ${fmtShort(lastDt)}`;
      return {
        label,
        count: st.length,
        url: `https://calendar.google.com/calendar/render?${params.join('&')}`
      };
    });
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
    scoreToLetter,
    analyzePeriod,
    optimizePeriod,
    encodeShareHash,
    decodeShareHash,
    buildCopySummary,
    buildICS,
    buildGoogleCalBlocks
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.ShiftSync = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
