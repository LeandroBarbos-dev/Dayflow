import { store } from './store.js';
import {
  CATEGORIES,
  CATEGORY_COLOR_PALETTE,
  WEEKDAYS,
  timestampToInputHM,
  getLocalDateKey,
  escapeHtml
} from './utils.js';

const DURATION_PRESETS = [15, 30, 45, 60, 90];
const WORKOUT_TYPES = ['Superiores', 'Inferiores', 'Full Body', 'Calistenia', 'Mobilidade'];

export function openModal(title, bodyHtml) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

export function closeModal() {
  document.getElementById('modal-backdrop').classList.add('hidden');
  document.getElementById('modal-body').innerHTML = '';
}

function getAllCategoriesForForms() {
  return [...CATEGORIES, ...(store.getExtraCategories ? store.getExtraCategories() : [])];
}

function categoryOptions(selected) {
  return getAllCategoriesForForms()
    .map(
      (c) => `<option value="${escapeHtml(c.id)}" ${c.id === selected ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
    )
    .join('');
}

function renderCategoryChips(selected = 'projetos', fieldName = 'category') {
  return `
    <div class="chip-grid" data-chip-group="${escapeHtml(fieldName)}">
      ${getAllCategoriesForForms()
        .map(
          (c) => `
            <label class="choice-chip ${c.id === selected ? 'selected' : ''}" style="--chip-color:${c.color};--chip-bg:${c.bg}">
              <input type="radio" name="${escapeHtml(fieldName)}" value="${escapeHtml(c.id)}" ${c.id === selected ? 'checked' : ''} />
              <span class="choice-dot" style="background:${c.color}"></span>
              <span>${escapeHtml(c.label)}${c.scope === 'group' ? ' ★' : ''}</span>
            </label>
          `
        )
        .join('')}
    </div>
  `;
}

function renderDurationPresets(value = 30, fieldName = 'plannedMinutes') {
  const numVal = Number(value) || 0;
  return `
    <div class="duration-control">
      <div class="preset-chips">
        ${DURATION_PRESETS.map(
          (m) => `
            <button type="button" class="quick-chip ${numVal === m ? 'active' : ''}" data-duration-preset="${m}" data-target-field="${escapeHtml(fieldName)}">
              ${m >= 60 ? `${m / 60}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`}
            </button>
          `
        ).join('')}
      </div>
      <div class="duration-custom">
        <input class="input" type="number" name="${escapeHtml(fieldName)}" min="0" step="5" value="${numVal}" />
        <span class="muted" style="font-size:0.78rem">min</span>
      </div>
    </div>
  `;
}

function renderStatusChips(selected = 'pending') {
  const items = [
    { id: 'pending', label: '○ Pendente' },
    { id: 'done', label: '✓ Concluído' },
    { id: 'postponed', label: '↷ Postergado' },
    { id: 'cancelled', label: '✕ Cancelado' }
  ];
  return `
    <div class="chip-grid" data-chip-group="status">
      ${items
        .map(
          (s) => `
            <label class="choice-chip ${s.id === selected ? 'selected' : ''}">
              <input type="radio" name="status" value="${s.id}" ${s.id === selected ? 'checked' : ''} />
              <span>${s.label}</span>
            </label>
          `
        )
        .join('')}
    </div>
  `;
}

function renderRecurrenceFields(recurrence = null) {
  const type = recurrence?.type || 'none';
  const days = new Set(Array.isArray(recurrence?.days) ? recurrence.days.map(Number) : []);

  return `
    <div class="form-section">
      <div class="form-section-title">Recorrência</div>
      <div class="chip-grid" data-chip-group="recurrenceType">
        <label class="choice-chip ${type === 'none' ? 'selected' : ''}">
          <input type="radio" name="recurrenceType" value="none" ${type === 'none' ? 'checked' : ''} />
          <span>Único</span>
        </label>
        <label class="choice-chip ${type === 'daily' ? 'selected' : ''}">
          <input type="radio" name="recurrenceType" value="daily" ${type === 'daily' ? 'checked' : ''} />
          <span>↻ Todos os dias</span>
        </label>
        <label class="choice-chip ${type === 'weekdays' ? 'selected' : ''}">
          <input type="radio" name="recurrenceType" value="weekdays" ${type === 'weekdays' ? 'checked' : ''} />
          <span>↻ Dias da semana</span>
        </label>
      </div>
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

function bindInteractiveFormControls() {
  const body = document.getElementById('modal-body');
  if (!body) return;

  // Choice chips radio visual state + recurrence weekday toggle
  body.querySelectorAll('.choice-chip input[type="radio"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      const group = radio.closest('[data-chip-group]');
      group?.querySelectorAll('.choice-chip').forEach((chip) => {
        chip.classList.toggle('selected', chip.querySelector('input')?.checked);
      });
      if (radio.name === 'recurrenceType') {
        document.getElementById('weekday-picker-wrap')?.classList.toggle('hidden', radio.value !== 'weekdays');
      }
    });
  });

  // Duration preset chips
  body.querySelectorAll('[data-duration-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const minutes = btn.dataset.durationPreset;
      const field = btn.dataset.targetField;
      const input = body.querySelector(`input[name="${field}"]`);
      if (input) input.value = minutes;
      btn
        .closest('.preset-chips')
        ?.querySelectorAll('[data-duration-preset]')
        .forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
}

