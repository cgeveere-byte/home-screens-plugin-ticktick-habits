import React, { useEffect, useState, useRef } from 'react';
import { icons as lucideIcons } from 'lucide-react';
import { hostFrameStyle } from './host-style';

const MISMATCH_TTL = 24 * 60 * 60 * 1000;
const MISMATCH_KEY = 'hs-habits-day-mismatch';
const { pluginFetch } = window.__HS_SDK__ || {};

function readStoredMismatch() {
  try {
    const raw = JSON.parse(localStorage.getItem(MISMATCH_KEY) || 'null');
    if (!raw || !raw.at || Date.now() - raw.at > MISMATCH_TTL) return null;
    return raw;
  } catch {
    return null;
  }
}
const VERSION = '1.0.77';

const DAY_MAP = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function yyyymmdd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return Number(`${y}${m}${day}`);
}

const DAY_START_HOUR = 2;

function habitNow() {
  const d = new Date();
  d.setHours(d.getHours() - DAY_START_HOUR);
  return d;
}

function stampPlusDays(stamp, days) {
  const s = String(stamp);
  const d = new Date(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8)));
  d.setDate(d.getDate() + days);
  return yyyymmdd(d);
}

function parseRepeat(rule) {
  if (!rule) return { days: null, times: null, freq: null, interval: 1 };
  const days = [];
  const by = rule.match(/BYDAY=([A-Z,]+)/);
  if (by) {
    by[1].split(',').forEach((code) => {
      if (DAY_MAP[code] !== undefined) days.push(DAY_MAP[code]);
    });
  }
  const times = rule.match(/TT_TIMES=(\d+)/);
  const freq = (rule.match(/FREQ=([A-Z]+)/) || [])[1] || null;
  const interval = Number((rule.match(/INTERVAL=(\d+)/) || [])[1] || 1);
  return {
    days: days.length ? days : null,
    times: times ? Number(times[1]) : null,
    freq,
    interval,
  };
}

function isScheduledToday(habit, today) {
  const { days, times, freq, interval } = parseRepeat(habit.repeatRule);
  if (days) return days.includes(today.getDay());
  if (freq === 'DAILY') {
    if (!habit.targetStartDate || interval <= 1) return true;
    const start = String(habit.targetStartDate);
    const startDate = new Date(
      Number(start.slice(0, 4)),
      Number(start.slice(4, 6)) - 1,
      Number(start.slice(6, 8))
    );
    const diff = Math.floor((today - startDate) / 86400000);
    return diff >= 0 && diff % interval === 0;
  }
  if (times && !days) return false;
  return true;
}

function isWeeklyTimes(habit) {
  const { days, times } = parseRepeat(habit.repeatRule);
  return !!times && !days;
}

function weeklyTimes(habit) {
  return parseRepeat(habit.repeatRule).times || 0;
}

