import { store } from './store.js';
import {
  CATEGORIES,
  getCategoryMeta,
  formatDateLabel,
  formatDurationCompact,
  formatTimerClock,
  formatTimeHM,
  timestampToInputHM,
  getLocalDateKey,
  escapeHtml,
  generateId
} from './utils.js';
import {
  getGeminiApiKey,
  setGeminiApiKey,
  getGeminiModel,
  setGeminiModel,
  buildExternalPrompt,
  parseAIPlanResponse,
  generatePlanWithGemini
} from './ai-service.js';
import { isUidLocked } from './firebase-service.js';
import { renderProgressRing, renderCategoryDonut, renderWeeklyBarChart } from './charts.js';

let currentView = 'today';
let expandedBlockId = null;
let inlineEditBlockId = null;
let expandedTodayGoalId = null;
let insightsRange = '7d'; // 'today' | '7d' | 'all'
let pendingAIPlan = null;

/* Theme */
const THEME_KEY = 'dayflow_theme';

export function getSavedTheme() {
  return localStorage.getItem(THEME_KEY) || 'auto';
}

export function applyTheme(theme) {
  const mode = theme || 'auto';
  localStorage.setItem(THEME_KEY, mode);
  if (mode === 'light' || mode === 'dark') {
    document.documentElement.setAttribute('data-theme', mode);
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
}

export function cycleTheme() {
  const current = getSavedTheme();
  const next = current === 'auto' ? 'dark' : current === 'dark' ? 'light' : 'auto';
  applyTheme(next);
  const labels = { auto: 'Tema: Automático', dark: 'Tema: Escuro', light: 'Tema: Claro' };
  showToast(labels[next]);
}

/* Toasts */
export function showToast(message, { isError = false, duration = 2600 } = {}) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'toast-error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 220);
  }, duration);
}

export function setCurrentView(view) {
  currentView = view;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });
  renderCurrentView(store.state);
}

export function getCurrentView() {
  return currentView;
}

export function updateTopbarAndBanner(state) {
  const dateBtn = document.getElementById('btn-today');
  if (dateBtn) {
    dateBtn.textContent = formatDateLabel(state.selectedDate);
  }

  const isOnline = state.online;
  const syncDesktop = document.getElementById('sync-status-desktop');
  const syncMobile = document.getElementById('sync-status-mobile');
  [syncDesktop, syncMobile].forEach((el) => {
    if (!el) return;
    el.classList.toggle('offline', !isOnline);
    const txt = el.querySelector('.status-text');
    if (txt) {
      txt.textContent = !isOnline ? 'Offline (local)' : state.fromCache ? 'Sincronizando...' : 'Sincronizado';
    }
  });

  const banner = document.getElementById('active-banner');
  const activeTitle = document.getElementById('active-title');
  if (banner && activeTitle) {
    if (state.activeSession) {
      banner.classList.remove('hidden');
      activeTitle.textContent = state.activeSession.title;
      updateActiveTimerDisplay(state);
    } else {
      banner.classList.add('hidden');
    }
  }
}

export function updateActiveTimerDisplay(state) {
  const timerEl = document.getElementById('active-timer');
  if (!timerEl || !state.activeSession) return;
  const elapsed = Math.max(0, Math.floor((Date.now() - state.activeSession.startTime) / 1000));
  timerEl.textContent = formatTimerClock(elapsed);
}

export function renderCurrentView(state) {
  updateTopbarAndBanner(state);
  const container = document.getElementById('view-container');
  if (!container) return;

  if (currentView === 'today') {
    container.innerHTML = renderTodayView(state);
  } else if (currentView === 'routines') {
    container.innerHTML = renderRoutinesView(state);
  } else if (currentView === 'goals') {
    container.innerHTML = renderGoalsView(state);
  } else if (currentView === 'insights') {
    container.innerHTML = renderInsightsView(state);
  }
}

function getBlockLoggedSecondsToday(state, blockId) {
  return state.timeLogs
    .filter((l) => l.date === state.selectedDate && l.blockId === blockId)
    .reduce((sum, l) => sum + (l.durationSeconds || 0), 0);
}

function renderCategoryPill(categoryId) {
  const cat = getCategoryMeta(categoryId);
  return `<span class="cat-pill" style="color:${cat.color};background:${cat.bg}">${escapeHtml(cat.label)}</span>`;
}

function categoryOptions(selected) {
  return CATEGORIES.map(
    (c) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
  ).join('');
}

