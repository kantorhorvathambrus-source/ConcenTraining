"use strict";

// History page, top to bottom: streaks, Inner weather, recent sessions, the time capsule (data and
// rules in js/capsules.js), when it goes easiest (the ease map from Inner weather marks), time per
// week, distraction categories, then (only with Advanced-mode sessions) weekly focus trend and best
// time of day.
// Each session counts on the day it started, by the device's clock then (sessionDay, sessionHour and
// sessionClock in history-store.js), and every date and time shown comes from the same place.
// "Today" and "this week" are the device's current local date.

const TREND_WEEKS = 12;
// The session list opens this many rows at a time ("Show more").
const LIST_SIZE = 30;
// The session list shows this many rows until it's opened ("Show all {count}" or "Show more").
const LIST_COLLAPSED = 5;
// A time-of-day slot can only be "best" once it has this many sessions with a focus %.
const MIN_SESSIONS_FOR_BEST_TIME = 3;
// A square of the ease map ("When it goes easiest") only gets a colour, and an hour can only be the
// headline's, once it has this many sessions with a mood.
const MIN_SESSIONS_FOR_EASE = 3;
// The app's prefs (written by app.js): the history page only reads moodQuestion from them.
const HISTORY_PREFS_KEY = "ct_prefs_v1";

// Edit mode (the Edit / Done button above the list): each listed session gets a Delete button.
// Stays on across redraws, so several sessions can be deleted in a row, and turns off when the
// history becomes empty.
let editing = false;

// How many rows the session list may show: LIST_COLLAPSED (collapsed), then LIST_SIZE, and LIST_SIZE
// more with every "Show more". Never saved: every load starts collapsed. Edit opens at least
// LIST_SIZE; deleting leaves it as it is.
let listLimit = LIST_COLLAPSED;

// Whether this browser lets the site save anything (storageWorks in history-store.js). Checked
// when the page loads and whenever it's shown again (e.g. back from the browser's site settings);
// while it's false, the storage note shows instead of the empty state (renderStorageNote).
let canSave = true;

// What the page was last drawn from: the day, canSave and the saved history as text (see historySource).
// renderPending: the history may have changed while the Delete dialog was open; it's drawn once
// the dialog closes, never under it.
let drawnFrom = null;
let renderPending = false;

// Redraws the page just after the next local midnight, so a page left open over midnight shows the
// new day's streak and week (see scheduleMidnightRedraw).
let midnightTimer = 0;

// Sessions are grouped by the hour they started. id: the texts (dayPart.<id>, history.best.<id>).
// hours: shown as it is (numbers only, the same in every language).
const DAY_PARTS = [
  { id: "morning", hours: "5:00–12:00", matches: (h) => h >= 5 && h < 12 },
  { id: "afternoon", hours: "12:00–17:00", matches: (h) => h >= 12 && h < 17 },
  { id: "evening", hours: "17:00–22:00", matches: (h) => h >= 17 && h < 22 },
  { id: "night", hours: "22:00–5:00", matches: (h) => h >= 22 || h < 5 },
];

// ---------- dates and streaks ----------

// startOfDay, addDays, dayKey and calcStreaks are in history-store.js: the Timer page's Progress tab
// shows the same current streak, from the same calculation.

// Weeks start on Monday.
function startOfWeek(time) {
  const day = startOfDay(time);
  return addDays(day, -((day.getDay() + 6) % 7));
}

// ---------- calculations ----------

// Focus % across several sessions: total focused time / total time, so a
// 90-minute session weighs more than a 5-minute one. Simple-mode sessions
// (focusPercent null) are left out. Returns null when there's nothing to measure.
function combinedFocus(entries) {
  const timed = entries.filter((entry) => entry.focusPercent !== null && entry.elapsedMs > 0);
  const elapsed = timed.reduce((sum, entry) => sum + entry.elapsedMs, 0);
  if (elapsed === 0) return null;
  const focused = timed.reduce((sum, entry) => sum + entry.elapsedMs - entry.distractedMs, 0);
  return { percent: Math.round((focused / elapsed) * 100), count: timed.length };
}

// The last TREND_WEEKS weeks, oldest first, each { start, entries }: start is its Monday, entries
// the sessions whose day (sessionDay) is in that week. Weeks are matched by the date of their
// Monday, never by time, so a session from Sunday 23:50 to Monday 00:15 stays in Sunday's week.
function sessionsByWeek(history, now) {
  const byMonday = new Map();
  for (const entry of history) {
    const key = dayKey(startOfWeek(sessionDay(entry)));
    if (!byMonday.has(key)) byMonday.set(key, []);
    byMonday.get(key).push(entry);
  }
  const thisWeek = startOfWeek(now);
  const weeks = [];
  for (let i = TREND_WEEKS - 1; i >= 0; i--) {
    const start = addDays(thisWeek, -7 * i);
    weeks.push({ start, entries: byMonday.get(dayKey(start)) || [] });
  }
  return weeks;
}

function calcWeeklyTrend(history, now) {
  return sessionsByWeek(history, now).map(({ start, entries }) => {
    const focus = combinedFocus(entries);
    return { start, percent: focus ? focus.percent : null, count: focus ? focus.count : 0 };
  });
}

// Session time per week, all modes: the sum of elapsedMs, so in Simple mode it
// includes the distractions. Same weeks as the focus trend (by the day a session counts on).
function calcWeeklyTime(history, now) {
  return sessionsByWeek(history, now).map(({ start, entries }) => ({
    start,
    ms: entries.reduce((sum, entry) => sum + entry.elapsedMs, 0),
    count: entries.length,
  }));
}

// By the hour on the device's clock when the session started (sessionHour).
function calcDayParts(history) {
  return DAY_PARTS.map((part) => {
    const focus = combinedFocus(history.filter((entry) => part.matches(sessionHour(entry))));
    return { ...part, percent: focus ? focus.percent : null, count: focus ? focus.count : 0 };
  });
}

// ---------- formatting ----------

// "3 days", "1 session", "12 distractions": key is history.days, history.sessions or
// history.distractions (plural forms in the language files).
function counted(key, count) {
  return t(key, { count });
}

// Every date and time comes from Intl in the current language (I18N.formatDate), never put
// together by hand in English order. English: "20 Oct", "Mon 20 Oct", "14:05"; Hungarian:
// "okt. 20.", "okt. 20., hétfő", "14:05". A session's own date: formatSessionClock and formatDay in
// history-store.js.
function formatShortDate(date) {
  return I18N.formatDate(date, { day: "numeric", month: "short" });
}

function formatClockTime(entry) {
  return formatSessionClock(entry, { hour: "2-digit", minute: "2-digit" });
}

// "Mon 20 Oct · 14:05": the two Intl parts on one line (time.dateAndClock).
function formatSessionDate(entry) {
  return t("time.dateAndClock", { date: formatDay(entry), time: formatClockTime(entry) });
}

// Rounded to whole minutes: "45 min", "1 h", "2 h 15 min".
function formatTotalTime(ms) {
  const total = Math.round(ms / 60000);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return t("time.min", { minutes });
  return minutes ? t("time.hMin", { hours, minutes }) : t("time.h", { hours });
}

function formatSessionLength(entry) {
  const planned = Math.round(entry.plannedMs / 60000);
  if (entry.endedBy === "timer") return t("history.lengthFull", { planned });
  const actual = Math.max(1, Math.round(entry.elapsedMs / 60000));
  return t("history.lengthPart", { actual, planned });
}

// One line about a session, for the delete dialog: "Grandma · Advanced · Mon 20 Oct · 14:05 · 25 min".
function formatSessionSummary(entry) {
  return [
    characterName(entry),
    modeName(entry.mode),
    formatSessionDate(entry),
    formatSessionLength(entry),
  ].join(" · ");
}

// A built-in character's name, a custom character's current name, or (for a deleted or renamed-away
// custom character, or one made on another device) the name the session stored. Shown as plain text.
function characterName(entry) {
  const character = CHARACTERS.find((c) => c.id === entry.characterId) || customCharacterById(entry.characterId);
  if (character) return character.name;
  return typeof entry.characterName === "string" && entry.characterName ? entry.characterName : entry.characterId;
}

// "simple" / "advanced" as shown: "Simple" / "Advanced" in English.
function modeName(mode) {
  return t(`mode.${mode}`);
}

// ---------- charts ----------

// The charts are SVG text: every text that goes into it is escaped (translations could hold & or <).
function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// Line chart of weekly focus %. Weeks without data leave a gap in the line.
// Colors come from CSS classes, so the chart follows light/dark mode.
function trendChartSvg(weeks) {
  const width = 400;
  const height = 210;
  const left = 38;
  const right = 26; // room for the last week's date label
  const top = 12;
  const bottom = 30;
  const x = (i) => left + ((width - left - right) * i) / (weeks.length - 1);
  const y = (percent) => top + (height - top - bottom) * (1 - percent / 100);

  let grid = "";
  for (const percent of [0, 25, 50, 75, 100]) {
    grid += `<line class="chart-grid" x1="${left}" x2="${width - right}" y1="${y(percent)}" y2="${y(percent)}"/>`;
    grid += `<text class="chart-label" x="${left - 6}" y="${y(percent) + 4}" text-anchor="end">${escapeHtml(t("history.percent", { percent }))}</text>`;
  }

  // Label every third week, ending with the current week.
  let labels = "";
  weeks.forEach((week, i) => {
    if ((weeks.length - 1 - i) % 3 === 0) {
      labels += `<text class="chart-label" x="${x(i)}" y="${height - 8}" text-anchor="middle">${escapeHtml(formatShortDate(week.start))}</text>`;
    }
  });

  let path = "";
  let penDown = false;
  let points = "";
  weeks.forEach((week, i) => {
    if (week.percent === null) {
      penDown = false;
      return;
    }
    path += `${penDown ? "L" : "M"}${x(i)} ${y(week.percent)} `;
    penDown = true;
    points +=
      `<circle class="chart-point" cx="${x(i)}" cy="${y(week.percent)}" r="4.5">` +
      `<title>${escapeHtml(t("history.focusPointTitle", { date: formatShortDate(week.start), percent: week.percent, sessions: counted("history.sessions", week.count) }))}</title></circle>`;
  });

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(t("history.focusChartLabel", { count: weeks.length }))}">
    ${grid}${labels}
    <path class="chart-line" d="${path.trim()}"/>
    ${points}
  </svg>`;
}

// The y-axis of the time chart: minutes while the busiest week is under 2 hours, hours
// above that. The step is picked so there are at most 4 steps, and at least 2.
function timeScale(maxMs) {
  const maxMinutes = maxMs / 60000;
  const [unit, unitMinutes, steps] =
    maxMinutes < 120 ? ["minutes", 1, [5, 10, 15, 30]] : ["hours", 60, [1, 2, 5, 10, 20, 50, 100]];
  const max = maxMinutes / unitMinutes;
  const step = steps.find((s) => Math.ceil(max / s) <= 4) || steps[steps.length - 1];
  const stepCount = Math.max(2, Math.ceil(max / step));
  const ticks = [];
  const tickLabel = (value) => (unit === "minutes" ? t("time.min", { minutes: value }) : t("time.h", { hours: value }));
  for (let i = 0; i <= stepCount; i++) ticks.push({ ms: i * step * unitMinutes * 60000, label: tickLabel(i * step) });
  return { topMs: stepCount * step * unitMinutes * 60000, ticks };
}

// Bar chart of session time per week. The current week is full color, earlier weeks lighter.
// Weeks without sessions have no bar. Same size, labels and CSS classes as trendChartSvg.
function timeChartSvg(weeks) {
  const width = 400;
  const height = 210;
  const left = 52; // room for "120 min"
  const right = 26;
  const top = 12;
  const bottom = 30;
  const slot = (width - left - right) / weeks.length;
  const barWidth = slot * 0.6;
  const { topMs, ticks } = timeScale(Math.max(...weeks.map((week) => week.ms)));
  const y = (ms) => top + (height - top - bottom) * (1 - ms / topMs);
  const center = (i) => left + slot * (i + 0.5);

  let grid = "";
  for (const tick of ticks) {
    grid += `<line class="chart-grid" x1="${left}" x2="${width - right}" y1="${y(tick.ms)}" y2="${y(tick.ms)}"/>`;
    grid += `<text class="chart-label" x="${left - 6}" y="${y(tick.ms) + 4}" text-anchor="end">${escapeHtml(tick.label)}</text>`;
  }

  // Label every third week, ending with the current week.
  let labels = "";
  weeks.forEach((week, i) => {
    if ((weeks.length - 1 - i) % 3 === 0) {
      labels += `<text class="chart-label" x="${center(i)}" y="${height - 8}" text-anchor="middle">${escapeHtml(formatShortDate(week.start))}</text>`;
    }
  });

  let bars = "";
  weeks.forEach((week, i) => {
    if (week.ms === 0) return;
    // At least 2 px tall, so a single short session still shows up next to a long week.
    const h = Math.max(2, y(0) - y(week.ms));
    const x0 = center(i) - barWidth / 2;
    const y0 = y(0) - h;
    const r = Math.min(3, h / 2); // rounded top corners only
    const d =
      `M${x0} ${y(0)} V${y0 + r} Q${x0} ${y0} ${x0 + r} ${y0} H${x0 + barWidth - r} ` +
      `Q${x0 + barWidth} ${y0} ${x0 + barWidth} ${y0 + r} V${y(0)} Z`;
    const current = i === weeks.length - 1 ? " current" : "";
    bars +=
      `<path class="chart-bar${current}" d="${d}">` +
      `<title>${escapeHtml(t("history.timeBarTitle", { date: formatShortDate(week.start), time: formatTotalTime(week.ms), sessions: counted("history.sessions", week.count) }))}</title></path>`;
  });

  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(t("history.timeChartLabel", { count: weeks.length }))}">
    ${grid}${labels}
    ${bars}
  </svg>`;
}