export function openBlockModal(existing = null) {
  const goalOptions = [
    `<option value="">Nenhuma</option>`,
    ...store.state.goals.map(
      (g) => `<option value="${escapeHtml(g.id)}" ${existing?.goalId === g.id ? 'selected' : ''}>${escapeHtml(g.title)}</option>`
    )
  ].join('');

  const workoutOptions = [
    `<option value="">Nenhuma ficha vinculada</option>`,
    ...store.state.workouts.map(
      (w) => `<option value="${escapeHtml(w.id)}" ${existing?.workoutId === w.id ? 'selected' : ''}>${escapeHtml(w.name)} (${(w.exercises || []).length} ex.)</option>`
    )
  ].join('');

  const linkedRec = existing?.recurringId
    ? store.state.recurringBlocks.find((r) => r.id === existing.recurringId)
    : null;

  openModal(
    existing ? 'Editar Bloco do Dia' : 'Novo Bloco do Dia',
    `<form id="form-block" class="modern-form" data-edit-id="${escapeHtml(existing?.id || '')}">
       <div class="form-section">
         <div class="form-section-title">Atividade</div>
         <div class="form-group" style="margin-bottom:10px">
           <input class="input input-lg" name="title" required placeholder="Ex: Treino Superiores, Inglês, Sprint Dayflow..." value="${escapeHtml(existing?.title || '')}" />
         </div>
         ${renderCategoryChips(existing?.category || 'projetos')}
       </div>

       <div class="form-section">
         <div class="form-section-title">Duração & Horário (opcional)</div>
         ${renderDurationPresets(existing?.plannedMinutes ?? 30, 'plannedMinutes')}
         <div class="form-group" style="margin:10px 0 0">
           <label>Horário alvo (opcional — para medir pontualidade e bônus)</label>
           <input class="input" type="time" name="scheduledTime" value="${escapeHtml(existing?.scheduledTime || '')}" style="max-width:160px" />
         </div>
       </div>

       ${
         existing
           ? `<div class="form-section">
                <div class="form-section-title">Estado do bloco</div>
                ${renderStatusChips(existing.status || 'pending')}
              </div>`
           : renderRecurrenceFields(linkedRec?.recurrence)
       }

       <div class="form-section">
         <div class="form-section-title">Vínculos & Nota rápida (opcional)</div>
         <div class="input-row">
           <div class="form-group">
             <label>Ficha de treino</label>
             <select class="select" name="workoutId">${workoutOptions}</select>
           </div>
           <div class="form-group">
             <label>Meta / Sprint</label>
             <select class="select" name="goalId">${goalOptions}</select>
           </div>
         </div>
         <div class="form-group" style="margin-bottom:0">
           <label>Nota rápida</label>
           <textarea class="textarea" name="notes" rows="2" placeholder="Ex: Foco em execução lenta, ou referência do sprint...">${escapeHtml(existing?.notes || '')}</textarea>
         </div>
       </div>

       <button class="btn btn-primary btn-lg btn-full" type="submit">${existing ? 'Salvar alterações' : 'Adicionar ao dia'}</button>
     </form>`
  );

  bindInteractiveFormControls();
}


export function openPostTaskFlowModal({ finishedTitle, nextBlock }) {
  openModal(
    'Atividade Finalizada!',
    `
      <div class="modern-form">
        <div class="form-section" style="text-align:center">
          <div style="font-size:1.4rem;margin-bottom:4px">✓</div>
          <div style="font-weight:600;font-size:0.98rem">${escapeHtml(finishedTitle || 'Atividade')}</div>
          <p class="muted" style="font-size:0.82rem;margin:6px 0 0">
            ${nextBlock ? `Próxima na fila: <strong>${escapeHtml(nextBlock.title)}</strong>` : 'Todas as atividades pendentes de hoje foram concluídas.'}
          </p>
        </div>

        ${
          nextBlock
            ? `<button type="button" class="btn btn-primary btn-lg btn-full" data-flow-action="start-next" data-next-id="${escapeHtml(nextBlock.id)}">
                 ▶ Iniciar próxima agora
               </button>`
            : ''
        }

        <div class="form-section">
          <div class="form-section-title">Fazer uma pausa com alarme?</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="10" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 10 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="15" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 15 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="20" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 20 min</button>
          </div>
        </div>

        <button type="button" class="btn btn-ghost btn-full" data-flow-action="dismiss">
          Só finalizar (sem iniciar próxima)
        </button>
      </div>
    `
  );
}