function renderTodayView(state) {
  const blocks = state.dayBlocks;
  const todayLogs = state.timeLogs.filter((l) => l.date === state.selectedDate);
  const totalTodaySeconds = todayLogs.reduce((s, l) => s + (l.durationSeconds || 0), 0);
  const totalPlannedMin = blocks.reduce((s, b) => s + (Number(b.plannedMinutes) || 0), 0);
  const doneCount = blocks.filter((b) => b.status === 'done').length;
  const completionPct = blocks.length > 0 ? Math.round((doneCount / blocks.length) * 100) : 0;

  // Weekly logged seconds for quick rhythm tile
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const weekLogs = state.timeLogs.filter((l) => (l.startTime || 0) >= sevenDaysAgo);
  const weekSeconds = weekLogs.reduce((s, l) => s + (l.durationSeconds || 0), 0);
  const activeDays7d = new Set(weekLogs.map((l) => l.date)).size;

  const kpiStripHtml = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div>
          <div class="kpi-label">Progresso</div>
          <div class="kpi-value">${doneCount}/${blocks.length}</div>
          <div class="kpi-sub">blocos feitos</div>
        </div>
        ${renderProgressRing(completionPct, 52, 5)}
      </div>
      <div class="kpi-card">
        <div>
          <div class="kpi-label">Tempo Real</div>
          <div class="kpi-value">${formatDurationCompact(totalTodaySeconds)}</div>
          <div class="kpi-sub">Prev: ${formatDurationCompact(totalPlannedMin * 60)}</div>
        </div>
      </div>
      <div class="kpi-card kpi-span-2">
        <div>
          <div class="kpi-label">Últimos 7 dias</div>
          <div class="kpi-value">${formatDurationCompact(weekSeconds)}</div>
          <div class="kpi-sub">${activeDays7d} dia(s) com registro</div>
        </div>
        <button class="btn btn-ghost btn-sm" data-action="go-insights">Gráficos ›</button>
      </div>
    </div>
  `;

  const quickInlineHtml = `
    <form id="quick-add-inline-form" class="quick-add-form">
      <input class="input" name="quickTitle" placeholder="+ Adicionar bloco rápido (Enter)..." autocomplete="off" required />
      <select class="select" name="quickCategory" aria-label="Categoria">
        ${categoryOptions('projetos')}
      </select>
      <button class="btn btn-primary btn-sm" type="submit">Add</button>
    </form>
  `;

  const blocksHtml =
    blocks.length === 0
      ? `<div class="empty-state">
           <p>Nenhum bloco planejado para ${escapeHtml(formatDateLabel(state.selectedDate))}.</p>
           <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
             <button class="btn btn-primary btn-sm" data-action="open-add-block">+ Bloco detalhado</button>
             <button class="btn btn-ai btn-sm" data-action="open-ai">✦ Montar dia com IA</button>
           </div>
         </div>`
      : `<div class="block-list">
           ${blocks
             .map((b, idx) => {
               const isActive = state.activeSession?.blockId === b.id;
               const isDone = b.status === 'done';
               const isExpanded = expandedBlockId === b.id;
               const isInlineEditing = inlineEditBlockId === b.id;
               const loggedSec = getBlockLoggedSecondsToday(state, b.id);
               const linkedGoal = b.goalId ? state.goals.find((g) => g.id === b.goalId) : null;
               const catMeta = getCategoryMeta(b.category);

               return `
                 <div class="block-card ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}" style="--cat-color:${catMeta.color}" data-block-id="${escapeHtml(b.id)}" draggable="true">
                   <div class="block-main">
                     <span class="drag-handle" title="Arraste para reordenar" aria-hidden="true">⋮⋮</span>
                     <div class="block-left" data-action="toggle-expand" data-id="${escapeHtml(b.id)}">
                       <button class="check-circle ${isDone ? 'checked' : ''}" data-action="toggle-done" data-id="${escapeHtml(b.id)}" aria-label="Concluir">
                         ${isDone ? '✓' : ''}
                       </button>
                       <div class="block-info">
                         ${
                           isInlineEditing
                             ? `<form class="inline-edit-form" data-block-id="${escapeHtml(b.id)}">
                                  <input class="input" name="inlineTitle" value="${escapeHtml(b.title)}" required autofocus />
                                  <button class="btn btn-primary btn-sm" type="submit">✓</button>
                                  <button class="btn btn-ghost btn-sm" type="button" data-action="cancel-inline-edit">✕</button>
                                </form>`
                             : `<div class="block-title" data-inline-dblclick="${escapeHtml(b.id)}" title="Clique para detalhes · Duplo clique para renomear">${escapeHtml(b.title)}</div>`
                         }
                         <div class="block-meta">
                           ${renderCategoryPill(b.category)}
                           ${b.plannedMinutes ? `<span>Prev: ${b.plannedMinutes}m</span>` : ''}
                           ${loggedSec > 0 ? `<span>Real: <strong>${formatDurationCompact(loggedSec)}</strong></span>` : ''}
                         </div>
                       </div>
                     </div>
                     <div class="block-actions">
                       ${
                         !isInlineEditing
                           ? `<button class="icon-btn icon-btn-sm" data-action="start-inline-edit" data-id="${escapeHtml(b.id)}" title="Renomear rápido" aria-label="Renomear rápido">✎</button>`
                           : ''
                       }
                       ${
                         isActive
                           ? `<button class="btn btn-success btn-sm" data-action="finish-active">Finalizar</button>`
                           : `<button class="btn btn-ghost btn-sm" data-action="start-block" data-id="${escapeHtml(b.id)}">Iniciar</button>`
                       }
                     </div>
                   </div>
                   ${
                     isExpanded
                       ? `<div class="block-details">
                            ${b.notes ? `<p class="muted" style="margin:0 0 8px">${escapeHtml(b.notes)}</p>` : ''}
                            ${linkedGoal ? `<p style="margin:0 0 8px">Meta vinculada: <strong>${escapeHtml(linkedGoal.title)}</strong></p>` : ''}

                            <!-- Fast 1-tap duration & category edits -->
                            <div class="chip-row">
                              <span class="muted" style="font-size:0.74rem">Tempo:</span>
                              <button class="quick-chip" data-action="adjust-min" data-id="${escapeHtml(b.id)}" data-delta="-15">-15m</button>
                              <button class="quick-chip" data-action="adjust-min" data-id="${escapeHtml(b.id)}" data-delta="15">+15m</button>
                              <button class="quick-chip" data-action="adjust-min" data-id="${escapeHtml(b.id)}" data-delta="30">+30m</button>
                            </div>
                            <div class="chip-row">
                              <span class="muted" style="font-size:0.74rem">Categoria:</span>
                              ${CATEGORIES.map(
                                (c) =>
                                  `<button class="quick-chip ${c.id === b.category ? 'active' : ''}" data-action="quick-cat" data-id="${escapeHtml(b.id)}" data-cat="${c.id}">${escapeHtml(c.label)}</button>`
                              ).join('')}
                            </div>

                            <div class="block-details-actions" style="margin-top:12px">
                              <div style="display:flex;gap:6px;flex-wrap:wrap">
                                <button class="icon-btn icon-btn-sm" data-action="move-up" data-id="${escapeHtml(b.id)}" ${idx === 0 ? 'disabled' : ''} title="Mover para cima">↑</button>
                                <button class="icon-btn icon-btn-sm" data-action="move-down" data-id="${escapeHtml(b.id)}" ${idx === blocks.length - 1 ? 'disabled' : ''} title="Mover para baixo">↓</button>
                                <button class="btn btn-ghost btn-sm" data-action="move-tomorrow" data-id="${escapeHtml(b.id)}" title="Mover para o dia seguinte">→ Amanhã</button>
                                <button class="btn btn-ghost btn-sm" data-action="duplicate-block" data-id="${escapeHtml(b.id)}" title="Duplicar bloco">⧉</button>
                              </div>
                              <div style="display:flex;gap:6px">
                                <button class="btn btn-ghost btn-sm" data-action="edit-block" data-id="${escapeHtml(b.id)}">Detalhes</button>
                                <button class="btn btn-danger-ghost btn-sm" data-action="delete-block" data-id="${escapeHtml(b.id)}">Excluir</button>
                              </div>
                            </div>
                          </div>`
                       : ''
                   }
                 </div>
               `;
             })
             .join('')}
         </div>`;

  // Category breakdown for today (SVG Donut)
  const byCat = {};
  for (const log of todayLogs) {
    byCat[log.category] = (byCat[log.category] || 0) + (log.durationSeconds || 0);
  }
  const todayDonutHtml =
    totalTodaySeconds > 0
      ? renderCategoryDonut(byCat, { size: 124, stroke: 15 })
      : '<p class="muted" style="font-size:0.83rem;margin:0">Inicie um bloco para ver o gráfico do dia.</p>';

  // Compact active goals card (Progressive disclosure)
  const activeGoals = state.goals.filter((g) => {
    const subs = g.subtasks || [];
    return subs.length === 0 || subs.some((s) => !s.done);
  });

  const goalsCompactHtml =
    activeGoals.length > 0
      ? activeGoals
          .slice(0, 4)
          .map((g) => {
            const subs = g.subtasks || [];
            const done = subs.filter((s) => s.done).length;
            const pct = subs.length > 0 ? Math.round((done / subs.length) * 100) : 0;
            const isOpen = expandedTodayGoalId === g.id;
            return `
              <div class="compact-goal">
                <div class="compact-goal-header" data-action="toggle-today-goal" data-id="${escapeHtml(g.id)}">
                  <span style="font-weight:500">${escapeHtml(g.title)}</span>
                  <span class="muted" style="font-size:0.78rem">${done}/${subs.length}</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill" style="width:${pct}%"></div>
                </div>
                ${
                  isOpen && subs.length > 0
                    ? `<div class="subtask-list" style="margin-top:8px">
                         ${subs
                           .map(
                             (st) => `
                               <label class="subtask-left ${st.done ? 'muted' : ''}" style="font-size:0.82rem">
                                 <input type="checkbox" ${st.done ? 'checked' : ''} data-action="toggle-subtask" data-goal-id="${escapeHtml(g.id)}" data-sub-id="${escapeHtml(st.id)}" />
                                 <span style="${st.done ? 'text-decoration:line-through' : ''}">${escapeHtml(st.title)}</span>
                               </label>
                             `
                           )
                           .join('')}
                       </div>`
                    : ''
                }
              </div>
            `;
          })
          .join('')
      : `<p class="muted" style="font-size:0.83rem;margin:0">Todas as metas concluídas ou nenhuma cadastrada.</p>`;

  const routinesQuick =
    state.routines.length > 0
      ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">
           ${state.routines
             .map(
               (r) =>
                 `<button class="btn btn-ghost btn-sm" data-action="apply-routine" data-id="${escapeHtml(r.id)}">+ ${escapeHtml(r.name)}</button>`
             )
             .join('')}
         </div>`
      : `<p class="muted" style="font-size:0.82rem;margin:6px 0 0">Crie modelos na aba Rotinas ou gere com IA para preencher o dia com 1 toque.</p>`;

  return `
    <div class="section-header">
      <h2>Fluxo do Dia</h2>
      <div style="display:flex;align-items:center;gap:8px">
        <button class="btn btn-ghost btn-sm" data-action="pull-yesterday" title="Importar blocos pendentes do dia anterior">↺ Pendentes de ontem</button>
      </div>
    </div>
    ${kpiStripHtml}
    <div class="grid-today">
      <div>
        ${quickInlineHtml}
        ${blocksHtml}
      </div>
      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="card">
          <div class="stat-row" style="margin-bottom:10px">
            <h3 class="card-title" style="margin:0">Distribuição de hoje</h3>
            <strong>${formatDurationCompact(totalTodaySeconds)}</strong>
          </div>
          ${todayDonutHtml}
        </div>
        <div class="card">
          <div class="stat-row" style="margin-bottom:6px">
            <h3 class="card-title" style="margin:0">Metas ativas</h3>
            <button class="link-btn" data-action="go-goals">Ver todas</button>
          </div>
          ${goalsCompactHtml}
        </div>
        <div class="card">
          <div class="stat-row" style="margin-bottom:4px">
            <h3 class="card-title" style="margin:0">Aplicar rotina flexível</h3>
            <button class="link-btn" data-action="open-ai">✦ Gerar com IA</button>
          </div>
          ${routinesQuick}
        </div>
      </div>
    </div>
  `;
}