// ---------- rendering ----------

function renderStreaks(history, now) {
  const { current, longest } = calcStreaks(history, now);
  document.getElementById("currentStreak").textContent = counted("history.days", current);
  document.getElementById("longestStreak").textContent = counted("history.days", longest);
}

// "Today: 1 h 20 min · Total: 34 h 5 min" above the streak cards. Session time is the sum of
// elapsedMs, exactly like Time per week: breaks inside a session don't count, each plan block is its own
// session and the planned breaks between blocks aren't sessions. Today: the sessions whose day
// (sessionDay: the day a session started) is the device's current date; "Today: none yet" without
// one. Total: every session in the history.
function renderTotals(history, now) {
  const today = dayKey(startOfDay(now));
  const todays = history.filter((entry) => dayKey(sessionDay(entry)) === today);
  const sum = (entries) => entries.reduce((total, entry) => total + entry.elapsedMs, 0);
  const todayText = todays.length
    ? t("history.today", { time: formatTotalTime(sum(todays)) })
    : t("history.todayNone");
  // Each part stays on one line (.time-totals-part): on a narrow screen the line breaks after " ·",
  // never inside "2 h 5 min".
  const part = (text) => {
    const span = document.createElement("span");
    span.className = "time-totals-part";
    span.textContent = text;
    return span;
  };
  document.getElementById("timeTotals").replaceChildren(
    part(`${todayText} ·`), " ", part(t("history.total", { time: formatTotalTime(sum(history)) }))
  );
}

function renderWeeklyTime(history, now) {
  const weeks = calcWeeklyTime(history, now);
  const chart = document.getElementById("timeChart");
  const note = document.getElementById("timeNote");

  if (weeks.every((week) => week.count === 0)) {
    chart.innerHTML = "";
    note.textContent = t("history.timeNone");
    return;
  }

  chart.innerHTML = timeChartSvg(weeks);
  const thisWeek = weeks[weeks.length - 1];
  note.textContent =
    thisWeek.count === 0
      ? t("history.timeNoneThisWeek")
      : t("history.timeThisWeek", { time: formatTotalTime(thisWeek.ms), sessions: counted("history.sessions", thisWeek.count) });
}

function renderTrend(history, now) {
  const weeks = calcWeeklyTrend(history, now);
  const chart = document.getElementById("trendChart");
  const note = document.getElementById("trendNote");

  // Only Advanced-mode sessions have a focus %: with none in these weeks the section stays hidden.
  const section = document.getElementById("trendSection");
  section.hidden = weeks.every((week) => week.percent === null);
  if (section.hidden) {
    chart.innerHTML = "";
    note.textContent = "";
    return;
  }

  chart.innerHTML = trendChartSvg(weeks);
  const thisWeek = weeks[weeks.length - 1];
  note.textContent =
    thisWeek.percent === null
      ? t("history.focusNoneThisWeek")
      : t("history.focusThisWeek", { percent: thisWeek.percent, sessions: counted("history.sessions", thisWeek.count) });
}

function renderDayParts(history) {
  const parts = calcDayParts(history);
  // Hidden until at least one time of day has an Advanced-mode session (one with a focus %).
  const section = document.getElementById("dayPartsSection");
  section.hidden = parts.every((part) => part.count === 0);
  if (section.hidden) {
    document.getElementById("dayParts").textContent = "";
    return;
  }
  const eligible = parts.filter((part) => part.count >= MIN_SESSIONS_FOR_BEST_TIME);
  // Highest %, and with a tie the one with more sessions behind it.
  const best = eligible.sort((a, b) => b.percent - a.percent || b.count - a.count)[0] || null;

  document.getElementById("bestTime").textContent = best
    ? t(`history.best.${best.id}`, { percent: best.percent })
    : t("history.bestNotEnough", { count: MIN_SESSIONS_FOR_BEST_TIME });

  const list = document.getElementById("dayParts");
  list.innerHTML = "";
  for (const part of parts) {
    const item = document.createElement("li");
    item.className = "day-part" + (part === best ? " best" : "");
    item.innerHTML = `
      <div class="day-part-head">
        <span><strong></strong> <span class="muted small"></span></span>
        <span class="day-part-value"></span>
      </div>
      <div class="day-part-track"><div class="day-part-fill"></div></div>
      <span class="muted small day-part-count"></span>`;
    item.querySelector("strong").textContent = t(`dayPart.${part.id}`);
    item.querySelector(".day-part-head .muted").textContent = part.hours;
    item.querySelector(".day-part-value").textContent = part.percent === null ? "—" : t("history.percent", { percent: part.percent });
    item.querySelector(".day-part-fill").style.width = `${part.percent || 0}%`;
    item.querySelector(".day-part-count").textContent =
      part.count >= MIN_SESSIONS_FOR_BEST_TIME
        ? counted("history.sessions", part.count)
        : t("history.dayPartNeeds", { sessions: counted("history.sessions", part.count), count: MIN_SESSIONS_FOR_BEST_TIME });
    list.append(item);
  }
}

// Picked categories across all sessions, as bars (same look as the time-of-day list).
// Distractions without a category (skipped picker, or logged before categories
// existed) are only counted in the note.
function renderCategories(history) {
  const distractions = history.flatMap((entry) => entry.distractions);
  const counts = countCategories(distractions);
  const picked = counts.reduce((sum, category) => sum + category.count, 0);
  const notPicked = distractions.length - picked;

  const note = document.getElementById("categoryNote");
  if (distractions.length === 0) {
    note.textContent = t("history.categoriesNone");
  } else if (picked === 0) {
    note.textContent = t("history.categoriesNotPicked");
  } else {
    note.textContent =
      t("history.categoriesBasedOn", { count: picked }) +
      (notPicked > 0 ? t("history.categoriesNoneHad", { count: notPicked }) : "");
  }

  const list = document.getElementById("categoryList");
  list.innerHTML = "";
  counts.forEach((category, i) => {
    const percent = Math.round((category.count / picked) * 100);
    const item = document.createElement("li");
    item.className = "day-part" + (i === 0 ? " best" : "");
    item.innerHTML = `
      <div class="day-part-head">
        <strong></strong>
        <span class="day-part-value"></span>
      </div>
      <div class="day-part-track"><div class="day-part-fill"></div></div>`;
    item.querySelector("strong").textContent = category.label;
    item.querySelector(".day-part-value").textContent = t("history.categoryValue", { count: category.count, percent });
    item.querySelector(".day-part-fill").style.width = `${percent}%`;
    list.append(item);
  });
}

// moods: startedAt → mood id (shownMoods), for the small icon in a row that has one.
// Only the first listLimit rows are drawn; rows that don't show aren't drawn at all.
// notes: startedAt → { intention?, note? } (shownNotes): the intention and the note as two muted
// lines under the row's text, as plain text (textContent), both wrapping. Not editable here.
function renderSessionList(history, moods, notes = new Map()) {
  renderListControls(history.length);
  document.getElementById("editButton").textContent = t(editing ? "common.done" : "common.edit");
  const list = document.getElementById("sessionList");
  list.classList.toggle("editing", editing);
  list.innerHTML = "";
  list.append(sessionRows(history.slice(0, listLimit), moods, notes));
}

const listExpanded = () => listLimit > LIST_COLLAPSED;

// The list's title and the two buttons under it. total: the sessions in the history.
// Up to LIST_SIZE sessions: one button, "Show all {count}" / "Show fewer" (none with LIST_COLLAPSED
// or fewer), and the title "12 sessions". With more: "Show more" while there are older ones, "Show
// fewer" once the list is open, and the title says how many show, "Last 60 sessions (of 243)", until
// all of them do.
function renderListControls(total) {
  const shown = Math.min(total, listLimit);
  const long = total > LIST_SIZE;
  const toggle = document.getElementById("listToggle");
  toggle.hidden = long ? !listExpanded() : total <= LIST_COLLAPSED;
  toggle.textContent = listExpanded() ? t("history.showFewer") : t("history.showAll", { count: total });
  toggle.setAttribute("aria-expanded", String(listExpanded()));
  document.getElementById("listMore").hidden = !long || shown === total;
  // No-break spaces in history.listLast: next to the Edit button at 320px the title wraps before
  // "sessions (of 40)", not inside the brackets.
  document.getElementById("listTitle").textContent =
    long && shown < total
      ? t("history.listLast", { size: shown, total })
      : counted("history.sessions", total);
}

// The rows of these history entries, as a fragment for the list.
function sessionRows(entries, moods, notes) {
  const rows = document.createDocumentFragment();
  for (const entry of entries) {
    const item = document.createElement("li");
    item.className = "session-item";
    item.innerHTML = `
      <div class="session-item-main">
        <div><strong></strong> <span class="muted small session-item-mode"></span></div>
        <div class="muted small session-item-meta"></div>
      </div>
      <div class="session-item-focus"></div>`;
    item.querySelector("strong").textContent = characterName(entry);
    item.querySelector(".session-item-mode").textContent = `${modeName(entry.mode)} · ${styleLabel(entry.style)}`;
    if (entry.endedBy === "startOver") {
      const tag = document.createElement("span");
      tag.className = "session-tag";
      tag.textContent = t("history.restartedTag");
      tag.title = t("history.restartedTitle");
      item.querySelector(".session-item-mode").after(" ", tag);
    }
    // Inner weather: the mood marked after the session, as a small icon at the end of the first line.
    const mood = moods.get(entry.startedAt);
    if (mood) {
      const icon = document.createElement("span");
      icon.className = "session-mood";
      icon.setAttribute("role", "img");
      icon.setAttribute("aria-label", moodText(mood));
      icon.innerHTML = moodArt(mood);
      item.querySelector(".session-item-main > div").append(" ", icon);
    }
    item.querySelector(".session-item-meta").textContent = [
      formatSessionDate(entry),
      formatSessionLength(entry),
      counted("history.distractions", entry.distractions.length),
    ].join(" · ");
    // Breaks (Stop → Take a break): one factual line, only when there were any. Whole minutes, at
    // least 1, like the session length above it.
    const pauses = cleanPauses(entry.pauses);
    if (pauses.length) {
      const line = document.createElement("div");
      line.className = "muted small session-item-pauses";
      line.textContent = formatPauses(pauses, (ms) => t("time.min", { minutes: Math.max(1, Math.round(ms / 60000)) }));
      item.querySelector(".session-item-meta").after(line);
    }
    // Intention and note (js/notes.js): "You planned: …" and the note under it, after the other lines.
    const entryNotes = notes.get(entry.startedAt);
    if (entryNotes) {
      const main = item.querySelector(".session-item-main");
      if (entryNotes.intention) {
        const line = document.createElement("div");
        line.className = "muted small session-item-intention";
        line.textContent = t("notes.planned", { intention: entryNotes.intention });
        main.append(line);
      }
      if (entryNotes.note) {
        const line = document.createElement("div");
        line.className = "muted small session-item-note";
        line.textContent = entryNotes.note;
        main.append(line);
      }
    }

    const focus = item.querySelector(".session-item-focus");
    if (entry.focusPercent === null) {
      focus.textContent = "—";
      focus.title = t("history.noFocusTitle");
    } else {
      focus.textContent = t("history.percent", { percent: entry.focusPercent });
    }

    // On its own line under the row's text, so the text keeps its full width.
    if (editing) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn compact session-delete";
      button.textContent = t("common.delete");
      button.setAttribute(
        "aria-label",
        t("history.deleteLabel", { name: characterName(entry), date: formatDay(entry), time: formatClockTime(entry) })
      );
      button.dataset.startedAt = entry.startedAt;
      button.dataset.summary = formatSessionSummary(entry);
      item.append(button);
    }
    rows.append(item);
  }
  return rows;
}

