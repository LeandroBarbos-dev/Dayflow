import { store } from './store.js';
import {
  CATEGORIES,
  getCategoryMeta,
  formatDateLabel,
  formatDurationCompact,
  formatTimerClock,
  formatTimeHM,
  getLocalDateKey,
  escapeHtml,
  generateId
} from './utils.js';

let currentView = 'today';
let expandedBlockId = null;
let insightsRange = '7d'; // 'today' | '7d' | 'all'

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

function renderTodayView(state) {
  const blocks = state.dayBlocks;
  const todayLogs = state.timeLogs.filter((l) => l.date === state.selectedDate);
  const totalTodaySeconds = todayLogs.reduce((s, l) => s + (l.durationSeconds || 0), 0);
  const doneCount = blocks.filter((b) => b.status === 'done').length;

  const blocksHtml =
    blocks.length === 0
      ? `<div class="empty-state">
           <p>Nenhum bloco planejado para ${escapeHtml(formatDateLabel(state.selectedDate))}.</p>
           <button class="btn btn-primary btn-sm" data-action="open-add-block">+ Adicionar bloco</button>
         </div>`
      : `<div class="block-list">
           ${blocks
             .map((b, idx) => {
               const isActive = state.activeSession?.blockId === b.id;
               const isDone = b.status === 'done';
               const isExpanded = expandedBlockId === b.id;
               const loggedSec = getBlockLoggedSecondsToday(state, b.id);
               const linkedGoal = b.goalId ? state.goals.find((g) => g.id === b.goalId) : null;

               return `
                 <div class="block-card ${isActive ? 'is-active' : ''} ${isDone ? 'is-done' : ''}" data-block-id="${escapeHtml(b.id)}">
                   <div class="block-main">
                     <div class="block-left" data-action="toggle-expand" data-id="${escapeHtml(b.id)}">
                       <button class="check-circle ${isDone ? 'checked' : ''}" data-action="toggle-done" data-id="${escapeHtml(b.id)}" aria-label="Concluir">
                         ${isDone ? '✓' : ''}
                       </button>
                       <div class="block-info">
                         <div class="block-title">${escapeHtml(b.title)}</div>
                         <div class="block-meta">
                           ${renderCategoryPill(b.category)}
                           ${b.plannedMinutes ? `<span>Prev: ${b.plannedMinutes}m</span>` : ''}
                           ${loggedSec > 0 ? `<span>Real: <strong>${formatDurationCompact(loggedSec)}</strong></span>` : ''}
                         </div>
                       </div>
                     </div>
                     <div class="block-actions">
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
                            <div class="block-details-actions">
                              <div style="display:flex;gap:6px">
                                <button class="icon-btn" data-action="move-up" data-id="${escapeHtml(b.id)}" ${idx === 0 ? 'disabled' : ''} title="Mover para cima">↑</button>
                                <button class="icon-btn" data-action="move-down" data-id="${escapeHtml(b.id)}" ${idx === blocks.length - 1 ? 'disabled' : ''} title="Mover para baixo">↓</button>
                              </div>
                              <div style="display:flex;gap:6px">
                                <button class="btn btn-ghost btn-sm" data-action="edit-block" data-id="${escapeHtml(b.id)}">Editar</button>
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

  // Category breakdown for today
  const byCat = {};
  for (const log of todayLogs) {
    byCat[log.category] = (byCat[log.category] || 0) + (log.durationSeconds || 0);
  }
  const catRows = Object.entries(byCat)
    .sort((a, b) => b[1] - a[1])
    .map(([catId, secs]) => {
      const cat = getCategoryMeta(catId);
      const pct = totalTodaySeconds > 0 ? Math.round((secs / totalTodaySeconds) * 100) : 0;
      return `
        <div style="margin-bottom:8px">
          <div class="stat-row">
            <span>${escapeHtml(cat.label)}</span>
            <strong>${formatDurationCompact(secs)}</strong>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pct}%;background:${cat.color}"></div>
          </div>
        </div>
      `;
    })
    .join('');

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
      : `<p class="muted" style="font-size:0.82rem;margin:6px 0 0">Crie modelos na aba Rotinas para preencher o dia com 1 toque.</p>`;

  return `
    <div class="section-header">
      <h2>Fluxo do Dia</h2>
      <span class="muted" style="font-size:0.85rem">${doneCount}/${blocks.length} concluídos</span>
    </div>
    <div class="grid-today">
      <div>${blocksHtml}</div>
      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="card">
          <div class="stat-row" style="margin-bottom:10px">
            <h3 class="card-title" style="margin:0">Tempo registrado</h3>
            <strong>${formatDurationCompact(totalTodaySeconds)}</strong>
          </div>
          ${catRows || '<p class="muted" style="font-size:0.83rem;margin:0">Inicie um bloco para registrar tempo real.</p>'}
        </div>
        <div class="card">
          <h3 class="card-title">Aplicar rotina flexível</h3>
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
           <button class="btn btn-primary btn-sm" data-action="open-add-routine">+ Criar primeira rotina</button>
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
      <button class="btn btn-primary btn-sm" data-action="open-add-routine">+ Nova rotina</button>
    </div>
    ${cards}
  `;
}