function renderRoutinesView(state) {
  const cards =
    state.routines.length === 0
      ? `<div class="empty-state">
           <p>Nenhuma rotina flexível cadastrada ainda.</p>
           <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
             <button class="btn btn-primary btn-sm" data-action="open-add-routine">+ Criar primeira rotina</button>
             <button class="btn btn-ai btn-sm" data-action="open-ai">✦ Criar com IA</button>
           </div>
         </div>`
      : `<div class="grid-cards">
           ${state.routines
             .map((r) => {
               const totalMin = (r.blocks || []).reduce((s, b) => s + (Number(b.plannedMinutes) || 0), 0);
               return `
                 <div class="card">
                   <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                     <div>
                       <h3 class="card-title">${escapeHtml(r.name)}</h3>
                       ${r.description ? `<p class="muted" style="font-size:0.82rem;margin:0 0 8px">${escapeHtml(r.description)}</p>` : ''}
                     </div>
                     <span class="muted" style="font-size:0.78rem">${(r.blocks || []).length} blocos · ${totalMin}m</span>
                   </div>
                   <div style="display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 14px">
                     ${(r.blocks || [])
                       .map((b) => `<span class="cat-pill" style="background:var(--surface-subtle);color:var(--text)">${escapeHtml(b.title)}</span>`)
                       .join('')}
                   </div>
                   <div style="display:flex;justify-content:space-between;gap:8px">
                     <button class="btn btn-primary btn-sm" data-action="apply-routine-go" data-id="${escapeHtml(r.id)}">Aplicar hoje</button>
                     <div style="display:flex;gap:6px">
                       <button class="btn btn-ghost btn-sm" data-action="edit-routine" data-id="${escapeHtml(r.id)}">Editar</button>
                       <button class="btn btn-danger-ghost btn-sm" data-action="delete-routine" data-id="${escapeHtml(r.id)}">Excluir</button>
                     </div>
                   </div>
                 </div>
               `;
             })
             .join('')}
         </div>`;

  return `
    <div class="section-header">
      <h2>Rotinas Flexíveis</h2>
      <div style="display:flex;gap:6px">
        <button class="btn btn-ai btn-sm" data-action="open-ai">✦ IA</button>
        <button class="btn btn-primary btn-sm" data-action="open-add-routine">+ Nova rotina</button>
      </div>
    </div>
    ${cards}
  `;
}