// Draws (or redraws, after an import or a delete) everything that depends on the history.
function render() {
  renderPending = false;
  scheduleMidnightRedraw();
  const history = loadHistory();
  // Before the empty-history return: the time capsule shows with no sessions too. It can save
  // readyAt, so what the page was drawn from is taken after it. A capsule problem never stops the
  // rest of the page from being drawn.
  try {
    renderCapsules(history);
  } catch (error) {
    console.error(error);
  }
  drawnFrom = historySource();
  scheduleCapsuleRedraw();
  const empty = history.length === 0;
  renderStorageNote();
  // Saved data that couldn't be read: never stops the rest of the page from being drawn.
  try {
    renderSavedDataNote();
  } catch (error) {
    console.error(error);
  }
  // "No finished sessions yet … Start one →" would be a promise this browser can't keep.
  document.getElementById("historyEmpty").hidden = !empty || !canSave;
  document.getElementById("historyContent").hidden = empty;
  document.getElementById("historyMore").hidden = empty;
  // Export also works without sessions while there are time capsules to back up.
  document.getElementById("exportButton").disabled = empty && exportedCapsules().length === 0;
  // Delete all data: shows with no sessions too (characters, capsules or settings may be saved).
  updateDeleteAll();
  // The pill on the Progress tab: the same current streak as the card below (calcStreaks).
  renderStreakPill(empty ? 0 : calcStreaks(history, Date.now()).current);
  if (empty) {
    editing = false;
    listLimit = LIST_COLLAPSED;
    return;
  }

  const now = Date.now();
  renderTotals(history, now);
  renderStreaks(history, now);
  // An ease map problem only leaves that section out: the rest of the page is drawn as always.
  try {
    renderEase(history, now);
  } catch (error) {
    console.error(error);
    document.getElementById("easeSection").hidden = true;
  }
  renderWeeklyTime(history, now);
  renderTrend(history, now);
  renderDayParts(history);
  // A mood problem only leaves Inner weather out: the rest of the page is drawn as always.
  let moods = new Map();
  try {
    moods = shownMoods();
    renderMoods(history, moods, new Date(now));
  } catch (error) {
    console.error(error);
    moods = new Map();
    document.getElementById("moodSection").hidden = true;
  }
  renderCategories(history);
  // A notes problem only leaves the two lines out.
  let notes = new Map();
  try {
    notes = shownNotes();
  } catch (error) {
    console.error(error);
  }
  renderSessionList(history, moods, notes);
}

// ---------- inner weather (data and rules: js/mood.js; "Inner weather" in the README) ----------

// Whether Inner weather is on in this page. typeof: js/mood.js can be missing from a mixed-version
// cache; the page then simply has no mood parts.
function moodOn() {
  return typeof MOOD_ON === "boolean" && MOOD_ON;
}

// The saved moods of the sessions in the history (startedAt → mood id), or none while Inner
// weather is off (saved moods are then ignored, but kept).
function shownMoods() {
  return moodOn() ? loadMoods() : new Map();
}

// ---------- intention and note (data and rules: js/notes.js; "Intention and note" in the README) ----------

// Whether intentions and notes are on in this page. typeof: js/notes.js can be missing from a
// mixed-version cache; the page then simply has no note lines.
function notesOn() {
  return typeof NOTES_ON === "boolean" && NOTES_ON && typeof loadNotes === "function";
}

// The saved intentions and notes (startedAt → { intention?, note? }), or none while they're off
// (saved notes are then ignored, but kept).
function shownNotes() {
  return notesOn() ? loadNotes() : new Map();
}

// The day picked in the strip ("YYYY-MM-DD", see dayKey), or null: its line stays through redraws
// while that day is still one of the 7.
let moodDayPicked = null;

// The "Inner weather" section: only when at least one session in the history has a mood. The last
// 7 days (weekMoods in js/mood.js), today on the right: the day's icon, or an empty dot for a day
// without a mood, with its weekday under it (short, or narrow in a narrow section: see .mood-section
// in css/style.css). Each day is a toggle button named with its full date and mood ("Monday 24
// November, Rainy: it was hard going"); tapping it shows "Rainy: it was hard going" (or "Not marked")
// in the line under the strip, tapping it again clears the line.
function renderMoods(history, moods, now) {
  const section = document.getElementById("moodSection");
  const any = history.some((entry) => entry && moods.has(entry.startedAt));
  section.hidden = !any;
  const list = document.getElementById("moodWeek");
  // A redraw replaces the buttons: the focused one gets its replacement's focus back.
  const focusedDay = list.contains(document.activeElement) ? document.activeElement.dataset.day : null;
  list.textContent = "";
  if (!any) {
    moodDayPicked = null;
    showMoodDay(null);
    return;
  }
  list.setAttribute("aria-label", t("mood.stripLabel"));
  const week = weekMoods(history, moods, now);
  if (!week.some(({ day }) => dayKey(day) === moodDayPicked)) moodDayPicked = null;
  for (const { day, mood } of week) {
    const key = dayKey(day);
    const item = document.createElement("li");
    item.className = "mood-day";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mood-day-button";
    button.dataset.day = key;
    button.dataset.text = mood ? moodText(mood) : t("mood.none");
    button.setAttribute("aria-pressed", String(key === moodDayPicked));
    button.setAttribute("aria-label", t("mood.dayLabel", {
      day: I18N.formatDate(day, { weekday: "long", day: "numeric", month: "long" }),
      mood: button.dataset.text,
    }));
    const icon = document.createElement("span");
    icon.className = "mood-day-icon";
    icon.innerHTML = moodArt(mood);
    const label = document.createElement("span");
    label.className = "mood-day-label";
    const short = document.createElement("span");
    short.className = "mood-day-short";
    short.textContent = I18N.formatDate(day, { weekday: "short" });
    const narrow = document.createElement("span");
    narrow.className = "mood-day-narrow";
    narrow.textContent = I18N.formatDate(day, { weekday: "narrow" });
    label.append(short, narrow);
    button.append(icon, label);
    item.append(button);
    list.append(item);
    if (key === focusedDay) button.focus();
  }
  showMoodDay(list.querySelector(`[data-day="${moodDayPicked}"]`));
}

// The line under the strip: the picked day's "Rainy: it was hard going" or "Not marked", empty when
// no day is picked (it keeps its height, so nothing moves).
function showMoodDay(button) {
  document.getElementById("moodDayLine").textContent = button ? button.dataset.text : "";
}

function onMoodDayClick(event) {
  const button = event.target.closest(".mood-day-button");
  if (!button) return;
  moodDayPicked = moodDayPicked === button.dataset.day ? null : button.dataset.day;
  for (const other of document.querySelectorAll("#moodWeek .mood-day-button")) {
    other.setAttribute("aria-pressed", String(other.dataset.day === moodDayPicked));
  }
  showMoodDay(moodDayPicked ? button : null);
}

// ---------- when it goes easiest (data: moodTimes in js/mood.js; "When it goes easiest" in the README) ----------

// Whether the ease map is on in this page. typeof: an older js/mood.js from a mixed-version cache
// has no MOOD_TIMES_ON; the page then simply has no ease map.
function easeOn() {
  return moodOn() && typeof MOOD_TIMES_ON === "boolean" && MOOD_TIMES_ON && typeof moodTimes === "function";
}

// The setup checkbox "Ask how it felt at the end" (moodQuestion in ct_prefs_v1, written by app.js;
// missing or unreadable counts as on, as in app.js).
function moodQuestionOn() {
  try {
    const prefs = JSON.parse(localStorage.getItem(HISTORY_PREFS_KEY));
    return !(prefs && typeof prefs === "object" && prefs.moodQuestion === false);
  } catch {
    return true;
  }
}

// The square tapped last: { part: "hour" | "grid", key } (key "9" or "1-21" for Tuesday 21:00), or
// null. Only one detail line shows at a time, and it stays through redraws.
let easePicked = null;

// A fixed Monday (1 Jan 2024) read in UTC, so weekday and hour names come from Intl in the current
// language and no timezone or daylight saving change can shift them.
const easeDate = (weekday, hour) => new Date(Date.UTC(2024, 0, 1 + weekday, hour));

// "4.3": one decimal, with the language's decimal mark ("4,3" in Hungarian).
// The ease map's two Intl formatters, made once per language (a draw formats about 200 numbers).
const easeFormatters = new Map();
function easeFormatter(kind) {
  const locale = I18N.language().intlLocale;
  const id = `${locale}|${kind}`;
  if (!easeFormatters.has(id)) {
    easeFormatters.set(id, kind === "score"
      ? new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
      : new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }));
  }
  return easeFormatters.get(id);
}

function formatEaseScore(value) {
  return easeFormatter("score").format(value);
}