function formatTime(d) {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function parseFilter(raw) {
  if (!raw) return { or: [], and: [], not: [] };
  const parts = String(raw).split(',').map((s) => s.trim()).filter(Boolean);
  const or = [];
  const and = [];
  const not = [];
  parts.forEach((part) => {
    if (part.startsWith('-') || part.startsWith('!')) {
      const term = part.slice(1).trim().toLowerCase();
      if (term) not.push(term);
    } else if (part.includes('+') || part.includes('&')) {
      const terms = part.split(/[+&]/).map((t) => t.trim().toLowerCase()).filter(Boolean);
      if (terms.length) and.push(terms);
    } else {
      or.push(part.toLowerCase());
    }
  });
  return { or, and, not };
}

function nameMatches(name, filter) {
  const n = String(name || '').toLowerCase();
  if (filter.not.some((term) => n.includes(term))) return false;
  if (filter.or.length > 0 && !filter.or.some((term) => n.includes(term))) return false;
  for (const group of filter.and) {
    if (!group.every((term) => n.includes(term))) return false;
  }
  return true;
}

const CACHE_PREFIX = 'hs-ticktick-habits-v1:';

function cacheKey(parts) {
  return CACHE_PREFIX + JSON.stringify(parts);
}

function readCache(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCache(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function clearHabitCaches() {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(CACHE_PREFIX))
      .forEach((k) => localStorage.removeItem(k));
  } catch {}
}

async function checkInHabit(habitId, value = 1, extra = {}) {
  if (!pluginFetch || !habitId) return { ok: false, error: 'no fetch' };
  const stamp = extra.stamp || yyyymmdd(habitNow());
  const body = {
    stamp: Number(stamp),
    value: Number(value),
    goal: Number(extra.goal || 1),
    status: extra.status === undefined ? (Number(value) > 0 ? 2 : 0) : Number(extra.status),
  };
  try {
    const res = await pluginFetch('ticktick', {
      url: `https://api.ticktick.com/open/v1/habit/${encodeURIComponent(habitId)}/checkin`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify(body),
      secretInjections: { header: { Authorization: 'Bearer {{api_token}}' } },
      cacheTtlMs: 0,
    });
    if (res.ok) {
      clearHabitCaches();
      return { ok: true, via: 'open' };
    }
    const text = await res.text().catch(() => '');
    const proxy = await pluginFetch('ticktick-habits', {
      url: 'http://127.0.0.1:4001/habit/checkin',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify({
        token: '7bebd6878979e49fe8b46f98da5f28398cfe9cdb31838cb8',
        habitId,
        value: body.value,
        stamp: body.stamp,
        status: body.status,
        goal: body.goal,
      }),
    });
    const result = await proxy.json().catch(() => ({ ok: false }));
    if (result.ok) {
      clearHabitCaches();
      return result;
    }
    return { ok: false, error: text || `check-in ${res.status}` };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

function leadingEmoji(name) {
  const s = String(name || '').trim();
  try {
    const m = s.match(/^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s*/u);
    if (!m) return { emoji: '', rest: s };
    return { emoji: m[1], rest: s.slice(m[0].length) };
  } catch {
    return { emoji: '', rest: s };
  }
}

function lucideName(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s
    .replace(/^lucide:/i, '')
    .replace(/[\s_]+/g, '-')
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase();
}

const CUSTOM_ICONS = {
  'bed-number-2': [
    'M12.495 17H2',
    'M16.75 14H21a1 1 0 011 1v2a1 1 0 01-1 1h-4a1 1 0 00-1 1v2a1 1 0 001 1h5',
    'M2 4v16',
    'M2 8h18a2 2 0 012 2',
    'M6 8v9',
  ],
  'number-3': [
    'M12 12h3',
    'M9 8h5a1 1 0 011 1v6a1 1 0 01-1 1H9',
  ],
  'number-4': [
    'M9 8v5h6',
    'M15 8v8',
  ],
  'number-5': [
    'M15 8H9v4h5a1 1 0 011 1v2a1 1 0 01-1 1H9',
  ],
  'number-6': [
    'M15 9a3 3 0 00-3-1H10a1 1 0 00-1 1v6a1 1 0 001 1h4a1 1 0 001-1v-3H9',
  ],
  'number-7': [
    'M9 8h6l-4 8',
  ],
  'number-8': [
    'M9 8h6v3.5a.5.5 0 01-.5.5h-5a.5.5 0 01-.5-.5V8',
    'M9 12.5h6V16a1 1 0 01-1 1H10a1 1 0 01-1-1v-3.5',
  ],
  'number-9': [
    'M15 12H9V8h6v8',
  ],
};

function streakEnding(dayMap, stamp, offset) {
  let n = 0;
  for (let i = 0; i < 40; i++) {
    const s = stampPlusDays(stamp, -(offset + i));
    const state = dayMap && dayMap[s];
    if (state === 'done') n += 1;
    else if (state === 'partial') n += 0.5;
    else break;
  }
  return n;
}

function currentStreak(dayMap, stamp) {
  let start = null;
  for (let i = 0; i < 40; i++) {
    const s = stampPlusDays(stamp, -i);
    const state = dayMap && dayMap[s];
    if (state === 'done' || state === 'partial') { start = i; break; }
  }
  if (start === null || start >= 2) return 0;
  return streakEnding(dayMap, stamp, start);
}

function streakMark(n) {
  const whole = Math.floor(n);
  if (whole >= 10) return 'sparkles';
  if (whole >= 3) return `number-${whole}`;
  return '';
}

function LucideMark({ name, color, size, fill, strokeWidth = 1.75 }) {
  const raw = lucideName(name);
  const custom = CUSTOM_ICONS[raw];
  if (custom) {
    const px = fill ? '100%' : size;
    return (
      <svg
        width={px}
        height={px}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color || 'currentColor'}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={fill ? { width: '100%', height: '100%' } : { flexShrink: 0 }}
      >
        {custom.map((d, i) => <path key={i} d={d} />)}
      </svg>
    );
  }
  const key = raw.split('-').filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('');
  const Icon = lucideIcons[key];
  if (!Icon) return null;
  return (
    <Icon
      color={color || 'currentColor'}
      size={fill ? undefined : size}
      strokeWidth={strokeWidth}
      style={fill ? { width: '100%', height: '100%' } : undefined}
    />
  );
}

function dayLabel(offset, today) {
  if (offset === 0) return 'TOD';
  if (offset === 1) return 'YST';
  const d = new Date(today);
  d.setDate(today.getDate() - offset);
  return ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d.getDay()];
}

function namedOrIndex(lines, index, name) {
  const n = String(name || '').toLowerCase();
  for (const line of lines) {
    const raw = line.trim();
    if (!raw || !raw.includes(':')) continue;
    const [left, ...rest] = raw.split(':');
    if (n.includes(left.trim().toLowerCase())) return rest.join(':').trim();
  }
  return (lines[index] || '').trim();
}

function orderHabits(cards, raw, keepRest = false) {
  const lines = linesOf(raw).map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return cards;
  const used = new Set();
  const out = [];
  lines.forEach((line) => {
    const key = line.toLowerCase();
    const hit = cards.find((c) => !used.has(c.id) && String(c.name || '').toLowerCase().includes(key));
    if (hit) {
      used.add(hit.id);
      out.push(hit);
    }
  });
  if (keepRest) cards.forEach((c) => { if (!used.has(c.id)) out.push(c); });
  return out;
}

function linesOf(raw) {
  return String(raw || '').replace(/\r/g, '').split('\n');
}

function classifyCheck(c, habitGoal = 0) {
  if (!c) return 'none';
  const status = Number(c.status);
  const value = Number(c.value || 0);
  const goal = Number(c.goal || 0) || Number(habitGoal || 0);
  if (status === 2) return 'done';
  if (status === 1) return 'miss';
  if (goal > 1) {
    if (value >= goal) return 'done';
    if (value > 0) return 'partial';
    return 'none';
  }
  if (value > 0) return 'done';
  return 'none';
}

function complementaryColor(color) {
  const raw = String(color || '').trim().replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return '#f59e0b';
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  h = (h + 0.5) % 1;
  const hue = h * 360;
  const sat = Math.round(Math.min(1, s * 1.05) * 100);
  const light = Math.round(Math.min(0.72, Math.max(0.42, l)) * 100);
  return `hsl(${Math.round(hue)}, ${sat}%, ${light}%)`;
}

function isLightColor(color) {
  const raw = String(color || '').trim();
  const hex = raw.replace('#', '');
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return false;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 160;
}

const RefreshCwIcon = ({ size = 12, style = {} }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ flexShrink: 0, ...style }}
  >
    <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
    <path d="M21 3v5h-5" />
    <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
    <path d="M8 16H3v5" />
  </svg>
);

function StatusBox({ state, size = 28, color, fill = false, letter = '', icon: iconOverride = '', progress = null, onClick }) {
  const accent = color || 'currentColor';
  const light = isLightColor(accent);
  const half = progress && progress.half;
  const fraction = progress && progress.fraction;
  const markColor = state === 'done'
    ? (light ? '#1c1917' : '#fff')
    : state === 'miss' ? '#f87171' : accent;
  const px = Number(size) || 28;
  const iconSize = Math.round(px * 0.55);
  const icon = iconOverride || (state === 'done' ? 'check' : state === 'miss' ? 'x' : '');
  const sparkle = icon === 'sparkles';
  const numbered = icon.startsWith('number-');
  const glyphColor = sparkle ? complementaryColor(accent) : markColor;
  const markSize = numbered ? '100%' : (fill ? '55%' : iconSize);
  const background = state === 'done'
    ? accent
    : half
      ? `linear-gradient(to top right, ${accent} 50%, transparent 50%)`
      : 'transparent';
  return (
    <span
      onClick={onClick}
      style={{
        width: fill ? '100%' : px,
        height: fill ? '100%' : px,
        maxWidth: '100%',
        maxHeight: '100%',
        aspectRatio: '1',
        flexShrink: 0,
        boxSizing: 'border-box',
        border: fill
          ? '1.5px solid ' + accent
          : `${Math.max(1.5, px / 16)}px solid ${accent}`,
        borderRadius: fill ? 4 : Math.max(4, px / 8),
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background,
        color: markColor,
        overflow: 'hidden',
        animation: sparkle ? 'sparkleBoxShimmer 3.2s ease-in-out infinite' : undefined,
        cursor: onClick ? 'pointer' : undefined,
      }}
    >
      {fraction ? (
        <span style={{ fontSize: fill ? '34cqw' : Math.round(px * 0.28), lineHeight: 1, fontWeight: 700, color: accent }}>{fraction}</span>
      ) : icon ? (
        <span style={{
          width: markSize,
          height: markSize,
          display: 'flex',
          animation: sparkle ? 'sparkleShimmer 2.4s ease-in-out infinite' : undefined,
        }}>
          <LucideMark name={icon} color={glyphColor} size={iconSize} fill={fill} strokeWidth={numbered ? 1.8 : 3.25} />
        </span>
      ) : letter ? (
        <span style={{ fontSize: fill ? '62cqw' : Math.round(px * 0.42), lineHeight: 1, opacity: 0.7, fontWeight: 600 }}>{letter}</span>
      ) : null}
    </span>
  );
}