export function openRoutineModal(existing = null) {
  const initialBlocks = existing?.blocks?.length
    ? existing.blocks
    : [{ title: '', category: 'projetos', plannedMinutes: 30 }];

  const renderRow = (b) => `
    <div class="routine-block-row">
      <input class="input" name="rTitle" placeholder="Atividade" value="${escapeHtml(b.title)}" required />
      <select class="select" name="rCat">${categoryOptions(b.category)}</select>
      <input class="input" type="number" name="rMin" min="5" step="5" value="${b.plannedMinutes || 30}" />
      <button type="button" class="icon-btn" data-action="remove-routine-row" aria-label="Remover">✕</button>
    </div>
  `;

  openModal(
    existing ? 'Editar Rotina Flexível' : 'Nova Rotina Flexível',
    `<form id="form-routine" class="modern-form" data-edit-id="${escapeHtml(existing?.id || '')}">
       <div class="form-section">
         <div class="form-section-title">Identificação</div>
         <div class="form-group">
           <label>Nome da rotina</label>
           <input class="input" name="name" required placeholder="Ex: Manhã Produtiva, Dia de Treino..." value="${escapeHtml(existing?.name || '')}" />
         </div>
         <div class="form-group" style="margin-bottom:0">
           <label>Quando usar (opcional)</label>
           <input class="input" name="description" placeholder="Para dias em que acordo cedo ou com mais foco..." value="${escapeHtml(existing?.description || '')}" />
         </div>
       </div>

       <div class="form-section">
         <div class="form-section-title">Blocos da rotina (Atividade · Categoria · Min)</div>
         <div id="routine-rows">
           ${initialBlocks.map(renderRow).join('')}
         </div>
         <button type="button" class="btn btn-ghost btn-sm" id="btn-add-routine-row" style="margin-top:6px">+ Adicionar bloco</button>
       </div>

       <button class="btn btn-primary btn-lg btn-full" type="submit">Salvar rotina</button>
     </form>`
  );

  document.getElementById('btn-add-routine-row')?.addEventListener('click', () => {
    const container = document.getElementById('routine-rows');
    container?.insertAdjacentHTML('beforeend', renderRow({ title: '', category: 'outros', plannedMinutes: 30 }));
  });
}

export function openGoalModal(existing = null) {
  openModal(
    existing ? 'Editar Meta / Sprint' : 'Nova Meta / Sprint',
    `<form id="form-goal" class="modern-form" data-edit-id="${escapeHtml(existing?.id || '')}">
       <div class="form-section">
         <div class="form-section-title">Objetivo principal</div>
         <div class="form-group" style="margin-bottom:10px">
           <input class="input input-lg" name="title" required placeholder="Ex: Lançar MVP do Dayflow, Ler 2 livros..." value="${escapeHtml(existing?.title || '')}" />
         </div>
         ${renderCategoryChips(existing?.category || 'projetos')}
       </div>

       <div class="form-section">
         <div class="form-section-title">Sprint & Prazo</div>
         <div class="input-row">
           <div class="form-group" style="margin-bottom:0">
             <label>Sprint (opcional)</label>
             <input class="input" name="sprint" placeholder="Ex: Sprint 1 - Férias" value="${escapeHtml(existing?.sprint || '')}" />
           </div>
           <div class="form-group" style="margin-bottom:0">
             <label>Prazo alvo (opcional)</label>
             <input class="input" type="date" name="targetDate" value="${escapeHtml(existing?.targetDate || '')}" />
           </div>
         </div>
       </div>

       ${renderRecurrenceFields(existing?.recurrence)}

       <div class="form-section">
         <div class="form-section-title">Notas & Submetas</div>
         <div class="form-group">
           <label>Nota / referência curta (opcional)</label>
           <textarea class="textarea" name="notes" rows="2" placeholder="Detalhes ou critério de conclusão...">${escapeHtml(existing?.notes || '')}</textarea>
         </div>
         ${
           !existing
             ? `<div class="form-group" style="margin-bottom:0">
                  <label>Objetivos menores iniciais (1 por linha, opcional)</label>
                  <textarea class="textarea" name="subtasksText" rows="3" placeholder="Definir escopo&#10;Executar parte 1&#10;Revisar resultado"></textarea>
                </div>`
             : ''
         }
       </div>

       <button class="btn btn-primary btn-lg btn-full" type="submit">${existing ? 'Salvar meta' : 'Criar meta'}</button>
     </form>`
  );

  bindInteractiveFormControls();
}