// "9:00" / "09:00": the start of an hour in the language's own time format.
function easeClock(hour) {
  return I18N.formatDate(easeDate(0, hour), { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
}

// The hour alone ("9") for the squares and the grid's labels: the hour part of easeClock's format,
// so it matches the headline and is never "09 Uhr".
function easeHourNumber(hour) {
  const parts = easeFormatter("clock").formatToParts(easeDate(0, hour));
  const part = parts.find((p) => p.type === "hour");
  return part ? part.value : String(hour);
}

// A weekday's name from Intl. capital: with its first letter in upper case, for the start of a line
// ("Kedd 21:00: …"; Intl writes "kedd").
function easeWeekday(weekday, style, capital) {
  const name = I18N.formatDate(easeDate(weekday, 12), { weekday: style, timeZone: "UTC" });
  return capital ? name.charAt(0).toLocaleUpperCase(I18N.language().intlLocale) + name.slice(1) : name;
}

// A slot's { count, score, level }: score is the average rounded to one decimal, and the level is
// worked out from that rounded number, so the colour always matches the number shown. Fewer than
// MIN_SESSIONS_FOR_EASE sessions: no score, level 0 ("no data").
// Levels: 1 under 1.5 (hardest), 2 from 1.5, 3 from 2.5, 4 from 3.5, 5 from 4.5 (easiest).
function easeSlot({ count, sum }) {
  if (count < MIN_SESSIONS_FOR_EASE) return { count, score: null, level: 0 };
  const score = Math.round((sum / count) * 10) / 10;
  const level = score < 1.5 ? 1 : score < 2.5 ? 2 : score < 3.5 ? 3 : score < 4.5 ? 4 : 5;
  return { count, score, level };
}

// The detail line (and the square's name): "Tuesday 21:00: 4 sessions, 1.8 / 5", "…: 2 sessions,
// needs 3 to count" or "…: no data yet".
function easeSlotText(when, slot) {
  if (slot.count === 0) return t("ease.slotNone", { when });
  if (slot.score === null) return t("ease.slotNeeds", { when, count: slot.count, need: MIN_SESSIONS_FOR_EASE });
  return t("ease.slot", { when, count: slot.count, score: formatEaseScore(slot.score) });
}

// Short text for a cell of the hidden tables: "1.8 / 5, 4 sessions", "2 sessions, needs 3" or "No data".
function easeCellText(slot) {
  if (slot.count === 0) return t("ease.noData");
  if (slot.score === null) return t("ease.cellNeeds", { count: slot.count, need: MIN_SESSIONS_FOR_EASE });
  return t("ease.cell", { count: slot.count, score: formatEaseScore(slot.score) });
}

function easeButton(part, key, slot, text) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ease-cell";
  button.dataset.part = part;
  button.dataset.key = key;
  button.dataset.level = String(slot.level);
  button.dataset.text = text;
  button.setAttribute("aria-label", text);
  button.setAttribute("aria-pressed", String(Boolean(easePicked && easePicked.part === part && easePicked.key === key)));
  return button;
}

// A label of the weekday x hour grid (aria-hidden: the buttons carry the names). Its place in each
// layout is set with --pr/--pc (phone: 7 weekday columns x 24 hour rows) and --lr/--lc (wide: 24 hour
// columns x 7 weekday rows); see .ease-grid in css/style.css.
function easeGridLabel(className, place, content) {
  const label = document.createElement("span");
  label.className = `ease-label ${className}`;
  label.setAttribute("aria-hidden", "true");
  label.style.cssText = place;
  if (typeof content === "string") label.textContent = content;
  else label.append(...content);
  return label;
}

// The "When it goes easiest" section. Shown while the ease map is on (easeOn) and either the setup
// checkbox "Ask how it felt at the end" is on or a session of the last 12 weeks has a mood, so old
// marks stay visible but nobody is told to mark moods while they can't.
function renderEase(history, now) {
  const section = document.getElementById("easeSection");
  if (!easeOn()) {
    section.hidden = true;
    return;
  }
  // The same 12 weeks as "Time per week" and "Weekly focus": from the Monday 11 weeks before this one.
  const fromDay = addDays(startOfWeek(now), -7 * (TREND_WEEKS - 1));
  const data = moodTimes(history, loadMoods(), fromDay);
  section.hidden = data.total === 0 && !moodQuestionOn();
  if (section.hidden) return;

  // A redraw replaces the buttons: the focused one gets its replacement's focus back.
  const focused = section.contains(document.activeElement) && document.activeElement.classList.contains("ease-cell")
    ? `${document.activeElement.dataset.part}|${document.activeElement.dataset.key}`
    : null;

  const hours = data.hours.map(easeSlot);
  const cells = data.cells.map((row) => row.map(easeSlot));

  // The headline: the easiest hour with enough sessions; a tie goes to the hour with more sessions,
  // then the earlier one. None yet: the line that says how the map fills in.
  let best = null;
  hours.forEach((slot, hour) => {
    if (slot.score === null) return;
    if (!best || slot.score > best.score || (slot.score === best.score && slot.count > best.count)) best = { ...slot, hour };
  });
  const headline = document.getElementById("easeHeadline");
  headline.textContent = best
    ? t("ease.best", { time: easeClock(best.hour), score: formatEaseScore(best.score), count: best.count })
    : t("ease.empty");
  headline.classList.toggle("muted", !best);

  // Part A: 24 hour squares, 6 per row.
  const hourBox = document.getElementById("easeHours");
  hourBox.textContent = "";
  hours.forEach((slot, hour) => {
    const button = easeButton("hour", String(hour), slot, easeSlotText(easeClock(hour), slot));
    const number = document.createElement("span");
    number.className = "ease-cell-hour";
    number.setAttribute("aria-hidden", "true");
    number.textContent = easeHourNumber(hour);
    button.append(number);
    hourBox.append(button);
  });

  // Part B: weekday x hour. One set of elements for both layouts: each has its row and column for
  // the phone layout (--pr, --pc) and for the wide one (--lr, --lc). Row/column 1 holds the labels.
  const grid = document.getElementById("easeGrid");
  grid.textContent = "";
  for (let weekday = 0; weekday < 7; weekday++) {
    const short = document.createElement("span");
    short.className = "ease-day-short";
    short.textContent = easeWeekday(weekday, "short");
    const narrow = document.createElement("span");
    narrow.className = "ease-day-narrow";
    narrow.textContent = easeWeekday(weekday, "narrow");
    grid.append(easeGridLabel("ease-label-day", `--pr:1;--pc:${weekday + 2};--lr:${weekday + 2};--lc:1`, [short, narrow]));
  }
  for (let hour = 0; hour < 24; hour += 3) {
    grid.append(easeGridLabel("ease-label-hour", `--pr:${hour + 2};--pc:1;--lr:1;--lc:${hour + 2}`, easeHourNumber(hour)));
  }
  for (let weekday = 0; weekday < 7; weekday++) {
    const dayName = easeWeekday(weekday, "long", true);
    for (let hour = 0; hour < 24; hour++) {
      const slot = cells[weekday][hour];
      const when = t("ease.dayHour", { day: dayName, time: easeClock(hour) });
      const button = easeButton("grid", `${weekday}-${hour}`, slot, easeSlotText(when, slot));
      button.style.cssText = `--pr:${hour + 2};--pc:${weekday + 2};--lr:${weekday + 2};--lc:${hour + 2}`;
      grid.append(button);
    }
  }

  renderEaseTables(hours, cells);
  showEaseLine();
  if (focused) {
    const [part, key] = focused.split("|");
    const again = section.querySelector(`.ease-cell[data-part="${part}"][data-key="${key}"]`);
    if (again) again.focus();
  }
}

// The same numbers for screen readers, as two tables in .visually-hidden boxes: by hour under part A
// (#easeTables), by weekday and hour with part B inside its details (#easeGridTable).
function renderEaseTables(hours, cells) {
  const box = document.getElementById("easeTables");
  const gridBox = document.getElementById("easeGridTable");
  box.textContent = "";
  gridBox.textContent = "";
  const cell = (tag, text, scope) => {
    const element = document.createElement(tag);
    element.textContent = text;
    if (scope) element.scope = scope;
    return element;
  };
  const table = (caption, head, rows) => {
    const element = document.createElement("table");
    element.append(cell("caption", caption));
    const headRow = document.createElement("tr");
    headRow.append(...head.map((text) => cell("th", text, "col")));
    const thead = document.createElement("thead");
    thead.append(headRow);
    const tbody = document.createElement("tbody");
    for (const [label, values] of rows) {
      const row = document.createElement("tr");
      row.append(cell("th", label, "row"), ...values.map((text) => cell("td", text)));
      tbody.append(row);
    }
    element.append(thead, tbody);
    return element;
  };
  box.append(
    table(t("ease.tableHours"), [t("ease.tableHour"), t("ease.tableEase")], hours.map((slot, hour) => [easeClock(hour), [easeCellText(slot)]]))
  );
  gridBox.append(
    table(
      t("ease.tableGrid"),
      [t("ease.tableDay"), ...hours.map((slot, hour) => easeClock(hour))],
      cells.map((row, weekday) => [easeWeekday(weekday, "long", true), row.map(easeCellText)])
    )
  );
}

// The detail lines: the picked square's text under its own part, the other line empty (both keep
// their height, so nothing moves).
function showEaseLine() {
  const picked = easePicked && document.querySelector(`#easeSection .ease-cell[data-part="${easePicked.part}"][data-key="${easePicked.key}"]`);
  if (!picked) easePicked = null;
  document.getElementById("easeHoursLine").textContent = picked && easePicked.part === "hour" ? picked.dataset.text : "";
  document.getElementById("easeGridLine").textContent = picked && easePicked.part === "grid" ? picked.dataset.text : "";
}

// A tap (or Enter / Space) on a square: shows its line; tapping the picked one again clears it.
function onEaseClick(event) {
  const button = event.target.closest(".ease-cell");
  if (!button) return;
  const same = easePicked && easePicked.part === button.dataset.part && easePicked.key === button.dataset.key;
  easePicked = same ? null : { part: button.dataset.part, key: button.dataset.key };
  for (const other of document.querySelectorAll("#easeSection .ease-cell")) {
    other.setAttribute("aria-pressed", String(Boolean(easePicked && other === button)));
  }
  showEaseLine();
}

// "Your browser isn't letting this site save data": in place of the empty state, or above the
// sessions if some can still be read (e.g. storage that is full, not blocked). Only changes when
// canSave changed, and the text is set when it appears, so a screen reader reads it once.
function renderStorageNote() {
  const note = document.getElementById("historyStorageNote");
  if (note.hidden === canSave) return;
  note.textContent = canSave ? "" : t("storage.historyNote");
  note.hidden = canSave;
}

// ---------- saved data that couldn't be read (js/saved-data.js; see the README) ----------

// Everything the saved data note is about, read fresh: { texts, damaged, damagedSessions, copies }.
// texts: the unreadable texts ([{ key, storedAs, text }]): every rescue copy (<key>_unreadable), plus
// the lists whose own text can't be read and has no copy yet (storage full, or a different earlier
// copy in the way). damaged: the damaged entries of lists that are otherwise readable
// ([{ key, position, entry }]): the history's sessions that fail isUsableEntry, the characters that
// fail cleanCustomCharacter, the capsules that fail cleanCapsule and the Inner weather entries with an
// unknown id or an odd name, and the notes entries that aren't an object of texts. damagedSessions:
// how many of those are sessions. copies: whether there's
// a rescue copy that "Remove it" can delete. typeof: js/mood.js or js/capsules.js from a mixed-version
// cache then simply adds nothing.
function savedDataReport() {
  const texts = unreadableCopies().map(({ key, text }) => ({ key, storedAs: unreadableKey(key), text }));
  const copies = texts.length > 0;
  const stores = [[HISTORY_KEY, readSavedHistory()], [CUSTOM_KEY, readSavedCustom()]];
  if (typeof readSavedMoods === "function") stores.push([MOOD_KEY, readSavedMoods()]);
  if (typeof readSavedNotes === "function") stores.push([NOTES_KEY, readSavedNotes()]);
  if (typeof readSavedCapsules === "function") stores.push([CAPSULES_KEY, readSavedCapsules()]);
  const damaged = [];
  let damagedSessions = 0;
  for (const [key, saved] of stores) {
    if (saved.state === "unreadable" && !texts.some((item) => item.key === key && item.text === saved.raw)) {
      texts.push({ key, storedAs: key, text: saved.raw });
    }
    for (const { position, entry } of saved.damaged) damaged.push({ key, position, entry });
    if (key === HISTORY_KEY) damagedSessions = saved.damaged.length;
  }
  return { texts, damaged, damagedSessions, copies };
}

// The note above the sessions: shown while there's anything in savedDataReport. One line for
// unreadable text, one for damaged sessions, one for other damaged entries. Download whenever it
// shows, Remove it only while there's a copy to remove.
function renderSavedDataNote() {
  const report = savedDataReport();
  const other = report.damaged.length - report.damagedSessions;
  const line = (id, text) => {
    const element = byId(id);
    element.textContent = text;
    element.hidden = !text;
  };
  line("savedDataUnreadable", report.texts.length ? t("savedData.unreadable") : "");
  line("savedDataDamaged", report.damagedSessions ? t("savedData.damagedSessions", { count: report.damagedSessions }) : "");
  line("savedDataOther", other > 0 ? t("savedData.damagedOther") : "");
  byId("savedDataRemove").hidden = !report.copies;
  byId("savedDataNote").hidden = report.texts.length === 0 && report.damaged.length === 0;
}

// The text is cleared first and set a moment later, so screen readers read it out again.
let savedDataStatusTimer = null;

function showSavedDataStatus(message, isError) {
  const status = byId("savedDataStatus");
  clearTimeout(savedDataStatusTimer);
  status.textContent = "";
  status.classList.toggle("error", isError);
  savedDataStatusTimer = setTimeout(() => {
    status.textContent = message;
  }, 100);
}

// "Download the unreadable data": one .json file with the raw texts exactly as they were saved and the
// damaged entries, each with its key and position (buildUnreadableExport in js/saved-data.js). Made
// right here: nothing is stored or sent. Import refuses this file (it isn't an export).
function downloadUnreadableData() {
  const report = savedDataReport();
  if (report.texts.length === 0 && report.damaged.length === 0) return;
  downloadJson(buildUnreadableExport(report.texts, report.damaged), `concentraining-unreadable-data-${dayKey(new Date())}.json`);
  showSavedDataStatus(t("savedData.downloaded"), false);
}

// "Remove it": asks first; only "Remove" deletes the copies (removeUnreadableCopies). The data that is
// still saved (damaged entries, unreadable text without a copy) stays. Focus: back on the button, or,
// if it's gone, on the note (or the status line when the note is gone too).
async function confirmRemoveUnreadable() {
  const answer = await ask(byId("savedDataDialog"));
  if (answer !== "remove") {
    if (renderPending) render();
    if (!byId("savedDataRemove").hidden) byId("savedDataRemove").focus();
    return;
  }
  const removed = removeUnreadableCopies();
  render();
  showSavedDataStatus(t(removed ? "savedData.removed" : "savedData.removeFailed"), !removed);
  if (!byId("savedDataRemove").hidden) byId("savedDataRemove").focus();
  else if (!byId("savedDataNote").hidden) byId("savedDataNote").focus();
  else byId("savedDataStatus").focus();
}

// What shows when there are no sessions: the empty state, or the storage note in its place.
function emptyPlace() {
  const empty = document.getElementById("historyEmpty");
  return empty.hidden ? document.getElementById("historyStorageNote") : empty;
}

// ---------- changes made elsewhere ----------

// The saved history as text, plus today's date: the streak and "this week" depend on the day too.
// Same text as last time: nothing to draw again.
function historySource() {
  let saved = null;
  try {
    saved = localStorage.getItem(HISTORY_KEY);
  } catch {
    // storage blocked: loadHistory sees an empty history, so does this
  }
  // The custom characters too: a rename or delete in another tab changes the names shown.
  // And the time capsules: one sealed, opened or deleted in another tab shows up.
  // dueCapsuleCount: how many date capsules have reached their time, so one that opened while the
  // page was hidden (a sleeping phone) is drawn when it's shown again.
  const capsules = CAPSULES_ON ? `${readCapsulesRaw()}|${dueCapsuleCount()}` : "";
  // And the moods: one picked or removed on a summary in another tab shows up.
  const moods = moodOn() ? readMoodsRaw() : "";
  // And the notes: a note written on a summary in another tab shows up.
  const notes = notesOn() ? readNotesRaw() : "";
  // And the setup checkbox "Ask how it felt at the end": it decides whether an empty ease map shows.
  const ask = easeOn() ? moodQuestionOn() : "";
  // And the copies of unreadable data (js/saved-data.js): one made or removed in another tab.
  return `${dayKey(new Date())}|${canSave}|${saved}|${readCustomRaw()}|${capsules}|${moods}|${notes}|${ask}|${unreadableCopiesRaw()}`;
}

// "Today" changes at midnight, and with it the current streak and "this week". A page that stays
// open and visible gets no other event then, so a timer goes off once, 1 second after the next local
// midnight, and draws the page again through refreshInBackground (so not under an open Delete
// dialog, and only if the day really changed). Every draw sets it again; so does the timer itself,
// in case nothing was drawn (a timer that went off early, or the dialog was open). A timezone
// change or a sleeping phone can make it late or early: showing the page again (visibilitychange)
// checks the day anyway.
// A date capsule opens at its opensAt, also while the page stays open: a timer goes off half a
// second after the next sealed capsule's opensAt and draws the page again through
// refreshInBackground (dueCapsuleCount in historySource has changed then). Set again after every
// draw and by the timer itself. Times further away than CAPSULE_TIMER_MAX_MS are checked again then.
function scheduleCapsuleRedraw() {
  clearTimeout(capsuleOpenTimer);
  if (!CAPSULES_ON) return;
  let next = null;
  try {
    next = nextCapsuleOpensAt();
  } catch (error) {
    console.error(error);
  }
  if (next === null) return;
  const delay = Math.min(Math.max(0, next - Date.now()) + 500, CAPSULE_TIMER_MAX_MS);
  capsuleOpenTimer = setTimeout(() => {
    refreshInBackground();
    scheduleCapsuleRedraw();
  }, delay);
}

function scheduleMidnightRedraw() {
  clearTimeout(midnightTimer);
  const nextMidnight = addDays(startOfDay(Date.now()), 1);
  midnightTimer = setTimeout(() => {
    refreshInBackground();
    scheduleMidnightRedraw();
  }, nextMidnight.getTime() - Date.now() + 1000);
}

// The page keeps showing what it drew, so it's drawn again when the history (or canSave) may have changed
// without this page: a session saved, deleted or imported in another tab (the storage event), a
// return from the back/forward cache (e.g. Android Back after a session on index.html), or the
// page being shown again (Android can freeze a background tab, so it may miss the storage event).
// Edit mode stays as it is, and so do the "Session deleted." and Backup lines.
function refreshInBackground() {
  if (document.getElementById("deleteDialog").open || document.getElementById("capsuleDeleteDialog").open ||
      document.getElementById("savedDataDialog").open || document.getElementById("deleteAllDialog").open) {
    renderPending = true; // drawn when the dialog closes (confirmDelete, confirmCapsuleDelete, confirmDeleteAll)
    return;
  }
  if (historySource() === drawnFrom) return;
  redrawKeepingFocus(document.activeElement);
}

// render() replaces the list, so a focused Delete button is replaced too: focus goes to the new
// button of the same session, or to the one now at its place if that session is gone (see
// focusInList). Anything else focused stays, unless no sessions are left and it's hidden (Edit) or
// disabled (Export) now: then focus goes to the empty state (or the storage note in its place),
// which replaces the content.
function redrawKeepingFocus(focused) {
  const element = focused && focused !== document.body && focused.closest ? focused : null;
  const deleteButton = element ? element.closest(".session-delete") : null;
  const position = deleteButton ? deleteButtons().indexOf(deleteButton) : -1;
  // A time capsule card, its message or one of its buttons: drawn again too (refocusCapsule).
  const capsuleElement = element ? element.closest("[data-capsule-id]") : null;
  render();
  const empty = emptyPlace();
  if (capsuleElement) {
    refocusCapsule(capsuleElement);
  } else if (element && element.id === "capsuleWrite" && element.disabled) {
    document.getElementById("capsuleTitle").focus(); // another tab sealed the third message
  } else if (deleteButton) {
    focusInList(Number(deleteButton.dataset.startedAt), position);
  } else if (element && (element.id === "listToggle" || element.id === "listMore") && element.hidden && empty.hidden) {
    focusListButton(); // e.g. fewer sessions left: that button went away
  } else if (element && !empty.hidden && (element.closest("[hidden]") || element.disabled)) {
    empty.focus();
  }
}

// After the list is drawn again: the Delete button of the session that started at startedAt, or
// else the one now at position (the row that moved up into it, or the row above if it was the last
// one). With no sessions left the empty state replaces the list (render turns edit mode off then).
function focusInList(startedAt, position) {
  const buttons = editing ? deleteButtons() : [];
  const same = buttons.find((button) => Number(button.dataset.startedAt) === startedAt);
  if (same) {
    same.focus();
  } else if (buttons.length > 0) {
    buttons[Math.min(Math.max(position, 0), buttons.length - 1)].focus();
  } else {
    emptyPlace().focus();
  }
}

// ---------- deleting a session ----------

// Opens a <dialog> and resolves with the value of the button that closed it ("" for Esc / Back).
// Same as ask() in app.js, which this page doesn't load.
function ask(dialog) {
  return new Promise((resolve) => {
    dialog.returnValue = "";
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true });
    dialog.showModal();
  });
}