function renderGoalsView(state) {
  const cards =
    state.goals.length === 0
      ? `<div class="empty-state">
           <p>Nenhuma meta ou sprint de férias cadastrado ainda.</p>
           <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
             <button class="btn btn-primary btn-sm" data-action="open-add-goal">+ Criar primeira meta</button>
             <button class="btn btn-ai btn-sm" data-action="open-ai">✦ Quebrar meta com IA</button>
           </div>
         </div>`
      : `<div class="grid-cards">
           ${state.goals
             .map((g) => {
               const subs = g.subtasks || [];
               const done = subs.filter((s) => s.done).length;
               const pct = subs.length > 0 ? Math.round((done / subs.length) * 100) : 0;

               return `
                 <div class="card">
                   <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                     <div>
                       <h3 class="card-title">${escapeHtml(g.title)}</h3>
                       <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px">
                         ${renderCategoryPill(g.category)}
                         ${g.sprint ? `<span class="cat-pill" style="background:var(--surface-subtle);color:var(--text)">${escapeHtml(g.sprint)}</span>` : ''}
                         ${g.targetDate ? `<span class="muted" style="font-size:0.76rem">Até ${escapeHtml(g.targetDate)}</span>` : ''}
                       </div>
                     </div>
                     <strong style="font-size:0.85rem">${pct}%</strong>
                   </div>

                   <div class="progress-track">
                     <div class="progress-fill" style="width:${pct}%"></div>
                   </div>

                   <div class="subtask-list">
                     ${subs
                       .map(
                         (st) => `
                           <div class="subtask-item ${st.done ? 'done' : ''}">
                             <label class="subtask-left">
                               <input type="checkbox" ${st.done ? 'checked' : ''} data-action="toggle-subtask" data-goal-id="${escapeHtml(g.id)}" data-sub-id="${escapeHtml(st.id)}" />
                               <span>${escapeHtml(st.title)}</span>
                             </label>
                             <button class="link-btn" data-action="delete-subtask" data-goal-id="${escapeHtml(g.id)}" data-sub-id="${escapeHtml(st.id)}">✕</button>
                           </div>
                         `
                       )
                       .join('')}
                   </div>

                   <form class="add-subtask-form" data-goal-id="${escapeHtml(g.id)}" style="display:flex;gap:6px;margin-top:10px">
                     <input class="input" type="text" name="subtaskTitle" placeholder="Novo objetivo menor..." style="padding:6px 9px;font-size:0.84rem" />
                     <button class="btn btn-ghost btn-sm" type="submit">+</button>
                   </form>

                   <div style="display:flex;justify-content:flex-end;gap:6px;margin-top:12px;border-top:1px solid var(--border);padding-top:10px">
                     <button class="btn btn-ghost btn-sm" data-action="edit-goal" data-id="${escapeHtml(g.id)}">Editar</button>
                     <button class="btn btn-danger-ghost btn-sm" data-action="delete-goal" data-id="${escapeHtml(g.id)}">Excluir</button>
                   </div>
                 </div>
               `;
             })
             .join('')}
         </div>`;

  return `
    <div class="section-header">
      <h2>Metas & Sprints</h2>
      <div style="display:flex;gap:6px">
        <button class="btn btn-ai btn-sm" data-action="open-ai">✦ IA</button>
        <button class="btn btn-primary btn-sm" data-action="open-add-goal">+ Nova meta</button>
      </div>
    </div>
    ${cards}
  `;
}