export function openPostTaskFlowModal({ finishedTitle, nextBlock }) {
  openModal(
    'Atividade Finalizada!',
    `
      <div class="modern-form">
        <div class="form-section" style="text-align:center">
          <div style="font-size:1.4rem;margin-bottom:4px">✓</div>
          <div style="font-weight:600;font-size:0.98rem">${escapeHtml(finishedTitle || 'Atividade')}</div>
          <p class="muted" style="font-size:0.82rem;margin:6px 0 0">
            ${nextBlock ? `Próxima na fila: <strong>${escapeHtml(nextBlock.title)}</strong>` : 'Todas as atividades pendentes de hoje foram concluídas.'}
          </p>
        </div>

        ${
          nextBlock
            ? `<button type="button" class="btn btn-primary btn-lg btn-full" data-flow-action="start-next" data-next-id="${escapeHtml(nextBlock.id)}">
                 ▶ Iniciar próxima agora
               </button>`
            : ''
        }

        <div class="form-section">
          <div class="form-section-title">Fazer uma pausa com alarme?</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="10" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 10 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="15" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 15 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="20" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 20 min</button>
          </div>
        </div>

        <button type="button" class="btn btn-ghost btn-full" data-flow-action="dismiss">
          Só finalizar (sem iniciar próxima)
        </button>
      </div>
    `
  );
}

export function openWorkoutModal(existing = null) {
  const initialExercises = existing?.exercises?.length
    ? existing.exercises
    : [{ id: '', name: '', prescription: '3x10', loadNote: '' }];

  const selectedType = existing?.type || 'Superiores';

  const renderExRow = (ex) => `
    <div class="workout-ex-row" data-ex-id="${escapeHtml(ex.id || '')}">
      <input class="input" name="exName" placeholder="Exercício (ex: Supino reto, Prancha)" value="${escapeHtml(ex.name)}" required />
      <input class="input" name="exPresc" placeholder="Séries / tempo (ex: 4x10, 45s)" value="${escapeHtml(ex.prescription)}" />
      <input class="input" name="exLoad" placeholder="Carga / obs (ex: 60kg)" value="${escapeHtml(ex.loadNote)}" />
      <button type="button" class="icon-btn" data-action="remove-ex-row" aria-label="Remover exercício">✕</button>
    </div>
  `;

  openModal(
    existing ? 'Editar Ficha de Treino' : 'Nova Ficha de Treino',
    `<form id="form-workout" class="modern-form" data-edit-id="${escapeHtml(existing?.id || '')}">
       <div class="form-section">
         <div class="form-section-title">Ficha de Treino</div>
         <div class="form-group" style="margin-bottom:10px">
           <input class="input input-lg" name="name" required placeholder="Ex: Treino A — Superiores, Mobilidade Manhã..." value="${escapeHtml(existing?.name || '')}" />
         </div>
         <div class="chip-grid" data-chip-group="type">
           ${WORKOUT_TYPES.map(
             (t) => `
               <label class="choice-chip ${t === selectedType ? 'selected' : ''}">
                 <input type="radio" name="type" value="${escapeHtml(t)}" ${t === selectedType ? 'checked' : ''} />
                 <span>${escapeHtml(t)}</span>
               </label>
             `
           ).join('')}
         </div>
       </div>

       <div class="form-section">
         <div class="form-section-title">Duração estimada</div>
         ${renderDurationPresets(existing?.estimatedMinutes ?? 45, 'estimatedMinutes')}
       </div>

       <div class="form-section">
         <div class="form-section-title">Sub-exercícios</div>
         <div id="workout-ex-rows">
           ${initialExercises.map(renderExRow).join('')}
         </div>
         <button type="button" class="btn btn-ghost btn-sm" id="btn-add-ex-row" style="margin-top:6px">+ Adicionar exercício</button>
       </div>

       <div class="form-section">
         <div class="form-section-title">Observações da ficha (opcional)</div>
         <textarea class="textarea" name="notes" rows="2" placeholder="Descanso 90s entre séries, aquecimento de 5min...">${escapeHtml(existing?.notes || '')}</textarea>
       </div>

       <button class="btn btn-primary btn-lg btn-full" type="submit">${existing ? 'Salvar ficha' : 'Criar ficha de treino'}</button>
     </form>`
  );

  bindInteractiveFormControls();
  document.getElementById('btn-add-ex-row')?.addEventListener('click', () => {
    const container = document.getElementById('workout-ex-rows');
    container?.insertAdjacentHTML('beforeend', renderExRow({ id: '', name: '', prescription: '3x10', loadNote: '' }));
  });
}