function deleteButtons() {
  return [...document.querySelectorAll("#sessionList .session-delete")];
}

// The text is cleared first and set a moment later, so screen readers read it out again even
// when it's the same as last time (two deletes in a row).
let deleteStatusTimer = null;

function showDeleteStatus(message, isError) {
  const status = document.getElementById("deleteStatus");
  clearTimeout(deleteStatusTimer);
  status.textContent = "";
  status.classList.toggle("error", isError);
  deleteStatusTimer = setTimeout(() => {
    status.textContent = message;
  }, 100);
}

function clearDeleteStatus() {
  clearTimeout(deleteStatusTimer);
  document.getElementById("deleteStatus").textContent = "";
}

// Edit opens the list first (at least LIST_SIZE rows; "Show more" reaches the older ones); Done leaves
// the list as it is.
function toggleEditing() {
  editing = !editing;
  if (editing) listLimit = Math.max(listLimit, LIST_SIZE);
  if (!editing) clearDeleteStatus();
  render();
}

// "Show all {count}" / "Show fewer". The buttons are never rebuilt, so the focus stays; with more than
// LIST_SIZE sessions "Show fewer" goes away and "Show more" gets it. After "Show fewer" the list gets
// shorter under the reader: the button is brought back into view.
function toggleListExpanded() {
  listLimit = listExpanded() ? LIST_COLLAPSED : LIST_SIZE;
  render();
  const button = focusListButton(document.getElementById("listToggle"));
  if (!listExpanded()) button.scrollIntoView({ block: "nearest" });
}

// "Show more": LIST_SIZE rows more (from collapsed: up to LIST_SIZE). Only the new rows are drawn,
// the rest of the page stays; if the saved data changed since the last draw, everything is drawn.
// On the last step the button goes away and "Show fewer" gets the focus.
function showMoreSessions() {
  const from = listLimit;
  listLimit = listExpanded() ? listLimit + LIST_SIZE : LIST_SIZE;
  if (historySource() !== drawnFrom) {
    render();
  } else {
    const history = loadHistory();
    let moods = new Map();
    let notes = new Map();
    try {
      moods = shownMoods();
      notes = shownNotes();
    } catch (error) {
      console.error(error);
    }
    document.getElementById("sessionList").append(sessionRows(history.slice(from, listLimit), moods, notes));
    renderListControls(history.length);
  }
  if (document.getElementById("historyContent").hidden) emptyPlace().focus(); // all deleted meanwhile
  else focusListButton(document.getElementById("listMore"));
}

// Focuses preferred if it shows, else the list's button that does, else Edit. Returns the button.
function focusListButton(preferred) {
  const buttons = [preferred, document.getElementById("listMore"), document.getElementById("listToggle")];
  const button = buttons.find((one) => one && !one.hidden) || document.getElementById("editButton");
  button.focus({ preventScroll: true });
  return button;
}

// Asks first; only "Delete" in the dialog deletes. The page's own copy of the history is never
// written back: deleteFromHistory reads the saved one again (see history-store.js).
// If the history changed in another tab while the dialog was open, the page is drawn again once,
// right after it closes, whatever the answer (a delete draws it anyway).
async function confirmDelete(button) {
  document.getElementById("deleteSummary").textContent = button.dataset.summary;
  const answer = await ask(document.getElementById("deleteDialog"));
  const startedAt = Number(button.dataset.startedAt);

  // "missing" (already deleted in another tab) needs no message of its own: it's gone either way.
  const deleted = answer === "delete" ? deleteFromHistory(startedAt) : "";
  // Its mood goes too (also when another tab deleted the session). A failed write needs no message:
  // the next mood write drops it anyway (setMood in js/mood.js).
  if (deleted && deleted !== "failed" && moodOn()) {
    try {
      removeMood(startedAt);
    } catch (error) {
      console.error(error);
    }
  }
  // Its intention and note go too, the same way (removeNote in js/notes.js).
  if (deleted && deleted !== "failed" && notesOn()) {
    try {
      removeNote(startedAt);
    } catch (error) {
      console.error(error);
    }
  }
  if (answer !== "delete" || deleted === "failed") {
    if (answer === "delete") {
      showDeleteStatus(t("history.deleteFailed"), true);
    }
    const changed = renderPending && historySource() !== drawnFrom;
    renderPending = false;
    if (changed) redrawKeepingFocus(button); // its session's new button, or the one at its place
    else button.focus();
    return;
  }

  const position = deleteButtons().indexOf(button);
  render();
  showDeleteStatus(t("history.deleted"), false);
  // Focus stays at the same place in the list: the row that moved up into it, or the row above
  // if it was the last one. With no sessions left, the empty state replaces the list (render
  // turns edit mode off then, and leaves the hidden list as it was).
  focusInList(startedAt, position);
}

// ---------- time capsule (data and rules: js/capsules.js) ----------

// How long the envelope takes to open (the CSS transition in the "envelope art" block of style.css).
const CAPSULE_OPEN_MS = 400;
// Opened on this page since it loaded: they stay at the top where they were opened, with the
// message showing, until the next visit (then they're under "Opened messages").
const openedThisVisit = new Set();
// The form: how the message opens ("date" or "time") and the picked time chip (ms, or null).
let capsuleOpensBy = "date";
let capsulePickedMs = null;
let capsulePickedAt = null; // "On a day": the day and time from the date sheet (ms), or null
let capsuleFormTimer = 0; // while the form is open: checks every 30 s that the picked time isn't too soon
// Redraws the page when the next date capsule's opensAt comes (see scheduleCapsuleRedraw).
let capsuleOpenTimer = 0;
const CAPSULE_FORM_CHECK_MS = 30 * 1000;
// A browser timer can't wait longer than about 24.8 days: later times are checked again after this.
const CAPSULE_TIMER_MAX_MS = 24 * 24 * 60 * 60 * 1000;
// "Custom" (the time sheet): the amount set there (ms, or null) and whether it's the one picked.
let capsuleCustomMs = null;
let capsulePickedCustom = false;
let capsuleCountTimer = 0;
const capsuleStatusTimers = {};

