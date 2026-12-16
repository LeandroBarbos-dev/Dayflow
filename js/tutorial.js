import { store } from './store.js';

const TOUR_SEEN_KEY = 'dayflow_tour_seen';

const STEPS = [
  {
    id: 'welcome',
    view: 'today',
    title: 'Bem-vindo ao Dayflow!',
    body: 'Quer fazer um tour rápido de 1 minuto? Podemos criar 2 itens de exemplo para você testar tudo agora — e no final você escolhe apagar tudo com 1 clique para não poluir seu histórico.',
    showSampleChoice: true
  },
  {
    id: 'today',
    view: 'today',
    title: '1. Execução do Dia (Hoje)',
    body: 'Adicione blocos rápidos no topo, use ○ para check simples, ⏱ para registrar tempo se esqueceu de dar play, ou ▶ Iniciar para rodar o cronômetro sincronizado (com Modo Foco e alarmes). Clique em um bloco para expandir estados (Concluído, Postergado, Cancelado) e notas.'
  },
  {
    id: 'goals_routines',
    view: 'goals',
    title: '2. Metas, Rotinas & Recorrência',
    body: 'Na aba Metas você quebra objetivos em submetas. Na aba Rotinas você salva modelos reutilizáveis e blocos recorrentes (por dia da semana ou a cada N dias).'
  },
  {
    id: 'tools',
    view: 'tools',
    title: '3. Aba Ferramentas',
    body: 'Aqui ficam os recursos avançados sem poluir seu dia: Fichas de Treino, Editor Visual de Notas, Agenda/Calendário, Resumo (com Card compartilhável), Social (Amigos e Grupos) e ✦ IA.'
  },
  {
    id: 'finish',
    view: 'today',
    title: 'Tudo pronto!',
    body: 'Você pode refazer este tutorial quando quiser em ⚙ Configurações. O que deseja fazer com os itens de exemplo criados durante o tour?',
    isFinal: true
  }
];

let currentStep = 0;
let createdSamples = false;

export function hasSeenTour() {
  return localStorage.getItem(TOUR_SEEN_KEY) === 'true';
}

export function markTourSeen() {
  localStorage.setItem(TOUR_SEEN_KEY, 'true');
}

export function startTutorial({ navigateView, onDone }) {
  currentStep = 0;
  createdSamples = false;
  renderStep({ navigateView, onDone });
}

function closeTourOverlay() {
  document.getElementById('tour-overlay')?.remove();
}

function renderStep({ navigateView, onDone }) {
  closeTourOverlay();
  const step = STEPS[currentStep];
  if (!step) return;

  if (navigateView && step.view) {
    navigateView(step.view);
  }

  const overlay = document.createElement('div');
  overlay.id = 'tour-overlay';
  overlay.className = 'tour-overlay';

  let actionsHtml = '';
  if (step.showSampleChoice) {
    actionsHtml = `
      <div class="tour-actions">
        <button type="button" class="btn btn-primary btn-sm" id="tour-with-samples">Criar exemplos e testar</button>
        <button type="button" class="btn btn-ghost btn-sm" id="tour-no-samples">Só mostrar o guia</button>
        <button type="button" class="link-btn" id="tour-skip">Pular</button>
      </div>
    `;
  } else if (step.isFinal) {
    actionsHtml = `
      <div class="tour-actions">
        ${
          createdSamples
            ? `<button type="button" class="btn btn-primary btn-sm" id="tour-clean-exit">🧹 Limpar itens do tutorial</button>
               <button type="button" class="btn btn-ghost btn-sm" id="tour-keep-exit">Manter itens</button>`
            : `<button type="button" class="btn btn-primary btn-sm" id="tour-keep-exit">Concluir tutorial</button>`
        }
      </div>
    `;
  } else {
    actionsHtml = `
      <div class="tour-actions">
        <span class="muted" style="font-size:0.78rem">Passo ${currentStep} de ${STEPS.length - 2}</span>
        <div style="display:flex;gap:6px;margin-left:auto">
          <button type="button" class="btn btn-ghost btn-sm" id="tour-prev">Anterior</button>
          <button type="button" class="btn btn-primary btn-sm" id="tour-next">Próximo ›</button>
        </div>
      </div>
    `;
  }

  overlay.innerHTML = `
    <div class="tour-card" role="dialog" aria-modal="true">
      <div class="tour-badge">Guia rápido Dayflow</div>
      <h3>${step.title}</h3>
      <p>${step.body}</p>
      ${actionsHtml}
    </div>
  `;

  document.body.appendChild(overlay);

  document.getElementById('tour-skip')?.addEventListener('click', () => {
    markTourSeen();
    closeTourOverlay();
    if (onDone) onDone('skipped');
  });

  document.getElementById('tour-with-samples')?.addEventListener('click', async () => {
    await store.createTutorialSampleItems();
    createdSamples = true;
    currentStep = 1;
    renderStep({ navigateView, onDone });
  });

  document.getElementById('tour-no-samples')?.addEventListener('click', () => {
    createdSamples = false;
    currentStep = 1;
    renderStep({ navigateView, onDone });
  });

  document.getElementById('tour-prev')?.addEventListener('click', () => {
    currentStep = Math.max(0, currentStep - 1);
    renderStep({ navigateView, onDone });
  });

  document.getElementById('tour-next')?.addEventListener('click', () => {
    currentStep = Math.min(STEPS.length - 1, currentStep + 1);
    renderStep({ navigateView, onDone });
  });

  document.getElementById('tour-clean-exit')?.addEventListener('click', async () => {
    await store.cleanupTutorialItems();
    markTourSeen();
    closeTourOverlay();
    if (onDone) onDone('cleaned');
  });

  document.getElementById('tour-keep-exit')?.addEventListener('click', () => {
    markTourSeen();
    closeTourOverlay();
    if (onDone) onDone('kept');
  });
}
