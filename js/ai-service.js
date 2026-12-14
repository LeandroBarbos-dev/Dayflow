import { CATEGORIES } from './utils.js';
import { getFirebaseAIModel } from './firebase-service.js';

const KEY_STORAGE = 'dayflow_gemini_api_key';
const MODEL_STORAGE = 'dayflow_gemini_model';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export function getGeminiApiKey() {
  return localStorage.getItem(KEY_STORAGE) || '';
}

export function setGeminiApiKey(key) {
  const trimmed = String(key || '').trim();
  if (trimmed) {
    localStorage.setItem(KEY_STORAGE, trimmed);
  } else {
    localStorage.removeItem(KEY_STORAGE);
  }
}

export function getGeminiModel() {
  return localStorage.getItem(MODEL_STORAGE) || DEFAULT_GEMINI_MODEL;
}

export function setGeminiModel(model) {
  const trimmed = String(model || '').trim() || DEFAULT_GEMINI_MODEL;
  localStorage.setItem(MODEL_STORAGE, trimmed);
}

function buildContextSnapshot(state) {
  const nowTime = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const categoriesList = CATEGORIES.map((c) => `${c.id} (${c.label})`).join(', ');

  const currentBlocks = state.dayBlocks.length
    ? state.dayBlocks
        .map((b) => `- [${b.status}] ${b.title} (${b.category}, ${b.plannedMinutes || 0}m)`)
        .join('\n')
    : 'Nenhum bloco cadastrado para este dia ainda.';

  const activeGoals = state.goals.length
    ? state.goals
        .map((g) => {
          const pendingSubs = (g.subtasks || []).filter((s) => !s.done).map((s) => s.title);
          return `- ${g.title} [${g.category}${g.sprint ? ` | ${g.sprint}` : ''}] — pendentes: ${
            pendingSubs.length ? pendingSubs.join('; ') : 'sem submetas pendentes'
          }`;
        })
        .join('\n')
    : 'Nenhuma meta cadastrada.';

  const routinesSummary = state.routines.length
    ? state.routines.map((r) => `- ${r.name} (${(r.blocks || []).length} blocos)`).join('\n')
    : 'Nenhuma rotina salva.';

  return {
    nowTime,
    categoriesList,
    currentBlocks,
    activeGoals,
    routinesSummary
  };
}

export function buildExternalPrompt(state, userRequest = '', mode = 'reorganize_day') {
  const ctx = buildContextSnapshot(state);

  const modeInstructions = {
    reorganize_day:
      'Foque em montar ou reorganizar os blocos flexíveis do dia em `dayBlocks` (sem prender a horários rígidos, em ordem lógica de energia e prioridade). Defina `replaceTodayPending: true` se estiver reorganizando os blocos pendentes de hoje.',
    create_routine:
      'Foque em criar um ou mais modelos reutilizáveis em `routines` (com blocos bem dosados em minutos). Deixe `dayBlocks` vazio a menos que o usuário peça para aplicar hoje também.',
    break_goal:
      'Foque em criar ou quebrar objetivos em `goals` com `sprint` e `subtasks` claras e acionáveis (e, se útil, sugerir 1-2 blocos iniciais em `dayBlocks`).',
    free:
      'Atenda livremente o pedido do usuário preenchendo apenas os campos relevantes (`dayBlocks`, `routines` e/ou `goals`).'
  };

  const goalLine = userRequest.trim()
    ? userRequest.trim()
    : 'Organize meu dia de forma realista e equilibrada considerando minhas metas atuais.';

  return `Você é o assistente de planejamento do app Dayflow (rotinas flexíveis, blocos de tempo e metas de férias).

=== CONTEXTO ATUAL ===
Data selecionada: ${state.selectedDate} (agora são ${ctx.nowTime})
Categorias válidas (use EXATAMENTE um destes IDs): ${ctx.categoriesList}

Blocos atuais do dia:
${ctx.currentBlocks}

Metas & Sprints ativos:
${ctx.activeGoals}

Rotinas já existentes:
${ctx.routinesSummary}

=== PEDIDO DO USUÁRIO ===
${goalLine}

=== INSTRUÇÃO ===
${modeInstructions[mode] || modeInstructions.free}

Responda APENAS com um JSON válido (sem texto extra fora do JSON), seguindo exatamente esta estrutura:
{
  "summary": "Resumo curto em português explicando a organização sugerida",
  "replaceTodayPending": false,
  "dayBlocks": [
    { "title": "Nome do bloco", "category": "projetos", "plannedMinutes": 45, "notes": "Opcional" }
  ],
  "routines": [
    {
      "name": "Nome da rotina",
      "description": "Quando usar",
      "blocks": [
        { "title": "Nome do bloco", "category": "treino", "plannedMinutes": 60 }
      ]
    }
  ],
  "goals": [
    {
      "title": "Nome da meta",
      "category": "projetos",
      "sprint": "Sprint 1 - Férias",
      "targetDate": "YYYY-MM-DD",
      "subtasks": ["Submeta 1", "Submeta 2"]
    }
  ]
}
Deixe arrays vazios ([]) para seções que não precisarem ser alteradas.`;
}