const byId = (id) => document.getElementById(id);

// The history page's date format (weekday, day, month), with the year when it isn't this year:
// a message can open up to 2 years ahead.
// When a date capsule opens: "Today, 20:00", "Tomorrow, 8:00" or the date with weekday and year
// and the time ("2026. dec. 24., csütörtök, 8:00"). "Today" / "tomorrow" come from Intl in the
// current language (numeric: "auto"), the time in the language's own format. capital: the first
// letter in upper case (the form's button); the sealed card uses it in the middle of a line
// ("Opens: tomorrow, 8:00").
function formatCapsuleWhen(ms, capital) {
  const date = new Date(ms);
  const locale = I18N.language().intlLocale;
  const time = I18N.formatDate(date, { hour: "numeric", minute: "2-digit" });
  const today = startOfDay(Date.now());
  const offset = Math.round((startOfDay(ms) - today) / 86400000);
  let day;
  if (offset === 0 || offset === 1) {
    day = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(offset, "day");
  } else {
    day = I18N.formatDate(date, { weekday: I18N.language().weekday || "short", day: "numeric", month: "short", year: "numeric" });
  }
  const text = t("capsule.when", { day, time });
  return capital ? text.charAt(0).toLocaleUpperCase(locale) + text.slice(1) : text;
}

function formatCapsuleDate(date) {
  const options = { weekday: I18N.language().weekday || "short", day: "numeric", month: "short" };
  if (date.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
  return I18N.formatDate(date, options);
}

// Like formatTotalTime ("45 min", "1 h", "2 h 15 min"), but rounded UP to whole minutes, so a
// sealed message never says "0 min more".
function formatTimeLeft(ms) {
  const total = Math.max(1, Math.ceil(ms / 60000));
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return t("time.min", { minutes });
  return minutes ? t("time.hMin", { hours, minutes }) : t("time.h", { hours });
}

function capsuleChipLabel(ms) {
  return ms < 60 * 60 * 1000 ? t("capsule.chipMin", { minutes: ms / 60000 }) : t("capsule.chipHours", { hours: ms / 3600000 });
}

function writtenOpenedLine(capsule) {
  return t("capsule.writtenOpened", {
    written: formatCapsuleDate(new Date(capsule.createdAt)),
    opened: formatCapsuleDate(new Date(capsule.openedAt)),
  });
}

function capsuleButton(capsule, action, label, ariaLabel, className) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.setAttribute("aria-label", ariaLabel);
  button.dataset.capsuleId = capsule.id;
  button.dataset.action = action;
  return button;
}

// One card. kind: "sealed" (waiting), "ready" (Open), "openedHere" (opened on this visit, at the
// top) or "opened" (the Opened messages list). The message text is only ever added to an opened
// card, with textContent: a sealed message is never on the page, not even hidden.
function capsuleCard(capsule, kind, history) {
  const item = document.createElement("li");
  item.className = `capsule-card capsule-card-${kind}`;
  item.dataset.capsuleId = capsule.id;
  item.tabIndex = -1; // gets the focus after Seal
  const opened = kind === "openedHere" || kind === "opened";
  const art = document.createElement("div");
  art.className = "capsule-art-wrap";
  art.innerHTML = envelopeArt(opened ? "open" : kind); // fixed drawing, no text in it
  const body = document.createElement("div");
  body.className = "capsule-body";
  item.append(art, body);
  const line = (className, text) => {
    const p = document.createElement("p");
    p.className = className;
    p.textContent = text;
    body.append(p);
    return p;
  };
  const sealedOn = formatCapsuleDate(new Date(capsule.createdAt));

  if (kind === "sealed") {
    line("capsule-card-title", t("capsule.sealedOn", { date: sealedOn }));
    const left = capsuleMsLeft(capsule, history);
    line(
      "muted small",
      left === null
        ? t("capsule.opensAt", { when: formatCapsuleWhen(capsule.opensAt, false) })
        : t("capsule.opensAfter", { time: formatTimeLeft(left) })
    );
    body.append(capsuleButton(capsule, "delete", t("common.delete"), t("capsule.deleteSealedLabel", { date: sealedOn }), "btn compact capsule-delete"));
    item.dataset.state = "sealed";
  } else if (kind === "ready") {
    line("capsule-card-title", t("capsule.fromPast"));
    line("muted small", t("capsule.sealedOn", { date: sealedOn }));
    body.append(capsuleButton(capsule, "open", t("capsule.open"), t("capsule.openLabel", { date: sealedOn }), "btn primary capsule-open"));
  } else {
    if (kind === "openedHere") line("capsule-card-title", t("capsule.fromPast"));
    line("muted small", writtenOpenedLine(capsule));
    const message = line("capsule-message", capsule.text);
    message.tabIndex = -1; // gets the focus after Open
    // Both opened kinds: the top card (opened on this visit) and the Opened messages list.
    body.append(capsuleButton(capsule, "delete", t("common.delete"), t("capsule.deleteOpenedLabel", { date: sealedOn }), "btn compact capsule-delete"));
    item.dataset.state = "opened";
  }
  return item;
}

function fillList(id, cards) {
  const list = byId(id);
  list.textContent = "";
  list.append(...cards);
}

// The ready strip at the top and the Time capsule section. Saves readyAt on every capsule that's
// ready for the first time (refreshCapsules; a failed write is silent). The form isn't touched,
// only its limits and the Seal button.
function renderCapsules(history) {
  const section = byId("capsules");
  const strip = byId("capsuleReady");
  section.hidden = !CAPSULES_ON;
  if (!CAPSULES_ON) {
    strip.hidden = true;
    return; // saved capsules are ignored but kept
  }
  const now = new Date();
  const list = refreshCapsules(history, now);
  // A message is never on the page twice: whatever has a card at the top is left out of the lists
  // below it (an opened one stays at the top for the rest of this visit).
  const ready = list.filter((c) => (isSealed(c) && isCapsuleReady(c, history, now)) || (!isSealed(c) && openedThisVisit.has(c.id)));
  const atTop = new Set(ready.map((c) => c.id));
  const waiting = list.filter((c) => !atTop.has(c.id) && isSealed(c));
  const opened = list
    .filter((c) => !atTop.has(c.id) && !isSealed(c))
    .sort((a, b) => b.openedAt - a.openedAt);

  fillList("capsuleReadyList", ready.map((c) => capsuleCard(c, isSealed(c) ? "ready" : "openedHere", history)));
  strip.hidden = ready.length === 0;
  fillList("capsuleSealedList", waiting.map((c) => capsuleCard(c, "sealed", history)));
  fillList("capsuleOpenedList", opened.map((c) => capsuleCard(c, "opened", history)));
  byId("capsuleOpenedPart").hidden = opened.length === 0;
  // Dev check: each message has one card.
  const drawn = [...document.querySelectorAll("li[data-capsule-id]")].map((li) => li.dataset.capsuleId);
  if (new Set(drawn).size !== drawn.length) console.error("[capsules] a message is drawn twice", drawn);

  const full = sealedCount(list) >= CAPSULE_SEALED_LIMIT;
  const write = byId("capsuleWrite");
  write.disabled = full;
  write.hidden = !byId("capsuleForm").hidden;
  const limit = byId("capsuleLimit");
  limit.textContent = t("capsule.limit", { count: CAPSULE_SEALED_LIMIT });
  limit.hidden = !full;

  updateCapsuleForm();
}

// What the form says the message opens on, or null.
function capsuleOpening() {
  if (capsuleOpensBy === "date") return capsulePickedAt !== null ? { opensAt: capsulePickedAt } : null;
  return capsulePickedMs ? { opensAfterMs: capsulePickedMs } : null;
}

function capsuleCountText() {
  return t("capsule.count", { count: byId("capsuleText").value.length, max: CAPSULE_TEXT_MAX });
}

// The counter, the "Opens" choice and whether Seal can be tapped (text and opening both valid).
function updateCapsuleForm() {
  byId("capsuleCount").textContent = capsuleCountText();
  const byDate = capsuleOpensBy === "date";
  byId("capsuleByDate").setAttribute("aria-pressed", String(byDate));
  byId("capsuleByTime").setAttribute("aria-pressed", String(!byDate));
  byId("capsuleDatePart").hidden = !byDate;
  // "Pick a day and time", or the picked moment ("Tomorrow, 8:00"). Each mode keeps its own choice.
  byId("capsuleDateText").textContent = capsulePickedAt !== null ? formatCapsuleWhen(capsulePickedAt, true) : t("capsule.pickDayTime");
  byId("capsuleDate").classList.toggle("is-empty", capsulePickedAt === null);
  byId("capsuleTimePart").hidden = byDate;
  for (const chip of byId("capsuleTimePart").querySelectorAll(".chip")) {
    const custom = chip.dataset.custom === "true";
    chip.setAttribute("aria-pressed", String(custom ? capsulePickedCustom : !capsulePickedCustom && Number(chip.dataset.ms) === capsulePickedMs));
    // "Custom", or what was set there ("+7 h 30 min").
    if (custom) chip.textContent = capsuleCustomMs ? t("capsule.chipCustomValue", { time: formatTimeLeft(capsuleCustomMs) }) : t("capsule.chipCustom");
  }
  const text = cleanCapsuleText(byId("capsuleText").value);
  const opening = capsuleOpening();
  const openingValid = isValidOpening(opening);
  byId("capsuleSeal").disabled = !(isCapsuleText(text) && openingValid);
  // What the active mode is missing: nothing picked yet, or a picked time that has become too soon.
  let missing = "";
  if (!opening) missing = t(byDate ? "capsule.missingDate" : "capsule.missingTime");
  else if (!openingValid && byDate) missing = t("capsule.tooSoon");
  const note = byId("capsuleMissing");
  if (note.textContent !== missing) note.textContent = missing;
  note.hidden = !missing;
}

// The time chips: built once (so a redraw never takes the focus away from one), relabelled when
// the language changes. "+1 min" only on the test sites (capsuleTimeChoices).
function buildCapsuleChips() {
  const part = byId("capsuleTimePart");
  part.textContent = "";
  for (const ms of capsuleTimeChoices()) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.ms = ms;
    chip.textContent = capsuleChipLabel(ms);
    chip.setAttribute("aria-pressed", "false");
    part.append(chip);
  }
  // "Custom": opens the time sheet (js/time-sheet.js); its label is set by updateCapsuleForm.
  const custom = document.createElement("button");
  custom.type = "button";
  custom.className = "chip capsule-chip-custom";
  custom.dataset.custom = "true";
  custom.setAttribute("aria-haspopup", "dialog");
  custom.setAttribute("aria-pressed", "false");
  custom.textContent = t("capsule.chipCustom");
  part.append(custom);
}

function relabelCapsuleChips() {
  for (const chip of byId("capsuleTimePart").querySelectorAll(".chip:not([data-custom])")) {
    chip.textContent = capsuleChipLabel(Number(chip.dataset.ms));
  }
}

function clearCapsuleError() {
  const error = byId("capsuleError");
  error.textContent = "";
  error.hidden = true;
}

function showCapsuleError(message) {
  const error = byId("capsuleError");
  error.textContent = message;
  error.hidden = false;
}

function resetCapsuleForm() {
  byId("capsuleText").value = "";
  capsulePickedAt = null;
  capsuleOpensBy = "date";
  capsulePickedMs = null;
  capsuleCustomMs = null;
  capsulePickedCustom = false;
  clearTimeout(capsuleCountTimer);
  byId("capsuleCountSpoken").textContent = "";
  clearCapsuleError();
  updateCapsuleForm();
}

function openCapsuleForm() {
  resetCapsuleForm();
  byId("capsuleForm").hidden = false;
  byId("capsuleWrite").hidden = true;
  byId("capsuleText").focus();
  // A picked time can become less than 15 minutes away while the form stays open.
  clearInterval(capsuleFormTimer);
  capsuleFormTimer = setInterval(updateCapsuleForm, CAPSULE_FORM_CHECK_MS);
}

function closeCapsuleForm() {
  clearInterval(capsuleFormTimer);
  byId("capsuleForm").hidden = true;
  resetCapsuleForm();
  byId("capsuleWrite").hidden = false;
}

// Cancel: the form goes, and the focus goes back to Write (or the title, if Write is disabled
// because another tab sealed the third message meanwhile).
function cancelCapsuleForm() {
  closeCapsuleForm();
  const write = byId("capsuleWrite");
  (write.disabled ? byId("capsuleTitle") : write).focus();
}