function renderGoalsView(state) {
  const cards =
    state.goals.length === 0
      ? `<div class="empty-state">
           <p>Nenhuma meta ou sprint de férias cadastrado ainda.</p>
           <button class="btn btn-primary btn-sm" data-action="open-add-goal">+ Criar primeira meta</button>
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
      <button class="btn btn-primary btn-sm" data-action="open-add-goal">+ Nova meta</button>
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

    <div class="grid-today">
      <div class="card">
        <div class="stat-row" style="margin-bottom:12px">
          <h3 class="card-title" style="margin:0">Tempo acumulado por categoria</h3>
          <strong>${formatDurationCompact(totalSecs)}</strong>
        </div>
        ${catSummary || '<p class="muted" style="font-size:0.86rem">Sem dados no período.</p>'}
      </div>

      <div class="card">
        <h3 class="card-title">Registros recentes</h3>
        ${logsList}
      </div>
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
  document.getElementById('modal-backdrop').classList.add('hidden');
  document.getElementById('modal-body').innerHTML = '';
}

function categoryOptions(selected) {
  return CATEGORIES.map(
    (c) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
  ).join('');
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
                <textarea class="textarea" name="subtasksText" rows="3" placeholder="Configurar Firebase&#10;Criar tela inicial&#10;Publicar na Vercel"></textarea>
              </div>`
           : ''
       }
       <button class="btn btn-primary btn-full" type="submit">${existing ? 'Salvar meta' : 'Criar meta'}</button>
     </form>`
  );
}

export function openManualLogModal() {
  const today = store.state.selectedDate || getLocalDateKey();
  openModal(
    'Registro Manual de Tempo',
    `<form id="form-manual-log">
       <div class="form-group">
         <label>Atividade</label>
         <input class="input" name="title" required placeholder="O que você realizou?" />
       </div>
       <div class="input-row">
         <div class="form-group">
           <label>Categoria</label>
           <select class="select" name="category">${categoryOptions('projetos')}</select>
         </div>
         <div class="form-group">
           <label>Data</label>
           <input class="input" type="date" name="date" value="${escapeHtml(today)}" required />
         </div>
       </div>
       <div class="input-row">
         <div class="form-group">
           <label>Início</label>
           <input class="input" type="time" name="startHM" value="09:00" required />
         </div>
         <div class="form-group">
           <label>Fim</label>
           <input class="input" type="time" name="endHM" value="10:00" required />
         </div>
       </div>
       <button class="btn btn-primary btn-full" type="submit">Salvar registro</button>
     </form>`
  );
}

export function setExpandedBlockId(id) {
  expandedBlockId = expandedBlockId === id ? null : id;
}

export function setInsightsRange(range) {
  insightsRange = range;
}

export function createSubtaskFromInput(title) {
  return { id: generateId('sub'), title: title.trim(), done: false };
}