export function openNoteModal(existing = null) {
  openModal(
    existing ? 'Editar Nota' : 'Nova Nota',
    `<form id="form-note" class="modern-form" data-edit-id="${escapeHtml(existing?.id || '')}">
       <div class="form-section">
         <div class="form-section-title">Título & Categoria</div>
         <div class="form-group" style="margin-bottom:10px">
           <input class="input input-lg" name="title" required placeholder="Ex: Ideias de projetos, Livros de férias, Progressão treino..." value="${escapeHtml(existing?.title || '')}" />
         </div>
         ${renderCategoryChips(existing?.category || 'outros')}
       </div>

       <div class="form-section">
         <div class="form-section-title">Conteúdo</div>
         <textarea class="textarea" name="content" rows="6" required placeholder="Escreva sua anotação, referência ou lista rápida...">${escapeHtml(existing?.content || '')}</textarea>
       </div>

       <button class="btn btn-primary btn-lg btn-full" type="submit">${existing ? 'Salvar nota' : 'Criar nota'}</button>
     </form>`
  );

  bindInteractiveFormControls();
}


export function openPostTaskFlowModal({ finishedTitle, nextBlock }) {
  openModal(
    'Atividade Finalizada!',
    `
      <div class="modern-form">
        <div class="form-section" style="text-align:center">
          <div style="font-size:1.4rem;margin-bottom:4px">✓</div>
          <div style="font-weight:600;font-size:0.98rem">${escapeHtml(finishedTitle || 'Atividade')}</div>
          <p class="muted" style="font-size:0.82rem;margin:6px 0 0">
            ${nextBlock ? `Próxima na fila: <strong>${escapeHtml(nextBlock.title)}</strong>` : 'Todas as atividades pendentes de hoje foram concluídas.'}
          </p>
        </div>

        ${
          nextBlock
            ? `<button type="button" class="btn btn-primary btn-lg btn-full" data-flow-action="start-next" data-next-id="${escapeHtml(nextBlock.id)}">
                 ▶ Iniciar próxima agora
               </button>`
            : ''
        }

        <div class="form-section">
          <div class="form-section-title">Fazer uma pausa com alarme?</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="10" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 10 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="15" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 15 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="20" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 20 min</button>
          </div>
        </div>

        <button type="button" class="btn btn-ghost btn-full" data-flow-action="dismiss">
          Só finalizar (sem iniciar próxima)
        </button>
      </div>
    `
  );
}

export function openManualLogModal(existing = null) {
  const today = existing?.date || store.state.selectedDate || getLocalDateKey();
  const startHM = existing ? timestampToInputHM(existing.startTime) : '09:00';
  const endHM = existing ? timestampToInputHM(existing.endTime) : '10:00';

  openModal(
    existing ? 'Editar Registro de Tempo' : 'Registro Manual de Tempo',
    `<form id="form-manual-log" class="modern-form" data-edit-id="${escapeHtml(existing?.id || '')}">
       <div class="form-section">
         <div class="form-section-title">Atividade</div>
         <div class="form-group" style="margin-bottom:10px">
           <input class="input" name="title" required placeholder="O que você realizou?" value="${escapeHtml(existing?.title || '')}" />
         </div>
         ${renderCategoryChips(existing?.category || 'projetos')}
       </div>

       <div class="form-section">
         <div class="form-section-title">Data & Horário</div>
         <div class="form-group">
           <label>Data</label>
           <input class="input" type="date" name="date" value="${escapeHtml(today)}" required />
         </div>
         <div class="input-row">
           <div class="form-group" style="margin-bottom:0">
             <label>Início</label>
             <input class="input" type="time" name="startHM" value="${escapeHtml(startHM)}" required />
           </div>
           <div class="form-group" style="margin-bottom:0">
             <label>Fim</label>
             <input class="input" type="time" name="endHM" value="${escapeHtml(endHM)}" required />
           </div>
         </div>
       </div>

       <button class="btn btn-primary btn-lg btn-full" type="submit">${existing ? 'Salvar alterações' : 'Salvar registro'}</button>
     </form>`
  );

  bindInteractiveFormControls();
}