// Seal it. A failed save, or the limit reached in another tab, keeps the form and its text as they
// are and says why. Otherwise the new sealed card gets the focus.
function submitCapsule(event) {
  event.preventDefault();
  const { status, capsule } = sealCapsule(byId("capsuleText").value, capsuleOpening());
  if (status === "invalid") {
    updateCapsuleForm();
    return;
  }
  if (status === "failed" || status === "limit") {
    showCapsuleError(status === "failed" ? t("capsule.saveError") : t("capsule.limit", { count: CAPSULE_SEALED_LIMIT }));
    if (status === "limit") render(); // shows the third message from the other tab
    return;
  }
  closeCapsuleForm();
  render();
  const card = document.querySelector(`#capsules [data-capsule-id="${capsule.id}"]`);
  (card || byId("capsuleTitle")).focus();
}

// The day and time sheet (js/date-sheet.js): 15 minutes from now to 2 years from now. It opens with
// the picked day and time, if any. A picked time that has since become too soon fails
// isValidOpening, so Seal it stays disabled and the form says so.
function openCapsuleDateSheet() {
  const { min, max } = capsuleOpenRange();
  openDateSheet({
    title: t("capsule.pickDayTime"),
    minMs: min,
    maxMs: max,
    valueMs: capsulePickedAt,
    trigger: byId("capsuleDate"),
    onPick: (ms) => {
      capsulePickedAt = ms;
      updateCapsuleForm();
    },
  });
}

// The counter is read out once typing pauses, not on every key.
function onCapsuleInput() {
  updateCapsuleForm();
  clearTimeout(capsuleCountTimer);
  capsuleCountTimer = setTimeout(() => {
    byId("capsuleCountSpoken").textContent = capsuleCountText();
  }, 1000);
}

function pickCapsuleChip(event) {
  const chip = event.target.closest(".chip");
  if (!chip) return;
  if (chip.dataset.custom === "true") {
    openCapsuleTimeSheet(chip);
    return;
  }
  capsulePickedMs = Number(chip.dataset.ms);
  capsulePickedCustom = false;
  updateCapsuleForm();
}

// "Custom": any whole number of minutes from 15 min to 999 h (CAPSULE_CUSTOM_MIN_MS / _MAX_MS in
// capsules.js). Opens with what was set there before, else the picked hour chip, else 1 h. Set
// selects the Custom chip, even when the amount equals an hour chip; closing without Set changes
// nothing.
function openCapsuleTimeSheet(chip) {
  const picked = capsulePickedMs >= CAPSULE_CUSTOM_MIN_MS ? capsulePickedMs : 60 * 60 * 1000;
  openTimeSheet({
    title: t("timeSheet.title"),
    minMs: CAPSULE_CUSTOM_MIN_MS,
    maxMs: CAPSULE_CUSTOM_MAX_MS,
    valueMs: capsuleCustomMs || picked,
    trigger: chip,
    onPick: (ms) => {
      capsuleCustomMs = ms;
      capsulePickedMs = ms;
      capsulePickedCustom = true;
      updateCapsuleForm();
    },
  });
}

function setCapsuleOpensBy(by) {
  capsuleOpensBy = by;
  updateCapsuleForm();
}

// A status line like "Session deleted.": cleared first and set a moment later, so a screen reader
// reads it again even when it's the same text.
function showCapsuleStatus(id, message, isError) {
  const status = byId(id);
  clearTimeout(capsuleStatusTimers[id]);
  status.textContent = "";
  status.classList.toggle("error", isError);
  capsuleStatusTimers[id] = setTimeout(() => {
    status.textContent = message;
  }, 100);
}

// Open: openedAt is saved first (the first tab's stays), then the flap folds open (about 400 ms,
// none with reduced motion) and the message shows in place and gets the focus. If the browser
// refuses the change, the message stays sealed and a line says so.
function openReadyCapsule(button) {
  const card = button.closest(".capsule-card");
  if (!card || card.classList.contains("opening")) return;
  const id = button.dataset.capsuleId;
  const { status } = openCapsule(id);
  if (status === "failed") {
    showCapsuleStatus("capsuleReadyStatus", t("capsule.openFailed"), true);
    return;
  }
  if (status === "missing") {
    redrawKeepingFocus(button); // deleted in another tab
    return;
  }
  openedThisVisit.add(id);
  const show = () => {
    render();
    const message = document.querySelector(`#capsuleReadyList [data-capsule-id="${id}"] .capsule-message`);
    (message || byId("capsuleTitle")).focus();
  };
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    show();
    return;
  }
  card.classList.add("opening");
  button.setAttribute("aria-disabled", "true");
  setTimeout(show, CAPSULE_OPEN_MS);
}

// The same card's same button again after a redraw, or the card itself, or (if it's gone) the
// section title.
function refocusCapsule(element) {
  const id = element.closest("[data-capsule-id]").dataset.capsuleId;
  const action = element.dataset.action;
  const target =
    (action && document.querySelector(`[data-capsule-id="${id}"][data-action="${action}"]`)) ||
    (element.classList.contains("capsule-message") && document.querySelector(`[data-capsule-id="${id}"] .capsule-message`)) ||
    document.querySelector(`li[data-capsule-id="${id}"]`);
  (target || byId("capsuleTitle")).focus();
}

// Delete (sealed: "It will be deleted without being opened…"; opened: "This can't be undone.").
// Like the session dialog: Cancel first, Esc / Back = Cancel, the saved list is read again right
// before the change, and a redraw that came in while it was open happens once it closes.
async function confirmCapsuleDelete(button) {
  const sealed = button.closest("[data-state]").dataset.state === "sealed";
  byId("capsuleDeleteText").textContent = t(sealed ? "capsule.deleteSealedText" : "capsule.deleteOpenedText");
  const answer = await ask(byId("capsuleDeleteDialog"));
  const id = button.dataset.capsuleId;
  const result = answer === "delete" ? deleteCapsule(id) : "";
  if (result === "failed") showCapsuleStatus("capsuleStatus", t("capsule.deleteFailed"), true);
  if (result !== "deleted" && result !== "missing") {
    const changed = renderPending && historySource() !== drawnFrom;
    renderPending = false;
    if (changed) redrawKeepingFocus(button);
    else button.focus();
    return;
  }
  const listId = button.closest("ul").id;
  openedThisVisit.delete(id);
  // From the top card (opened on this visit): the card goes, and the focus goes to the section title.
  if (listId === "capsuleReadyList") {
    render();
    showCapsuleStatus("capsuleStatus", t("capsule.deleted"), false);
    byId("capsuleTitle").focus();
    return;
  }
  // The next Delete button in the same list (the one above if it was the last), else Write.
  const position = [...byId(listId).querySelectorAll(".capsule-delete")].indexOf(button);
  render();
  showCapsuleStatus("capsuleStatus", t("capsule.deleted"), false);
  const buttons = [...byId(listId).querySelectorAll(".capsule-delete")];
  const write = byId("capsuleWrite");
  if (buttons.length) buttons[Math.min(Math.max(position, 0), buttons.length - 1)].focus();
  else (write.hidden || write.disabled ? byId("capsuleTitle") : write).focus();
}

function initCapsules() {
  if (!CAPSULES_ON) return;
  buildCapsuleChips();
  byId("capsuleWrite").addEventListener("click", openCapsuleForm);
  byId("capsuleCancel").addEventListener("click", cancelCapsuleForm);
  byId("capsuleForm").addEventListener("submit", submitCapsule);
  byId("capsuleText").addEventListener("input", onCapsuleInput);
  byId("capsuleDate").addEventListener("click", openCapsuleDateSheet);
  byId("capsuleByDate").addEventListener("click", () => setCapsuleOpensBy("date"));
  byId("capsuleByTime").addEventListener("click", () => setCapsuleOpensBy("time"));
  byId("capsuleTimePart").addEventListener("click", pickCapsuleChip);
  byId("capsuleReadyList").addEventListener("click", (event) => {
    const button = event.target.closest('[data-action="open"]');
    if (button) openReadyCapsule(button);
  });
  for (const id of ["capsuleReadyList", "capsuleSealedList", "capsuleOpenedList"]) {
    byId(id).addEventListener("click", (event) => {
      const button = event.target.closest('[data-action="delete"]');
      if (button) confirmCapsuleDelete(button);
    });
  }
}

// ---------- export / import ----------

function showBackupStatus(message, isError) {
  const status = document.getElementById("backupStatus");
  status.textContent = message;
  status.classList.toggle("error", isError);
  status.hidden = false;
}

// What Export writes besides the sessions (version 9). Only the code switches (MOOD_ON,
// CAPSULES_ON) leave them out; the setup checkbox "Ask how it felt at the end" doesn't: it only hides
// the question, and the marks are still yours to back up. typeof: an older js/mood.js or
// js/capsules.js from a mixed-version cache then simply adds nothing.
function exportedMoods() {
  return moodOn() && typeof loadMoods === "function" ? loadMoods() : new Map();
}

function exportedCapsules() {
  return CAPSULES_ON ? loadCapsules() : [];
}

// What Export writes in the "notes" list (version 10). Only the code switch (NOTES_ON) leaves it out.
function exportedNotes() {
  return notesOn() ? loadNotes() : new Map();
}

// The export's self-test for the moods, capsules and notes lists: how many entries a restore from this
// file would skip. A mood must pass the import's check (cleanFileMood) and belong to a session in the
// file; a capsule must pass cleanCapsule; a note must pass cleanFileNote and belong to a session in the
// file. Those entries are still in the file.
function extrasProblems(data) {
  const startedAts = new Set(data.sessions.map((entry) => entry.startedAt));
  const badMoods = typeof cleanFileMood === "function"
    ? data.moods.filter((raw) => {
      const mood = cleanFileMood(raw);
      return !mood || !startedAts.has(mood.startedAt);
    }).length
    : 0;
  const badCapsules = data.capsules.filter((raw) => !cleanCapsule(raw)).length;
  const badNotes = typeof cleanFileNote === "function"
    ? data.notes.filter((raw) => {
      const note = cleanFileNote(raw);
      return !note || !startedAts.has(note.startedAt);
    }).length
    : 0;
  return { badMoods, badCapsules, badNotes };
}

function exportHistory() {
  const data = buildHistoryExport(exportedMoods(), exportedCapsules(), loadHistory(), exportedNotes());
  const bytes = downloadJson(data, `concentraining-history-${dayKey(new Date())}.json`);
  // Self-test: the sessions a restore from this file would skip are still in it, but the user hears
  // about them now, not at restore time. The same for a file Import would refuse as too big.
  const tooBig = bytes > IMPORT_MAX_BYTES;
  const problems = exportProblems(data, Date.now());
  const { badMoods, badCapsules, badNotes } = extrasProblems(data);
  let message = t("import.exported", { count: data.sessions.length });
  if (data.moods.length > 0) message += t("import.exportedMoods", { count: data.moods.length });
  if (data.capsules.length > 0) message += t("import.exportedCapsules", { count: data.capsules.length });
  if (data.notes.length > 0) message += t("import.exportedNotes", { count: data.notes.length });
  if (problems.length > 0) message += t("import.exportInvalid", { count: problems.length, why: reasonsText(problems) });
  // Damaged sessions in the saved history (isUsableEntry) aren't in the file: they stay on this device,
  // and "Download the unreadable data" at the top of the page has them.
  const damaged = readSavedHistory().damaged.length;
  if (damaged > 0) message += t("import.exportDamaged", { count: damaged });
  if (badMoods > 0) message += t("import.exportBadMoods", { count: badMoods });
  if (badCapsules > 0) message += t("import.exportBadCapsules", { count: badCapsules });
  if (badNotes > 0) message += t("import.exportBadNotes", { count: badNotes });
  if (tooBig) message += t("import.exportTooBig");
  showBackupStatus(message, tooBig || problems.length > 0 || badMoods > 0 || badCapsules > 0 || badNotes > 0 || damaged > 0);
}

// True while an import runs: a second one can't start until it's done.
let importing = false;

// Resolves once the browser has had the chance to draw what was just changed. The timer is for a page
// that isn't drawn right now (e.g. the file picker is still closing): requestAnimationFrame waits then.
function nextPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
    setTimeout(resolve, 300);
  });
}