function TickTickHabits({ config = {}, style = {} }) {
  const {
    title = 'Habits',
    titleFontSize = 0,
    showDone = true,
    showDue = true,
    showWeekly = true,
    sections: sectionsFilter = '',
    habitOrder = '',
    layout = 'kanban',
    cardFlow = 'auto',
    cardColors = '',
    cardIcons = '',
    gridDays = 7,
    gridRows = 1,
    gridDirection = 'ltr',
    gridHabits = '',
    gridColors = '',
    gridIcons = '',
    gridIconSize = 22,
    gridBoxSize = 26,
    gridVSpacing = 4,
    gridHSpacing = 8,
    gridTiltHeaders = true,
    gridShowNames = false,
  } = config;

  const [debouncedSections, setDebouncedSections] = useState(sectionsFilter);
  const debounceRef = useRef(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedSections(sectionsFilter), 600);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [sectionsFilter]);

  const dataKey = cacheKey({ showDone, showDue, showWeekly, sectionsFilter: debouncedSections, layout });
  const boot = readCache(dataKey) || {};
  const [done, setDone] = useState(boot.done || []);
  const [due, setDue] = useState(boot.due || []);
  const [weekly, setWeekly] = useState(boot.weekly || []);
  const [sections, setSections] = useState(boot.sections || []);
  const [cards, setCards] = useState(boot.cards || []);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [lastSynced, setLastSynced] = useState(boot.synced ? new Date(boot.synced) : null);
  const [mismatches, setMismatches] = useState({});
  const [dayMismatches, setDayMismatches] = useState({});
  const [picker, setPicker] = useState(null);
  const mismatchRef = useRef(readStoredMismatch());
  const mismatchTimer = useRef(null);
  const saveTimers = useRef({});
  const pendingDays = useRef({});

  const fetchHabits = async () => {
    if (!pluginFetch) return;
    setLoading(true);
    if (!mismatchRef.current) setError(null);

    try {
      const res = await pluginFetch('ticktick', {
        url: 'https://api.ticktick.com/open/v1/habit',
        secretInjections: { header: { Authorization: 'Bearer {{api_token}}' } },
        cacheTtlMs: 30000,
      });
      if (res.status === 429) throw new Error('Rate limited (429)');
      if (!res.ok) throw new Error(`Habits ${res.status}`);
      const habits = (await res.json()) || [];

      const active = habits.filter((h) => !h.archivedTime && Number(h.status) === 0);
      const ids = active.map((h) => h.id).filter(Boolean);

      let sectionMap = {};
      let sectionOrder = [];
      try {
        const sRes = await pluginFetch('ticktick', {
          url: 'https://api.ticktick.com/open/v1/habit/sections',
          secretInjections: { header: { Authorization: 'Bearer {{api_token}}' } },
          cacheTtlMs: 60000,
        });
        if (sRes.ok) {
          const secs = (await sRes.json()) || [];
          secs.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
          sectionOrder = secs;
          secs.forEach((s) => { sectionMap[s.id] = s.name || 'Section'; });
        }
      } catch {}

      const today = habitNow();
      const stamp = yyyymmdd(today);
      const weekStart = new Date(today);
      weekStart.setDate(today.getDate() - today.getDay());
      const weekStamp = yyyymmdd(weekStart);

      let checkinMap = {};
      let weekCount = {};
      const byDay = {};
      const progress = {};
      const lookback = Math.max(40, Number(gridDays) || 7);
      const historyFrom = stampPlusDays(stamp, -(lookback - 1));

      const isCompleteCheck = (c) => {
        const status = Number(c.status);
        const value = Number(c.value || 0);
        const goal = Number(c.goal || 0);
        if (status === 2) return true;
        if (status === 1) return false;
        return goal > 0 ? value >= goal : value > 0;
      };

      const absorb = (rows) => {
        const list = Array.isArray(rows)
          ? rows
          : rows && Array.isArray(rows.data)
            ? rows.data
            : rows && Array.isArray(rows.checkins)
              ? rows.checkins
              : rows && typeof rows === 'object'
                ? Object.values(rows)
                : [];
        list.forEach((row) => {
          if (!row || typeof row !== 'object') return;
          const hid = row.habitId || row.habitID;
          const checks = row.checkins || (row.stamp ? [row] : []);
          checks.forEach((c) => {
            const cs = Number(c.stamp || c.checkinStamp);
            const kind = classifyCheck(c);
            if (hid && cs) {
              if (!byDay[hid]) byDay[hid] = {};
              if (!progress[hid]) progress[hid] = {};
              progress[hid][cs] = { value: Number(c.value || 0), goal: Number(c.goal || 0) };
              if (kind !== 'none') byDay[hid][cs] = kind;
            }
            if (!isCompleteCheck(c)) return;
            const isToday = cs === stamp;
            if (isToday) checkinMap[hid] = c;
            if (cs >= weekStamp && cs <= stamp) {
              weekCount[hid] = (weekCount[hid] || 0) + 1;
            }
          });
        });
      };

      if (ids.length) {
        const batchSize = 12;
        for (let i = 0; i < ids.length; i += batchSize) {
          const batch = ids.slice(i, i + batchSize);
          const toStamp = stampPlusDays(stamp, 1);
          const cRes = await pluginFetch('ticktick', {
            url: `https://api.ticktick.com/open/v1/habit/checkins?habitIds=${encodeURIComponent(batch.join(','))}&from=${historyFrom}&to=${toStamp}`,
            secretInjections: { header: { Authorization: 'Bearer {{api_token}}' } },
            cacheTtlMs: 0,
          });
          if (cRes.ok) absorb(await cRes.json());
        }
      }

      const doneList = [];
      const dueList = [];
      const weeklyList = [];
      const activeItems = [];
      const cardItems = [];

      active.forEach((h) => {
        const todayCheck = checkinMap[h.id];
        const goal = Number(h.goal || 1);
        const dayProgress = {};
        const daysForHabit = progress[h.id] || {};
        Object.keys(daysForHabit).forEach((cs) => {
          const p = daysForHabit[cs];
          const g = p.goal > 0 ? p.goal : goal;
          const value = p.value;
          dayProgress[cs] = { value, goal: g };
          if (!byDay[h.id]) byDay[h.id] = {};
          if (g > 1 && value > 0 && value < g) byDay[h.id][cs] = 'partial';
          else if (value >= g && value > 0 && byDay[h.id][cs] !== 'miss') byDay[h.id][cs] = 'done';
        });
        const doneToday = (byDay[h.id] && byDay[h.id][stamp]) === 'done';
        const days = [];
        for (let i = 14; i >= 1; i--) days.push(stampPlusDays(stamp, -i));
        const history = days.map((s) => (byDay[h.id] && byDay[h.id][s]) || 'none');
        let streak = Number(h.currentStreak || h.streak || h.current_streak || 0);
        if (!streak) {
          for (let i = history.length - 1; i >= 0; i--) {
            if (history[i] === 'done') streak += 1;
            else break;
          }
        }
        const todayState = (byDay[h.id] && byDay[h.id][stamp]) || 'none';
        const item = {
          id: h.id,
          name: h.name || '(habit)',
          color: h.color || '#60a5fa',
          icon: (h.iconRes || '').startsWith('txt_') ? h.iconRes.slice(4) : '',
          iconRes: h.iconRes || '',
          goal: h.goal,
          unit: h.unit,
          value: todayCheck ? todayCheck.value : 0,
          sectionId: h.sectionId || '',
          sectionName: sectionMap[h.sectionId] || 'Other',
          doneToday,
          history,
          dayMap: (byDay[h.id] && { ...byDay[h.id] }) || {},
          dayProgress,
          streak,
          todayState,
        };
        cardItems.push(item);

        if (doneToday) {
          doneList.push(item);
          activeItems.push(item);
        } else if (isScheduledToday(h, today) && showDue) {
          dueList.push(item);
          activeItems.push(item);
        } else if (isWeeklyTimes(h) && showWeekly) {
          const need = weeklyTimes(h);
          const have = weekCount[h.id] || 0;
          if (have < need) {
            const withCount = { ...item, have, need };
            weeklyList.push(withCount);
            activeItems.push(withCount);
          }
        }
      });

      setDone(doneList);
      setDue(dueList);
      setWeekly(weeklyList);
      writeCache(dataKey, {
        done: doneList,
        due: dueList,
        weekly: weeklyList,
      });

      const all = activeItems;
      const grouped = {};
      all.forEach((item) => {
        const key = item.sectionId || 'other';
        if (!grouped[key]) {
          grouped[key] = { id: key, name: item.sectionName, items: [] };
        }
        grouped[key].items.push(item);
      });
      const ordered = [];
      sectionOrder.forEach((s) => {
        if (grouped[s.id]) ordered.push(grouped[s.id]);
      });
      Object.keys(grouped).forEach((k) => {
        if (!ordered.find((g) => g.id === k)) ordered.push(grouped[k]);
      });
      setSections(ordered);
      setCards(applyPending(cardItems));
      setMismatches((prev) => {
        const next = {};
        Object.keys(prev).forEach((id) => {
          const expected = prev[id];
          const actual = cardItems.find((it) => it.id === id);
          if (actual && actual.doneToday !== expected) next[id] = true;
        });
        return next;
      });
      const synced = new Date();
      setLastSynced(synced);
      if (!mismatchRef.current) setError(null);
      const cached = readCache(dataKey) || {};
      writeCache(dataKey, {
        ...cached,
        done: doneList,
        due: dueList,
        weekly: weeklyList,
        sections: ordered,
        cards: cardItems,
        synced: synced.toISOString(),
      });
    } catch (err) {
      const cached = readCache(dataKey);
      if (cached && ((cached.sections && cached.sections.length) || (cached.done && cached.done.length) || (cached.due && cached.due.length))) {
        setDone(cached.done || []);
        setDue(cached.due || []);
        setWeekly(cached.weekly || []);
        setSections(cached.sections || []);
        setCards(cached.cards || []);
        if (cached.synced) setLastSynced(new Date(cached.synced));
        setError(null);
      } else {
        setError(err.message || 'Failed to load');
      }
    } finally {
      setLoading(false);
    }
  };

  const applyPending = (items) => items.map((item) => {
    const edits = Object.values(pendingDays.current).filter((e) => e.habitId === item.id);
    if (!edits.length) return item;
    const dayMap = { ...(item.dayMap || {}) };
    const dayProgress = { ...(item.dayProgress || {}) };
    edits.forEach((e) => {
      if (e.state === 'none') delete dayMap[e.stamp];
      else dayMap[e.stamp] = e.state;
      dayProgress[e.stamp] = { value: e.value, goal: e.goal };
    });
    return { ...item, dayMap, dayProgress };
  });

  const clearMismatch = () => {
    mismatchRef.current = null;
    localStorage.removeItem(MISMATCH_KEY);
    if (mismatchTimer.current) clearTimeout(mismatchTimer.current);
    setDayMismatches({});
    setError(null);
    fetchHabits();
  };

  const raiseMismatch = (key, message) => {
    const entry = { at: Date.now(), message, keys: [key] };
    mismatchRef.current = entry;
    localStorage.setItem(MISMATCH_KEY, JSON.stringify(entry));
    setDayMismatches((prev) => ({ ...prev, [key]: true }));
    setError(message);
    if (mismatchTimer.current) clearTimeout(mismatchTimer.current);
    mismatchTimer.current = setTimeout(clearMismatch, MISMATCH_TTL);
  };

  useEffect(() => {
    const stored = readStoredMismatch();
    if (!stored) return;
    if (String(stored.message || '').includes('429') || String(stored.message || '').includes('Could not confirm')) {
      localStorage.removeItem(MISMATCH_KEY);
      return;
    }
    mismatchRef.current = stored;
    const marks = {};
    (stored.keys || []).forEach((k) => { marks[k] = true; });
    setDayMismatches(marks);
    setError(stored.message);
    mismatchTimer.current = setTimeout(clearMismatch, MISMATCH_TTL - (Date.now() - stored.at));
    return () => { if (mismatchTimer.current) clearTimeout(mismatchTimer.current); };
  }, []);

  const verifyDay = async (habitId, stamp, expected, attempt = 0) => {
    const key = `${habitId}:${stamp}`;
    try {
      const res = await pluginFetch('ticktick', {
        url: `https://api.ticktick.com/open/v1/habit/checkins?habitIds=${encodeURIComponent(habitId)}&from=${stamp}&to=${stampPlusDays(stamp, 1)}`,
        secretInjections: { header: { Authorization: 'Bearer {{api_token}}' } },
        cacheTtlMs: 15000,
      });
      if (res.status === 429) {
        if (attempt < 3) {
          const wait = [8000, 20000, 45000][attempt];
          setTimeout(() => verifyDay(habitId, stamp, expected, attempt + 1), wait);
          return;
        }
        // Rate limit on the confirm read is not a failed write. Keep the edit, don't pin an error.
        return;
      }
      if (!res.ok) throw new Error(`confirm ${res.status}`);
      const data = await res.json();
      const rows = Array.isArray(data) ? data : data && Array.isArray(data.checkins) ? data.checkins : data && typeof data === 'object' ? Object.values(data) : [];
      let found = null;
      rows.forEach((row) => {
        const checks = row && (row.checkins || (row.stamp ? [row] : []));
        (checks || []).forEach((c) => {
          if (Number(c.stamp || c.checkinStamp) === Number(stamp)) found = c;
        });
      });
      const landed = found ? classifyCheck(found, expected.goal) : 'none';
      const landedValue = found ? Number(found.value || 0) : 0;
      const stateOk = landed === expected.state;
      const valueOk = expected.state === 'none' || landedValue === Number(expected.value);
      if (!stateOk || !valueOk) {
        raiseMismatch(key, `Check-in did not land: sent ${expected.state} ${expected.value}, TickTick has ${landed} ${landedValue}`);
        return;
      }
      delete pendingDays.current[key];
      setDayMismatches((prev) => { const next = { ...prev }; delete next[key]; return next; });
      if (mismatchRef.current && !(mismatchRef.current.keys || []).some((k) => k !== key)) clearMismatch();
    } catch (e) {
      const msg = String(e.message || e);
      if (msg.includes('429')) return;
      raiseMismatch(key, `Could not confirm check-in: ${msg}`);
    }
  };

  const queueDaySave = (habitId, stamp, value, status, goal, state) => {
    const key = `${habitId}:${stamp}`;
    if (saveTimers.current[key]) clearTimeout(saveTimers.current[key]);
    saveTimers.current[key] = setTimeout(async () => {
      delete saveTimers.current[key];
      const result = await checkInHabit(habitId, value, { stamp, status, goal });
      if (!result.ok) {
        if (String(result.error || '').includes('429')) return;
        raiseMismatch(key, result.error || 'Check-in failed');
        return;
      }
      await verifyDay(habitId, stamp, { state, value, goal });
    }, 10000);
  };

  const applyDay = (habitId, stamp, state, value, goal) => {
    pendingDays.current[`${habitId}:${stamp}`] = { habitId, stamp, state, value, goal };
    const patch = (item) => {
      if (item.id !== habitId) return item;
      const dayMap = { ...(item.dayMap || {}) };
      const dayProgress = { ...(item.dayProgress || {}) };
      if (state === 'none') delete dayMap[stamp];
      else dayMap[stamp] = state;
      dayProgress[stamp] = { value, goal };
      const todayState = stamp === yyyymmdd(habitNow()) ? state : item.todayState;
      return { ...item, dayMap, dayProgress, todayState, doneToday: todayState === 'done' };
    };
    setCards((prev) => prev.map(patch));
    setSections((prev) => prev.map((sec) => ({ ...sec, items: sec.items.map(patch) })));
  };

  const handleDayClick = (item, stamp, state) => {
    const goal = Math.max(1, Number(item.goal || 1));
    if (goal > 1) {
      setPicker({ habitId: item.id, stamp, goal });
      return;
    }
    const next = state === 'done' ? 'miss' : state === 'miss' ? 'none' : 'done';
    const value = next === 'done' ? 1 : 0;
    const status = next === 'done' ? 2 : next === 'miss' ? 1 : 0;
    applyDay(item.id, stamp, next, value, goal);
    queueDaySave(item.id, stamp, value, status, goal, next);
  };

  const handlePickValue = (item, stamp, value, goal) => {
    const state = value >= goal ? 'done' : value > 0 ? 'partial' : 'none';
    const status = state === 'done' ? 2 : 0;
    applyDay(item.id, stamp, state, value, goal);
    queueDaySave(item.id, stamp, value, status, goal, state);
    setPicker(null);
  };

  const handleToggle = async (item) => {
    const willBeDone = !item.doneToday;
    const value = willBeDone ? 1 : 0;

    // Optimistic update so the UI flips immediately
    const flip = (it) => it.id === item.id ? { ...it, doneToday: willBeDone, todayState: willBeDone ? 'done' : 'none' } : it;
    setDone((prev) => willBeDone ? [...prev.filter((it) => it.id !== item.id), { ...item, doneToday: true, todayState: 'done' }] : prev.filter((it) => it.id !== item.id));
    setDue((prev) => willBeDone ? prev.filter((it) => it.id !== item.id) : [...prev.filter((it) => it.id !== item.id), { ...item, doneToday: false, todayState: 'none' }]);
    setCards((prev) => prev.map(flip));
    setSections((prev) => prev.map((sec) => ({ ...sec, items: sec.items.map(flip) })));
    setMismatches((prev) => { const next = { ...prev }; delete next[item.id]; return next; });

    const result = await checkInHabit(item.id, value);
    if (result.ok) {
      // Stash expected so we can compare after refresh
      setMismatches((prev) => ({ ...prev, [item.id]: willBeDone }));
      fetchHabits();
    } else {
      fetchHabits();
    }
  };

  useEffect(() => {
    const cached = readCache(dataKey);
    if (cached) {
      setDone(cached.done || []);
      setDue(cached.due || []);
      setWeekly(cached.weekly || []);
      setSections(cached.sections || []);
      setCards(cached.cards || []);
      if (cached.synced) setLastSynced(new Date(cached.synced));
    }
    fetchHabits();
    const t = setInterval(fetchHabits, 60000);
    return () => clearInterval(t);
  }, [dataKey]);

  const sectionFilter = parseFilter(debouncedSections);
  const hasInclude = sectionFilter.or.length > 0 || sectionFilter.and.length > 0;
  const visibleSections = (hasInclude || sectionFilter.not.length > 0)
    ? sections.filter((sec) => nameMatches(sec.name, sectionFilter))
    : sections;
  const visibleCards = (hasInclude || sectionFilter.not.length > 0)
    ? cards.filter((item) => nameMatches(item.sectionName, sectionFilter))
    : cards;
  const orderedCards = orderHabits(visibleCards, habitOrder, true);
  const orderedSections = visibleSections.map((sec) => ({
    ...sec,
    items: orderHabits(sec.items, habitOrder, true),
  }));

  const titleStyle = titleFontSize > 0
    ? { fontWeight: 600, fontSize: `${titleFontSize}px`, opacity: 0.95 }
    : { fontWeight: 600, fontSize: '1.15em', opacity: 0.95 };

  const Row = ({ item, checked, extra, mismatch }) => (
    <div
      key={item.id}
      onClick={() => handleToggle(item)}
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        padding: '7px 8px',
        marginBottom: 6,
        fontSize: '0.9em',
        lineHeight: 1.3,
        borderRadius: 6,
        background: 'rgba(255,255,255,0.05)',
        opacity: checked ? 0.45 : 1,
        color: checked ? 'rgba(255,255,255,0.55)' : undefined,
        cursor: 'pointer',
      }}
    >
      <span
        style={{
          width: 16,
          height: 16,
          marginTop: 1,
          border: `1.5px solid ${checked ? 'rgba(255,255,255,0.35)' : (item.color || 'currentColor')}`,
          borderRadius: 3,
          flexShrink: 0,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 11,
          fontWeight: 700,
          lineHeight: 1,
          color: '#fff',
          background: checked ? (item.color || '#6b7280') : 'transparent',
          position: 'relative',
        }}
      >
        {checked ? '✓' : ''}
        {mismatch && (
          <span style={{
            position: 'absolute',
            top: -3,
            right: -3,
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: '#ef4444',
            border: '1px solid #1c1917',
          }} />
        )}
      </span>
      <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere', textDecoration: checked ? 'line-through' : undefined }}>
        {item.icon ? `${item.icon} ` : ''}{item.name}
      </span>
      {extra && <span style={{ opacity: 0.6, fontSize: '0.8em', whiteSpace: 'nowrap', marginTop: 1 }}>{extra}</span>}
    </div>
  );

  const Section = ({ label, items, checked, empty }) => (
    <div
      style={{
        minWidth: 160,
        maxWidth: 240,
        flex: '1 0 160px',
        background: 'rgba(255,255,255,0.04)',
        borderRadius: 8,
        padding: '8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        alignSelf: 'flex-start',
      }}
    >
      <div style={{ fontWeight: 600, fontSize: '0.85em', opacity: 0.8, marginBottom: 4 }}>
        {label} · {items.length}
      </div>
      {items.length === 0 ? (
        <div style={{ opacity: 0.45, fontSize: '0.85em', padding: '2px 4px' }}>{empty}</div>
      ) : (
        items.map((item) => (
          <Row
            key={item.id}
            item={item}
            checked={item.doneToday}
            extra={item.need ? `${item.have}/${item.need}` : null}
            mismatch={!!mismatches[item.id]}
          />
        ))
      )}
    </div>
  );

  return (
    <div
      style={{
        ...hostFrameStyle(style),
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        position: 'relative',
        minWidth: 0,
        overflowX: 'hidden',
      }}
    >
      <style>{`
        @keyframes sparkleShimmer {
          0%, 100% { opacity: 0.72; filter: brightness(0.95); }
          50% { opacity: 1; filter: brightness(1.45); }
        }
        @keyframes sparkleBoxShimmer {
          0%, 100% { filter: brightness(1) saturate(1); }
          50% { filter: brightness(1.2) saturate(1.2); }
        }
        @keyframes streakFanfare {
          0%, 100% { transform: scale(1); filter: brightness(1) drop-shadow(0 0 6px rgba(255,255,255,0.7)); }
          50% { transform: scale(1.12); filter: brightness(1.4) drop-shadow(0 0 18px rgba(255,255,255,1)); }
        }
      `}</style>
      <div style={titleStyle}>{title}</div>
      {error && <div style={{ color: '#f87171', fontSize: '0.9em' }}>{error}</div>}
      {loading && done.length === 0 && due.length === 0 && <div style={{ opacity: 0.6 }}>Loading…</div>}

      {layout === 'grid' ? (() => {
        const days = Math.max(1, Math.min(31, Number(gridDays) || 7));
        const rows = Math.max(1, Math.min(2, Number(gridRows) || 1));
        const rtl = gridDirection === 'rtl';
        const today = habitNow();
        const stamp = yyyymmdd(today);
        const habits = orderHabits(orderedCards, gridHabits || habitOrder, !String(gridHabits || '').trim());
        const perRow = Math.ceil(habits.length / rows) || 1;
        const bands = [];
        for (let i = 0; i < habits.length; i += perRow) bands.push(habits.slice(i, i + perRow));
        const offsets = Array.from({ length: days }, (_, i) => i);
        const ordered = rtl ? [...offsets].reverse() : offsets;
        const colorLines = linesOf(gridColors);
        const iconLines = linesOf(gridIcons);
        const label = (offset) => dayLabel(offset, today);
        const asPx = (value, fallback, legacyBase) => {
          const n = Number(value);
          if (!n && n !== 0) return fallback;
          return n > 0 && n <= 3 ? Math.round(legacyBase * n) : Math.max(0, Math.round(n));
        };
        const iconPx = Math.max(12, asPx(gridIconSize, 22, 22));
        const boxPx = Math.max(12, asPx(gridBoxSize, 26, 26));
        const vGap = asPx(gridVSpacing, 4, 4);
        const hGap = asPx(gridHSpacing, 8, 8);
        const labelSize = titleFontSize > 0 ? `${titleFontSize}px` : '0.7em';
        const labelHeight = titleFontSize > 0 ? Math.round(titleFontSize * 2.6) : 24;
        const iconCol = gridShowNames ? Math.max(iconPx + 80, 100) : Math.max(iconPx + 4, 24);
        const streakCol = Math.max(boxPx, 28);
        const streakText = (n) => (Number.isInteger(n) ? n : n.toFixed(1));
        const streakOpacity = (n) => (n > 1 ? 1 : n === 1 ? 0.7 : n > 0 ? 0.7 : 0.2);
        const zapHeader = (
          <div style={{ width: streakCol, height: labelHeight, flexShrink: 0, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', opacity: 0.55 }}>
            <LucideMark name="zap" size={Math.max(12, Math.round(iconPx * 0.7))} strokeWidth={2.25} />
          </div>
        );
        return (
          <div style={{ flex: 1, minHeight: 0, minWidth: 0, overflowX: 'hidden', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 8 }}>
            {bands.map((band, bi) => (
              <div key={bi} style={{ display: 'flex', flexDirection: 'column', gap: vGap, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, minWidth: 0, overflow: 'hidden' }}>
                  {rtl ? zapHeader : <div style={{ width: iconCol, flexShrink: 0 }} />}
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', gap: hGap, justifyContent: 'center', overflow: 'hidden' }}>
                    {ordered.map((offset) => (
                      gridTiltHeaders ? (
                        <div key={offset} style={{ width: boxPx, flex: `0 1 ${boxPx}px`, minWidth: 0, position: 'relative', height: labelHeight, overflow: 'visible' }}>
                          <span style={{
                            position: 'absolute',
                            left: '50%',
                            bottom: 0,
                            transform: 'rotate(-45deg)',
                            transformOrigin: 'left bottom',
                            fontSize: labelSize,
                            letterSpacing: 0.4,
                            opacity: 0.55,
                            lineHeight: 1,
                            whiteSpace: 'nowrap',
                          }}>
                            {label(offset)}
                          </span>
                        </div>
                      ) : (
                        <span key={offset} style={{ width: boxPx, flex: `0 1 ${boxPx}px`, minWidth: 0, textAlign: 'center', fontSize: labelSize, letterSpacing: 0.4, opacity: 0.55, lineHeight: 1 }}>
                          {label(offset)}
                        </span>
                      )
                    ))}
                  </div>
                  {rtl ? <div style={{ width: iconCol, flexShrink: 0 }} /> : zapHeader}
                </div>
                {band.map((item, hi) => {
                  const index = bi * perRow + hi;
                  const accent = namedOrIndex(colorLines, index, item.name) || item.color || '#60a5fa';
                  const icon = namedOrIndex(iconLines, index, item.name) || 'circle';
                  const boxes = ordered.map((offset) => {
                    const s = stampPlusDays(stamp, -offset);
                    const state = (item.dayMap && item.dayMap[s]) || (offset === 0 ? item.todayState : 'none') || 'none';
                    const prog = (item.dayProgress && item.dayProgress[s]) || null;
                    const progressView = state === 'partial' && prog
                      ? (Number(prog.goal) === 2 && Number(prog.value) === 1
                        ? { half: true }
                        : { fraction: `${prog.value}/${prog.goal}` })
                      : null;
                    const mark = state === 'done' ? streakMark(streakEnding(item.dayMap, stamp, offset)) : '';
                    return (
                      <div key={offset} style={{ width: boxPx, height: boxPx, flex: `0 0 ${boxPx}px`, aspectRatio: '1', display: 'flex', justifyContent: 'center', alignItems: 'center', position: 'relative' }}>
                        <div
                          style={{ width: boxPx, height: boxPx, aspectRatio: '1', containerType: 'size', cursor: 'pointer' }}
                          onClick={(e) => { e.stopPropagation(); handleDayClick(item, s, state); }}
                        >
                          <StatusBox state={state} color={accent} fill icon={mark} progress={progressView} />
                          {dayMismatches[`${item.id}:${s}`] && (
                            <span style={{ position: 'absolute', top: -2, right: -2, width: 7, height: 7, borderRadius: '50%', background: '#ef4444', border: '1px solid #1c1917' }} />
                          )}
                        </div>
                        {picker && picker.habitId === item.id && String(picker.stamp) === String(s) && (
                          <div style={{ position: 'absolute', top: '100%', left: '50%', transform: 'translateX(-50%)', zIndex: 30, marginTop: 4, background: '#111827', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, overflow: 'hidden', minWidth: 36 }}>
                            {Array.from({ length: picker.goal + 1 }, (_, n) => (
                              <div
                                key={n}
                                onClick={(e) => { e.stopPropagation(); handlePickValue(item, s, n, picker.goal); }}
                                style={{ padding: '6px 10px', textAlign: 'center', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
                              >
                                {n}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  });
                  const iconEl = (
                    <div style={{ width: iconCol, height: boxPx, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: accent, gap: 4 }}>
                      <LucideMark name={icon} color={accent} size={iconPx} strokeWidth={2.25} />
                      {gridShowNames && (
                        <span style={{ fontSize: 10, lineHeight: 1.1, maxWidth: 72, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.name}
                        </span>
                      )}
                    </div>
                  );
                  const streak = currentStreak(item.dayMap, stamp);
                  const streakEl = (
                    <div style={{ width: streakCol, height: boxPx, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: labelSize, fontWeight: 700, opacity: streakOpacity(streak), lineHeight: 1 }}>
                      {streakText(streak)}
                    </div>
                  );
                  return (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, overflow: 'visible' }}>
                      {rtl ? streakEl : iconEl}
                      <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: hGap }}>{boxes}</div>
                      {rtl ? iconEl : streakEl}
                    </div>
                  );
                })}
              </div>
            ))}
            {habits.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, overflow: 'hidden', marginTop: 2, opacity: 0.7 }}>
                {rtl ? <div style={{ width: streakCol, flexShrink: 0 }} /> : (
                  <div style={{ width: iconCol, flexShrink: 0, textAlign: 'center', fontSize: labelSize, fontWeight: 700 }}>Σ</div>
                )}
                <div style={{ flex: 1, minWidth: 0, display: 'flex', gap: hGap, justifyContent: 'center' }}>
                  {ordered.map((offset) => {
                    const s = stampPlusDays(stamp, -offset);
                    const count = habits.reduce((n, item) => {
                      const state = (item.dayMap && item.dayMap[s]) || (offset === 0 ? item.todayState : 'none') || 'none';
                      return n + (state === 'done' ? 1 : state === 'partial' ? 0.5 : 0);
                    }, 0);
                    const shown = Number.isInteger(count) ? count : count.toFixed(1);
                    return (
                      <div key={offset} style={{ width: boxPx, flex: `0 1 ${boxPx}px`, minWidth: 0, textAlign: 'center', fontSize: labelSize, fontWeight: 700, lineHeight: 1 }}>
                        {shown}
                      </div>
                    );
                  })}
                </div>
                {rtl ? (
                  <div style={{ width: iconCol, flexShrink: 0, textAlign: 'center', fontSize: labelSize, fontWeight: 700 }}>Σ</div>
                ) : <div style={{ width: streakCol, flexShrink: 0 }} />}
              </div>
            )}
            {habits.length === 0 && <div style={{ opacity: 0.6 }}>No habits. List names under Grid: habits.</div>}
          </div>
        );
      })() : layout === 'cards' ? (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            display: 'grid',
            gridTemplateColumns: cardFlow === 'column'
              ? '1fr'
              : cardFlow === 'row'
                ? `repeat(${Math.max(1, orderedCards.length)}, minmax(0, 1fr))`
                : 'repeat(auto-fit, minmax(240px, 1fr))',
            gridAutoRows: '1fr',
            gap: 12,
            alignContent: 'stretch',
          }}
        >
          {orderedCards.map((item, index) => {
            const face = leadingEmoji(item.name);
            const colorLines = linesOf(cardColors);
            const iconLines = linesOf(cardIcons);
            const accent = (colorLines[index] || '').trim() || item.color;
            const iconOverride = (iconLines[index] || '').trim();
            const lucide = iconOverride || (!face.emoji && item.iconRes && !String(item.iconRes).startsWith('txt_') && !String(item.iconRes).startsWith('habit_') ? item.iconRes : '');
            return (
              <div key={item.id} style={{ display: 'flex', minHeight: 0, height: '100%' }}>
                <div
                  onClick={() => handleToggle(item)}
                  style={{
                    flex: 1,
                    minHeight: 0,
                    background: 'rgba(255,255,255,0.05)',
                    borderRadius: 12,
                    padding: '12px 14px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    overflow: 'hidden',
                    borderTop: `3px solid ${accent}`,
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexShrink: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '1.25em', lineHeight: 1.2, overflowWrap: 'anywhere' }}>
                      {face.rest || item.name}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0 }}>
                      <span style={{ fontSize: 28, lineHeight: 1, opacity: 0.28, fontWeight: 400, letterSpacing: '-0.02em' }}>
                        {(() => { const d = habitNow(); return `${d.getMonth() + 1}/${d.getDate()}`; })()}
                      </span>
                      <StatusBox
                        state={item.todayState}
                        size={52}
                        color={accent}
                        letter={item.todayState === 'none' ? ['U','M','T','W','R','F','S'][habitNow().getDay()] : ''}
                      />
                    </div>
                  </div>
                  <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12, alignItems: 'stretch' }}>
                    {(face.emoji || lucide) && (
                      <div style={{ flex: '1 1 42%', minWidth: 0, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: accent, fontSize: '8em', lineHeight: 1 }}>
                        {lucide ? <LucideMark name={lucide} color={accent} fill /> : face.emoji}
                      </div>
                    )}
                    {(() => {
                      const history = item.history || [];
                      const older = history.slice(0, 7);
                      const newer = history.slice(7, 14);
                      const letters = ['U', 'M', 'T', 'W', 'R', 'F', 'S'];
                      const now = habitNow();
                      const labels = Array.from({ length: 7 }, (_, i) => {
                        const d = new Date(now);
                        d.setDate(now.getDate() - (7 - i));
                        return letters[d.getDay()];
                      });
                      const box = (state) => (
                        <div style={{ width: '100%', aspectRatio: '1', containerType: 'size' }}>
                          <StatusBox state={state} color={accent} fill />
                        </div>
                      );
                      const streak = Number(item.streak || 0);
                      const s = Math.min(streak, 14);
                      let fontSize = `${1.4 + (s / 14) * 2.8}em`;
                      const fontWeight = s >= 10 ? 900 : s >= 5 ? 800 : 700;
                      let color = accent;
                      let textShadow = 'none';
                      let background = 'none';
                      let webkitFill = 'unset';
                      let webkitClip = 'unset';
                      let animation = 'none';
                      let extras = null;
                      if (s >= 3) {
                        textShadow = `0 0 6px ${accent}`;
                      }
                      if (s >= 7) {
                        textShadow = `0 0 10px ${accent}, 0 0 18px ${accent}99`;
                      }
                      if (s >= 10) {
                        color = 'transparent';
                        background = 'linear-gradient(90deg, #ff6b6b, #ffd93d, #6bcb77, #4d96ff, #c084fc)';
                        webkitFill = 'transparent';
                        webkitClip = 'text';
                        textShadow = '0 0 12px rgba(255,255,255,0.6)';
                      }
                      if (s >= 14) {
                        fontSize = '4.2em';
                        animation = 'streakFanfare 1.1s ease-in-out infinite';
                        textShadow = '0 0 8px #fff, 0 0 16px #ff0, 0 0 24px #f0f, 0 0 32px #0ff, 0 0 40px #ff6b6b';
                        background = 'linear-gradient(90deg, #ff00ff, #00ffff, #ffff00, #ff00ff)';
                        extras = ' 🎉🔥✨👑';
                      }
                      const streakStyle = {
                        fontSize,
                        fontWeight,
                        color,
                        textShadow,
                        background,
                        WebkitBackgroundClip: webkitClip,
                        WebkitTextFillColor: webkitFill,
                        backgroundClip: webkitClip,
                        animation,
                        lineHeight: 1,
                        textAlign: 'center',
                        letterSpacing: s >= 14 ? '0.05em' : 'normal',
                        filter: s >= 14 ? 'drop-shadow(0 0 8px rgba(255,255,255,0.8))' : 'none',
                      };
                      return (
                        <div
                          style={{
                            flex: '1 1 58%',
                            minWidth: 0,
                            minHeight: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                            alignItems: 'stretch',
                          }}
                        >
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                              gap: 4,
                              alignItems: 'start',
                            }}
                          >
                            {labels.map((ch, i) => (
                              <div
                                key={i}
                                style={{
                                  minWidth: 0,
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'center',
                                  containerType: 'inline-size',
                                  gap: 1,
                                }}
                              >
                                <span style={{ fontSize: '62cqw', lineHeight: 1, opacity: 0.45, textAlign: 'center', marginBottom: 1 }}>{ch}</span>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
                                  {box(newer[i])}
                                  {box(older[i])}
                                </div>
                              </div>
                            ))}
                          </div>
                          <div style={{ ...streakStyle, marginTop: 'auto' }}>
                            {streak} {streak === 1 ? 'Day' : 'Days'}{extras}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflow: 'auto',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-start',
          gap: 12,
          paddingBottom: 4,
        }}
      >
        {orderedSections.map((sec) => (
          <Section
            key={sec.id}
            label={sec.name}
            items={sec.items}
            checked={false}
            empty=""
          />
        ))}
      </div>
      )}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginTop: 4,
          fontSize: '10px',
          lineHeight: 1.2,
          opacity: 0.4,
          pointerEvents: 'none',
          userSelect: 'none',
        }}
      >
        <span>v{VERSION}</span>
        {lastSynced && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <RefreshCwIcon size={11} />
            {formatTime(lastSynced)}
          </span>
        )}
      </div>
    </div>
  );
}

export default function TickTickHabitsPrivacyGate(props: any) {
  const keep = props?.config?.excludeFromPrivacy === true;
  return (
    <div
      data-plugin-version={VERSION}
      style={{ display: 'contents' }}
      {...(keep ? { 'data-hs-privacy-keep': '' } : {})}
    >
      <TickTickHabits {...props} />
    </div>
  );
}

