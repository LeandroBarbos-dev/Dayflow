import { getCategoryMeta, formatDurationCompact, shiftDateKey, getLocalDateKey, escapeHtml } from './utils.js';

/**
 * Clean circular progress ring (SVG) for daily completion %.
 */
export function renderProgressRing(percent, size = 54, stroke = 5) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent || 0)));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (clamped / 100) * c;

  return `
    <div class="ring-wrap" style="width:${size}px;height:${size}px">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
        <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-subtle)" stroke-width="${stroke}" />
        <circle
          cx="${size / 2}"
          cy="${size / 2}"
          r="${r}"
          fill="none"
          stroke="var(--primary)"
          stroke-width="${stroke}"
          stroke-linecap="round"
          stroke-dasharray="${c.toFixed(2)}"
          stroke-dashoffset="${offset.toFixed(2)}"
          transform="rotate(-90 ${size / 2} ${size / 2})"
          style="transition: stroke-dashoffset 0.35s ease"
        />
      </svg>
      <span class="ring-label">${clamped}%</span>
    </div>
  `;
}

/**
 * Minimalist SVG Donut Chart for time distribution by category.
 */
export function renderCategoryDonut(
  byCategorySeconds,
  { size = 148, stroke = 18 } = {},
  extraCategories = []
) {
  const entries = Object.entries(byCategorySeconds)
    .filter(([, secs]) => secs > 0)
    .sort((a, b) => b[1] - a[1]);

  const total = entries.reduce((sum, [, secs]) => sum + secs, 0);
  if (total <= 0) {
    return `<p class="muted" style="font-size:0.84rem;margin:4px 0 0">Sem tempo registrado ainda.</p>`;
  }

  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  let cumulative = 0;

  const segments = entries
    .map(([catId, secs]) => {
      const cat = getCategoryMeta(catId, extraCategories);
      const frac = secs / total;
      const dashLen = Math.max(2, frac * c - (entries.length > 1 ? 2 : 0));
      const dashGap = Math.max(0, c - dashLen);
      const offset = -cumulative * c;
      cumulative += frac;
      return `
        <circle
          cx="${size / 2}"
          cy="${size / 2}"
          r="${r}"
          fill="none"
          stroke="${cat.color}"
          stroke-width="${stroke}"
          stroke-dasharray="${dashLen.toFixed(2)} ${dashGap.toFixed(2)}"
          stroke-dashoffset="${offset.toFixed(2)}"
          transform="rotate(-90 ${size / 2} ${size / 2})"
        />
      `;
    })
    .join('');

  const legend = entries
    .map(([catId, secs]) => {
      const cat = getCategoryMeta(catId, extraCategories);
      const pct = Math.round((secs / total) * 100);
      return `
        <div class="donut-legend-row">
          <span class="donut-dot" style="background:${cat.color}"></span>
          <span class="donut-name">${escapeHtml(cat.label)}</span>
          <span class="donut-val">${formatDurationCompact(secs)} <span class="muted">(${pct}%)</span></span>
        </div>
      `;
    })
    .join('');

  return `
    <div class="donut-layout">
      <div class="donut-wrap" style="width:${size}px;height:${size}px">
        <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
          <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-subtle)" stroke-width="${stroke}" />
          ${segments}
        </svg>
        <div class="donut-center">
          <span class="donut-total">${formatDurationCompact(total)}</span>
          <span class="donut-sub">total</span>
        </div>
      </div>
      <div class="donut-legend">${legend}</div>
    </div>
  `;
}

/**
 * Clean 7-day vertical bar chart (SVG) for logged time.
 */