// Import, with "Importing…" on the page while it works (a big file can keep a slow phone busy for a
// second or more). However it ends, a result replaces that line and the next import can start: an
// error nobody expected says in red what did get in.
async function importHistory(file) {
  if (importing) return;
  if (file.size > IMPORT_MAX_BYTES) {
    showBackupStatus(t("import.tooBig"), true);
    return;
  }
  importing = true;
  const progress = { added: 0, reported: false };
  try {
    showBackupStatus(t("import.importing"), false);
    await nextPaint();
    await runImport(file, progress);
  } catch (error) {
    console.error(error);
    if (!progress.reported) {
      const { added } = progress;
      showBackupStatus(added > 0 ? t("import.imported", { count: added }) : t("import.nothing"), true);
      if (added > 0) render();
    }
  } finally {
    importing = false;
  }
}

// The import itself. progress: added is set once the sessions are saved, reported once the result line
// is on the page (for importHistory, if something throws after that).
async function runImport(file, progress) {
  const report = (message, isError) => {
    showBackupStatus(message, isError);
    progress.reported = true;
  };

  let sessions, invalidReasons, fileMoods, fileCapsules, fileNotes;
  try {
    ({ sessions, invalidReasons, moods: fileMoods, capsules: fileCapsules, notes: fileNotes } = parseHistoryExport(await file.text(), Date.now()));
  } catch (error) {
    // A problem with the file (a code from parseHistoryExport), or the browser couldn't read it.
    const key = `import.file.${error.message}`;
    report(I18N.has(key) ? t(key) : error.message || t("import.nothing"), true);
    return;
  }

  const { added, skipped, didNotFit, full, saved } = mergeIntoHistory(sessions);
  if (!saved) {
    report(t("import.saveFailed"), true);
    return;
  }
  progress.added = added;

  // Version 9: the moods and capsules, after the sessions, so a mood can only go to a session that is
  // in the history now (sessions that didn't fit get none). Both lists are empty for older files.
  // Only the code switches leave them out (see exportedMoods), never the setup checkbox.
  const moodResult = moodOn() && typeof importMoods === "function" ? importMoods(fileMoods) : { added: 0, saved: true };
  const capsuleResult = CAPSULES_ON && typeof importCapsules === "function"
    ? importCapsules(fileCapsules)
    : { added: 0, broken: 0, saved: true };
  // Version 10: the notes, the same way (a note only for a session that's in the history now, never
  // over a text you have). Empty for older files.
  const noteResult = notesOn() && typeof importNotes === "function" ? importNotes(fileNotes || []) : { added: 0, saved: true };
  const extrasAdded = moodResult.added + capsuleResult.added + noteResult.added;
  const extrasFailed = !moodResult.saved || !capsuleResult.saved || !noteResult.saved;

  // The added parts start with their own space (in the language files). An import never removes a
  // session you have: what doesn't fit under HISTORY_LIMIT is left out (see mergeIntoHistory).
  // Without new sessions but with new marks or capsules, the first sentence can't say "Nothing was
  // imported", so it only says there were no new sessions.
  const max = historyLimitText();
  let message;
  if (added > 0) {
    message = t("import.imported", { count: added });
    if (skipped > 0) message += t("import.skipped", { count: skipped });
    if (didNotFit > 0) message += t("import.didNotFit", { count: didNotFit, max });
  } else if (full) {
    message = t(extrasAdded > 0 ? "import.fullNoSessions" : "import.full", { max });
    if (skipped > 0) message += t("import.skipped", { count: skipped });
  } else if (extrasAdded > 0) {
    message = t("import.noNewSessions");
    if (skipped > 0) message += t("import.skipped", { count: skipped });
  } else if (sessions.length === 0 && invalidReasons.length > 0) {
    message = t("import.nothing");
  } else if (sessions.length === 0) {
    message = t("import.nothingNewEmpty"); // a file with no sessions (e.g. only time capsules)
  } else {
    message = t(invalidReasons.length > 0 ? "import.nothingNewValid" : "import.nothingNew", { count: sessions.length });
  }
  if (invalidReasons.length > 0) message += invalidSummary(invalidReasons);
  if (moodResult.added > 0) message += t("import.moodsAdded", { count: moodResult.added });
  if (capsuleResult.added > 0) message += t("import.capsulesAdded", { count: capsuleResult.added });
  if (capsuleResult.broken > 0) message += t("import.capsulesBroken", { count: capsuleResult.broken });
  if (noteResult.added > 0) message += t("import.notesAdded", { count: noteResult.added });
  if (extrasFailed) message += t("import.extrasSaveFailed");
  const problem = invalidReasons.length > 0 || full || capsuleResult.broken > 0;
  report(message, extrasFailed || (added === 0 && extrasAdded === 0 && problem));
  render();
}

// The history limit as the current language writes numbers ("5,000" in English, "5000" in Hungarian).
function historyLimitText() {
  return I18N.formatNumber(HISTORY_LIMIT);
}

// The reasons, e.g. "2 shorter than 1 minute, 1 bad planned length". With one reason, no counts.
// reasons: codes from cleanImportedSession (import.reason.<code>).
function reasonsText(reasons) {
  const reasonText = (code) => t(`import.reason.${code}`);
  const counts = countReasons(reasons);
  return counts.length === 1
    ? reasonText(reasons[0])
    : counts.map(([reason, count]) => t("import.reasonCount", { count, reason: reasonText(reason) })).join(t("common.listSeparator"));
}

// One line about the sessions skipped as invalid, e.g. " Skipped 3 invalid
// sessions (2 shorter than 1 minute, 1 bad planned length)."
function invalidSummary(reasons) {
  return t("import.invalid", { count: reasons.length, why: reasonsText(reasons) });
}

// The Backup section's text names the history limit, so it's filled here (on load and when the
// language changes), not by data-i18n. history.html has the English text for a page without script.
// The line under it (custom characters aren't in the file) only shows while they're on.
function renderBackupText() {
  document.getElementById("backupText").textContent = t("history.backupText", { max: historyLimitText() });
  document.getElementById("backupCustomText").hidden = !(typeof CUSTOM_CHARACTERS_ON === "boolean" && CUSTOM_CHARACTERS_ON);
}

// ---------- deleting all data (deleteAllData in history-store.js; "Deleting all data" in the README) ----------

// The button is disabled while a session or plan runs in any tab (sessionOrPlanRunning), and the line
// under it says why. Checked on every draw, when another tab changes the running session or plan,
// and when the page is shown again. Its own Export first mirrors the Export button.
function updateDeleteAll() {
  let running = false;
  try {
    running = sessionOrPlanRunning();
  } catch (error) {
    console.error(error);
  }
  byId("deleteAllButton").disabled = running;
  byId("deleteAllBlocked").hidden = !running;
  byId("deleteAllExport").disabled = byId("exportButton").disabled;
}

// The dialog's two texts, without "your own characters" while custom characters are off.
function fillDeleteAllTexts() {
  const custom = typeof CUSTOM_CHARACTERS_ON === "boolean" && CUSTOM_CHARACTERS_ON;
  byId("deleteAllText").textContent = t(custom ? "deleteAll.text" : "deleteAll.textNoCustom");
  byId("deleteAllExportNote").textContent = t(custom ? "deleteAll.exportNote" : "deleteAll.exportNoteNoCustom");
}

// Two steps: the dialog, and in it the box that has to be ticked before "Delete everything" can be
// tapped. Cancel, Esc and Back keep everything. Whether something runs is checked again at the final
// tap (deleteAllData), since a session may have started in another tab meanwhile. After a delete the
// app starts like a first visit (replace: Back can't return to this page). If the browser refused, the
// page stays and is drawn again from what's left.
async function confirmDeleteAll() {
  updateDeleteAll();
  if (byId("deleteAllButton").disabled) return;
  fillDeleteAllTexts();
  const box = byId("deleteAllConfirm");
  box.checked = false;
  byId("deleteAllSubmit").disabled = true;
  const answer = await ask(byId("deleteAllDialog"));
  if (answer !== "delete") {
    if (renderPending) render();
    else updateDeleteAll();
    const button = byId("deleteAllButton");
    (button.disabled ? byId("deleteAllBlocked") : button).focus();
    return;
  }
  const result = deleteAllData();
  if (result === "deleted") {
    location.replace("./");
    return;
  }
  render();
  if (result === "running") {
    byId("deleteAllBlocked").focus(); // the button is disabled now, with the line under it
    return;
  }
  showBackupStatus(t("deleteAll.failed"), true);
  byId("backupStatus").scrollIntoView({ block: "nearest" });
  const button = byId("deleteAllButton");
  (button.disabled ? byId("deleteAllBlocked") : button).focus();
}

// Shown again: site data may have been allowed or blocked meanwhile, and the history may have changed.
// A session or plan may have started or ended meanwhile too (Delete all data).
function recheckAndRefresh() {
  canSave = storageWorks();
  updateDeleteAll();
  refreshInBackground();
}

// A row tapped in the language sheet (js/language-picker.js). js/i18n.js has already put the page's
// own text in the new language; everything drawn here is drawn again. Edit mode stays. The
// "Session deleted." and backup lines keep the language they were written in until the next
// message: they report something that already happened.
function onLanguageChange() {
  if (CAPSULES_ON) relabelCapsuleChips();
  renderBackupText();
  render(); // also the capsule counter (updateCapsuleForm)
}

function init() {
  document.addEventListener("ct:languagechange", onLanguageChange);
  initLanguagePicker();
  // The 7-day rule only applies in Safari on iPhone/iPad (see iosSafariNotInstalled in history-store.js).
  document.getElementById("iosStorageNote").hidden = !iosSafariNotInstalled();
  renderBackupText();
  const fileInput = document.getElementById("importFile");
  document.getElementById("exportButton").addEventListener("click", exportHistory);
  document.getElementById("importButton").addEventListener("click", () => {
    if (!importing) fileInput.click();
  });
  fileInput.addEventListener("change", () => {
    const file = fileInput.files[0];
    fileInput.value = ""; // so picking the same file again still triggers "change"
    if (file) importHistory(file);
  });
  document.getElementById("editButton").addEventListener("click", toggleEditing);
  document.getElementById("listToggle").addEventListener("click", toggleListExpanded);
  document.getElementById("listMore").addEventListener("click", showMoreSessions);
  document.getElementById("savedDataDownload").addEventListener("click", downloadUnreadableData);
  document.getElementById("savedDataRemove").addEventListener("click", confirmRemoveUnreadable);
  document.getElementById("deleteAllButton").addEventListener("click", confirmDeleteAll);
  document.getElementById("deleteAllExport").addEventListener("click", exportHistory);
  document.getElementById("deleteAllConfirm").addEventListener("change", (event) => {
    document.getElementById("deleteAllSubmit").disabled = !event.target.checked;
  });
  document.getElementById("moodWeek").addEventListener("click", onMoodDayClick);
  document.getElementById("easeSection").addEventListener("click", onEaseClick);
  document.getElementById("sessionList").addEventListener("click", (event) => {
    const button = event.target.closest(".session-delete");
    if (button) confirmDelete(button);
  });
  window.addEventListener("storage", (event) => {
    // null: all storage was cleared. CUSTOM_KEY: a custom character renamed or deleted elsewhere.
    // CAPSULES_KEY: a time capsule sealed, opened or deleted elsewhere. MOOD_KEY: a mood picked,
    // changed or removed on a summary in another tab.
    // HISTORY_PREFS_KEY: "Ask how it felt at the end" ticked or unticked in another tab (ease map).
    const moodKey = moodOn() ? MOOD_KEY : "";
    // NOTES_KEY: a note written on a summary in another tab.
    const notesKey = notesOn() ? NOTES_KEY : "";
    const prefsKey = easeOn() ? HISTORY_PREFS_KEY : "";
    // A key ending in "_unreadable": a copy of unreadable data made or removed elsewhere.
    if (event.key === HISTORY_KEY || event.key === CUSTOM_KEY || event.key === CAPSULES_KEY || event.key === moodKey || event.key === notesKey || event.key === prefsKey || event.key === null ||
        event.key.endsWith(UNREADABLE_SUFFIX)) {
      refreshInBackground();
    }
    // A session or plan started, paused or ended in another tab: Delete all data is disabled while
    // one runs. Not a redraw: only the button and its line change.
    if (event.key === RUNNING_SESSION_KEY || event.key === RUNNING_PLAN_KEY || event.key === null) updateDeleteAll();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) recheckAndRefresh();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) recheckAndRefresh();
  });
  initCapsules();
  canSave = storageWorks();
  render();
}

init();