export function openPostTaskFlowModal({ finishedTitle, nextBlock }) {
  openModal(
    'Atividade Finalizada!',
    `
      <div class="modern-form">
        <div class="form-section" style="text-align:center">
          <div style="font-size:1.4rem;margin-bottom:4px">✓</div>
          <div style="font-weight:600;font-size:0.98rem">${escapeHtml(finishedTitle || 'Atividade')}</div>
          <p class="muted" style="font-size:0.82rem;margin:6px 0 0">
            ${nextBlock ? `Próxima na fila: <strong>${escapeHtml(nextBlock.title)}</strong>` : 'Todas as atividades pendentes de hoje foram concluídas.'}
          </p>
        </div>

        ${
          nextBlock
            ? `<button type="button" class="btn btn-primary btn-lg btn-full" data-flow-action="start-next" data-next-id="${escapeHtml(nextBlock.id)}">
                 ▶ Iniciar próxima agora
               </button>`
            : ''
        }

        <div class="form-section">
          <div class="form-section-title">Fazer uma pausa com alarme?</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="10" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 10 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="15" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 15 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="20" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 20 min</button>
          </div>
        </div>

        <button type="button" class="btn btn-ghost btn-full" data-flow-action="dismiss">
          Só finalizar (sem iniciar próxima)
        </button>
      </div>
    `
  );
}

export function openCompleteWithTimeModal(block) {
  const defaultMinutes = Number(block?.plannedMinutes) > 0 ? Number(block.plannedMinutes) : 30;
  const nowMs = Date.now();
  const endHM = timestampToInputHM(nowMs);
  const startHM = timestampToInputHM(nowMs - defaultMinutes * 60 * 1000);

  openModal(
    'Concluir / Registrar Tempo',
    `<form id="form-complete-time" class="modern-form" data-block-id="${escapeHtml(block.id)}" data-mode="duration">
       <div class="form-section">
         <div class="form-section-title">Atividade</div>
         <div style="font-weight:600;font-size:0.96rem">${escapeHtml(block.title)}</div>
       </div>

       <div class="segmented-tabs" style="margin-bottom:0">
         <button type="button" class="segmented-tab active" data-time-mode="duration">Por duração</button>
         <button type="button" class="segmented-tab" data-time-mode="range">Início e Fim</button>
       </div>

       <div id="time-mode-duration" class="form-section">
         <div class="form-section-title">Quanto tempo durou?</div>
         ${renderDurationPresets(defaultMinutes, 'durationMinutes')}
         <div class="form-group" style="margin:10px 0 0">
           <label>Horário que terminou (opcional — padrão: agora)</label>
           <input class="input" type="time" name="durationEndHM" value="${escapeHtml(endHM)}" />
         </div>
       </div>

       <div id="time-mode-range" class="form-section hidden">
         <div class="form-section-title">Horário real</div>
         <div class="input-row">
           <div class="form-group" style="margin-bottom:0">
             <label>Começou às</label>
             <input class="input" type="time" name="startHM" value="${escapeHtml(startHM)}" />
           </div>
           <div class="form-group" style="margin-bottom:0">
             <label>Terminou às</label>
             <input class="input" type="time" name="endHM" value="${escapeHtml(endHM)}" />
           </div>
         </div>
       </div>

       <label style="display:flex;align-items:center;gap:8px;font-size:0.86rem;cursor:pointer;padding:2px 4px">
         <input type="checkbox" name="markDone" checked />
         <span>Marcar bloco como <strong>Concluído (✓)</strong></span>
       </label>

       <button class="btn btn-primary btn-lg btn-full" type="submit">Salvar tempo</button>
     </form>`
  );

  bindInteractiveFormControls();

  const form = document.getElementById('form-complete-time');
  form?.querySelectorAll('[data-time-mode]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const mode = tab.dataset.timeMode;
      form.dataset.mode = mode;
      form.querySelectorAll('[data-time-mode]').forEach((b) => b.classList.toggle('active', b === tab));
      document.getElementById('time-mode-duration')?.classList.toggle('hidden', mode !== 'duration');
      document.getElementById('time-mode-range')?.classList.toggle('hidden', mode !== 'range');
    });
  });
}

export function openGroupModal() {
  openModal(
    'Criar Grupo',
    `<form id="form-create-group" class="modern-form">
       <div class="form-section">
         <div class="form-section-title">Nome do grupo</div>
         <input class="input input-lg" name="name" required placeholder="Ex: Foco Férias, Clube da Manhã, Treino..." />
         <p class="muted" style="font-size:0.78rem;margin:8px 0 0">
           Um código de convite curto será gerado automaticamente para seus amigos entrarem.
         </p>
       </div>
       <button class="btn btn-primary btn-lg btn-full" type="submit">Criar grupo</button>
     </form>`
  );
}