function renderInsightsView(state) {
  const todayKey = getLocalDateKey();
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

  const filteredLogs = state.timeLogs.filter((l) => {
    if (insightsRange === 'today') return l.date === todayKey;
    if (insightsRange === '7d') return (l.startTime || 0) >= sevenDaysAgo;
    return true;
  });

  const totalSecs = filteredLogs.reduce((s, l) => s + (l.durationSeconds || 0), 0);
  const byCat = {};
  for (const log of filteredLogs) {
    byCat[log.category] = (byCat[log.category] || 0) + (log.durationSeconds || 0);
  }

  const catSummary = Object.entries(byCat)
    .sort((a, b) => b[1] - a[1])
    .map(([catId, secs]) => {
      const cat = getCategoryMeta(catId);
      const pct = totalSecs > 0 ? Math.round((secs / totalSecs) * 100) : 0;
      return `
        <div style="margin-bottom:10px">
          <div class="stat-row">
            <span>${escapeHtml(cat.label)} (${pct}%)</span>
            <strong>${formatDurationCompact(secs)}</strong>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pct}%;background:${cat.color}"></div>
          </div>
        </div>
      `;
    })
    .join('');

  const logsList =
    filteredLogs.length === 0
      ? `<p class="muted" style="font-size:0.86rem">Nenhum registro de tempo neste período.</p>`
      : filteredLogs
          .slice(0, 40)
          .map(
            (l) => `
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border)">
                <div style="min-width:0">
                  <div style="font-weight:500;font-size:0.9rem">${escapeHtml(l.title)}</div>
                  <div class="block-meta">
                    ${renderCategoryPill(l.category)}
                    <span>${escapeHtml(l.date)}</span>
                    <span>${formatTimeHM(l.startTime)} – ${formatTimeHM(l.endTime)}</span>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
                  <strong>${formatDurationCompact(l.durationSeconds)}</strong>
                  <button class="link-btn" data-action="edit-log" data-id="${escapeHtml(l.id)}" title="Editar registro">Editar</button>
                  <button class="link-btn" data-action="delete-log" data-id="${escapeHtml(l.id)}" title="Excluir registro">✕</button>
                </div>
              </div>
            `
          )
          .join('');

  return `
    <div class="section-header">
      <h2>Resumo & Histórico</h2>
      <div style="display:flex;gap:6px">
        <button class="btn btn-ghost btn-sm" data-action="open-manual-log">+ Registro manual</button>
      </div>
    </div>

    <div style="display:flex;gap:6px;margin-bottom:14px">
      <button class="btn btn-sm ${insightsRange === 'today' ? 'btn-primary' : 'btn-ghost'}" data-action="set-range" data-range="today">Hoje</button>
      <button class="btn btn-sm ${insightsRange === '7d' ? 'btn-primary' : 'btn-ghost'}" data-action="set-range" data-range="7d">7 dias</button>
      <button class="btn btn-sm ${insightsRange === 'all' ? 'btn-primary' : 'btn-ghost'}" data-action="set-range" data-range="all">Tudo</button>
    </div>

    <div class="grid-cards" style="margin-bottom:16px">
      <div class="card">
        <div class="stat-row" style="margin-bottom:10px">
          <h3 class="card-title" style="margin:0">Atividade nos últimos 7 dias</h3>
          <span class="muted" style="font-size:0.78rem">Tempo diário</span>
        </div>
        ${renderWeeklyBarChart(state.timeLogs, todayKey)}
      </div>

      <div class="card">
        <div class="stat-row" style="margin-bottom:10px">
          <h3 class="card-title" style="margin:0">Distribuição por categoria</h3>
          <strong>${formatDurationCompact(totalSecs)}</strong>
        </div>
        ${renderCategoryDonut(byCat, { size: 138, stroke: 17 })}
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">Registros recentes</h3>
      ${logsList}
    </div>
  `;
}

/* Modal Helpers */
export function openModal(title, bodyHtml) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

export function closeModal() {
  pendingAIPlan = null;
  document.getElementById('modal-backdrop').classList.add('hidden');
  document.getElementById('modal-body').innerHTML = '';
}

export function openBlockModal(existing = null) {
  const goalOptions = [
    `<option value="">Nenhuma</option>`,
    ...store.state.goals.map(
      (g) => `<option value="${escapeHtml(g.id)}" ${existing?.goalId === g.id ? 'selected' : ''}>${escapeHtml(g.title)}</option>`
    )
  ].join('');

  openModal(
    existing ? 'Editar Bloco' : 'Novo Bloco do Dia',
    `<form id="form-block" data-edit-id="${escapeHtml(existing?.id || '')}">
       <div class="form-group">
         <label>Atividade</label>
         <input class="input" name="title" required placeholder="Ex: Treino de força, Inglês, Projeto..." value="${escapeHtml(existing?.title || '')}" />
       </div>
       <div class="input-row">
         <div class="form-group">
           <label>Categoria</label>
           <select class="select" name="category">${categoryOptions(existing?.category || 'projetos')}</select>
         </div>
         <div class="form-group">
           <label>Duração prevista (min)</label>
           <input class="input" type="number" name="plannedMinutes" min="0" step="5" value="${existing?.plannedMinutes ?? 30}" />
         </div>
       </div>
       <div class="form-group">
         <label>Vincular a uma meta (opcional)</label>
         <select class="select" name="goalId">${goalOptions}</select>
       </div>
       <div class="form-group">
         <label>Notas (opcional)</label>
         <textarea class="textarea" name="notes" rows="2" placeholder="Detalhes ou checklist rápido...">${escapeHtml(existing?.notes || '')}</textarea>
       </div>
       <button class="btn btn-primary btn-full" type="submit">${existing ? 'Salvar alterações' : 'Adicionar ao dia'}</button>
     </form>`
  );
}

export function openRoutineModal(existing = null) {
  const initialBlocks = existing?.blocks?.length
    ? existing.blocks
    : [{ title: '', category: 'projetos', plannedMinutes: 30 }];

  const renderRow = (b) => `
    <div class="routine-block-row" style="display:grid;grid-template-columns:1.5fr 1fr 70px 32px;gap:6px;margin-bottom:6px">
      <input class="input" name="rTitle" placeholder="Atividade" value="${escapeHtml(b.title)}" required />
      <select class="select" name="rCat">${categoryOptions(b.category)}</select>
      <input class="input" type="number" name="rMin" min="5" step="5" value="${b.plannedMinutes || 30}" />
      <button type="button" class="icon-btn" data-action="remove-routine-row">✕</button>
    </div>
  `;

  openModal(
    existing ? 'Editar Rotina' : 'Nova Rotina Flexível',
    `<form id="form-routine" data-edit-id="${escapeHtml(existing?.id || '')}">
       <div class="form-group">
         <label>Nome da rotina</label>
         <input class="input" name="name" required placeholder="Ex: Manhã Produtiva, Dia de Treino..." value="${escapeHtml(existing?.name || '')}" />
       </div>
       <div class="form-group">
         <label>Descrição curta (opcional)</label>
         <input class="input" name="description" placeholder="Para dias em que acordo cedo..." value="${escapeHtml(existing?.description || '')}" />
       </div>
       <div class="form-group">
         <label>Blocos da rotina (Título · Categoria · Min)</label>
         <div id="routine-rows">
           ${initialBlocks.map(renderRow).join('')}
         </div>
         <button type="button" class="btn btn-ghost btn-sm" id="btn-add-routine-row" style="margin-top:6px">+ Adicionar bloco</button>
       </div>
       <button class="btn btn-primary btn-full" type="submit">Salvar rotina</button>
     </form>`
  );

  document.getElementById('btn-add-routine-row')?.addEventListener('click', () => {
    const container = document.getElementById('routine-rows');
    container.insertAdjacentHTML('beforeend', renderRow({ title: '', category: 'outros', plannedMinutes: 30 }));
  });
}

