export const CATEGORIES = [
  { id: 'trabalho', label: 'Trabalho', color: '#3b82f6', bg: '#eff6ff', weight: 1.25 },
  { id: 'estudos', label: 'Estudos', color: '#8b5cf6', bg: '#f5f3ff', weight: 1.25 },
  { id: 'projetos', label: 'Projetos', color: '#6366f1', bg: '#eef2ff', weight: 1.25 },
  { id: 'saude', label: 'Saúde', color: '#10b981', bg: '#ecfdf5', weight: 1.0 },
  { id: 'afazeres', label: 'Afazeres', color: '#0ea5e9', bg: '#f0f9ff', weight: 1.0 },
  { id: 'pessoal', label: 'Pessoal', color: '#f59e0b', bg: '#fffbeb', weight: 0.5 },
  { id: 'outros', label: 'Outros', color: '#64748b', bg: '#f8fafc', weight: 0.5 },
  { id: 'lazer', label: 'Lazer', color: '#ec4899', bg: '#fdf2f8', weight: 0 }
];

export const CATEGORY_COLOR_PALETTE = [
  { color: '#6366f1', bg: '#eef2ff' },
  { color: '#3b82f6', bg: '#eff6ff' },
  { color: '#10b981', bg: '#ecfdf5' },
  { color: '#0ea5e9', bg: '#f0f9ff' },
  { color: '#f59e0b', bg: '#fffbeb' },
  { color: '#ec4899', bg: '#fdf2f8' },
  { color: '#8b5cf6', bg: '#f5f3ff' },
  { color: '#14b8a6', bg: '#f0fdfa' }
];

const LEGACY_CATEGORY_MAP = {
  treino: 'saude',
  ingles: 'estudos',
  casa: 'afazeres'
};

export function normalizeCategoryId(categoryId, extraCategories = []) {
  const key = String(categoryId || 'outros').toLowerCase().trim();
  const mapped = LEGACY_CATEGORY_MAP[key] || key;
  if (CATEGORIES.some((c) => c.id === mapped)) return mapped;
  if (extraCategories.some((c) => c.id === mapped || c.id === categoryId)) {
    return extraCategories.find((c) => c.id === mapped || c.id === categoryId).id;
  }
  return 'outros';
}

export function getCategoryMeta(categoryId, extraCategories = []) {
  const id = normalizeCategoryId(categoryId, extraCategories);
  return (
    CATEGORIES.find((c) => c.id === id) ||
    extraCategories.find((c) => c.id === id) ||
    CATEGORIES.find((c) => c.id === 'outros')
  );
}

export function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + deltaDays);
  return getLocalDateKey(date);
}

export function formatDateLabel(dateKey) {
  const today = getLocalDateKey();
  if (dateKey === today) return 'Hoje';
  if (dateKey === shiftDateKey(today, -1)) return 'Ontem';
  if (dateKey === shiftDateKey(today, 1)) return 'Amanhã';

  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short'
  });
}

export function formatDurationCompact(totalSeconds) {
  const secs = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }
  if (minutes > 0) {
    return `${minutes}m`;
  }
  return `${secs}s`;
}

export function formatTimerClock(totalSeconds) {
  const secs = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  const seconds = secs % 60;
  return [hours, minutes, seconds]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}