export function renderWeeklyBarChart(timeLogs, referenceDateKey = getLocalDateKey()) {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const key = shiftDateKey(referenceDateKey, -i);
    const [y, m, d] = key.split('-').map(Number);
    const weekday = new Date(y, m - 1, d)
      .toLocaleDateString('pt-BR', { weekday: 'short' })
      .replace('.', '')
      .slice(0, 3);
    const secs = timeLogs
      .filter((l) => l.date === key)
      .reduce((sum, l) => sum + (l.durationSeconds || 0), 0);
    days.push({ key, label: weekday, secs, isToday: key === referenceDateKey });
  }

  const maxSecs = Math.max(1800, ...days.map((d) => d.secs)); // min scale 30m
  const chartHeight = 112;

  const barsHtml = days
    .map((d) => {
      const pct = Math.round((d.secs / maxSecs) * 100);
      const barH = d.secs > 0 ? Math.max(8, Math.round((pct / 100) * chartHeight)) : 4;
      const valText = d.secs > 0 ? formatDurationCompact(d.secs) : '—';
      return `
        <div class="bar-col ${d.isToday ? 'is-today' : ''}">
          <span class="bar-val">${valText}</span>
          <div class="bar-track" style="height:${chartHeight}px">
            <div class="bar-fill" style="height:${barH}px;opacity:${d.secs > 0 ? 1 : 0.25}"></div>
          </div>
          <span class="bar-day">${escapeHtml(d.label)}</span>
        </div>
      `;
    })
    .join('');

  return `<div class="weekly-bars">${barsHtml}</div>`;
}

/**
 * Head-to-head horizontal comparison bars (Você vs. Amigo).
 */
export function renderHeadToHeadChart(me, friend) {
  const metrics = [
    {
      label: 'Pontos hoje',
      myVal: me.displayPoints || 0,
      peerVal: friend.displayPoints || 0,
      fmt: (v) => `${v} pts`
    },
    {
      label: 'Tempo focado',
      myVal: me.displayMinutes || 0,
      peerVal: friend.displayMinutes || 0,
      fmt: (v) => formatDurationCompact(v * 60)
    },
    {
      label: 'Blocos feitos',
      myVal: me.todayDoneCount || 0,
      peerVal: friend.todayDoneCount || 0,
      fmt: (v) => `${v}`
    },
    {
      label: 'Streak',
      myVal: me.streak || 0,
      peerVal: friend.streak || 0,
      fmt: (v) => `${v}d`
    }
  ];

  return `
    <div class="h2h-chart">
      <div class="h2h-legend">
        <span><span class="donut-dot" style="background:var(--primary);display:inline-block"></span> Você</span>
        <span><span class="donut-dot" style="background:var(--success);display:inline-block"></span> ${escapeHtml(friend.displayName || 'Amigo')}</span>
      </div>
      ${metrics
        .map((m) => {
          const max = Math.max(1, m.myVal, m.peerVal);
          const myPct = Math.round((m.myVal / max) * 100);
          const peerPct = Math.round((m.peerVal / max) * 100);
          return `
            <div class="h2h-row">
              <div class="h2h-label">${escapeHtml(m.label)}</div>
              <div class="h2h-bars">
                <div class="h2h-bar-line">
                  <div class="h2h-track"><div class="h2h-fill-me" style="width:${myPct}%"></div></div>
                  <span class="h2h-num">${escapeHtml(m.fmt(m.myVal))}</span>
                </div>
                <div class="h2h-bar-line">
                  <div class="h2h-track"><div class="h2h-fill-peer" style="width:${peerPct}%"></div></div>
                  <span class="h2h-num">${escapeHtml(m.fmt(m.peerVal))}</span>
                </div>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

/**
 * Group horizontal comparison chart (points & real time per member).
 */
export function renderGroupComparisonChart(members) {
  if (!members || members.length === 0) return '';
  const maxPts = Math.max(10, ...members.map((m) => m.displayPoints || 0));

  return `
    <div class="group-chart">
      ${members
        .map((m) => {
          const pts = m.displayPoints || 0;
          const pct = Math.round((pts / maxPts) * 100);
          return `
            <div class="group-chart-row">
              <div class="group-chart-name">${escapeHtml(m.displayName || 'Membro')}</div>
              <div class="h2h-track" style="flex:1">
                <div class="${m.isMe ? 'h2h-fill-me' : 'h2h-fill-peer'}" style="width:${pct}%"></div>
              </div>
              <div class="h2h-num">${pts} pts · ${formatDurationCompact((m.displayMinutes || 0) * 60)}</div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}
