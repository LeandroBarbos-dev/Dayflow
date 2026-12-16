import { store } from './store.js';

const TOUR_SEEN_KEY = 'dayflow_tour_seen';

const STEPS = [
  {
    view: 'today',
    title: '1/4 · Crie seu primeiro bloco',
    body: 'Digite uma atividade no campo "+ Adicionar bloco rápido" acima (ou clique em Preencher exemplo).',
    autoFillLabel: '✨ Preencher exemplo',
    autoFill: async () => {
      await store.createTutorialSampleBlock();
    }
  },
  {
    view: 'today',
    title: '2/4 · Execute no seu ritmo',
    body: 'Toque no bloco para expandir detalhes, use ▶ Iniciar para cronometrar, ⏱ para registrar tempo depois ou ○ para check rápido.'
  },
  {
    view: 'goals',
    title: '3/4 · Metas & Submetas',
    body: 'Clique em "+ Nova meta" para cadastrar um objetivo ou crie um exemplo para testar o progresso.',
    autoFillLabel: '✨ Criar meta exemplo',
    autoFill: async () => {
      await store.createTutorialSampleGoal();
    }
  },
  {
    view: 'tools',
    title: '4/4 · Explore as Ferramentas',
    body: 'Treinos, Editor Visual de Notas, Agenda, Resumo (com Card), Social e IA ficam aqui. Feche este balão para testar tudo com calma — você poderá apagar os exemplos depois!',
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

  document.getElementById('tour-autofill')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    await step.autoFill();
    e.currentTarget.textContent = '✓ Exemplo criado';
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