export function openGroupTaskModal(groupId, members = []) {
  const memberOptions = [
    `<option value="">Todos do grupo</option>`,
    ...members.map(
      (m) => `<option value="${escapeHtml(m.uid)}">${escapeHtml(m.displayName || 'Membro')}</option>`
    )
  ].join('');

  openModal(
    'Nova Tarefa / Desafio em Grupo',
    `<form id="form-group-task" class="modern-form" data-group-id="${escapeHtml(groupId)}">
       <div class="form-section">
         <div class="form-section-title">Atividade em grupo</div>
         <div class="form-group" style="margin-bottom:10px">
           <input class="input input-lg" name="title" required placeholder="Ex: 30min de leitura, Treino do dia, Revisão..." />
         </div>
         ${renderCategoryChips('projetos')}
       </div>

       <div class="form-section">
         <div class="form-section-title">Duração & Destinatário</div>
         ${renderDurationPresets(30, 'plannedMinutes')}
         <div class="form-group" style="margin:10px 0 0">
           <label>Dedicar a (opcional)</label>
           <select class="select" name="assignedToUid">${memberOptions}</select>
         </div>
       </div>

       <div class="form-section">
         <div class="form-section-title">Descrição curta (opcional)</div>
         <textarea class="textarea" name="notes" rows="2" placeholder="Regra ou detalhe do desafio para o grupo..."></textarea>
       </div>

       <button class="btn btn-primary btn-lg btn-full" type="submit">Publicar no grupo</button>
     </form>`
  );

  bindInteractiveFormControls();
}


export function openPostTaskFlowModal({ finishedTitle, nextBlock }) {
  openModal(
    'Atividade Finalizada!',
    `
      <div class="modern-form">
        <div class="form-section" style="text-align:center">
          <div style="font-size:1.4rem;margin-bottom:4px">✓</div>
          <div style="font-weight:600;font-size:0.98rem">${escapeHtml(finishedTitle || 'Atividade')}</div>
          <p class="muted" style="font-size:0.82rem;margin:6px 0 0">
            ${nextBlock ? `Próxima na fila: <strong>${escapeHtml(nextBlock.title)}</strong>` : 'Todas as atividades pendentes de hoje foram concluídas.'}
          </p>
        </div>

        ${
          nextBlock
            ? `<button type="button" class="btn btn-primary btn-lg btn-full" data-flow-action="start-next" data-next-id="${escapeHtml(nextBlock.id)}">
                 ▶ Iniciar próxima agora
               </button>`
            : ''
        }

        <div class="form-section">
          <div class="form-section-title">Fazer uma pausa com alarme?</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="10" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 10 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="15" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 15 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="20" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 20 min</button>
          </div>
        </div>

        <button type="button" class="btn btn-ghost btn-full" data-flow-action="dismiss">
          Só finalizar (sem iniciar próxima)
        </button>
      </div>
    `
  );
}

export function openGroupGoalModal(group) {
  const existing = group?.collectiveGoal || {};
  const targetHours = existing.targetMinutes ? Math.round((existing.targetMinutes / 60) * 10) / 10 : 10;

  openModal(
    'Meta Coletiva do Grupo (7 dias)',
    `<form id="form-group-goal" class="modern-form" data-group-id="${escapeHtml(group.id)}">
       <div class="form-section">
         <div class="form-section-title">Objetivo coletivo</div>
         <div class="form-group">
           <label>Título da meta</label>
           <input class="input input-lg" name="title" value="${escapeHtml(existing.title || '')}" placeholder="Ex: Somar 15h focadas na semana" />
         </div>
         <div class="form-group" style="margin-bottom:0">
           <label>Meta de horas totais do grupo (na semana)</label>
           <input class="input" type="number" name="targetHours" min="1" step="0.5" value="${targetHours}" style="max-width:140px" />
         </div>
         <p class="muted" style="font-size:0.78rem;margin:8px 0 0">
           Soma automaticamente os minutos reais dos últimos 7 dias de todos os membros. (Deixe o título vazio para remover.)
         </p>
       </div>
       <button class="btn btn-primary btn-lg btn-full" type="submit">Salvar meta coletiva</button>
     </form>`
  );
}

export function openShareTemplateModal(groupId) {
  const routines = store.state.routines || [];
  const workouts = store.state.workouts || [];

  const routineOpts = routines.map(
    (r) => `<option value="routine:${escapeHtml(r.id)}">↻ Rotina: ${escapeHtml(r.name)} (${(r.blocks || []).length} blocos)</option>`
  );
  const workoutOpts = workouts.map(
    (w) => `<option value="workout:${escapeHtml(w.id)}">🏋 Ficha: ${escapeHtml(w.name)} (${(w.exercises || []).length} ex.)</option>`
  );
  const allOpts = [...routineOpts, ...workoutOpts];

  openModal(
    'Compartilhar Rotina ou Treino no Grupo',
    `<form id="form-share-template" class="modern-form" data-group-id="${escapeHtml(groupId)}">
       <div class="form-section">
         <div class="form-section-title">Escolha um modelo seu</div>
         ${
           allOpts.length === 0
             ? `<p class="muted" style="font-size:0.85rem;margin:0">Você ainda não tem rotinas ou fichas de treino criadas para compartilhar.</p>`
             : `<select class="select" name="templateRef" required>${allOpts.join('')}</select>
                <p class="muted" style="font-size:0.78rem;margin:8px 0 0">
                  Os membros do grupo poderão salvar uma cópia nas próprias rotinas/treinos ou aplicar direto no dia.
                </p>`
         }
       </div>
       ${
         allOpts.length > 0
           ? `<button class="btn btn-primary btn-lg btn-full" type="submit">Compartilhar no grupo</button>`
           : ''
       }
     </form>`
  );
}