export function openGoalModal(existing = null) {
  openModal(
    existing ? 'Editar Meta' : 'Nova Meta / Sprint',
    `<form id="form-goal" data-edit-id="${escapeHtml(existing?.id || '')}">
       <div class="form-group">
         <label>Título da meta ou projeto</label>
         <input class="input" name="title" required placeholder="Ex: Lançar MVP do Dayflow, Ler 2 livros..." value="${escapeHtml(existing?.title || '')}" />
       </div>
       <div class="input-row">
         <div class="form-group">
           <label>Categoria</label>
           <select class="select" name="category">${categoryOptions(existing?.category || 'projetos')}</select>
         </div>
         <div class="form-group">
           <label>Sprint (opcional)</label>
           <input class="input" name="sprint" placeholder="Ex: Sprint 1 - Férias" value="${escapeHtml(existing?.sprint || '')}" />
         </div>
       </div>
       <div class="form-group">
         <label>Prazo alvo (opcional)</label>
         <input class="input" type="date" name="targetDate" value="${escapeHtml(existing?.targetDate || '')}" />
       </div>
       ${
         !existing
           ? `<div class="form-group">
                <label>Objetivos menores iniciais (1 por linha, opcional)</label>
                <textarea class="textarea" name="subtasksText" rows="3" placeholder="Configurar Firebase&#10;Criar tela inicial&#10;Publicar no GitHub Pages"></textarea>
              </div>`
           : ''
       }
       <button class="btn btn-primary btn-full" type="submit">${existing ? 'Salvar meta' : 'Criar meta'}</button>
     </form>`
  );
}

export function openManualLogModal(existing = null) {
  const today = existing?.date || store.state.selectedDate || getLocalDateKey();
  const startHM = existing ? timestampToInputHM(existing.startTime) : '09:00';
  const endHM = existing ? timestampToInputHM(existing.endTime) : '10:00';

  openModal(
    existing ? 'Editar Registro de Tempo' : 'Registro Manual de Tempo',
    `<form id="form-manual-log" data-edit-id="${escapeHtml(existing?.id || '')}">
       <div class="form-group">
         <label>Atividade</label>
         <input class="input" name="title" required placeholder="O que você realizou?" value="${escapeHtml(existing?.title || '')}" />
       </div>
       <div class="input-row">
         <div class="form-group">
           <label>Categoria</label>
           <select class="select" name="category">${categoryOptions(existing?.category || 'projetos')}</select>
         </div>
         <div class="form-group">
           <label>Data</label>
           <input class="input" type="date" name="date" value="${escapeHtml(today)}" required />
         </div>
       </div>
       <div class="input-row">
         <div class="form-group">
           <label>Início</label>
           <input class="input" type="time" name="startHM" value="${escapeHtml(startHM)}" required />
         </div>
         <div class="form-group">
           <label>Fim</label>
           <input class="input" type="time" name="endHM" value="${escapeHtml(endHM)}" required />
         </div>
       </div>
       <button class="btn btn-primary btn-full" type="submit">${existing ? 'Salvar alterações' : 'Salvar registro'}</button>
     </form>`
  );
}

/* Hybrid AI Assistant Modal */
function renderAIPlanPreviewHtml(plan) {
  const blocksList = plan.dayBlocks.length
    ? `<div><strong>Blocos para ${escapeHtml(formatDateLabel(store.state.selectedDate))} (${plan.dayBlocks.length}):</strong>
         <ul>${plan.dayBlocks
           .map((b) => `<li>${escapeHtml(b.title)} <span class="muted">(${escapeHtml(b.category || 'outros')}, ${b.plannedMinutes || 30}m)</span></li>`)
           .join('')}</ul>
       </div>`
    : '';

  const routinesList = plan.routines.length
    ? `<div><strong>Novas rotinas (${plan.routines.length}):</strong>
         <ul>${plan.routines
           .map((r) => `<li>${escapeHtml(r.name)} <span class="muted">(${(r.blocks || []).length} blocos)</span></li>`)
           .join('')}</ul>
       </div>`
    : '';

  const goalsList = plan.goals.length
    ? `<div><strong>Novas metas & sprints (${plan.goals.length}):</strong>
         <ul>${plan.goals
           .map((g) => `<li>${escapeHtml(g.title)} <span class="muted">(${(g.subtasks || []).length} submetas)</span></li>`)
           .join('')}</ul>
       </div>`
    : '';

  return `
    <div class="ai-preview">
      <h4>Prévia do Plano</h4>
      ${plan.summary ? `<p style="margin:0 0 10px">${escapeHtml(plan.summary)}</p>` : ''}
      ${blocksList}
      ${routinesList}
      ${goalsList}
      ${
        plan.dayBlocks.length > 0
          ? `<label style="display:flex;align-items:center;gap:8px;margin:10px 0;font-size:0.82rem;cursor:pointer">
               <input type="checkbox" id="ai-replace-pending" ${plan.replaceTodayPending ? 'checked' : ''} />
               <span>Substituir blocos pendentes atuais de ${escapeHtml(formatDateLabel(store.state.selectedDate))}</span>
             </label>`
          : ''
      }
      <div style="display:flex;gap:8px;margin-top:10px">
        <button type="button" class="btn btn-primary btn-full" id="btn-apply-ai-plan">Aplicar no Dayflow</button>
      </div>
    </div>
  `;
}

