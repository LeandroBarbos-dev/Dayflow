import { store } from './store.js';
import {
  CATEGORIES,
  WEEKDAYS,
  getCategoryMeta,
  getStatusMeta,
  formatDateLabel,
  formatDurationCompact,
  formatTimerClock,
  formatTimeHM,
  timestampToInputHM,
  formatRecurrenceLabel,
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
let insightsRange = '7d'; // 'today' | '7d' | 'all'
let pendingAIPlan = null;
const searchQueries = {
  today: '',
  routines: '',
  goals: '',
  insights: ''
};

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

export function setSearchQuery(view, value) {
  searchQueries[view] = String(value || '');
}

export function getSearchQuery(view = currentView) {
  return searchQueries[view] || '';
}

function matchesQuery(query, ...fields) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const haystack = fields
    .flat()
    .filter((v) => v !== null && v !== undefined)
    .map((v) => String(v).toLowerCase())
    .join(' ');
  return q.split(/\s+/).every((token) => haystack.includes(token));
}

function renderSearchBar(view, placeholder) {
  const val = searchQueries[view] || '';
  return `
    <div class="search-bar">
      <span class="search-icon" aria-hidden="true">⌕</span>
      <input
        class="search-input"
        type="search"
        data-search-view="${escapeHtml(view)}"
        value="${escapeHtml(val)}"
        placeholder="${escapeHtml(placeholder)}"
        autocomplete="off"
      />
      ${val ? `<button type="button" class="search-clear" data-action="clear-search" data-view="${escapeHtml(view)}" aria-label="Limpar busca">✕</button>` : ''}
    </div>
  `;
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

  // Preserve search focus & caret if user is typing in search bar
  const activeEl = document.activeElement;
  const focusedSearchView = activeEl?.dataset?.searchView || null;
  const caretPos = focusedSearchView ? activeEl.selectionStart : null;

  if (currentView === 'today') {
    container.innerHTML = renderTodayView(state);
  } else if (currentView === 'routines') {
    container.innerHTML = renderRoutinesView(state);
  } else if (currentView === 'goals') {
    container.innerHTML = renderGoalsView(state);
  } else if (currentView === 'insights') {
    container.innerHTML = renderInsightsView(state);
  }

  if (focusedSearchView) {
    const input = container.querySelector(`input[data-search-view="${focusedSearchView}"]`);
    if (input) {
      input.focus();
      if (typeof caretPos === 'number') {
        input.setSelectionRange(caretPos, caretPos);
      }
    }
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

function renderStatusBadge(status) {
  if (status === 'postponed') {
    return `<span class="status-pill status-postponed">↷ Postergado</span>`;
  }
  if (status === 'cancelled') {
    return `<span class="status-pill status-cancelled">✕ Cancelado</span>`;
  }
  return '';
}

function categoryOptions(selected) {
  return CATEGORIES.map(
    (c) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
  ).join('');
}

function renderTodayView(state) {
  const blocks = state.dayBlocks;
  const query = searchQueries.today;
  const filteredBlocks = blocks.filter((b) => {
    const cat = getCategoryMeta(b.category);
    const st = getStatusMeta(b.status);
    return matchesQuery(query, b.title, b.notes, b.aiFootnote, b.plannedMinutes, cat.label, st.label);
  });

  const todayLogs = state.timeLogs.filter((l) => l.date === state.selectedDate);
  const totalTodaySeconds = todayLogs.reduce((s, l) => s + (l.durationSeconds || 0), 0);

  // Exclude intentionally cancelled blocks from completion denominator
  const activeScopeBlocks = blocks.filter((b) => b.status !== 'cancelled');
  const doneCount = activeScopeBlocks.filter((b) => b.status === 'done').length;
  const postponedCount = blocks.filter((b) => b.status === 'postponed').length;
  const completionPct = activeScopeBlocks.length > 0 ? Math.round((doneCount / activeScopeBlocks.length) * 100) : 0;

  // Compact minimalist summary strip (details/charts stay in Resumo!)
  const summaryBarHtml = `
    <div class="day-summary-bar">
      <div class="day-summary-metrics">
        ${renderProgressRing(completionPct, 36, 4)}
        <span><strong>${doneCount}/${activeScopeBlocks.length}</strong> concluídos</span>
        <span>Tempo real: <strong>${formatDurationCompact(totalTodaySeconds)}</strong></span>
        ${postponedCount > 0 ? `<span class="muted">${postponedCount} postergado(s)</span>` : ''}
      </div>
      <div style="display:flex;gap:6px">
        <button class="btn btn-ghost btn-sm" data-action="pull-yesterday" title="Trazer blocos pendentes ou postergados de ontem">↺ Ontem</button>
        <button class="btn btn-ghost btn-sm" data-action="go-insights">Resumo ›</button>
      </div>
    </div>
  `;

  // Due recurring blocks banner for this weekday
  const dueRecurring = store.getDueRecurringBlocks(state.selectedDate);
  const recurringBannerHtml =
    dueRecurring.length > 0
      ? `<div class="recurring-banner">
           <span>↻ <strong>${dueRecurring.length}</strong> bloco(s) recorrente(s) para ${escapeHtml(formatDateLabel(state.selectedDate))}: <span class="muted">${escapeHtml(dueRecurring.map((r) => r.title).slice(0, 3).join(', '))}${dueRecurring.length > 3 ? '…' : ''}</span></span>
           <button class="btn btn-primary btn-sm" data-action="apply-due-recurring">Adicionar ao dia</button>
         </div>`
      : '';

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
    filteredBlocks.length === 0
      ? `<div class="empty-state">
           <p>${
             query
               ? `Nenhum bloco encontrado para "${escapeHtml(query)}".`
               : `Nenhum bloco planejado para ${escapeHtml(formatDateLabel(state.selectedDate))}.`
           }</p>
           ${
             !query
               ? `<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
                    <button class="btn btn-primary btn-sm" data-action="open-add-block">+ Bloco detalhado</button>
                    <button class="btn btn-ai btn-sm" data-action="open-ai">✦ Montar dia com IA</button>
                  </div>`
               : ''
           }
         </div>`
      : `<div class="block-list">
           ${filteredBlocks
             .map((b) => {
               const realIdx = blocks.findIndex((x) => x.id === b.id);
               const isActive = state.activeSession?.blockId === b.id;
               const isDone = b.status === 'done';
               const isPostponed = b.status === 'postponed';
               const isCancelled = b.status === 'cancelled';
               const isExpanded = expandedBlockId === b.id;
               const isInlineEditing = inlineEditBlockId === b.id;
               const loggedSec = getBlockLoggedSecondsToday(state, b.id);
               const linkedGoal = b.goalId ? state.goals.find((g) => g.id === b.goalId) : null;
               const catMeta = getCategoryMeta(b.category);
               const cardStateClass = isActive
                 ? 'is-active'
                 : isDone
                   ? 'is-done'
                   : isPostponed
                     ? 'is-postponed'
                     : isCancelled
                       ? 'is-cancelled'
                       : '';

               const footnoteText = b.aiFootnote || (b.notes && !isExpanded ? b.notes : '');

               return `
                 <div class="block-card ${cardStateClass}" style="--cat-color:${catMeta.color}" data-block-id="${escapeHtml(b.id)}" draggable="true">
                   <div class="block-main">
                     <span class="drag-handle" title="Arraste para reordenar" aria-hidden="true">⋮⋮</span>
                     <div class="block-left" data-action="toggle-expand" data-id="${escapeHtml(b.id)}">
                       <button class="check-circle ${isDone ? 'checked' : ''}" data-action="toggle-done" data-id="${escapeHtml(b.id)}" aria-label="Marcar como concluído">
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
                         ${
                           footnoteText && !isInlineEditing
                             ? `<div class="block-footnote">${b.aiFootnote ? '✦ ' : '📝 '}${escapeHtml(footnoteText)}</div>`
                             : ''
                         }
                         <div class="block-meta">
                           ${renderCategoryPill(b.category)}
                           ${renderStatusBadge(b.status)}
                           ${b.plannedMinutes ? `<span>Prev: ${b.plannedMinutes}m</span>` : ''}
                           ${loggedSec > 0 ? `<span>Real: <strong>${formatDurationCompact(loggedSec)}</strong></span>` : ''}
                           ${b.recurringId ? `<span title="Bloco recorrente">↻</span>` : ''}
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
                           : !isCancelled
                             ? `<button class="btn btn-ghost btn-sm" data-action="start-block" data-id="${escapeHtml(b.id)}">Iniciar</button>`
                             : ''
                       }
                     </div>
                   </div>
                   ${
                     isExpanded
                       ? `<div class="block-details">
                            ${linkedGoal ? `<p style="margin:0 0 8px;font-size:0.8rem">Meta vinculada: <strong>${escapeHtml(linkedGoal.title)}</strong></p>` : ''}

                            <!-- 3 clear task states -->
                            <div class="chip-row" style="margin-top:0">
                              <span class="muted" style="font-size:0.74rem">Estado:</span>
                              <button class="quick-chip ${b.status === 'pending' ? 'active' : ''}" data-action="set-status" data-id="${escapeHtml(b.id)}" data-status="pending">○ Pendente</button>
                              <button class="quick-chip ${b.status === 'done' ? 'active' : ''}" data-action="set-status" data-id="${escapeHtml(b.id)}" data-status="done">✓ Concluído</button>
                              <button class="quick-chip ${b.status === 'postponed' ? 'active' : ''}" data-action="set-status" data-id="${escapeHtml(b.id)}" data-status="postponed">↷ Postergado</button>
                              <button class="quick-chip ${b.status === 'cancelled' ? 'active' : ''}" data-action="set-status" data-id="${escapeHtml(b.id)}" data-status="cancelled">✕ Cancelado</button>
                            </div>

                            <!-- Inline quick note inside the block -->
                            <form class="inline-note-form" data-block-id="${escapeHtml(b.id)}">
                              <input class="input" name="noteText" value="${escapeHtml(b.notes || '')}" placeholder="Nota rápida (ex: treino 3x10 60kg, detalhe do sprint)..." />
                              <button class="btn btn-ghost btn-sm" type="submit">Salvar nota</button>
                              ${
                                b.notes
                                  ? `<button class="btn btn-ghost btn-sm" type="button" data-action="ai-footnote-block" data-id="${escapeHtml(b.id)}" title="Gerar resumo curto (nota de rodapé) com IA">✦ Resumo</button>`
                                  : ''
                              }
                            </form>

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
                                <button class="icon-btn icon-btn-sm" data-action="move-up" data-id="${escapeHtml(b.id)}" ${realIdx === 0 ? 'disabled' : ''} title="Mover para cima">↑</button>
                                <button class="icon-btn icon-btn-sm" data-action="move-down" data-id="${escapeHtml(b.id)}" ${realIdx === blocks.length - 1 ? 'disabled' : ''} title="Mover para baixo">↓</button>
                                <button class="btn btn-ghost btn-sm" data-action="postpone-tomorrow" data-id="${escapeHtml(b.id)}" title="Marcar como postergado hoje e agendar para amanhã">↷ Adiar p/ amanhã</button>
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
      : `<p class="muted" style="font-size:0.82rem;margin:6px 0 0">Crie modelos em Rotinas para montar o dia com 1 toque.</p>`;

  return `
    <div class="section-header">
      <h2>Execução do Dia</h2>
      <button class="btn btn-ghost btn-sm" data-action="go-goals">Metas & Sprints ›</button>
    </div>
    ${summaryBarHtml}
    ${recurringBannerHtml}
    <div class="grid-today">
      <div>
        ${renderSearchBar('today', 'Buscar blocos, notas ou números...')}
        ${quickInlineHtml}
        ${blocksHtml}
      </div>
      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="card">
          <div class="stat-row" style="margin-bottom:4px">
            <h3 class="card-title" style="margin:0">Aplicar rotina flexível</h3>
            <button class="link-btn" data-action="open-ai">✦ IA</button>
          </div>
          ${routinesQuick}
        </div>
      </div>
    </div>
  `;
}

function renderRoutinesView(state) {
  const query = searchQueries.routines;
  const filteredRoutines = state.routines.filter((r) =>
    matchesQuery(
      query,
      r.name,
      r.description,
      (r.blocks || []).map((b) => `${b.title} ${b.plannedMinutes}`)
    )
  );
  const filteredRecurring = state.recurringBlocks.filter((r) =>
    matchesQuery(query, r.title, r.notes, r.plannedMinutes, formatRecurrenceLabel(r.recurrence))
  );

  const cards =
    filteredRoutines.length === 0
      ? `<div class="empty-state">
           <p>${query ? `Nenhuma rotina encontrada para "${escapeHtml(query)}".` : 'Nenhuma rotina flexível cadastrada ainda.'}</p>
           ${
             !query
               ? `<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
                    <button class="btn btn-primary btn-sm" data-action="open-add-routine">+ Criar primeira rotina</button>
                    <button class="btn btn-ai btn-sm" data-action="open-ai">✦ Criar com IA</button>
                  </div>`
               : ''
           }
         </div>`
      : `<div class="grid-cards">
           ${filteredRoutines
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

  const recurringSection = `
    <div style="margin-top:22px">
      <div class="section-header" style="margin-bottom:10px">
        <h3 style="margin:0;font-size:1rem">Blocos Recorrentes (por dia da semana)</h3>
        <button class="btn btn-ghost btn-sm" data-action="open-add-block">+ Novo bloco recorrente</button>
      </div>
      ${
        filteredRecurring.length === 0
          ? `<p class="muted" style="font-size:0.84rem">Nenhum bloco recorrente cadastrado. Ao criar um bloco em "+ Bloco", escolha a recorrência por dia da semana.</p>`
          : `<div class="grid-cards">
               ${filteredRecurring
                 .map(
                   (r) => `
                     <div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:10px">
                       <div>
                         <div style="font-weight:600;font-size:0.92rem">${escapeHtml(r.title)}</div>
                         <div class="block-meta">
                           ${renderCategoryPill(r.category)}
                           <span>${escapeHtml(formatRecurrenceLabel(r.recurrence))}</span>
                           ${r.plannedMinutes ? `<span>${r.plannedMinutes}m</span>` : ''}
                         </div>
                       </div>
                       <button class="btn btn-danger-ghost btn-sm" data-action="delete-recurring" data-id="${escapeHtml(r.id)}">Excluir</button>
                     </div>
                   `
                 )
                 .join('')}
             </div>`
      }
    </div>
  `;

  return `
    <div class="section-header">
      <h2>Rotinas Flexíveis</h2>
      <div style="display:flex;gap:6px">
        <button class="btn btn-ai btn-sm" data-action="open-ai">✦ IA</button>
        <button class="btn btn-primary btn-sm" data-action="open-add-routine">+ Nova rotina</button>
      </div>
    </div>
    ${renderSearchBar('routines', 'Buscar rotinas, blocos ou recorrências...')}
    ${cards}
    ${recurringSection}
  `;
}

function renderGoalsView(state) {
  const query = searchQueries.goals;
  const filteredGoals = state.goals.filter((g) => {
    const cat = getCategoryMeta(g.category);
    return matchesQuery(
      query,
      g.title,
      g.sprint,
      g.notes,
      g.aiFootnote,
      g.targetDate,
      cat.label,
      formatRecurrenceLabel(g.recurrence),
      (g.subtasks || []).map((s) => s.title)
    );
  });

  const cards =
    filteredGoals.length === 0
      ? `<div class="empty-state">
           <p>${query ? `Nenhuma meta encontrada para "${escapeHtml(query)}".` : 'Nenhuma meta ou sprint cadastrado ainda.'}</p>
           ${
             !query
               ? `<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
                    <button class="btn btn-primary btn-sm" data-action="open-add-goal">+ Criar primeira meta</button>
                    <button class="btn btn-ai btn-sm" data-action="open-ai">✦ Quebrar meta com IA</button>
                  </div>`
               : ''
           }
         </div>`
      : `<div class="grid-cards">
           ${filteredGoals
             .map((g) => {
               const subs = g.subtasks || [];
               const done = subs.filter((s) => s.done).length;
               const pct = subs.length > 0 ? Math.round((done / subs.length) * 100) : 0;
               const recLabel = formatRecurrenceLabel(g.recurrence);

               return `
                 <div class="card">
                   <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                     <div>
                       <h3 class="card-title">${escapeHtml(g.title)}</h3>
                       <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px">
                         ${renderCategoryPill(g.category)}
                         ${g.sprint ? `<span class="cat-pill" style="background:var(--surface-subtle);color:var(--text)">${escapeHtml(g.sprint)}</span>` : ''}
                         ${recLabel ? `<span class="cat-pill" style="background:var(--primary-soft);color:var(--primary)">${escapeHtml(recLabel)}</span>` : ''}
                         ${g.targetDate ? `<span class="muted" style="font-size:0.76rem">Até ${escapeHtml(g.targetDate)}</span>` : ''}
                       </div>
                     </div>
                     <strong style="font-size:0.85rem">${pct}%</strong>
                   </div>

                   ${g.aiFootnote ? `<div class="block-footnote" style="margin-bottom:6px">✦ ${escapeHtml(g.aiFootnote)}</div>` : ''}
                   ${g.notes ? `<p class="muted" style="font-size:0.8rem;margin:0 0 8px">${escapeHtml(g.notes)}</p>` : ''}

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

                   <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:12px;border-top:1px solid var(--border);padding-top:10px">
                     <div>
                       ${
                         g.notes
                           ? `<button class="btn btn-ghost btn-sm" data-action="ai-footnote-goal" data-id="${escapeHtml(g.id)}" title="Gerar nota de rodapé curta com IA">✦ Resumo</button>`
                           : ''
                       }
                     </div>
                     <div style="display:flex;gap:6px">
                       <button class="btn btn-ghost btn-sm" data-action="edit-goal" data-id="${escapeHtml(g.id)}">Editar</button>
                       <button class="btn btn-danger-ghost btn-sm" data-action="delete-goal" data-id="${escapeHtml(g.id)}">Excluir</button>
                     </div>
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
    ${renderSearchBar('goals', 'Buscar metas, sprints, notas ou submetas...')}
    ${cards}
  `;
}

function renderInsightsView(state) {
  const todayKey = getLocalDateKey();
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const query = searchQueries.insights;

  const rangeLogs = state.timeLogs.filter((l) => {
    if (insightsRange === 'today') return l.date === todayKey;
    if (insightsRange === '7d') return (l.startTime || 0) >= sevenDaysAgo;
    return true;
  });

  const filteredLogs = rangeLogs.filter((l) => {
    const cat = getCategoryMeta(l.category);
    return matchesQuery(query, l.title, l.date, cat.label, formatDurationCompact(l.durationSeconds));
  });

  const totalSecs = rangeLogs.reduce((s, l) => s + (l.durationSeconds || 0), 0);
  const byCat = {};
  for (const log of rangeLogs) {
    byCat[log.category] = (byCat[log.category] || 0) + (log.durationSeconds || 0);
  }

  const logsList =
    filteredLogs.length === 0
      ? `<p class="muted" style="font-size:0.86rem">Nenhum registro de tempo encontrado.</p>`
      : filteredLogs
          .slice(0, 50)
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
      ${renderSearchBar('insights', 'Filtrar histórico por atividade, categoria ou data...')}
      ${logsList}
    </div>
  `;
}

/* Recurrence form snippet */
function renderRecurrenceFields(recurrence = null) {
  const type = recurrence?.type || 'none';
  const days = new Set(Array.isArray(recurrence?.days) ? recurrence.days.map(Number) : []);

  return `
    <div class="form-group">
      <label>Recorrência</label>
      <select class="select" name="recurrenceType" id="recurrence-type-select">
        <option value="none" ${type === 'none' ? 'selected' : ''}>Não repetir (único)</option>
        <option value="daily" ${type === 'daily' ? 'selected' : ''}>Contínuo (todos os dias)</option>
        <option value="weekdays" ${type === 'weekdays' ? 'selected' : ''}>Dias específicos da semana</option>
      </select>
      <div id="weekday-picker-wrap" class="weekday-picker ${type === 'weekdays' ? '' : 'hidden'}">
        ${WEEKDAYS.map(
          (w) => `
            <label class="weekday-chip">
              <input type="checkbox" name="recurrenceDays" value="${w.id}" ${days.has(w.id) ? 'checked' : ''} />
              <span>${w.short}</span>
            </label>
          `
        ).join('')}
      </div>
    </div>
  `;
}

function bindRecurrenceToggle() {
  const select = document.getElementById('recurrence-type-select');
  const wrap = document.getElementById('weekday-picker-wrap');
  select?.addEventListener('change', () => {
    wrap?.classList.toggle('hidden', select.value !== 'weekdays');
  });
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

  const linkedRec = existing?.recurringId
    ? store.state.recurringBlocks.find((r) => r.id === existing.recurringId)
    : null;

  openModal(
    existing ? 'Detalhes do Bloco' : 'Novo Bloco do Dia',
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
       ${!existing ? renderRecurrenceFields(linkedRec?.recurrence) : ''}
       <div class="form-group">
         <label>Vincular a uma meta (opcional)</label>
         <select class="select" name="goalId">${goalOptions}</select>
       </div>
       <div class="form-group">
         <label>Nota rápida (opcional)</label>
         <textarea class="textarea" name="notes" rows="2" placeholder="Ex: Supino 3x10 60kg, ou detalhes do sprint...">${escapeHtml(existing?.notes || '')}</textarea>
       </div>
       <button class="btn btn-primary btn-full" type="submit">${existing ? 'Salvar alterações' : 'Adicionar ao dia'}</button>
     </form>`
  );

  bindRecurrenceToggle();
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
       ${renderRecurrenceFields(existing?.recurrence)}
       <div class="form-group">
         <label>Nota / referência curta (opcional)</label>
         <textarea class="textarea" name="notes" rows="2" placeholder="Detalhes ou critério de sucesso...">${escapeHtml(existing?.notes || '')}</textarea>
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

  bindRecurrenceToggle();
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

export function setInsightsRange(range) {
  insightsRange = range;
}

export function createSubtaskFromInput(title) {
  return { id: generateId('sub'), title: title.trim(), done: false };
}
