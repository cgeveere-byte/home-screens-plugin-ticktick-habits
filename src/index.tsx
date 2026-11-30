import React, { useEffect, useState } from 'react';
import { hostFrameStyle } from './host-style';

const { pluginFetch } = window.__HS_SDK__ || {};
const VERSION = '1.0.12';

const DAY_MAP = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function yyyymmdd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return Number(`${y}${m}${day}`);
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
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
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

export default function TickTickHabits({ config = {}, style = {} }) {
  const {
    title = 'Habits',
    titleFontSize = 0,
    showDone = true,
    showDue = true,
    showWeekly = true,
    sections: sectionsFilter = '',
  } = config;

  const dataKey = cacheKey({ showDone, showDue, showWeekly, sectionsFilter });
  const boot = readCache(dataKey) || {};
  const [done, setDone] = useState(boot.done || []);
  const [due, setDue] = useState(boot.due || []);
  const [weekly, setWeekly] = useState(boot.weekly || []);
  const [sections, setSections] = useState(boot.sections || []);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [lastSynced, setLastSynced] = useState(boot.synced ? new Date(boot.synced) : null);

  const fetchHabits = async () => {
    if (!pluginFetch) return;
    setLoading(true);
    setError(null);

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

      const today = new Date();
      const stamp = yyyymmdd(today);
      const weekStart = new Date(today);
      weekStart.setDate(today.getDate() - today.getDay());
      const weekStamp = yyyymmdd(weekStart);

      let checkinMap = {};
      let weekCount = {};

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
            if (!isCompleteCheck(c)) return;
            const cs = Number(c.stamp || c.checkinStamp);
            let timeStamp = 0;
            if (c.time) {
              const t = new Date(c.time);
              if (!Number.isNaN(t.getTime())) timeStamp = yyyymmdd(t);
            }
            const isToday = cs === stamp || timeStamp === stamp;
            if (isToday) checkinMap[hid] = c;
            if ((cs >= weekStamp && cs <= stamp) || (timeStamp >= weekStamp && timeStamp <= stamp)) {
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
            url: `https://api.ticktick.com/open/v1/habit/checkins?habitIds=${encodeURIComponent(batch.join(','))}&from=${weekStamp}&to=${toStamp}`,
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

      active.forEach((h) => {
        const todayCheck = checkinMap[h.id];
        const doneToday = !!todayCheck;
        const item = {
          id: h.id,
          name: h.name || '(habit)',
          color: h.color || '#60a5fa',
          icon: (h.iconRes || '').startsWith('txt_') ? h.iconRes.slice(4) : '',
          goal: h.goal,
          unit: h.unit,
          value: todayCheck ? todayCheck.value : 0,
          sectionId: h.sectionId || '',
          sectionName: sectionMap[h.sectionId] || 'Other',
          doneToday,
        };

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
      const synced = new Date();
      setLastSynced(synced);
      setError(null);
      const cached = readCache(dataKey) || {};
      writeCache(dataKey, {
        ...cached,
        done: doneList,
        due: dueList,
        weekly: weeklyList,
        sections: ordered,
        synced: synced.toISOString(),
      });
    } catch (err) {
      const cached = readCache(dataKey);
      if (cached && ((cached.sections && cached.sections.length) || (cached.done && cached.done.length) || (cached.due && cached.due.length))) {
        setDone(cached.done || []);
        setDue(cached.due || []);
        setWeekly(cached.weekly || []);
        setSections(cached.sections || []);
        if (cached.synced) setLastSynced(new Date(cached.synced));
        setError(null);
      } else {
        setError(err.message || 'Failed to load');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const cached = readCache(dataKey);
    if (cached) {
      setDone(cached.done || []);
      setDue(cached.due || []);
      setWeekly(cached.weekly || []);
      setSections(cached.sections || []);
      if (cached.synced) setLastSynced(new Date(cached.synced));
    }
    fetchHabits();
    const t = setInterval(fetchHabits, 60000);
    return () => clearInterval(t);
  }, [dataKey]);

  const sectionFilter = parseFilter(sectionsFilter);
  const hasInclude = sectionFilter.or.length > 0 || sectionFilter.and.length > 0;
  const visibleSections = (hasInclude || sectionFilter.not.length > 0)
    ? sections.filter((sec) => nameMatches(sec.name, sectionFilter))
    : sections;

  const titleStyle = titleFontSize > 0
    ? { fontWeight: 600, fontSize: `${titleFontSize}px`, opacity: 0.95 }
    : { fontWeight: 600, fontSize: '1.15em', opacity: 0.95 };

  const Row = ({ item, checked, extra }) => (
    <div
      key={item.id}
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
        }}
      >
        {checked ? '✓' : ''}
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
      }}
    >
      <div style={titleStyle}>{title}</div>
      {error && <div style={{ color: '#f87171', fontSize: '0.9em' }}>{error}</div>}
      {loading && done.length === 0 && due.length === 0 && <div style={{ opacity: 0.6 }}>Loading…</div>}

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
        {visibleSections.map((sec) => (
          <Section
            key={sec.id}
            label={sec.name}
            items={sec.items}
            checked={false}
            empty=""
          />
        ))}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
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
        {lastSynced && <span>Synced {formatTime(lastSynced)}</span>}
      </div>
    </div>
  );
}