export function openAIModal(defaultTab = null) {
  pendingAIPlan = null;
  const hasCustomKey = Boolean(getGeminiApiKey());
  const initialTab = defaultTab || 'direct';
  const providerLabel = hasCustomKey ? 'Chave personalizada (AI Studio)' : 'Firebase AI Logic (automático)';

  const modeSelectHtml = `
    <div class="form-group">
      <label>Objetivo</label>
      <select class="select" id="ai-mode">
        <option value="reorganize_day">Montar / reorganizar blocos do dia (${escapeHtml(formatDateLabel(store.state.selectedDate))})</option>
        <option value="create_routine">Criar rotina flexível reutilizável</option>
        <option value="break_goal">Quebrar meta de férias em sprints e submetas</option>
        <option value="free">Pedido livre (blocos, rotinas e/ou metas)</option>
      </select>
    </div>
  `;

  openModal(
    '✦ Assistente de Rotina com IA',
    `
      <div class="segmented-tabs">
        <button type="button" class="segmented-tab ${initialTab === 'direct' ? 'active' : ''}" data-ai-tab="direct">Gemini Direto</button>
        <button type="button" class="segmented-tab ${initialTab === 'bridge' ? 'active' : ''}" data-ai-tab="bridge">Prompt + JSON (Externa)</button>
      </div>

      ${modeSelectHtml}

      <div class="form-group">
        <label>O que você precisa organizar?</label>
        <textarea class="textarea" id="ai-request-input" rows="3" placeholder="Ex: Acordei às 10h, quero treinar 1h, fazer 40m de inglês e avançar na minha meta principal de férias..."></textarea>
      </div>

      <!-- Direct Gemini Panel -->
      <div id="ai-panel-direct" class="${initialTab === 'direct' ? '' : 'hidden'}">
        <p class="muted" style="font-size:0.78rem;margin:0 0 10px">
          Conectado via <strong>${escapeHtml(providerLabel)}</strong> · modelo <code>${escapeHtml(getGeminiModel())}</code> ·
          <button type="button" class="link-btn" id="btn-ai-open-settings">Configurar</button>
        </p>
        <button type="button" class="btn btn-ai btn-full" id="btn-run-gemini">✦ Gerar plano com Gemini</button>
      </div>

      <!-- External AI Bridge Panel -->
      <div id="ai-panel-bridge" class="${initialTab === 'bridge' ? '' : 'hidden'}">
        <p class="muted" style="font-size:0.8rem;margin:0 0 8px">
          1. Copie o prompt (já inclui suas metas, rotinas e blocos de hoje) e cole no ChatGPT, Gemini ou Claude.<br/>
          2. Cole o JSON devolvido pela IA abaixo para pré-visualizar e importar.
        </p>
        <button type="button" class="btn btn-ghost btn-full btn-sm" id="btn-copy-ai-prompt" style="margin-bottom:12px">Copiar prompt pronto com meu contexto</button>

        <div class="form-group">
          <label>Colar JSON gerado pela IA</label>
          <textarea class="textarea code-area" id="ai-json-input" rows="4" placeholder='{ "dayBlocks": [...], "routines": [...], "goals": [...] }'></textarea>
        </div>
        <button type="button" class="btn btn-primary btn-full" id="btn-preview-ai-json">Pré-visualizar importação</button>
      </div>

      <div id="ai-error" class="alert alert-error hidden" style="margin-top:12px"></div>
      <div id="ai-preview-slot"></div>
    `
  );

  // Bind AI modal interactions
  const showAIError = (msg) => {
    const el = document.getElementById('ai-error');
    if (!el) return;
    if (msg) {
      el.textContent = msg;
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  };

  const renderPreview = (plan) => {
    pendingAIPlan = plan;
    const slot = document.getElementById('ai-preview-slot');
    if (!slot) return;
    slot.innerHTML = renderAIPlanPreviewHtml(plan);
    document.getElementById('btn-apply-ai-plan')?.addEventListener('click', async () => {
      if (!pendingAIPlan) return;
      const replace = Boolean(document.getElementById('ai-replace-pending')?.checked);
      const summary = await store.applyAIPlan(pendingAIPlan, { replaceTodayPending: replace });
      closeModal();
      const parts = [];
      if (summary.blocks) parts.push(`${summary.blocks} bloco(s)`);
      if (summary.routines) parts.push(`${summary.routines} rotina(s)`);
      if (summary.goals) parts.push(`${summary.goals} meta(s)`);
      showToast(`Plano aplicado: ${parts.join(', ')}!`);
    });
  };

  document.querySelectorAll('[data-ai-tab]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const target = tabBtn.dataset.aiTab;
      document.querySelectorAll('[data-ai-tab]').forEach((b) => b.classList.toggle('active', b === tabBtn));
      document.getElementById('ai-panel-direct')?.classList.toggle('hidden', target !== 'direct');
      document.getElementById('ai-panel-bridge')?.classList.toggle('hidden', target !== 'bridge');
      showAIError('');
    });
  });

  document.getElementById('btn-save-inline-key')?.addEventListener('click', () => {
    const keyVal = document.getElementById('ai-inline-key')?.value || '';
    if (!keyVal.trim()) {
      showAIError('Cole uma chave válida da Gemini API.');
      return;
    }
    setGeminiApiKey(keyVal);
    showToast('Chave Gemini salva localmente!');
    openAIModal('direct');
  });

  document.getElementById('btn-ai-open-settings')?.addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('dayflow:open-settings'));
  });

  document.getElementById('btn-run-gemini')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const req = document.getElementById('ai-request-input')?.value || '';
    const mode = document.getElementById('ai-mode')?.value || 'reorganize_day';
    showAIError('');
    btn.disabled = true;
    const originalText = btn.textContent;
    btn.textContent = 'Pensando com Gemini...';
    try {
      const plan = await generatePlanWithGemini(store.state, req, mode);
      renderPreview(plan);
    } catch (err) {
      showAIError(err?.message || 'Falha ao consultar o Gemini.');
    } finally {
      btn.disabled = false;
      btn.textContent = originalText;
    }
  });

  document.getElementById('btn-copy-ai-prompt')?.addEventListener('click', async () => {
    const req = document.getElementById('ai-request-input')?.value || '';
    const mode = document.getElementById('ai-mode')?.value || 'reorganize_day';
    const prompt = buildExternalPrompt(store.state, req, mode);
    try {
      await navigator.clipboard.writeText(prompt);
      showToast('Prompt copiado! Cole na sua IA preferida.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = prompt;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast('Prompt copiado!');
    }
  });

  document.getElementById('btn-preview-ai-json')?.addEventListener('click', () => {
    const raw = document.getElementById('ai-json-input')?.value || '';
    showAIError('');
    try {
      const plan = parseAIPlanResponse(raw);
      renderPreview(plan);
    } catch (err) {
      showAIError(err?.message || 'JSON inválido.');
    }
  });
}

