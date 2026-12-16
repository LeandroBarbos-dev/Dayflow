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
  formatRecurrenceLabel,
  matchesRecurrence,
  shiftDateKey,
  getLocalDateKey,
  escapeHtml,
  renderSimpleMarkdown,
  sanitizeRichHtml,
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
import {
  isSoundEnabled,
  setSoundEnabled,
  getNotificationPermission,
  requestNotificationPermission,
  playChime
} from './alarms.js';
import {
  renderProgressRing,
  renderCategoryDonut,
  renderWeeklyBarChart,
  renderHeadToHeadChart,
  renderGroupComparisonChart
} from './charts.js';
import { calculateDailyScore, calculateStreak, DAILY_POINTS_CAP } from './gamification.js';
import {
  openModal,
  closeModal,
  openBlockModal,
  openRoutineModal,
  openGoalModal,
  openWorkoutModal,
  openNoteModal,
  openManualLogModal,
  openCompleteWithTimeModal,
  openGroupModal,
  openGroupTaskModal,
  openGroupGoalModal,
  openShareTemplateModal,
  openCategoryModal,
  openPostTaskFlowModal,
  openAutoRecurringPromptModal
} from './forms.js';

export {
  openModal,
  closeModal,
  openBlockModal,
  openRoutineModal,
  openGoalModal,
  openWorkoutModal,
  openNoteModal,
  openManualLogModal,
  openCompleteWithTimeModal,
  openGroupModal,
  openGroupTaskModal,
  openGroupGoalModal,
  openShareTemplateModal,
  openCategoryModal,
  openPostTaskFlowModal,
  openAutoRecurringPromptModal
};

let currentView = 'today';
let currentToolsTab = 'workouts'; // 'workouts' | 'notes' | 'agenda' | 'insights' | 'social' | 'ai'
let activeSocialDetail = null; // { type: 'friend', uid } | { type: 'group', id } | null
let activeNoteEditorId = null; // null | 'new' | noteId
let groupRankRange = 'today'; // 'today' | '7d'
let expandedBlockId = null;
let expandedPeerUid = null;
let inlineEditBlockId = null;
let insightsRange = '7d'; // 'today' | 'yesterday' | 'date' | '7d' | 'all'
let insightsSpecificDate = getLocalDateKey();
let agendaMonthOffset = 0;
let agendaSelectedDate = getLocalDateKey();
let focusModeOpen = false;
let pendingAIPlan = null;

const searchQueries = {
  today: '',
  routines: '',
  goals: '',
  workouts: '',
  notes: '',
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

/* Toasts (with optional Undo action button) */
export function showToast(message, { isError = false, duration = 2800, actionLabel = '', onAction = null } = {}) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'toast-error' : ''}`;

  const span = document.createElement('span');
  span.textContent = message;
  el.appendChild(span);

  let timer = null;
  const dismiss = () => {
    if (timer) clearTimeout(timer);
    el.classList.remove('show');
    setTimeout(() => el.remove(), 220);
  };

  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action-btn';
    btn.textContent = actionLabel;
    btn.addEventListener('click', async () => {
      dismiss();
      await onAction();
    });
    el.appendChild(btn);
  }

  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  timer = setTimeout(dismiss, actionLabel ? Math.max(duration, 4800) : duration);
}

export function setCurrentView(view) {
  currentView = view;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });

  if (store.state.preferences?.viewMode === 'scroll') {
    const target = document.getElementById(`sec-${view}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
  }
  renderCurrentView(store.state);
}