export function parseAIPlanResponse(rawText) {
  const text = String(rawText || '').trim();
  if (!text) {
    throw new Error('Cole o JSON retornado pela IA antes de continuar.');
  }

  let jsonString = text;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    jsonString = fenced[1].trim();
  } else {
    const firstBrace = text.indexOf('{');
    const lastBrace = text.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      jsonString = text.slice(firstBrace, lastBrace + 1);
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new Error('Não foi possível interpretar o JSON. Verifique se copiou a resposta completa.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('O JSON precisa ser um objeto com dayBlocks, routines ou goals.');
  }

  const plan = {
    summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
    replaceTodayPending: Boolean(parsed.replaceTodayPending),
    dayBlocks: Array.isArray(parsed.dayBlocks) ? parsed.dayBlocks : [],
    routines: Array.isArray(parsed.routines) ? parsed.routines : [],
    goals: Array.isArray(parsed.goals) ? parsed.goals : []
  };

  if (plan.dayBlocks.length === 0 && plan.routines.length === 0 && plan.goals.length === 0) {
    throw new Error('O JSON não contém nenhum bloco, rotina ou meta para importar.');
  }

  return plan;
}

export async function generatePlanWithGemini(state, userRequest, mode = 'reorganize_day') {
  const customApiKey = getGeminiApiKey();
  const modelName = getGeminiModel();
  const prompt = buildExternalPrompt(state, userRequest, mode);

  // Modo padrão (zero burocracia): Firebase AI Logic nativo do projeto
  if (!customApiKey) {
    try {
      const model = getFirebaseAIModel(modelName, {
        responseMimeType: 'application/json',
        temperature: 0.4
      });
      const result = await model.generateContent(prompt);
      const rawText = result?.response?.text?.() || '';
      return parseAIPlanResponse(rawText);
    } catch (err) {
      const msg = String(err?.message || '');
      if (
        msg.includes('PERMISSION_DENIED') ||
        msg.includes('403') ||
        msg.includes('not been used') ||
        msg.includes('API has not been')
      ) {
        throw new Error(
          'Ative o Firebase AI Logic (Gemini Developer API) no console do projeto dayflow-leandro-2026 > AI Logic para usar sem chave.'
        );
      }
      throw new Error(msg || 'Falha ao consultar o Firebase AI Logic.');
    }
  }

  // Modo opcional (BYOK): chave personalizada do Google AI Studio
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:generateContent?key=${encodeURIComponent(customApiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.4
      }
    })
  });

  if (!res.ok) {
    let errMsg = `Erro ${res.status} ao consultar o Gemini.`;
    try {
      const errBody = await res.json();
      if (errBody?.error?.message) {
        errMsg = errBody.error.message;
      }
    } catch {
      // ignore json parse error
    }
    throw new Error(errMsg);
  }

  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return parseAIPlanResponse(rawText);
}

/**
 * Generates an optional, on-demand short 1-line footnote (max ~10 words)
 * to quickly differentiate a block or goal with notes from similar items.
 * Never called automatically — strictly user-triggered.
 */
export async function generateShortFootnote({ title, notes, siblings = [] }) {
  const cleanNotes = String(notes || '').trim();
  if (!cleanNotes) {
    throw new Error('Adicione uma nota curta antes de gerar a nota de rodapé.');
  }

  const siblingContext = siblings.length
    ? `\nOutros itens parecidos na lista (para ajudar a diferenciar): ${siblings.slice(0, 6).join(', ')}.`
    : '';

  const prompt = `Gere uma nota de rodapé curtíssima (máximo 10 palavras, sem aspas, sem ponto final, em português) que resuma o ponto-chave diferenciador deste item para identificação rápida:
Título: ${title}
Nota: ${cleanNotes}${siblingContext}

Responda APENAS com o resumo curto.`;

  const customApiKey = getGeminiApiKey();
  const modelName = getGeminiModel();

  if (!customApiKey) {
    const model = getFirebaseAIModel(modelName, { temperature: 0.2, maxOutputTokens: 48 });
    const result = await model.generateContent(prompt);
    return String(result?.response?.text?.() || '').trim().replace(/^["']|["']$/g, '').slice(0, 90);
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:generateContent?key=${encodeURIComponent(customApiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 48 }
    })
  });

  if (!res.ok) {
    throw new Error(`Erro ${res.status} ao gerar nota de rodapé.`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return String(text).trim().replace(/^["']|["']$/g, '').slice(0, 90);
}