export function openCategoryModal({ groupId = '' } = {}) {
  const isGroup = Boolean(groupId);
  openModal(
    isGroup ? 'Nova Categoria do Grupo' : 'Nova Categoria Personalizada',
    `<form id="form-create-category" class="modern-form" data-group-id="${escapeHtml(groupId)}">
       <div class="form-section">
         <div class="form-section-title">Nome & Cor</div>
         <div class="form-group" style="margin-bottom:10px">
           <input class="input input-lg" name="label" required placeholder="${isGroup ? 'Ex: Leitura Conjunta, Simulado...' : 'Ex: Música, Finanças, Leitura...'}" />
         </div>
         <div class="chip-grid" data-chip-group="colorIdx">
           ${CATEGORY_COLOR_PALETTE.map(
             (p, idx) => `
               <label class="choice-chip ${idx === 0 ? 'selected' : ''}" style="--chip-color:${p.color};--chip-bg:${p.bg}">
                 <input type="radio" name="colorIdx" value="${idx}" ${idx === 0 ? 'checked' : ''} />
                 <span class="choice-dot" style="background:${p.color}"></span>
                 <span>Cor ${idx + 1}</span>
               </label>
             `
           ).join('')}
         </div>
       </div>

       ${
         isGroup
           ? `<div class="form-section">
                <div class="form-section-title">Peso na pontuação do grupo</div>
                <div class="chip-grid" data-chip-group="weight">
                  <label class="choice-chip">
                    <input type="radio" name="weight" value="0.5" />
                    <span>0.5x Leve</span>
                  </label>
                  <label class="choice-chip selected">
                    <input type="radio" name="weight" value="1.0" checked />
                    <span>1.0x Padrão</span>
                  </label>
                  <label class="choice-chip">
                    <input type="radio" name="weight" value="1.25" />
                    <span>1.25x Foco</span>
                  </label>
                </div>
                <p class="muted" style="font-size:0.78rem;margin:8px 0 0">
                  Categorias criadas dentro do grupo contam pontos normalmente para os membros.
                </p>
              </div>`
           : `<div class="alert alert-info" style="margin-bottom:0">
                Categorias pessoais servem para organizar sua rotina e <strong>não contabilizam pontos</strong> no ranking de amigos ou grupos.
              </div>`
       }

       <button class="btn btn-primary btn-lg btn-full" type="submit">Criar categoria</button>
     </form>`
  );

  bindInteractiveFormControls();
}

export function openPostTaskFlowModal({ finishedTitle, nextBlock }) {
  openModal(
    'Atividade Finalizada!',
    `
      <div class="modern-form">
        <div class="form-section" style="text-align:center">
          <div style="font-size:1.4rem;margin-bottom:4px">✓</div>
          <div style="font-weight:600;font-size:0.98rem">${escapeHtml(finishedTitle || 'Atividade')}</div>
          <p class="muted" style="font-size:0.82rem;margin:6px 0 0">
            ${nextBlock ? `Próxima na fila: <strong>${escapeHtml(nextBlock.title)}</strong>` : 'Todas as atividades pendentes de hoje foram concluídas.'}
          </p>
        </div>

        ${
          nextBlock
            ? `<button type="button" class="btn btn-primary btn-lg btn-full" data-flow-action="start-next" data-next-id="${escapeHtml(nextBlock.id)}">
                 ▶ Iniciar próxima agora
               </button>`
            : ''
        }

        <div class="form-section">
          <div class="form-section-title">Fazer uma pausa com alarme?</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="10" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 10 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="15" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 15 min</button>
            <button type="button" class="btn btn-ghost btn-sm" data-flow-action="break" data-min="20" data-next-id="${escapeHtml(nextBlock?.id || '')}">☕ 20 min</button>
          </div>
        </div>

        <button type="button" class="btn btn-ghost btn-full" data-flow-action="dismiss">
          Só finalizar (sem iniciar próxima)
        </button>
      </div>
    `
  );
}