export function setToolsTab(tab) {
  currentToolsTab = tab;
  currentView = 'tools';
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === 'tools');
  });
  renderCurrentView(store.state);
  if (store.state.preferences?.viewMode === 'scroll') {
    document.getElementById('sec-tools')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

export function setSearchQuery(view, value) {
  searchQueries[view] = String(value || '');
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

  const breakBanner = document.getElementById('break-banner');
  const breakTitle = document.getElementById('break-next-title');
  const breakStartBtn = document.getElementById('btn-start-from-break');
  if (breakBanner && breakTitle) {
    if (state.activeBreak) {
      breakBanner.classList.remove('hidden');
      breakTitle.textContent = state.activeBreak.nextBlockTitle
        ? `Próxima: ${state.activeBreak.nextBlockTitle}`
        : `Pausa de ${state.activeBreak.minutes} min`;
      breakStartBtn?.classList.toggle('hidden', !state.activeBreak.nextBlockId);
      updateActiveTimerDisplay(state);
    } else {
      breakBanner.classList.add('hidden');
    }
  }

  const tutBanner = document.getElementById('tutorial-cleanup-banner');
  if (tutBanner) {
    tutBanner.classList.toggle('hidden', !store.hasTutorialItems());
  }
}

export function updateActiveTimerDisplay(state) {
  const timerEl = document.getElementById('active-timer');
  if (timerEl && state.activeSession) {
    const elapsed = Math.max(0, Math.floor((Date.now() - state.activeSession.startTime) / 1000));
    const formatted = formatTimerClock(elapsed);
    timerEl.textContent = formatted;
    const focusClock = document.getElementById('focus-clock');
    if (focusClock) focusClock.textContent = formatted;
    const focusProg = document.getElementById('focus-progress-fill');
    if (focusProg && Number(state.activeSession.plannedMinutes) > 0) {
      const pct = Math.min(100, Math.round((elapsed / (state.activeSession.plannedMinutes * 60)) * 100));
      focusProg.style.width = `${pct}%`;
    }
  }

  const breakTimerEl = document.getElementById('break-timer');
  if (breakTimerEl && state.activeBreak) {
    const remaining = Math.max(0, Math.ceil((state.activeBreak.endTime - Date.now()) / 1000));
    const mins = Math.floor(remaining / 60);
    const secs = remaining % 60;
    breakTimerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  // Also tick any live group task member timers visible on screen
  document.querySelectorAll('[data-live-since]').forEach((el) => {
    const since = Number(el.dataset.liveSince || 0);
    if (!since) return;
    const secs = Math.max(0, Math.floor((Date.now() - since) / 1000));
    el.textContent = formatTimerClock(secs);
  });
}

export function renderCurrentView(state) {
  updateTopbarAndBanner(state);
  const container = document.getElementById('view-container');
  if (!container) return;

  const activeEl = document.activeElement;
  if (
    activeEl?.id === 'note-editor-title' ||
    activeEl?.id === 'note-editor-wysiwyg' ||
    activeEl?.id === 'note-editor-content'
  ) {
    return;
  }

  if (focusModeOpen) {
    renderFocusOverlay(state);
  }

  const focusedSearchView = activeEl?.dataset?.searchView || null;
  const caretPos = focusedSearchView ? activeEl.selectionStart : null;

  const isScrollMode = state.preferences?.viewMode === 'scroll';

  if (isScrollMode) {
    container.innerHTML = `
      <section id="sec-today" class="scroll-section">${renderTodayView(state)}</section>
      <section id="sec-goals" class="scroll-section">${renderGoalsView(state)}</section>
      <section id="sec-routines" class="scroll-section">${renderRoutinesView(state)}</section>
      <section id="sec-tools" class="scroll-section">${renderToolsHub(state)}</section>
    `;
  } else {
    if (currentView === 'today') {
      container.innerHTML = renderTodayView(state);
    } else if (currentView === 'goals') {
      container.innerHTML = renderGoalsView(state);
    } else if (currentView === 'routines') {
      container.innerHTML = renderRoutinesView(state);
    } else if (currentView === 'tools') {
      container.innerHTML = renderToolsHub(state);
    }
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
  const cat = getCategoryMeta(categoryId, store.getExtraCategories());
  return `<span class="cat-pill" style="color:${cat.color};background:${cat.bg}">${escapeHtml(cat.label)}</span>`;
}

function renderStatusBadge(status) {
  if (status === 'postponed') return `<span class="status-pill status-postponed">↷ Postergado</span>`;
  if (status === 'cancelled') return `<span class="status-pill status-cancelled">✕ Cancelado</span>`;
  return '';
}

function categoryOptions(selected) {
  const all = [...CATEGORIES, ...(store.getExtraCategories ? store.getExtraCategories() : [])];
  return all
    .map(
      (c) => `<option value="${escapeHtml(c.id)}" ${c.id === selected ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
    )
    .join('');
}

/* 1. TODAY VIEW (Minimalist Execution) */
function renderTodayView(state) {
  const blocks = state.dayBlocks;
  const query = searchQueries.today;
  const filteredBlocks = blocks.filter((b) => {
    const cat = getCategoryMeta(b.category);
    const st = getStatusMeta(b.status);
    const linkedWorkout = b.workoutId ? state.workouts.find((w) => w.id === b.workoutId) : null;
    const exNames = linkedWorkout ? (linkedWorkout.exercises || []).map((e) => e.name) : [];
    return matchesQuery(query, b.title, b.notes, b.aiFootnote, b.plannedMinutes, cat.label, st.label, exNames);
  });

  const todayLogs = state.timeLogs.filter((l) => l.date === state.selectedDate);
  const totalTodaySeconds = todayLogs.reduce((s, l) => s + (l.durationSeconds || 0), 0);
  const score = calculateDailyScore(blocks, state.timeLogs, state.selectedDate, store.getExtraCategories());

  const activeScopeBlocks = blocks.filter((b) => b.status !== 'cancelled');
  const doneCount = activeScopeBlocks.filter((b) => b.status === 'done').length;
  const postponedCount = blocks.filter((b) => b.status === 'postponed').length;
  const completionPct = activeScopeBlocks.length > 0 ? Math.round((doneCount / activeScopeBlocks.length) * 100) : 0;

  const summaryBarHtml = `
    <div class="day-summary-bar">
      <div class="day-summary-metrics">
        ${renderProgressRing(completionPct, 36, 4)}
        <span><strong>${doneCount}/${activeScopeBlocks.length}</strong> feitos</span>
        <span>Tempo: <strong>${formatDurationCompact(totalTodaySeconds)}</strong></span>
        <button class="points-pill" data-action="open-tools-tab" data-tab="social" title="Pontuação do dia e ranking de amigos">★ ${score.totalPoints} pts</button>
        ${postponedCount > 0 ? `<span class="muted">${postponedCount} postergado(s)</span>` : ''}
      </div>
      <div style="display:flex;gap:6px">
        ${
          getNotificationPermission() === 'default'
            ? `<button class="btn btn-ghost btn-sm" data-action="enable-notifications" title="Ativar notificações e alarmes">🔔 Alertas</button>`
            : ''
        }
        <button class="btn btn-ghost btn-sm" data-action="pull-yesterday" title="Trazer pendentes/postergados de ontem">↺ Ontem</button>
        <button class="btn btn-ghost btn-sm" data-action="open-tools-tab" data-tab="insights">Resumo ›</button>
      </div>
    </div>
  `;

  const dueRecurring = store.getDueRecurringBlocks(state.selectedDate);
  const recurringBannerHtml =
    dueRecurring.length > 0
      ? `<div class="recurring-banner">
           <span>↻ <strong>${dueRecurring.length}</strong> bloco(s) recorrente(s) para ${escapeHtml(formatDateLabel(state.selectedDate))}: <span class="muted">${escapeHtml(dueRecurring.map((r) => r.title).slice(0, 3).join(', '))}${dueRecurring.length > 3 ? '…' : ''}</span></span>
           <button class="btn btn-primary btn-sm" data-action="apply-due-recurring">Adicionar ao dia</button>
         </div>`
      : '';

  const scheduledRoutines = store.getScheduledRoutinesForDate(state.selectedDate);
  const scheduledRoutinesHtml =
    scheduledRoutines.length > 0
      ? `<div class="recurring-banner" style="background:var(--success-soft);border-color:rgba(16,185,129,0.3)">
           <span>📅 Rotina vinculada a ${escapeHtml(formatDateLabel(state.selectedDate))}: <strong>${escapeHtml(scheduledRoutines.map((r) => r.name).join(', '))}</strong></span>
           <div style="display:flex;gap:6px;flex-wrap:wrap">
             ${scheduledRoutines
               .map(
                 (r) =>
                   `<button class="btn btn-primary btn-sm" data-action="apply-routine" data-id="${escapeHtml(r.id)}">+ Aplicar ${escapeHtml(r.name)}</button>`
               )
               .join('')}
           </div>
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
                    <button class="btn btn-ghost btn-sm" data-action="start-tutorial">✨ Tour rápido</button>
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
               const blockScore = score.detailsByBlockId[b.id] || { points: 0, adherence: 'none', label: '' };
               const linkedGoal = b.goalId ? state.goals.find((g) => g.id === b.goalId) : null;
               const linkedWorkout = b.workoutId ? state.workouts.find((w) => w.id === b.workoutId) : null;
               const catMeta = getCategoryMeta(b.category, store.getExtraCategories());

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

               // Workout progress badge if linked
               let workoutBadgeHtml = '';
               let workoutChecklistHtml = '';
               if (linkedWorkout) {
                 const exercises = linkedWorkout.exercises || [];
                 const progress = b.exerciseProgress || {};
                 const exDone = exercises.filter((ex) => progress[ex.id]).length;
                 workoutBadgeHtml = `<span class="workout-pill">Ficha ${exDone}/${exercises.length}</span>`;

                 if (isExpanded) {
                   workoutChecklistHtml = `
                     <div class="workout-checklist">
                       <div class="workout-checklist-header">
                         <span>Ficha: ${escapeHtml(linkedWorkout.name)} (${exDone}/${exercises.length})</span>
                         <button type="button" class="link-btn" data-action="edit-workout" data-id="${escapeHtml(linkedWorkout.id)}">Editar ficha</button>
                       </div>
                       ${
                         exercises.length === 0
                           ? `<p class="muted" style="font-size:0.78rem;margin:0">Nenhum exercício nesta ficha ainda.</p>`
                           : exercises
                               .map((ex) => {
                                 const checked = Boolean(progress[ex.id]);
                                 return `
                                   <div class="workout-ex-item ${checked ? 'done' : ''}">
                                     <label style="display:flex;align-items:center;gap:8px;cursor:pointer;flex:1">
                                       <input type="checkbox" ${checked ? 'checked' : ''} data-action="toggle-block-ex" data-block-id="${escapeHtml(b.id)}" data-ex-id="${escapeHtml(ex.id)}" />
                                       <strong>${escapeHtml(ex.name)}</strong>
                                     </label>
                                     <div style="display:flex;align-items:center;gap:6px">
                                       <span class="muted" style="font-size:0.76rem">${escapeHtml(ex.prescription)}</span>
                                       <button type="button" class="quick-chip" data-action="quick-edit-load" data-workout-id="${escapeHtml(linkedWorkout.id)}" data-ex-id="${escapeHtml(ex.id)}" data-current-load="${escapeHtml(ex.loadNote || '')}" title="Atualizar carga/observação">${escapeHtml(ex.loadNote || '+ carga')}</button>
                                     </div>
                                   </div>
                                 `;
                               })
                               .join('')
                       }
                     </div>
                   `;
                 }
               }

               return `
                 <div class="block-card ${cardStateClass}" style="--cat-color:${catMeta.color}" data-block-id="${escapeHtml(b.id)}" draggable="true">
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
                             : `<div class="block-title" data-inline-dblclick="${escapeHtml(b.id)}" title="Clique para expandir · Duplo clique para renomear">${escapeHtml(b.title)}</div>`
                         }
                         ${
                           footnoteText && !isInlineEditing
                             ? `<div class="block-footnote">${b.aiFootnote ? '✦ ' : '📝 '}${escapeHtml(footnoteText)}</div>`
                             : ''
                         }
                         <div class="block-meta">
                           ${renderCategoryPill(b.category)}
                           ${workoutBadgeHtml}
                           ${renderStatusBadge(b.status)}
                           ${b.scheduledTime ? `<span>🕒 ${escapeHtml(b.scheduledTime)}</span>` : ''}
                           ${b.plannedMinutes ? `<span>Prev: ${b.plannedMinutes}m</span>` : ''}
                           ${loggedSec > 0 ? `<span>Real: <strong>${formatDurationCompact(loggedSec)}</strong></span>` : ''}
                           ${b.recurringId ? `<span title="Bloco recorrente">↻</span>` : ''}
                         </div>
                       </div>
                     </div>
                     <div class="block-actions">
                       ${
                         !isInlineEditing
                           ? `<button class="icon-btn icon-btn-sm" data-action="complete-with-time" data-id="${escapeHtml(b.id)}" title="Concluir / registrar tempo manualmente" aria-label="Registrar tempo">⏱</button>
                              <button class="icon-btn icon-btn-sm desktop-only" data-action="start-inline-edit" data-id="${escapeHtml(b.id)}" title="Renomear rápido" aria-label="Renomear rápido">✎</button>`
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
                            ${workoutChecklistHtml}
                            ${
                              blockScore.points > 0
                                ? `<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:0.78rem">
                                     <span class="points-pill">+${blockScore.points} pts</span>
                                     ${
                                       blockScore.adherence === 'on_time' || blockScore.adherence === 'late'
                                         ? `<span class="adherence-badge ${blockScore.adherence}">${escapeHtml(blockScore.label)}</span>`
                                         : `<span class="muted">${escapeHtml(blockScore.label)}</span>`
                                     }
                                   </div>`
                                : ''
                            }
                            ${linkedGoal ? `<p style="margin:0 0 8px;font-size:0.8rem">Meta vinculada: <strong>${escapeHtml(linkedGoal.title)}</strong></p>` : ''}

                            <div class="chip-row" style="margin-top:0">
                              <span class="muted" style="font-size:0.74rem">Estado:</span>
                              <button class="quick-chip ${b.status === 'pending' ? 'active' : ''}" data-action="set-status" data-id="${escapeHtml(b.id)}" data-status="pending">○ Pendente</button>
                              <button class="quick-chip ${b.status === 'done' ? 'active' : ''}" data-action="set-status" data-id="${escapeHtml(b.id)}" data-status="done">✓ Concluído</button>
                              <button class="quick-chip ${b.status === 'postponed' ? 'active' : ''}" data-action="set-status" data-id="${escapeHtml(b.id)}" data-status="postponed">↷ Postergado</button>
                              <button class="quick-chip ${b.status === 'cancelled' ? 'active' : ''}" data-action="set-status" data-id="${escapeHtml(b.id)}" data-status="cancelled">✕ Cancelado</button>
                            </div>

                            <form class="inline-note-form" data-block-id="${escapeHtml(b.id)}">
                              <input class="input" name="noteText" value="${escapeHtml(b.notes || '')}" placeholder="Nota rápida do bloco..." />
                              <button class="btn btn-ghost btn-sm" type="submit">Salvar</button>
                              ${
                                b.notes
                                  ? `<button class="btn btn-ghost btn-sm" type="button" data-action="ai-footnote-block" data-id="${escapeHtml(b.id)}" title="Gerar resumo curto (nota de rodapé) com IA">✦ Resumo</button>`
                                  : ''
                              }
                            </form>

                            <div class="chip-row">
                              <span class="muted" style="font-size:0.74rem">Tempo:</span>
                              <button class="quick-chip" data-action="adjust-min" data-id="${escapeHtml(b.id)}" data-delta="-15">-15m</button>
                              <button class="quick-chip" data-action="adjust-min" data-id="${escapeHtml(b.id)}" data-delta="15">+15m</button>
                              <button class="quick-chip" data-action="adjust-min" data-id="${escapeHtml(b.id)}" data-delta="30">+30m</button>
                            </div>
                            <div class="chip-row">
                              <span class="muted" style="font-size:0.74rem">Categoria:</span>
                              ${[...CATEGORIES, ...store.getExtraCategories()].map(
                                (c) =>
                                  `<button class="quick-chip ${c.id === b.category ? 'active' : ''}" data-action="quick-cat" data-id="${escapeHtml(b.id)}" data-cat="${escapeHtml(c.id)}">${escapeHtml(c.label)}</button>`
                              ).join('')}
                            </div>

                            <div class="block-details-actions" style="margin-top:12px">
                              <div style="display:flex;gap:6px;flex-wrap:wrap">
                                <button class="icon-btn icon-btn-sm" data-action="move-up" data-id="${escapeHtml(b.id)}" ${realIdx === 0 ? 'disabled' : ''} title="Mover para cima">↑</button>
                                <button class="icon-btn icon-btn-sm" data-action="move-down" data-id="${escapeHtml(b.id)}" ${realIdx === blocks.length - 1 ? 'disabled' : ''} title="Mover para baixo">↓</button>
                                ${
                                  isPostponed
                                    ? `<button class="btn btn-ghost btn-sm" data-action="cancel-postpone" data-id="${escapeHtml(b.id)}" title="Cancelar adiamento e remover cópia de amanhã">↩ Cancelar adiamento</button>`
                                    : `<button class="btn btn-ghost btn-sm" data-action="postpone-tomorrow" data-id="${escapeHtml(b.id)}" title="Marcar postergado hoje e agendar amanhã">↷ Amanhã</button>`
                                }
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
      : `<p class="muted" style="font-size:0.82rem;margin:6px 0 0">Crie modelos em Rotinas para preencher o dia com 1 toque.</p>`;

  const workoutsQuick =
    state.workouts.length > 0
      ? `<div class="card">
           <div class="stat-row" style="margin-bottom:4px">
             <h3 class="card-title" style="margin:0">Adicionar treino ao dia</h3>
             <button class="link-btn" data-action="open-tools-tab" data-tab="workouts">Fichas ›</button>
           </div>
           <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">
             ${state.workouts
               .map(
                 (w) =>
                   `<button class="btn btn-ghost btn-sm" data-action="add-workout-to-day" data-id="${escapeHtml(w.id)}">+ ${escapeHtml(w.name)}</button>`
               )
               .join('')}
           </div>
         </div>`
      : '';

  return `
    <div class="section-header">
      <h2>Execução do Dia</h2>
      <button class="btn btn-ghost btn-sm" data-action="open-tools-tab" data-tab="workouts">⊞ Ferramentas ›</button>
    </div>
    ${summaryBarHtml}
    ${recurringBannerHtml}
    ${scheduledRoutinesHtml}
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
        ${workoutsQuick}
      </div>
    </div>
  `;
}

/* 2. GOALS & SPRINTS VIEW */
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

/* 3. ROUTINES & RECURRING VIEW */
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
               const schedBadge =
                 r.schedule?.type === 'date' && r.schedule?.date
                   ? `<span class="cat-pill" style="background:var(--primary-soft);color:var(--primary)">📅 ${escapeHtml(r.schedule.date)}</span>`
                   : r.schedule?.type === 'weekdays'
                     ? `<span class="cat-pill" style="background:var(--primary-soft);color:var(--primary)">${escapeHtml(formatRecurrenceLabel(r.schedule))}</span>`
                     : '';
               return `
                 <div class="card">
                   <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                     <div>
                       <h3 class="card-title">${escapeHtml(r.name)}</h3>
                       ${schedBadge ? `<div style="margin-bottom:6px">${schedBadge}</div>` : ''}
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
    <div style="margin-top:20px">
      <div class="section-header" style="margin-bottom:10px">
        <h3 style="margin:0;font-size:1rem">Blocos Recorrentes (por dia da semana)</h3>
        <button class="btn btn-ghost btn-sm" data-action="open-add-block">+ Novo bloco recorrente</button>
      </div>
      ${
        filteredRecurring.length === 0
          ? `<p class="muted" style="font-size:0.84rem">Nenhum bloco recorrente cadastrado. Em "+ Bloco", escolha a recorrência por dia da semana.</p>`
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

/* 4. FERRAMENTAS HUB (Workouts, Notes, Agenda, Insights, Social, AI) */
function renderToolsHub(state) {
  let contentHtml = '';
  if (currentToolsTab === 'workouts') {
    contentHtml = renderWorkoutsTool(state);
  } else if (currentToolsTab === 'notes') {
    contentHtml = renderNotesTool(state);
  } else if (currentToolsTab === 'agenda') {
    contentHtml = renderAgendaTool(state);
  } else if (currentToolsTab === 'insights') {
    contentHtml = renderInsightsTool(state);
  } else if (currentToolsTab === 'social') {
    contentHtml = renderSocialTool(state);
  } else if (currentToolsTab === 'ai') {
    contentHtml = renderAIToolCard();
  }

  return `
    <div class="section-header">
      <h2>Ferramentas</h2>
      <span class="muted" style="font-size:0.82rem">Recursos avançados isolados do fluxo diário</span>
    </div>
    <div class="tools-subnav" role="tablist">
      <button class="tools-tab ${currentToolsTab === 'workouts' ? 'active' : ''}" data-action="open-tools-tab" data-tab="workouts">Treinos</button>
      <button class="tools-tab ${currentToolsTab === 'notes' ? 'active' : ''}" data-action="open-tools-tab" data-tab="notes">Notas</button>
      <button class="tools-tab ${currentToolsTab === 'agenda' ? 'active' : ''}" data-action="open-tools-tab" data-tab="agenda">Agenda</button>
      <button class="tools-tab ${currentToolsTab === 'insights' ? 'active' : ''}" data-action="open-tools-tab" data-tab="insights">Resumo</button>
      <button class="tools-tab ${currentToolsTab === 'social' ? 'active' : ''}" data-action="open-tools-tab" data-tab="social">Social</button>
      <button class="tools-tab ${currentToolsTab === 'ai' ? 'active' : ''}" data-action="open-tools-tab" data-tab="ai">✦ IA</button>
    </div>
    ${contentHtml}
  `;
}

function renderWorkoutsTool(state) {
  const query = searchQueries.workouts;
  const filtered = state.workouts.filter((w) =>
    matchesQuery(
      query,
      w.name,
      w.type,
      w.notes,
      (w.exercises || []).map((e) => `${e.name} ${e.prescription} ${e.loadNote}`)
    )
  );

  const cards =
    filtered.length === 0
      ? `<div class="empty-state">
           <p>${query ? `Nenhuma ficha encontrada para "${escapeHtml(query)}".` : 'Nenhuma ficha de treino criada ainda.'}</p>
           ${!query ? `<button class="btn btn-primary btn-sm" data-action="open-add-workout">+ Criar primeira ficha</button>` : ''}
         </div>`
      : `<div class="grid-cards">
           ${filtered
             .map((w) => {
               const exercises = w.exercises || [];
               return `
                 <div class="card">
                   <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px">
                     <div>
                       <h3 class="card-title">${escapeHtml(w.name)}</h3>
                       <div class="block-meta">
                         <span class="workout-pill">${escapeHtml(w.type || 'Treino')}</span>
                         <span>${exercises.length} exercício(s)</span>
                         <span>~${w.estimatedMinutes || 45}m</span>
                       </div>
                     </div>
                   </div>
                   ${w.notes ? `<p class="muted" style="font-size:0.8rem;margin:0 0 8px">${escapeHtml(w.notes)}</p>` : ''}
                   <div class="workout-checklist" style="margin-bottom:12px">
                     ${
                       exercises.length === 0
                         ? `<p class="muted" style="font-size:0.78rem;margin:0">Sem sub-exercícios cadastrados.</p>`
                         : exercises
                             .map(
                               (ex) => `
                                 <div class="workout-ex-item">
                                   <span><strong>${escapeHtml(ex.name)}</strong></span>
                                   <span class="muted" style="font-size:0.76rem">${escapeHtml(ex.prescription)}${ex.loadNote ? ` · ${escapeHtml(ex.loadNote)}` : ''}</span>
                                 </div>
                               `
                             )
                             .join('')
                     }
                   </div>
                   <div style="display:flex;justify-content:space-between;gap:8px">
                     <button class="btn btn-primary btn-sm" data-action="add-workout-to-day-go" data-id="${escapeHtml(w.id)}">+ Adicionar ao dia</button>
                     <div style="display:flex;gap:6px">
                       <button class="btn btn-ghost btn-sm" data-action="edit-workout" data-id="${escapeHtml(w.id)}">Editar</button>
                       <button class="btn btn-danger-ghost btn-sm" data-action="delete-workout" data-id="${escapeHtml(w.id)}">Excluir</button>
                     </div>
                   </div>
                 </div>
               `;
             })
             .join('')}
         </div>`;

  return `
    <div class="section-header" style="margin-bottom:10px">
      <h3 style="margin:0;font-size:1.02rem">Fichas de Treino (Macro-Bloco + Sub-Exercícios)</h3>
      <button class="btn btn-primary btn-sm" data-action="open-add-workout">+ Nova ficha</button>
    </div>
    ${renderSearchBar('workouts', 'Buscar fichas, exercícios ou cargas (ex: 60kg, supino)...')}
    ${cards}
  `;
}

function renderNotesTool(state) {
  if (activeNoteEditorId) {
    return renderNoteEditorView(state);
  }

  const query = searchQueries.notes;
  const filtered = state.notes.filter((n) => {
    const cat = getCategoryMeta(n.category, store.getExtraCategories());
    return matchesQuery(query, n.title, n.content, n.aiFootnote, cat.label);
  });

  const cards =
    filtered.length === 0
      ? `<div class="empty-state">
           <p>${query ? `Nenhuma nota encontrada para "${escapeHtml(query)}".` : 'Nenhuma nota registrada ainda.'}</p>
           ${!query ? `<button class="btn btn-primary btn-sm" data-action="open-add-note">+ Criar primeira nota</button>` : ''}
         </div>`
      : `<div class="grid-cards">
           ${filtered
             .map(
               (n) => `
                 <div class="card clickable-card" data-action="open-note-editor" data-id="${escapeHtml(n.id)}">
                   <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                     <h3 class="card-title" style="margin:0">${escapeHtml(n.title)}</h3>
                     ${renderCategoryPill(n.category)}
                   </div>
                   ${n.aiFootnote ? `<div class="block-footnote" style="margin-top:6px">✦ ${escapeHtml(n.aiFootnote)}</div>` : ''}
                   <p class="note-content-preview">${escapeHtml(n.content)}</p>
                   <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:12px;border-top:1px solid var(--border);padding-top:10px">
                     <button class="btn btn-ghost btn-sm" data-action="ai-footnote-note" data-id="${escapeHtml(n.id)}" title="Gerar resumo curto (nota de rodapé) com IA">✦ Resumo</button>
                     <div style="display:flex;gap:6px">
                       <button class="btn btn-ghost btn-sm" data-action="open-note-editor" data-id="${escapeHtml(n.id)}">Abrir editor ›</button>
                       <button class="btn btn-danger-ghost btn-sm" data-action="delete-note" data-id="${escapeHtml(n.id)}">Excluir</button>
                     </div>
                   </div>
                 </div>
               `
             )
             .join('')}
         </div>`;

  return `
    <div class="section-header" style="margin-bottom:10px">
      <h3 style="margin:0;font-size:1.02rem">Notas & Documentos Rápidos</h3>
      <button class="btn btn-primary btn-sm" data-action="open-add-note">+ Nova nota</button>
    </div>
    ${renderSearchBar('notes', 'Buscar notas por palavra-chave ou número...')}
    ${cards}
  `;
}

function renderNoteEditorView(state) {
  const existing =
    activeNoteEditorId !== 'new'
      ? state.notes.find((n) => n.id === activeNoteEditorId)
      : null;

  const title = existing?.title || '';
  const category = existing?.category || 'outros';
  const plainContent = existing?.content || '';
  const initialHtml = existing?.contentHtml
    ? sanitizeRichHtml(existing.contentHtml)
    : plainContent
      ? renderSimpleMarkdown(plainContent)
      : '';

  const words = plainContent.trim() ? plainContent.trim().split(/\s+/).length : 0;
  const chars = plainContent.length;

  return `
    <div class="note-editor-card" data-note-id="${escapeHtml(existing?.id || 'new')}">
      <div class="editor-header">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-ghost btn-sm" data-action="close-note-editor">← Notas</button>
          <select class="select" id="note-editor-category" style="width:auto;padding:5px 9px;font-size:0.82rem">
            ${categoryOptions(category)}
          </select>
        </div>

        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${
            existing
              ? `<button type="button" class="btn btn-ghost btn-sm" data-action="ai-footnote-note" data-id="${escapeHtml(existing.id)}" title="Gerar resumo curto">✦ Resumo</button>
                 <button type="button" class="btn btn-danger-ghost btn-sm" data-action="delete-note" data-id="${escapeHtml(existing.id)}">Excluir</button>`
              : ''
          }
          <button type="button" class="btn btn-primary btn-sm" data-action="save-note-editor">Salvar</button>
        </div>
      </div>

      <input
        type="text"
        id="note-editor-title"
        class="editor-title-input"
        value="${escapeHtml(title)}"
        placeholder="Título da anotação..."
        autocomplete="off"
      />

      ${
        existing?.aiFootnote
          ? `<div class="block-footnote" style="padding:0 16px 8px">✦ ${escapeHtml(existing.aiFootnote)}</div>`
          : ''
      }

      <div class="editor-toolbar" role="toolbar" aria-label="Formatação visual">
        <button type="button" class="toolbar-btn" data-rich-cmd="h2" title="Título">Título</button>
        <button type="button" class="toolbar-btn" data-rich-cmd="bold" title="Negrito"><strong>B</strong></button>
        <button type="button" class="toolbar-btn" data-rich-cmd="italic" title="Itálico"><em>I</em></button>
        <button type="button" class="toolbar-btn" data-rich-cmd="underline" title="Sublinhado"><u>U</u></button>
        <button type="button" class="toolbar-btn" data-rich-cmd="ul" title="Lista com marcadores">• Lista</button>
        <button type="button" class="toolbar-btn" data-rich-cmd="ol" title="Lista numerada">1. Lista</button>
        <button type="button" class="toolbar-btn" data-rich-cmd="check" title="Inserir caixinha de tarefa">☑ Tarefa</button>
        <button type="button" class="toolbar-btn" data-rich-cmd="quote" title="Destaque / Citação">❝ Destaque</button>
        <button type="button" class="toolbar-btn" data-rich-cmd="hr" title="Linha divisória">—</button>
      </div>

      <div
        id="note-editor-wysiwyg"
        class="editor-wysiwyg"
        contenteditable="true"
        data-placeholder="Comece a escrever como no Word ou Google Docs..."
      >${initialHtml}</div>

      <div class="editor-footer">
        <span id="note-editor-counts">${words} palavra(s) · ${chars} caracteres</span>
        <span id="note-editor-status">${existing ? 'Salvo na nuvem' : 'Nova nota (salva automaticamente ao escrever)'}</span>
      </div>
    </div>
  `;
}

function renderAgendaTool(state) {
  const now = new Date();
  const viewDate = new Date(now.getFullYear(), now.getMonth() + agendaMonthOffset, 1);
  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayKey = getLocalDateKey();

  const loggedDates = new Set(state.timeLogs.map((l) => l.date));

  const cells = [];
  for (let i = 0; i < firstDayOfWeek; i++) {
    cells.push(`<div class="cal-day is-empty"></div>`);
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const recCount = state.recurringBlocks.filter((r) => matchesRecurrence(r.recurrence, key)).length;
    const goalRecCount = state.goals.filter((g) => matchesRecurrence(g.recurrence, key)).length;
    const hasLog = loggedDates.has(key);

    cells.push(`
      <button
        type="button"
        class="cal-day ${key === todayKey ? 'is-today' : ''} ${key === agendaSelectedDate ? 'is-selected' : ''}"
        data-action="select-agenda-date"
        data-date="${key}"
      >
        <span style="font-size:0.82rem;font-weight:600">${day}</span>
        <div class="cal-dots">
          ${recCount > 0 ? `<span class="cal-dot" style="background:var(--primary)" title="${recCount} recorrente(s)"></span>` : ''}
          ${goalRecCount > 0 ? `<span class="cal-dot" style="background:var(--warning)" title="${goalRecCount} meta(s)"></span>` : ''}
          ${hasLog ? `<span class="cal-dot" style="background:var(--success)" title="Tempo registrado"></span>` : ''}
        </div>
      </button>
    `);
  }

  const selRecurring = state.recurringBlocks.filter((r) => matchesRecurrence(r.recurrence, agendaSelectedDate));
  const selRoutines = store.getScheduledRoutinesForDate(agendaSelectedDate);
  const selGoals = state.goals.filter((g) => matchesRecurrence(g.recurrence, agendaSelectedDate));
  const selLogs = state.timeLogs.filter((l) => l.date === agendaSelectedDate);

  return `
    <div class="grid-today">
      <div class="card">
        <div class="stat-row" style="margin-bottom:12px">
          <button class="icon-btn icon-btn-sm" data-action="agenda-prev-month" aria-label="Mês anterior">‹</button>
          <strong style="text-transform:capitalize">${escapeHtml(monthLabel)}</strong>
          <button class="icon-btn icon-btn-sm" data-action="agenda-next-month" aria-label="Próximo mês">›</button>
        </div>
        <div class="calendar-weekdays">
          ${WEEKDAYS.map((w) => `<span>${w.short}</span>`).join('')}
        </div>
        <div class="calendar-grid">${cells.join('')}</div>
        <div class="block-meta" style="margin-top:12px">
          <span><span class="cal-dot" style="display:inline-block;background:var(--primary)"></span> Blocos recorrentes</span>
          <span><span class="cal-dot" style="display:inline-block;background:var(--warning)"></span> Metas recorrentes</span>
          <span><span class="cal-dot" style="display:inline-block;background:var(--success)"></span> Com tempo registrado</span>
        </div>
      </div>

      <div class="card">
        <div class="stat-row" style="margin-bottom:10px">
          <h3 class="card-title" style="margin:0">${escapeHtml(formatDateLabel(agendaSelectedDate))} (${escapeHtml(agendaSelectedDate)})</h3>
          <button class="btn btn-primary btn-sm" data-action="jump-to-date" data-date="${escapeHtml(agendaSelectedDate)}">Abrir dia ›</button>
        </div>

        <div style="margin-bottom:12px">
          <div class="form-section-title">Recorrentes previstos (${selRecurring.length})</div>
          ${
            selRecurring.length === 0
              ? `<p class="muted" style="font-size:0.82rem;margin:0">Nenhum bloco recorrente para esta data.</p>`
              : selRecurring
                  .map(
                    (r) => `
                      <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border);font-size:0.85rem">
                        <span><strong>${escapeHtml(r.title)}</strong> <span class="muted">(${escapeHtml(formatRecurrenceLabel(r.recurrence))})</span></span>
                        <span class="muted">${r.plannedMinutes || 30}m</span>
                      </div>
                    `
                  )
                  .join('')
          }
        </div>

        ${
          selRoutines.length > 0
            ? `<div style="margin-bottom:12px">
                 <div class="form-section-title">Rotinas vinculadas (${selRoutines.length})</div>
                 ${selRoutines.map((r) => `<div style="font-size:0.84rem;padding:4px 0">↻ <strong>${escapeHtml(r.name)}</strong> (${(r.blocks || []).length} blocos)</div>`).join('')}
               </div>`
            : ''
        }

        ${
          selGoals.length > 0
            ? `<div style="margin-bottom:12px">
                 <div class="form-section-title">Metas recorrentes (${selGoals.length})</div>
                 ${selGoals.map((g) => `<div style="font-size:0.84rem;padding:4px 0">◎ ${escapeHtml(g.title)}</div>`).join('')}
               </div>`
            : ''
        }

        <div>
          <div class="form-section-title">Tempo registrado (${selLogs.length})</div>
          ${
            selLogs.length === 0
              ? `<p class="muted" style="font-size:0.82rem;margin:0">Sem registros nesta data.</p>`
              : selLogs
                  .map(
                    (l) => `
                      <div style="display:flex;justify-content:space-between;padding:5px 0;font-size:0.84rem">
                        <span>${escapeHtml(l.title)}</span>
                        <strong>${formatDurationCompact(l.durationSeconds)}</strong>
                      </div>
                    `
                  )
                  .join('')
          }
        </div>
      </div>
    </div>
  `;
}

function renderInsightsTool(state) {
  const todayKey = getLocalDateKey();
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const query = searchQueries.insights;

  const targetSingleDate =
    insightsRange === 'today'
      ? todayKey
      : insightsRange === 'yesterday'
        ? yesterdayKey
        : insightsRange === 'date'
          ? insightsSpecificDate
          : null;

  const rangeLogs = state.timeLogs.filter((l) => {
    if (targetSingleDate) return l.date === targetSingleDate;
    if (insightsRange === '7d') return (l.startTime || 0) >= sevenDaysAgo;
    return true;
  });

  const filteredLogs = rangeLogs.filter((l) => {
    const cat = getCategoryMeta(l.category, store.getExtraCategories());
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
                  <button class="link-btn" data-action="edit-log" data-id="${escapeHtml(l.id)}">Editar</button>
                  <button class="link-btn" data-action="delete-log" data-id="${escapeHtml(l.id)}">✕</button>
                </div>
              </div>
            `
          )
          .join('');

  return `
    <div class="section-header" style="margin-bottom:10px">
      <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
        <button class="btn btn-sm ${insightsRange === 'today' ? 'btn-primary' : 'btn-ghost'}" data-action="set-range" data-range="today">Hoje</button>
        <button class="btn btn-sm ${insightsRange === 'yesterday' ? 'btn-primary' : 'btn-ghost'}" data-action="set-range" data-range="yesterday">Ontem</button>
        <button class="btn btn-sm ${insightsRange === '7d' ? 'btn-primary' : 'btn-ghost'}" data-action="set-range" data-range="7d">7 dias</button>
        <button class="btn btn-sm ${insightsRange === 'all' ? 'btn-primary' : 'btn-ghost'}" data-action="set-range" data-range="all">Tudo</button>
        <input type="date" id="insights-date-picker" class="input" value="${escapeHtml(targetSingleDate || insightsSpecificDate)}" style="width:auto;padding:5px 8px;font-size:0.8rem" title="Ver resumo de outro dia" />
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn btn-ai btn-sm" data-action="share-summary-card" title="Gerar card visual PNG para WhatsApp/redes">📤 Card</button>
        <button class="btn btn-ghost btn-sm" data-action="copy-summary-text" title="Copiar resumo em texto">📋 Copiar</button>
        <button class="btn btn-ghost btn-sm" data-action="open-manual-log">+ Manual</button>
      </div>
    </div>

    <div class="grid-cards" style="margin-bottom:16px">
      <div class="card">
        <div class="stat-row" style="margin-bottom:10px">
          <h3 class="card-title" style="margin:0">Atividade nos últimos 7 dias</h3>
          <span class="muted" style="font-size:0.78rem">Tempo diário</span>
        </div>
        ${renderWeeklyBarChart(state.timeLogs, targetSingleDate || todayKey)}
      </div>

      <div class="card">
        <div class="stat-row" style="margin-bottom:10px">
          <h3 class="card-title" style="margin:0">Distribuição (${targetSingleDate ? escapeHtml(formatDateLabel(targetSingleDate)) : insightsRange === '7d' ? '7 dias' : 'Tudo'})</h3>
          <strong>${formatDurationCompact(totalSecs)}</strong>
        </div>
        ${renderCategoryDonut(byCat, { size: 138, stroke: 17 }, store.getExtraCategories())}
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">Registros recentes</h3>
      ${renderSearchBar('insights', 'Filtrar histórico por atividade, categoria ou data...')}
      ${logsList}
    </div>
  `;
}

function renderSocialTool(state) {
  const myProfile = state.profile;
  const todayKey = getLocalDateKey();
  const myScore = calculateDailyScore(
    state.selectedDate === todayKey ? state.dayBlocks : [],
    state.timeLogs,
    todayKey,
    store.getExtraCategories()
  );
  const myStreak = calculateStreak(state.timeLogs, todayKey);
  const myPoints = myProfile?.todayDate === todayKey ? myProfile.todayPoints ?? myScore.totalPoints : myScore.totalPoints;
  const myMinutes = myProfile?.todayDate === todayKey ? myProfile.todayMinutes ?? myScore.totalMinutes : myScore.totalMinutes;
  const shareTitles = myProfile?.shareTitles !== false;

  const meEntry = {
    uid: state.profile?.uid || 'me',
    displayName: `${state.profile?.displayName || 'Você'} (Você)`,
    photoURL: state.profile?.photoURL || '',
    todayPoints: myPoints,
    todayMinutes: myMinutes,
    todayDoneCount: myProfile?.todayDoneCount ?? myScore.completedCount,
    todayTotalCount: myProfile?.todayTotalCount ?? 0,
    onTimeCount: myProfile?.onTimeCount ?? myScore.onTimeCount,
    streak: myProfile?.streak ?? myStreak,
    activeTitle: myProfile?.activeTitle || '',
    publicBlocks: myProfile?.publicBlocks || [],
    displayPoints: myPoints,
    displayMinutes: myMinutes,
    isMe: true
  };

  if (activeSocialDetail?.type === 'friend') {
    return renderFriendDetail(state, activeSocialDetail.uid, meEntry, todayKey);
  }
  if (activeSocialDetail?.type === 'group') {
    return renderGroupDetail(state, activeSocialDetail.id, meEntry, todayKey);
  }

  const friendsList = (myProfile?.friends || [])
    .map((fUid) => state.friendProfiles[fUid])
    .filter(Boolean);

  const leaderboard = [meEntry, ...friendsList.map((f) => ({ ...f, isMe: false }))]
    .map((p) => ({
      ...p,
      displayPoints: p.todayDate === todayKey || p.isMe ? p.todayPoints || 0 : 0,
      displayMinutes: p.todayDate === todayKey || p.isMe ? p.todayMinutes || 0 : 0
    }))
    .sort((a, b) => b.displayPoints - a.displayPoints || b.displayMinutes - a.displayMinutes);

  const renderPeerRow = (p, idx, allowRemove = false) => {
    const blocks = Array.isArray(p.publicBlocks) ? p.publicBlocks : [];
    return `
      <div class="leaderboard-row">
        <div class="leaderboard-main">
          <div class="leaderboard-left" ${!p.isMe ? `data-action="open-friend-detail" data-uid="${escapeHtml(p.uid)}" style="cursor:pointer;flex:1"` : 'style="flex:1"'}>
            <span class="rank-badge ${idx === 0 ? 'top-1' : ''}">${idx + 1}</span>
            ${p.photoURL ? `<img class="avatar" src="${escapeHtml(p.photoURL)}" alt="" style="width:28px;height:28px" />` : ''}
            <div style="min-width:0">
              <div style="font-weight:600;font-size:0.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(p.displayName || 'Usuário')}</div>
              <div class="block-meta" style="margin-top:2px">
                <span>${formatDurationCompact((p.displayMinutes || 0) * 60)} reais</span>
                <span>· ${p.streak || 0}d streak</span>
                ${p.activeTitle ? `<span style="color:var(--primary)">· ▶ ${escapeHtml(p.activeTitle)}</span>` : ''}
              </div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
            <span class="points-pill">★ ${p.displayPoints} pts</span>
            ${
              !p.isMe
                ? `<button class="btn btn-ghost btn-sm" data-action="open-friend-detail" data-uid="${escapeHtml(p.uid)}">Detalhes ›</button>`
                : ''
            }
            ${
              allowRemove && !p.isMe
                ? `<button class="link-btn" data-action="remove-friend" data-uid="${escapeHtml(p.uid)}" title="Remover amigo">✕</button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
  };

  const groupsHtml =
    state.groups.length === 0
      ? `<p class="muted" style="font-size:0.84rem;margin:8px 0 0">Você ainda não participa de nenhum grupo. Crie um ou entre com código de convite.</p>`
      : state.groups
          .map((g) => {
            const members = (g.memberUids || [])
              .map((mUid) => {
                if (mUid === state.profile?.uid) return meEntry;
                const fp = state.friendProfiles[mUid];
                return fp ? { ...fp, isMe: false } : { uid: mUid, displayName: 'Membro', todayPoints: 0, todayMinutes: 0 };
              })
              .map((p) => ({
                ...p,
                displayPoints: p.todayDate === todayKey || p.isMe ? p.todayPoints || 0 : 0,
                displayMinutes: p.todayDate === todayKey || p.isMe ? p.todayMinutes || 0 : 0
              }))
              .sort((a, b) => b.displayPoints - a.displayPoints);

            const leader = members[0];

            return `
              <div class="card clickable-card" style="margin-top:12px" data-action="open-group-detail" data-id="${escapeHtml(g.id)}">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
                  <div>
                    <h4 class="card-title" style="margin:0">${escapeHtml(g.name)}</h4>
                    <div class="block-meta">
                      <span>${members.length} membro(s)</span>
                      ${leader ? `<span>· Líder hoje: <strong>${escapeHtml(leader.displayName)}</strong> (${leader.displayPoints} pts)</span>` : ''}
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px">
                    <span class="friend-code-box" style="font-size:0.78rem;padding:4px 8px">${escapeHtml(g.inviteCode || '')}</span>
                    <button class="btn btn-primary btn-sm" data-action="open-group-detail" data-id="${escapeHtml(g.id)}">Abrir ›</button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');

  return `
    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div>
          <h3 class="card-title" style="margin-bottom:4px">Seu Código de Amigo & Pontuação</h3>
          <p class="muted" style="font-size:0.8rem;margin:0">
            Trabalho/Estudos/Projetos 1.25x · Saúde/Afazeres 1.0x · Pessoal/Outros 0.5x · Lazer e cat. pessoais 0x · +30% no prazo (teto ${DAILY_POINTS_CAP}/dia).
          </p>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="friend-code-box">${escapeHtml(myProfile?.friendCode || '------')}</span>
          <button class="btn btn-ghost btn-sm" data-action="copy-friend-code">Copiar</button>
        </div>
      </div>
      <label style="display:flex;align-items:center;gap:8px;margin-top:12px;font-size:0.83rem;cursor:pointer">
        <input type="checkbox" data-action="toggle-share-titles" ${shareTitles ? 'checked' : ''} />
        <span>Compartilhar títulos das minhas atividades de hoje com amigos e grupos</span>
      </label>
    </div>

    <div class="grid-cards">
      <div class="card">
        <h3 class="card-title">Amigos & Ranking de Hoje</h3>
        <form id="form-add-friend" style="display:flex;gap:6px;margin-bottom:12px">
          <input class="input" name="friendCode" placeholder="Código do amigo (ex: DF4A92)" style="text-transform:uppercase" required />
          <button class="btn btn-primary btn-sm" type="submit">Adicionar</button>
        </form>
        <div>
          ${leaderboard.map((p, idx) => renderPeerRow(p, idx, true)).join('')}
        </div>
      </div>

      <div class="card">
        <div class="stat-row" style="margin-bottom:10px">
          <h3 class="card-title" style="margin:0">Grupos</h3>
          <button class="btn btn-primary btn-sm" data-action="open-create-group">+ Criar grupo</button>
        </div>
        <form id="form-join-group" style="display:flex;gap:6px;margin-bottom:8px">
          <input class="input" name="inviteCode" placeholder="Código de convite do grupo" style="text-transform:uppercase" required />
          <button class="btn btn-ghost btn-sm" type="submit">Entrar</button>
        </form>
        ${groupsHtml}
      </div>
    </div>
  `;
}

function renderFriendDetail(state, friendUid, meEntry, todayKey) {
  const raw = state.friendProfiles[friendUid];
  if (!raw) {
    return `
      <button class="btn btn-ghost btn-sm" data-action="close-social-detail" style="margin-bottom:12px">← Voltar para Social</button>
      <div class="empty-state"><p>Perfil do amigo não encontrado ou carregando...</p></div>
    `;
  }

  const friend = {
    ...raw,
    displayPoints: raw.todayDate === todayKey ? raw.todayPoints || 0 : 0,
    displayMinutes: raw.todayDate === todayKey ? raw.todayMinutes || 0 : 0
  };
  const blocks = Array.isArray(friend.publicBlocks) ? friend.publicBlocks : [];
  const cheers = state.activeFriendCheers || [];

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:14px">
      <button class="btn btn-ghost btn-sm" data-action="close-social-detail">← Voltar para Social</button>
      <button class="btn btn-danger-ghost btn-sm" data-action="remove-friend" data-uid="${escapeHtml(friendUid)}">Remover amigo</button>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div style="display:flex;align-items:center;gap:12px">
          ${friend.photoURL ? `<img class="avatar" src="${escapeHtml(friend.photoURL)}" alt="" style="width:44px;height:44px" />` : ''}
          <div>
            <h3 class="card-title" style="margin:0;font-size:1.1rem">${escapeHtml(friend.displayName || 'Amigo')}</h3>
            <div class="block-meta">
              <span>Código: <code>${escapeHtml(friend.friendCode || '---')}</code></span>
              <span>· 🔥 ${friend.streak || 0} dias seguidos</span>
              ${friend.activeTitle ? `<span style="color:var(--primary)">· ▶ ${escapeHtml(friend.activeTitle)}</span>` : ''}
            </div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:10px">
          <span class="points-pill" style="font-size:0.88rem;padding:5px 12px">★ ${friend.displayPoints} pts hoje</span>
        </div>
      </div>
    </div>

    <div class="grid-cards" style="margin-bottom:14px">
      <div class="card">
        <h3 class="card-title">Comparativo: Você vs. ${escapeHtml(friend.displayName || 'Amigo')}</h3>
        ${renderHeadToHeadChart(meEntry, friend)}
      </div>

      <div class="card">
        <h3 class="card-title">Incentivar ${escapeHtml(friend.displayName || 'Amigo')}</h3>
        <div class="cheer-bar" style="margin-bottom:10px">
          <button class="cheer-btn" data-action="cheer-friend" data-uid="${escapeHtml(friendUid)}" data-emoji="👏">👏 Boa!</button>
          <button class="cheer-btn" data-action="cheer-friend" data-uid="${escapeHtml(friendUid)}" data-emoji="🔥">🔥 Foco!</button>
          <button class="cheer-btn" data-action="cheer-friend" data-uid="${escapeHtml(friendUid)}" data-emoji="⚡">⚡ Bora!</button>
          <button class="cheer-btn" data-action="cheer-friend" data-uid="${escapeHtml(friendUid)}" data-emoji="🏆">🏆 Top!</button>
        </div>
        <form id="form-friend-cheer" data-uid="${escapeHtml(friendUid)}" style="display:flex;gap:6px">
          <input class="input" name="cheerMsg" placeholder="Mandar mensagem curta de apoio..." style="padding:7px 10px;font-size:0.84rem" />
          <button class="btn btn-primary btn-sm" type="submit">Enviar</button>
        </form>
        <div class="cheer-feed">
          ${
            cheers.length === 0
              ? `<p class="muted" style="font-size:0.8rem;margin:4px 0 0">Nenhum incentivo ainda. Seja o primeiro!</p>`
              : cheers
                  .map(
                    (c) => `
                      <div class="cheer-item">
                        <span>${escapeHtml(c.emoji)} <strong>${escapeHtml(c.fromName)}</strong>${c.message ? `: ${escapeHtml(c.message)}` : ''}</span>
                        <span class="muted" style="font-size:0.72rem">${formatTimeHM(c.createdAt)}</span>
                      </div>
                    `
                  )
                  .join('')
          }
        </div>
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">Atividades de hoje (${blocks.length})</h3>
      ${
        blocks.length === 0
          ? `<p class="muted" style="font-size:0.84rem;margin:0">Nenhuma atividade pública compartilhada hoje.</p>`
          : `<div class="peer-blocks-list">
               ${blocks
                 .map(
                   (b) => `
                     <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--border)">
                       <span>${b.status === 'done' ? '✓' : '○'} <strong>${escapeHtml(b.title)}</strong></span>
                       <div style="display:flex;align-items:center;gap:6px">
                         ${renderCategoryPill(b.category)}
                         <span class="muted">${b.adherence === 'on_time' ? 'No prazo' : b.status === 'done' ? 'Concluído' : 'Pendente'}</span>
                       </div>
                     </div>
                   `
                 )
                 .join('')}
             </div>`
      }
    </div>
  `;
}

function renderGroupDetail(state, groupId, meEntry, todayKey) {
  const group = state.groups.find((g) => g.id === groupId);
  if (!group) {
    return `
      <button class="btn btn-ghost btn-sm" data-action="close-social-detail" style="margin-bottom:12px">← Voltar para Social</button>
      <div class="empty-state"><p>Grupo não encontrado.</p></div>
    `;
  }

  const members = (group.memberUids || [])
    .map((mUid) => {
      if (mUid === state.profile?.uid) {
        return {
          ...meEntry,
          weeklyPoints: state.profile?.weeklyPoints ?? meEntry.todayPoints,
          weeklyMinutes: state.profile?.weeklyMinutes ?? meEntry.todayMinutes
        };
      }
      const fp = state.friendProfiles[mUid];
      return fp ? { ...fp, isMe: false } : { uid: mUid, displayName: 'Membro', todayPoints: 0, todayMinutes: 0, weeklyPoints: 0, weeklyMinutes: 0 };
    })
    .map((p) => {
      const useWeekly = groupRankRange === '7d';
      const pts = useWeekly
        ? p.weeklyPoints || 0
        : p.todayDate === todayKey || p.isMe
          ? p.todayPoints || 0
          : 0;
      const mins = useWeekly
        ? p.weeklyMinutes || 0
        : p.todayDate === todayKey || p.isMe
          ? p.todayMinutes || 0
          : 0;
      return {
        ...p,
        displayPoints: pts,
        displayMinutes: mins,
        resolvedWeeklyMinutes: p.weeklyMinutes || 0
      };
    })
    .sort((a, b) => b.displayPoints - a.displayPoints || b.displayMinutes - a.displayMinutes);

  const tasks = state.activeGroupTasks || [];
  const cheers = state.activeGroupCheers || [];
  const templates = state.activeGroupTemplates || [];
  const myUid = state.profile?.uid || '';

  // Collective goal progress (sum of all members' 7-day minutes)
  const collectiveGoal = group.collectiveGoal;
  const totalGroupWeeklyMins = members.reduce((s, m) => s + (m.resolvedWeeklyMinutes || 0), 0);
  const goalTargetMins = collectiveGoal?.targetMinutes || 0;
  const goalPct = goalTargetMins > 0 ? Math.min(100, Math.round((totalGroupWeeklyMins / goalTargetMins) * 100)) : 0;

  const collectiveGoalHtml = collectiveGoal?.title
    ? `<div class="card" style="margin-bottom:14px">
         <div class="stat-row" style="margin-bottom:6px">
           <div>
             <span class="muted" style="font-size:0.74rem;text-transform:uppercase;font-weight:600">Meta Coletiva (7 dias)</span>
             <h4 class="card-title" style="margin:2px 0 0">${escapeHtml(collectiveGoal.title)}</h4>
           </div>
           <div style="text-align:right">
             <strong>${formatDurationCompact(totalGroupWeeklyMins * 60)}</strong>
             <span class="muted" style="font-size:0.8rem"> / ${formatDurationCompact(goalTargetMins * 60)} (${goalPct}%)</span>
             <div><button class="link-btn" data-action="open-group-goal" data-id="${escapeHtml(group.id)}">Editar</button></div>
           </div>
         </div>
         <div class="progress-track">
           <div class="progress-fill" style="width:${goalPct}%;background:var(--success)"></div>
         </div>
       </div>`
    : '';

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:14px">
      <button class="btn btn-ghost btn-sm" data-action="close-social-detail">← Voltar para Social</button>
      <div style="display:flex;align-items:center;gap:6px">
        <span class="friend-code-box" style="font-size:0.8rem;padding:4px 8px">${escapeHtml(group.inviteCode || '')}</span>
        <button class="btn btn-ghost btn-sm" data-action="copy-group-code" data-code="${escapeHtml(group.inviteCode || '')}">Copiar convite</button>
        <button class="btn btn-danger-ghost btn-sm" data-action="leave-group" data-id="${escapeHtml(group.id)}">Sair do grupo</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <div>
          <h3 class="card-title" style="margin:0;font-size:1.15rem">${escapeHtml(group.name)}</h3>
          <span class="muted" style="font-size:0.82rem">${members.length} membro(s) · Ranking ao vivo</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${!collectiveGoal?.title ? `<button class="btn btn-ghost btn-sm" data-action="open-group-goal" data-id="${escapeHtml(group.id)}">+ Meta coletiva</button>` : ''}
          <button class="btn btn-primary btn-sm" data-action="open-add-group-task" data-id="${escapeHtml(group.id)}">+ Tarefa em grupo</button>
        </div>
      </div>
    </div>

    ${collectiveGoalHtml}

    <div class="grid-cards" style="margin-bottom:14px">
      <div class="card">
        <div class="stat-row" style="margin-bottom:10px">
          <h3 class="card-title" style="margin:0">Comparativo do Grupo</h3>
          <div style="display:flex;gap:4px">
            <button class="btn btn-sm ${groupRankRange === 'today' ? 'btn-primary' : 'btn-ghost'}" data-action="set-group-range" data-range="today">Hoje</button>
            <button class="btn btn-sm ${groupRankRange === '7d' ? 'btn-primary' : 'btn-ghost'}" data-action="set-group-range" data-range="7d">7 dias</button>
          </div>
        </div>
        ${renderGroupComparisonChart(members)}
      </div>

      <div class="card">
        <h3 class="card-title">Mural de Incentivos</h3>
        <div class="cheer-bar" style="margin-bottom:10px">
          <button class="cheer-btn" data-action="cheer-group" data-id="${escapeHtml(group.id)}" data-emoji="👏">👏</button>
          <button class="cheer-btn" data-action="cheer-group" data-id="${escapeHtml(group.id)}" data-emoji="🔥">🔥</button>
          <button class="cheer-btn" data-action="cheer-group" data-id="${escapeHtml(group.id)}" data-emoji="⚡">⚡</button>
          <button class="cheer-btn" data-action="cheer-group" data-id="${escapeHtml(group.id)}" data-emoji="💪">💪</button>
        </div>
        <form id="form-group-cheer" data-id="${escapeHtml(group.id)}" style="display:flex;gap:6px">
          <input class="input" name="cheerMsg" placeholder="Mandar mensagem para o grupo..." style="padding:7px 10px;font-size:0.84rem" />
          <button class="btn btn-primary btn-sm" type="submit">Enviar</button>
        </form>
        <div class="cheer-feed">
          ${
            cheers.length === 0
              ? `<p class="muted" style="font-size:0.8rem;margin:4px 0 0">Nenhuma reação no mural ainda.</p>`
              : cheers
                  .map(
                    (c) => `
                      <div class="cheer-item">
                        <span>${escapeHtml(c.emoji)} <strong>${escapeHtml(c.fromName)}</strong>${c.message ? `: ${escapeHtml(c.message)}` : ''}</span>
                        <span class="muted" style="font-size:0.72rem">${formatTimeHM(c.createdAt)}</span>
                      </div>
                    `
                  )
                  .join('')
          }
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="stat-row" style="margin-bottom:10px">
        <h3 class="card-title" style="margin:0">Tarefas & Desafios em Grupo (${tasks.length})</h3>
        <button class="btn btn-ghost btn-sm" data-action="open-add-group-task" data-id="${escapeHtml(group.id)}">+ Nova tarefa</button>
      </div>
      ${
        tasks.length === 0
          ? `<p class="muted" style="font-size:0.84rem;margin:0">Nenhuma tarefa compartilhada ainda. Crie um desafio para o grupo!</p>`
          : `<div class="block-list">
               ${tasks
                 .map((t) => {
                   const doneUids = t.completedBy || [];
                   const iDone = doneUids.includes(myUid);
                   const pct = members.length > 0 ? Math.round((doneUids.length / members.length) * 100) : 0;
                   const activeList = Object.values(t.activeSessions || {}).filter((s) => s && s.startTime);
                   const iAmActive = activeList.some((s) => s.uid === myUid);

                   const livePillsHtml = activeList.length
                     ? `<div class="live-members-row">
                          ${activeList
                            .map((s) => {
                              const elapsed = Math.max(0, Math.floor((Date.now() - s.startTime) / 1000));
                              return `
                                <span class="live-member-pill">
                                  <span class="pulse-dot" style="width:7px;height:7px;box-shadow:none"></span>
                                  <span>${escapeHtml(s.displayName || 'Membro')}</span>
                                  <strong data-live-since="${s.startTime}">${formatTimerClock(elapsed)}</strong>
                                </span>
                              `;
                            })
                            .join('')}
                        </div>`
                     : '';

                   return `
                     <div class="block-card ${iDone ? 'is-done' : ''} ${activeList.length ? 'is-active' : ''}" style="--cat-color:${getCategoryMeta(t.category).color}">
                       <div class="block-main">
                         <div class="block-left" data-action="toggle-group-task" data-group-id="${escapeHtml(group.id)}" data-task-id="${escapeHtml(t.id)}">
                           <button class="check-circle ${iDone ? 'checked' : ''}" type="button">${iDone ? '✓' : ''}</button>
                           <div class="block-info">
                             <div class="block-title">${escapeHtml(t.title)}</div>
                             <div class="block-meta">
                               ${renderCategoryPill(t.category)}
                               ${
                                 t.assignedToUid
                                   ? `<span class="cat-pill" style="background:${t.assignedToUid === myUid ? 'var(--primary-soft)' : 'var(--surface-subtle)'};color:${t.assignedToUid === myUid ? 'var(--primary)' : 'var(--text)'}">Para: ${escapeHtml(t.assignedToName || 'Membro')}</span>`
                                   : ''
                               }
                               <span>${t.plannedMinutes || 30}m</span>
                               <span>· <strong>${doneUids.length}/${members.length}</strong> concluíram (${pct}%)</span>
                               <span>· por ${escapeHtml(t.createdByName || 'Membro')}</span>
                             </div>
                             ${livePillsHtml}
                             ${t.notes ? `<p class="muted" style="font-size:0.78rem;margin:4px 0 0">${escapeHtml(t.notes)}</p>` : ''}
                           </div>
                         </div>
                         <div class="block-actions">
                           ${
                             iAmActive
                               ? `<button class="btn btn-success btn-sm" data-action="finish-active">Finalizar</button>`
                               : `<button class="btn btn-primary btn-sm" data-action="start-group-task" data-group-id="${escapeHtml(group.id)}" data-task-id="${escapeHtml(t.id)}" title="Iniciar agora e mostrar ao grupo">▶ Iniciar</button>`
                           }
                           <button class="btn btn-ghost btn-sm" data-action="add-group-task-day" data-group-id="${escapeHtml(group.id)}" data-task-id="${escapeHtml(t.id)}" title="Adicionar ao meu dia">+ Dia</button>
                           ${
                             t.createdBy === myUid
                               ? `<button class="link-btn" data-action="delete-group-task" data-group-id="${escapeHtml(group.id)}" data-task-id="${escapeHtml(t.id)}" title="Excluir tarefa">✕</button>`
                               : ''
                           }
                         </div>
                       </div>
                     </div>
                   `;
                 })
                 .join('')}
             </div>`
      }
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="stat-row" style="margin-bottom:10px">
        <h3 class="card-title" style="margin:0">Biblioteca do Grupo (Rotinas & Treinos)</h3>
        <button class="btn btn-ghost btn-sm" data-action="open-share-template" data-id="${escapeHtml(group.id)}">+ Compartilhar meu modelo</button>
      </div>
      ${
        templates.length === 0
          ? `<p class="muted" style="font-size:0.84rem;margin:0">Nenhuma rotina ou ficha de treino compartilhada ainda.</p>`
          : `<div class="grid-cards">
               ${templates
                 .map((tpl) => {
                   const isWorkout = tpl.kind === 'workout';
                   const countLabel = isWorkout
                     ? `${(tpl.exercises || []).length} exercício(s)`
                     : `${(tpl.blocks || []).length} bloco(s)`;
                   return `
                     <div class="card" style="background:var(--bg);padding:12px 14px">
                       <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                         <div>
                           <div style="font-weight:600;font-size:0.92rem">${escapeHtml(tpl.name)}</div>
                           <div class="block-meta">
                             <span class="cat-pill" style="background:var(--surface-subtle);color:var(--text)">${isWorkout ? '🏋 Ficha de Treino' : '↻ Rotina'}</span>
                             <span>${countLabel}</span>
                             <span>· por ${escapeHtml(tpl.sharedByName || 'Membro')}</span>
                           </div>
                         </div>
                         ${
                           tpl.sharedByUid === myUid
                             ? `<button class="link-btn" data-action="delete-group-template" data-group-id="${escapeHtml(group.id)}" data-tpl-id="${escapeHtml(tpl.id)}">✕</button>`
                             : ''
                         }
                       </div>
                       <div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">
                         <button class="btn btn-primary btn-sm" data-action="apply-group-template" data-tpl-id="${escapeHtml(tpl.id)}">+ Aplicar hoje</button>
                         <button class="btn btn-ghost btn-sm" data-action="import-group-template" data-tpl-id="${escapeHtml(tpl.id)}">Salvar nos meus</button>
                       </div>
                     </div>
                   `;
                 })
                 .join('')}
             </div>`
      }
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="stat-row" style="margin-bottom:10px">
        <h3 class="card-title" style="margin:0">Categorias do Grupo</h3>
        <button class="btn btn-ghost btn-sm" data-action="open-add-group-cat" data-id="${escapeHtml(group.id)}">+ Nova categoria</button>
      </div>
      ${
        (state.groupCategoriesMap?.[group.id] || []).length === 0
          ? `<p class="muted" style="font-size:0.82rem;margin:0">Nenhuma categoria exclusiva deste grupo ainda. Categorias do grupo contam pontos para todos os membros.</p>`
          : `<div class="chip-row" style="margin-top:0">
               ${(state.groupCategoriesMap?.[group.id] || [])
                 .map(
                   (gc) => `
                     <span class="cat-pill" style="color:${gc.color};background:${gc.bg};gap:6px">
                       ${escapeHtml(gc.label)} (${gc.weight}x)
                       ${
                         gc.createdBy === myUid
                           ? `<button class="link-btn" data-action="delete-group-cat" data-group-id="${escapeHtml(group.id)}" data-cat-id="${escapeHtml(gc.id)}" style="text-decoration:none">✕</button>`
                           : ''
                       }
                     </span>
                   `
                 )
                 .join('')}
             </div>`
      }
    </div>

    <div class="card">
      <h3 class="card-title">Membros & Atividades</h3>
      ${members
        .map(
          (m, idx) => `
            <div class="leaderboard-row">
              <div class="leaderboard-main">
                <div class="leaderboard-left" ${!m.isMe ? `data-action="open-friend-detail" data-uid="${escapeHtml(m.uid)}" style="cursor:pointer;flex:1"` : 'style="flex:1"'}>
                  <span class="rank-badge ${idx === 0 ? 'top-1' : ''}">${idx + 1}</span>
                  ${m.photoURL ? `<img class="avatar" src="${escapeHtml(m.photoURL)}" alt="" style="width:28px;height:28px" />` : ''}
                  <div>
                    <div style="font-weight:600;font-size:0.9rem">${escapeHtml(m.displayName || 'Membro')}</div>
                    <div class="block-meta" style="margin-top:2px">
                      <span>${formatDurationCompact((m.displayMinutes || 0) * 60)} reais</span>
                      <span>· ${m.streak || 0}d streak</span>
                      ${m.activeTitle ? `<span style="color:var(--primary)">· ▶ ${escapeHtml(m.activeTitle)}</span>` : ''}
                    </div>
                  </div>
                </div>
                <span class="points-pill">★ ${m.displayPoints} pts</span>
              </div>
            </div>
          `
        )
        .join('')}
    </div>
  `;
}

function renderAIToolCard() {
  return `
    <div class="grid-cards">
      <div class="card">
        <h3 class="card-title">✦ Assistente de Estruturação (Gemini Direto)</h3>
        <p class="muted" style="font-size:0.84rem;margin:0 0 14px">
          Descreva como será seu dia ou o projeto das férias para gerar ou reorganizar blocos, rotinas flexíveis e submetas com prévia antes de salvar.
        </p>
        <button class="btn btn-ai btn-sm" data-action="open-ai-direct">Abrir Gemini Direto</button>
      </div>
      <div class="card">
        <h3 class="card-title">Ponte com IA Externa (Prompt + JSON)</h3>
        <p class="muted" style="font-size:0.84rem;margin:0 0 14px">
          Copie um prompt já preenchido com seu contexto real do Dayflow para usar no ChatGPT, Claude ou Gemini Web e importe o JSON de volta com 1 clique.
        </p>
        <button class="btn btn-ghost btn-sm" data-action="open-ai-bridge">Abrir Prompt + JSON</button>
      </div>
    </div>
  `;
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

  openModal(
    '✦ Assistente de Rotina com IA',
    `
      <div class="segmented-tabs">
        <button type="button" class="segmented-tab ${initialTab === 'direct' ? 'active' : ''}" data-ai-tab="direct">Gemini Direto</button>
        <button type="button" class="segmented-tab ${initialTab === 'bridge' ? 'active' : ''}" data-ai-tab="bridge">Prompt + JSON (Externa)</button>
      </div>

      <div class="form-group">
        <label>Objetivo</label>
        <select class="select" id="ai-mode">
          <option value="reorganize_day">Montar / reorganizar blocos do dia (${escapeHtml(formatDateLabel(store.state.selectedDate))})</option>
          <option value="create_routine">Criar rotina flexível reutilizável</option>
          <option value="break_goal">Quebrar meta de férias em sprints e submetas</option>
          <option value="free">Pedido livre (blocos, rotinas e/ou metas)</option>
        </select>
      </div>

      <div class="form-group">
        <label>O que você precisa organizar?</label>
        <textarea class="textarea" id="ai-request-input" rows="3" placeholder="Ex: Acordei às 10h, quero treinar 1h, fazer 40m de inglês e avançar na minha meta principal..."></textarea>
      </div>

      <div id="ai-panel-direct" class="${initialTab === 'direct' ? '' : 'hidden'}">
        <p class="muted" style="font-size:0.78rem;margin:0 0 10px">
          Conectado via <strong>${escapeHtml(providerLabel)}</strong> · modelo <code>${escapeHtml(getGeminiModel())}</code> ·
          <button type="button" class="link-btn" id="btn-ai-open-settings">Configurar</button>
        </p>
        <button type="button" class="btn btn-ai btn-full" id="btn-run-gemini">✦ Gerar plano com Gemini</button>
      </div>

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

/* Settings, View Mode, UID, Theme & Backup Modal */
export function openSettingsModal(user, onSignOut) {
  const currentTheme = getSavedTheme();
  const currentViewMode = store.state.preferences?.viewMode || 'pages';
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
        <label>Apelido no Social (opcional)</label>
        <div style="display:flex;gap:6px">
          <input class="input" id="input-social-nickname" value="${escapeHtml(store.state.profile?.customDisplayName || '')}" placeholder="${escapeHtml(user?.displayName || 'Seu apelido curto')}" />
          <button type="button" class="btn btn-ghost btn-sm" id="btn-save-nickname">Salvar</button>
        </div>
      </div>

      <div class="form-group">
        <label>Modo de navegação (sincronizado entre PC e celular)</label>
        <div class="segmented-tabs">
          <button type="button" class="segmented-tab ${currentViewMode === 'pages' ? 'active' : ''}" data-viewmode-opt="pages">Páginas por tópico</button>
          <button type="button" class="segmented-tab ${currentViewMode === 'scroll' ? 'active' : ''}" data-viewmode-opt="scroll">Rolagem contínua</button>
        </div>
      </div>

      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;font-size:0.84rem;color:var(--text);cursor:pointer">
          <input type="checkbox" id="chk-auto-recurring" ${store.state.preferences?.autoApplyRecurring ? 'checked' : ''} />
          <span>Adicionar blocos recorrentes automaticamente ao abrir o dia</span>
        </label>
      </div>

      <div class="form-group">
        <button type="button" class="btn btn-ghost btn-sm" id="btn-open-tutorial-settings">✨ Refazer tutorial guiado</button>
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
        <label>IA — Gemini API Key opcional (deixe vazio para Firebase AI Logic automático)</label>
        <input class="input" type="password" name="geminiKey" value="${escapeHtml(currentKey)}" placeholder="Opcional: deixe vazio para Firebase AI Logic" style="margin-bottom:8px" />
        <label>Modelo Gemini</label>
        <select class="select" name="geminiModel" style="margin-bottom:8px">
          <option value="gemini-2.5-flash" ${currentModel === 'gemini-2.5-flash' ? 'selected' : ''}>gemini-2.5-flash (Recomendado / Rápido)</option>
          <option value="gemini-2.5-flash-lite" ${currentModel === 'gemini-2.5-flash-lite' ? 'selected' : ''}>gemini-2.5-flash-lite (Econômico)</option>
          <option value="gemini-2.5-pro" ${currentModel === 'gemini-2.5-pro' ? 'selected' : ''}>gemini-2.5-pro (Mais avançado)</option>
        </select>
        <button type="submit" class="btn btn-primary btn-sm">Salvar config de IA</button>
      </form>

      <div style="border-top:1px solid var(--border);padding-top:12px;margin-bottom:12px">
        <label style="display:block;font-size:0.8rem;font-weight:500;color:var(--text-muted);margin-bottom:8px">Alarmes & Notificações</label>
        <label style="display:flex;align-items:center;gap:8px;font-size:0.84rem;cursor:pointer;margin-bottom:8px">
          <input type="checkbox" id="chk-alarm-sound" ${isSoundEnabled() ? 'checked' : ''} />
          <span>Tocar alarme sonoro ao finalizar tempo, pausa ou hora marcada</span>
        </label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <button type="button" class="btn btn-ghost btn-sm" id="btn-req-notif">
            ${
              getNotificationPermission() === 'granted'
                ? '✓ Notificações ativadas'
                : getNotificationPermission() === 'denied'
                  ? 'Notificações bloqueadas no navegador'
                  : '🔔 Ativar notificações'
            }
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-test-chime">🔊 Testar alarme</button>
        </div>
      </div>

      <div style="border-top:1px solid var(--border);padding-top:12px;margin-bottom:12px">
        <div class="stat-row" style="margin-bottom:8px">
          <label style="font-size:0.8rem;font-weight:500;color:var(--text-muted);margin:0">Categorias Personalizadas (0x pts no ranking)</label>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-open-custom-cat">+ Categoria</button>
        </div>
        ${
          (store.state.customCategories || []).length === 0
            ? `<p class="muted" style="font-size:0.78rem;margin:0">Nenhuma categoria pessoal criada.</p>`
            : `<div class="chip-row" style="margin-top:0">
                 ${(store.state.customCategories || [])
                   .map(
                     (c) => `
                       <span class="cat-pill" style="color:${c.color};background:${c.bg};gap:6px">
                         ${escapeHtml(c.label)}
                         <button type="button" class="link-btn" data-delete-custom-cat="${escapeHtml(c.id)}" style="text-decoration:none">✕</button>
                       </span>
                     `
                   )
                   .join('')}
               </div>`
        }
      </div>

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

  document.getElementById('btn-save-nickname')?.addEventListener('click', async () => {
    const val = document.getElementById('input-social-nickname')?.value || '';
    await store.setCustomDisplayName(val);
    showToast('Apelido atualizado!');
  });

  document.getElementById('chk-auto-recurring')?.addEventListener('change', async (e) => {
    await store.setAutoApplyRecurring(e.target.checked);
    showToast(e.target.checked ? 'Recorrentes automáticos ativados!' : 'Recorrentes automáticos desativados.');
  });

  document.getElementById('btn-open-tutorial-settings')?.addEventListener('click', () => {
    closeModal();
    document.dispatchEvent(new CustomEvent('dayflow:start-tutorial'));
  });

  document.querySelectorAll('[data-viewmode-opt]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const vm = btn.dataset.viewmodeOpt;
      await store.setViewMode(vm);
      document.querySelectorAll('[data-viewmode-opt]').forEach((b) => b.classList.toggle('active', b === btn));
      showToast(vm === 'scroll' ? 'Modo: Rolagem contínua' : 'Modo: Páginas por tópico');
    });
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

  document.getElementById('chk-alarm-sound')?.addEventListener('change', (e) => {
    setSoundEnabled(e.target.checked);
    showToast(e.target.checked ? 'Som dos alarmes ativado.' : 'Som dos alarmes silenciado.');
  });

  document.getElementById('btn-req-notif')?.addEventListener('click', async () => {
    const res = await requestNotificationPermission();
    showToast(res === 'granted' ? 'Notificações ativadas!' : 'Permissão não concedida.');
    openSettingsModal(user, onSignOut);
  });

  document.getElementById('btn-test-chime')?.addEventListener('click', () => {
    playChime('done');
    showToast('Alarme de teste tocado!');
  });

  document.getElementById('btn-open-custom-cat')?.addEventListener('click', () => {
    openCategoryModal();
  });

  document.querySelectorAll('[data-delete-custom-cat]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await store.deleteCustomCategory(btn.dataset.deleteCustomCat);
      showToast('Categoria removida.');
      openSettingsModal(user, onSignOut);
    });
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
      showToast(
        `Backup importado (${counts.blocks} blocos, ${counts.workouts} treinos, ${counts.notes} notas, ${counts.goals} metas).`
      );
    } catch (err) {
      showToast(err?.message || 'Erro ao importar backup.', { isError: true });
    }
  });
}

export function setExpandedBlockId(id) {
  expandedBlockId = expandedBlockId === id ? null : id;
}

export function setExpandedPeerUid(uid) {
  expandedPeerUid = expandedPeerUid === uid ? null : uid;
}

export function setActiveSocialDetail(detail) {
  activeSocialDetail = detail || null;
}

export function setGroupRankRange(range) {
  groupRankRange = range === '7d' ? '7d' : 'today';
}

export function setActiveNoteEditorId(id) {
  activeNoteEditorId = id || null;
}

export function getActiveNoteEditorId() {
  return activeNoteEditorId;
}

export function setInlineEditBlockId(id) {
  inlineEditBlockId = id;
}

export function setInsightsRange(range, specificDate = null) {
  insightsRange = range;
  if (specificDate) {
    insightsSpecificDate = specificDate;
  }
}

export function getInsightsContext() {
  const todayKey = getLocalDateKey();
  const dateKey =
    insightsRange === 'today'
      ? todayKey
      : insightsRange === 'yesterday'
        ? shiftDateKey(todayKey, -1)
        : insightsRange === 'date'
          ? insightsSpecificDate
          : todayKey;
  return { range: insightsRange, dateKey };
}

export function shiftAgendaMonth(delta) {
  agendaMonthOffset += delta;
}

export function setAgendaSelectedDate(dateKey) {
  agendaSelectedDate = dateKey;
}

export function openFocusMode() {
  if (!store.state.activeSession) return;
  focusModeOpen = true;
  renderFocusOverlay(store.state);
}

export function closeFocusMode() {
  focusModeOpen = false;
  const overlay = document.getElementById('focus-overlay');
  if (overlay) {
    overlay.classList.add('hidden');
    overlay.innerHTML = '';
  }
}

export function renderFocusOverlay(state) {
  const overlay = document.getElementById('focus-overlay');
  if (!overlay) return;
  const session = state.activeSession;
  if (!session) {
    closeFocusMode();
    return;
  }

  const elapsed = Math.max(0, Math.floor((Date.now() - session.startTime) / 1000));
  const plannedMin = Number(session.plannedMinutes) || 0;
  const pct = plannedMin > 0 ? Math.min(100, Math.round((elapsed / (plannedMin * 60)) * 100)) : 0;
  const block = state.dayBlocks.find((b) => b.id === session.blockId);
  const linkedWorkout = block?.workoutId ? state.workouts.find((w) => w.id === block.workoutId) : null;

  let extraHtml = '';
  if (linkedWorkout) {
    const progress = block.exerciseProgress || {};
    extraHtml = `
      <div class="workout-checklist" style="text-align:left;margin:16px 0">
        <div class="workout-checklist-header"><span>Ficha: ${escapeHtml(linkedWorkout.name)}</span></div>
        ${(linkedWorkout.exercises || [])
          .map((ex) => {
            const checked = Boolean(progress[ex.id]);
            return `
              <label class="workout-ex-item ${checked ? 'done' : ''}" style="cursor:pointer">
                <span style="display:flex;align-items:center;gap:8px">
                  <input type="checkbox" ${checked ? 'checked' : ''} data-action="toggle-block-ex" data-block-id="${escapeHtml(block.id)}" data-ex-id="${escapeHtml(ex.id)}" />
                  <strong>${escapeHtml(ex.name)}</strong>
                </span>
                <span class="muted" style="font-size:0.78rem">${escapeHtml(ex.prescription)}${ex.loadNote ? ` · ${escapeHtml(ex.loadNote)}` : ''}</span>
              </label>
            `;
          })
          .join('')}
      </div>
    `;
  } else if (block?.notes) {
    extraHtml = `<p class="muted" style="font-size:0.9rem;margin:12px 0">${escapeHtml(block.notes)}</p>`;
  }

  overlay.innerHTML = `
    <div class="focus-card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        ${renderCategoryPill(session.category)}
        <button type="button" class="btn btn-ghost btn-sm" id="btn-close-focus">Sair do foco ✕</button>
      </div>
      <h2 style="margin:6px 0 0;font-size:1.35rem">${escapeHtml(session.title)}</h2>
      <div id="focus-clock" class="focus-clock">${formatTimerClock(elapsed)}</div>
      ${
        plannedMin > 0
          ? `<div class="progress-track" style="margin-bottom:8px">
               <div id="focus-progress-fill" class="progress-fill" style="width:${pct}%"></div>
             </div>
             <div class="muted" style="font-size:0.8rem;margin-bottom:16px">Previsto: ${plannedMin} min</div>`
          : ''
      }
      ${extraHtml}
      <div style="display:flex;gap:10px;justify-content:center;margin-top:20px;flex-wrap:wrap">
        <button type="button" class="btn btn-ghost btn-lg" id="btn-focus-pause">Pausar</button>
        <button type="button" class="btn btn-success btn-lg" id="btn-focus-finish">✓ Finalizar</button>
      </div>
    </div>
  `;
  overlay.classList.remove('hidden');
}

export function createSubtaskFromInput(title) {
  return { id: generateId('sub'), title: title.trim(), done: false };
}
