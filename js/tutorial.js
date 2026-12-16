import { openGoalModal, openRoutineModal } from './forms.js';

const TOUR_SEEN_KEY = 'dayflow_tour_seen';

const STEPS = [
  {
    view: 'today',
    title: '1/5 · Criar um bloco',
    body: 'Digite uma atividade no campo rápido acima e clique em "Add" (ou clique em Preencher exemplo para deixar pronto e só clicar em Add).',
    autoFillLabel: '✨ Preencher campos',
    autoFill: () => {
      const form = document.getElementById('quick-add-inline-form');
      if (!form) return;
      const input = form.querySelector('input[name="quickTitle"]');
      const select = form.querySelector('select[name="quickCategory"]');
      if (input) {
        input.value = 'Exemplo: Sessão de Foco';
        input.focus();
      }
      if (select) select.value = 'estudos';
      form.dataset.tutorial = 'true';
    }
  },
  {
    view: 'today',
    title: '2/5 · Executar no dia',
    body: 'Clique no bloco para expandir, aperte ▶ Iniciar para cronometrar, ⏱ para registrar tempo depois ou ○ para dar check.'
  },
  {
    view: 'goals',
    title: '3/5 · Criar uma meta',
    body: 'Clique em "+ Nova meta" para cadastrar um objetivo com submetas (ou preencha o formulário pronto e clique em Criar meta).',
    autoFillLabel: '✨ Preencher formulário',
    autoFill: () => {
      openGoalModal(null, {
        title: 'Exemplo: Meta da Semana',
        category: 'projetos',
        sprint: 'Sprint Tutorial',
        notes: 'Quebre metas maiores em submetas práticas.',
        subtasksText: 'Conhecer o fluxo do dia\nTestar o cronômetro ou registro manual',
        _isTutorial: true
      });
    }
  },
  {
    view: 'routines',
    title: '4/5 · Criar uma rotina',
    body: 'Monte modelos reutilizáveis (e vincule a dias da semana ou data específica). Clique em "+ Nova rotina" ou preencha o exemplo e salve.',
    autoFillLabel: '✨ Preencher formulário',
    autoFill: () => {
      openRoutineModal(null, {
        name: 'Exemplo: Manhã Focada',
        description: 'Rotina prática para começar o dia',
        schedule: { type: 'weekdays', days: [1, 3, 5], date: '' },
        blocks: [
          { title: 'Sessão de Estudos', category: 'estudos', plannedMinutes: 45 },
          { title: 'Treino / Saúde', category: 'saude', plannedMinutes: 45 }
        ],
        _isTutorial: true
      });
    }
  },
  {
    view: 'tools',
    title: '5/5 · Ferramentas',
    body: 'Treinos, Notas visuais, Agenda, Resumo (com Card), Social e IA ficam aqui. Feche para explorar à vontade — a barra no topo permite limpar os exemplos depois!',
    isFinal: true
  }
];

let currentStep = 0;

export function hasSeenTour() {
  return localStorage.getItem(TOUR_SEEN_KEY) === 'true';
}

export function markTourSeen() {
  localStorage.setItem(TOUR_SEEN_KEY, 'true');
}

export function startTutorial({ navigateView, onDone }) {
  currentStep = 0;
  renderStep({ navigateView, onDone });
}

export function closeTourBubble() {
  document.getElementById('tour-floating-bubble')?.remove();
}

function renderStep({ navigateView, onDone }) {
  closeTourBubble();
  const step = STEPS[currentStep];
  if (!step) return;

  if (navigateView && step.view) {
    navigateView(step.view);
  }

  const bubble = document.createElement('div');
  bubble.id = 'tour-floating-bubble';
  bubble.className = 'tour-floating-bubble';
  bubble.innerHTML = `
    <div class="tour-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
        <span class="tour-badge" style="margin:0">${step.title}</span>
        <button type="button" class="link-btn" id="tour-close">Fechar ✕</button>
      </div>
      <p style="margin:0 0 12px">${step.body}</p>
      <div class="tour-actions">
        ${
          step.autoFill
            ? `<button type="button" class="btn btn-ghost btn-sm" id="tour-autofill">${step.autoFillLabel}</button>`
            : ''
        }
        <div style="display:flex;gap:6px;margin-left:auto">
          ${currentStep > 0 ? `<button type="button" class="btn btn-ghost btn-sm" id="tour-prev">‹ Voltar</button>` : ''}
          ${
            step.isFinal
              ? `<button type="button" class="btn btn-primary btn-sm" id="tour-explore">Explorar livremente ✓</button>`
              : `<button type="button" class="btn btn-primary btn-sm" id="tour-next">Próximo ›</button>`
          }
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(bubble);

  document.getElementById('tour-close')?.addEventListener('click', () => {
    markTourSeen();
    closeTourBubble();
    if (onDone) onDone('closed');
  });

  document.getElementById('tour-autofill')?.addEventListener('click', () => {
    step.autoFill();
  });

  document.getElementById('tour-prev')?.addEventListener('click', () => {
    currentStep = Math.max(0, currentStep - 1);
    renderStep({ navigateView, onDone });
  });

  document.getElementById('tour-next')?.addEventListener('click', () => {
    currentStep = Math.min(STEPS.length - 1, currentStep + 1);
    renderStep({ navigateView, onDone });
  });

  document.getElementById('tour-explore')?.addEventListener('click', () => {
    markTourSeen();
    closeTourBubble();
    if (onDone) onDone('exploring');
  });
}