/* Settings, UID, Theme & Backup Modal */
export function openSettingsModal(user, onSignOut) {
  const currentTheme = getSavedTheme();
  const currentKey = getGeminiApiKey();
  const currentModel = getGeminiModel();
  const uidStatus = isUidLocked() ? 'UID travado no app' : 'UID ainda não travado em firebase-config.js';

  openModal(
    'Configurações & Conta',
    `
      <div class="form-group">
        <label>Conta conectada (${escapeHtml(uidStatus)})</label>
        <div class="card" style="padding:10px 12px;background:var(--bg)">
          <div style="font-weight:600;font-size:0.9rem">${escapeHtml(user?.displayName || user?.email || 'Usuário')}</div>
          <div class="muted" style="font-size:0.78rem;margin:4px 0 8px;word-break:break-all">UID: <code>${escapeHtml(user?.uid || '')}</code></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn btn-ghost btn-sm" id="btn-copy-uid">Copiar UID</button>
            <button type="button" class="btn btn-danger-ghost btn-sm" id="btn-modal-logout">Sair da conta</button>
          </div>
        </div>
      </div>

      <div class="form-group">
        <label>Aparência</label>
        <div class="segmented-tabs" style="grid-template-columns:repeat(3,1fr)">
          <button type="button" class="segmented-tab ${currentTheme === 'auto' ? 'active' : ''}" data-theme-opt="auto">Auto</button>
          <button type="button" class="segmented-tab ${currentTheme === 'light' ? 'active' : ''}" data-theme-opt="light">Claro</button>
          <button type="button" class="segmented-tab ${currentTheme === 'dark' ? 'active' : ''}" data-theme-opt="dark">Escuro</button>
        </div>
      </div>

      <form id="form-gemini-settings" class="form-group" style="border-top:1px solid var(--border);padding-top:12px">
        <label>IA — Gemini API Key opcional (deixe vazio para usar Firebase AI Logic automático)</label>
        <input class="input" type="password" name="geminiKey" value="${escapeHtml(currentKey)}" placeholder="Opcional: deixe vazio para Firebase AI Logic" style="margin-bottom:8px" />
        <label>Modelo Gemini</label>
        <select class="select" name="geminiModel" style="margin-bottom:8px">
          <option value="gemini-2.5-flash" ${currentModel === 'gemini-2.5-flash' ? 'selected' : ''}>gemini-2.5-flash (Recomendado / Rápido)</option>
          <option value="gemini-2.5-flash-lite" ${currentModel === 'gemini-2.5-flash-lite' ? 'selected' : ''}>gemini-2.5-flash-lite (Econômico)</option>
          <option value="gemini-2.5-pro" ${currentModel === 'gemini-2.5-pro' ? 'selected' : ''}>gemini-2.5-pro (Mais avançado)</option>
        </select>
        <button type="submit" class="btn btn-primary btn-sm">Salvar config de IA</button>
      </form>

      <div style="border-top:1px solid var(--border);padding-top:12px">
        <label style="display:block;font-size:0.8rem;font-weight:500;color:var(--text-muted);margin-bottom:8px">Backup de Dados (JSON)</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-ghost btn-sm" id="btn-export-backup">Exportar backup</button>
          <label class="btn btn-ghost btn-sm" style="margin:0;cursor:pointer">
            Importar backup
            <input type="file" id="input-import-backup" accept="application/json,.json" style="display:none" />
          </label>
        </div>
      </div>
    `
  );

  document.getElementById('btn-copy-uid')?.addEventListener('click', async () => {
    if (!user?.uid) return;
    try {
      await navigator.clipboard.writeText(user.uid);
      showToast('UID copiado!');
    } catch {
      showToast(user.uid);
    }
  });

  document.getElementById('btn-modal-logout')?.addEventListener('click', () => {
    closeModal();
    onSignOut();
  });

  document.querySelectorAll('[data-theme-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.themeOpt;
      applyTheme(t);
      document.querySelectorAll('[data-theme-opt]').forEach((b) => b.classList.toggle('active', b === btn));
      showToast(`Tema alterado para ${t === 'auto' ? 'Automático' : t === 'dark' ? 'Escuro' : 'Claro'}.`);
    });
  });

  document.getElementById('form-gemini-settings')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setGeminiApiKey(fd.get('geminiKey'));
    setGeminiModel(fd.get('geminiModel'));
    showToast('Configurações de IA salvas localmente!');
  });

  document.getElementById('btn-export-backup')?.addEventListener('click', () => {
    const data = store.exportBackup();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dayflow-backup-${getLocalDateKey()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup exportado!');
  });

  document.getElementById('input-import-backup')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const counts = await store.importBackup(parsed);
      closeModal();
      showToast(`Backup importado (${counts.blocks} blocos, ${counts.routines} rotinas, ${counts.goals} metas).`);
    } catch (err) {
      showToast(err?.message || 'Erro ao importar backup.', { isError: true });
    }
  });
}

export function setExpandedBlockId(id) {
  expandedBlockId = expandedBlockId === id ? null : id;
}

export function setInlineEditBlockId(id) {
  inlineEditBlockId = id;
}

export function setExpandedTodayGoalId(id) {
  expandedTodayGoalId = expandedTodayGoalId === id ? null : id;
}

export function setInsightsRange(range) {
  insightsRange = range;
}

export function createSubtaskFromInput(title) {
  return { id: generateId('sub'), title: title.trim(), done: false };
}