export function formatTimeHM(timestampMs) {
  if (!timestampMs) return '--:--';
  return new Date(timestampMs).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function timestampToInputHM(timestampMs) {
  if (!timestampMs) return '09:00';
  const d = new Date(timestampMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function generateShortCode(length = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export const WEEKDAYS = [
  { id: 0, short: 'Dom', label: 'Domingo' },
  { id: 1, short: 'Seg', label: 'Segunda' },
  { id: 2, short: 'Ter', label: 'Terça' },
  { id: 3, short: 'Qua', label: 'Quarta' },
  { id: 4, short: 'Qui', label: 'Quinta' },
  { id: 5, short: 'Sex', label: 'Sexta' },
  { id: 6, short: 'Sáb', label: 'Sábado' }
];

export const TASK_STATUSES = {
  pending: { id: 'pending', label: 'Pendente', icon: '○' },
  active: { id: 'active', label: 'Em andamento', icon: '●' },
  done: { id: 'done', label: 'Concluído', icon: '✓' },
  postponed: { id: 'postponed', label: 'Postergado', icon: '↷' },
  cancelled: { id: 'cancelled', label: 'Cancelado', icon: '✕' }
};

export function getStatusMeta(status) {
  return TASK_STATUSES[status] || TASK_STATUSES.pending;
}

export function getWeekdayFromDateKey(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

export function diffDaysDateKey(fromDateKey, toDateKey) {
  const [y1, m1, d1] = fromDateKey.split('-').map(Number);
  const [y2, m2, d2] = toDateKey.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / (24 * 60 * 60 * 1000));
}

export function matchesRecurrence(recurrence, dateKey) {
  if (!recurrence || recurrence.type === 'none') return false;
  if (recurrence.type === 'daily') return true;
  if (recurrence.type === 'weekdays' && Array.isArray(recurrence.days)) {
    return recurrence.days.includes(getWeekdayFromDateKey(dateKey));
  }
  if (recurrence.type === 'interval') {
    const everyDays = Math.max(1, Number(recurrence.intervalDays) || 1);
    const startKey = recurrence.startDate || dateKey;
    const diff = diffDaysDateKey(startKey, dateKey);
    return diff >= 0 && diff % everyDays === 0;
  }
  return false;
}

export function formatRecurrenceLabel(recurrence) {
  if (!recurrence || recurrence.type === 'none') return '';
  if (recurrence.type === 'daily') return '↻ Diário';
  if (recurrence.type === 'interval') {
    const n = Math.max(1, Number(recurrence.intervalDays) || 1);
    return n === 1 ? '↻ Diário' : `↻ A cada ${n} dias`;
  }
  if (recurrence.type === 'weekdays' && Array.isArray(recurrence.days) && recurrence.days.length > 0) {
    const labels = [...recurrence.days]
      .sort((a, b) => a - b)
      .map((d) => WEEKDAYS.find((w) => w.id === d)?.short)
      .filter(Boolean);
    return labels.length ? `↻ ${labels.join(' · ')}` : '';
  }
  return '';
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Safe, lightweight Markdown-to-HTML renderer for Notes preview.
 * Escapes all HTML first to prevent XSS.
 */
export function renderSimpleMarkdown(rawText) {
  const lines = String(rawText ?? '').split(/\r?\n/);
  const out = [];
  let inList = false;

  const formatInline = (line) =>
    escapeHtml(line)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  lines.forEach((line, idx) => {
    const trimmed = line.trim();

    if (!trimmed) {
      closeList();
      out.push('<div class="md-spacer"></div>');
      return;
    }

    if (/^---+$/.test(trimmed)) {
      closeList();
      out.push('<hr class="md-hr" />');
      return;
    }

    const h3 = trimmed.match(/^###\s+(.+)/);
    if (h3) {
      closeList();
      out.push(`<h4>${formatInline(h3[1])}</h4>`);
      return;
    }
    const h2 = trimmed.match(/^##\s+(.+)/);
    if (h2) {
      closeList();
      out.push(`<h3>${formatInline(h2[1])}</h3>`);
      return;
    }
    const h1 = trimmed.match(/^#\s+(.+)/);
    if (h1) {
      closeList();
      out.push(`<h2>${formatInline(h1[1])}</h2>`);
      return;
    }

    const quote = trimmed.match(/^>\s+(.+)/);
    if (quote) {
      closeList();
      out.push(`<blockquote class="md-quote">${formatInline(quote[1])}</blockquote>`);
      return;
    }

    const check = trimmed.match(/^[-*]\s+\[( |x|X)\]\s+(.+)/);
    if (check) {
      if (!inList) {
        out.push('<ul class="md-list md-checklist">');
        inList = true;
      }
      const checked = check[1].toLowerCase() === 'x';
      out.push(
        `<li class="md-check-item ${checked ? 'done' : ''}"><label><input type="checkbox" data-md-check-line="${idx}" ${checked ? 'checked' : ''} /> <span>${formatInline(check[2])}</span></label></li>`
      );
      return;
    }

    const bullet = trimmed.match(/^[-*]\s+(.+)/);
    if (bullet) {
      if (!inList) {
        out.push('<ul class="md-list">');
        inList = true;
      }
      out.push(`<li>${formatInline(bullet[1])}</li>`);
      return;
    }

    closeList();
    out.push(`<p>${formatInline(line)}</p>`);
  });

  closeList();
  return out.join('');
}

/**
 * Sanitizes rich-text HTML from the WYSIWYG note editor (strips scripts/event handlers).
 */
export function sanitizeRichHtml(html) {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') {
    return escapeHtml(html);
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, 'text/html');
  const allowedTags = new Set([
    'DIV', 'P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE',
    'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'HR', 'CODE',
    'SPAN', 'LABEL', 'INPUT'
  ]);

  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 1) {
        if (!allowedTags.has(child.tagName)) {
          const text = doc.createTextNode(child.textContent || '');
          node.replaceChild(text, child);
          continue;
        }
        for (const attr of [...child.attributes]) {
          const name = attr.name.toLowerCase();
          if (child.tagName === 'INPUT' && (name === 'type' || name === 'checked')) {
            if (name === 'type' && attr.value !== 'checkbox') child.removeAttribute(attr.name);
            continue;
          }
          if (name === 'class' && /^(md-|wysiwyg-)/.test(attr.value)) {
            continue;
          }
          child.removeAttribute(attr.name);
        }
        walk(child);
      }
    }
  };

  const root = doc.body.firstChild;
  if (!root) return '';
  walk(root);
  return root.innerHTML;
}

export function stripHtmlToText(html) {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') {
    return String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}
