import { getLocalDateKey } from './utils.js';

const SOUND_KEY = 'dayflow_alarm_sound';
const alertedSessionIds = new Set();
const alertedScheduledKeys = new Set();
const alertedBreakIds = new Set();

export function isSoundEnabled() {
  return localStorage.getItem(SOUND_KEY) !== 'false';
}

export function setSoundEnabled(enabled) {
  localStorage.setItem(SOUND_KEY, enabled ? 'true' : 'false');
}

export function getNotificationPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

export async function requestNotificationPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function playChime(kind = 'done') {
  if (!isSoundEnabled() || typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const notes =
      kind === 'start'
        ? [523.25, 659.25] // C5 -> E5
        : kind === 'break'
          ? [587.33, 783.99, 880] // D5 -> G5 -> A5
          : [659.25, 783.99, 1046.5]; // E5 -> G5 -> C6

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;

      const t0 = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.exponentialRampToValueAtTime(0.16, t0 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.36);
    });
  } catch {
    // AudioContext may be blocked before user interaction
  }
}

export async function triggerAlert({ title, body, tag, kind = 'done' }, onToast) {
  playChime(kind);
  if (onToast) {
    onToast(`${title} — ${body}`, { duration: 4800 });
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      if (navigator.serviceWorker?.ready) {
        const reg = await navigator.serviceWorker.ready;
        if (reg?.showNotification) {
          await reg.showNotification(title, {
            body,
            icon: './assets/icon-192.png',
            badge: './assets/icon-192.png',
            tag
          });
          return;
        }
      }
      new Notification(title, { body, icon: './assets/icon-192.png', tag });
    } catch {
      // ignore notification errors
    }
  }
}

function getCurrentHHMM() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function checkAlarms(state, onToast, onBreakFinished) {
  const nowMs = Date.now();

  // 1. Estimated duration reached on active session
  const session = state.activeSession;
  if (session && Number(session.plannedMinutes) > 0 && session.startTime) {
    const targetMs = Number(session.plannedMinutes) * 60 * 1000;
    const sessionKey = `${session.blockId}_${session.startTime}`;
    if (nowMs - session.startTime >= targetMs && !alertedSessionIds.has(sessionKey)) {
      alertedSessionIds.add(sessionKey);
      triggerAlert(
        {
          title: '⏰ Tempo estimado concluído',
          body: `"${session.title}" atingiu ${session.plannedMinutes} min.`,
          tag: `dayflow-est-${sessionKey}`,
          kind: 'done'
        },
        onToast
      );
    }
  }

  // 2. Break timer finished
  const brk = state.activeBreak;
  if (brk && brk.endTime && nowMs >= brk.endTime && !alertedBreakIds.has(brk.id)) {
    alertedBreakIds.add(brk.id);
    triggerAlert(
      {
        title: '☕ Pausa finalizada!',
        body: brk.nextBlockTitle
          ? `Hora de iniciar: "${brk.nextBlockTitle}"`
          : 'Hora de voltar para a rotina.',
        tag: `dayflow-brk-${brk.id}`,
        kind: 'break'
      },
      onToast
    );
    if (onBreakFinished) onBreakFinished(brk);
  }

  // 3. Scheduled time alarm for pending blocks today
  const todayKey = getLocalDateKey();
  if (state.selectedDate === todayKey && Array.isArray(state.dayBlocks)) {
    const currentHM = getCurrentHHMM();
    for (const b of state.dayBlocks) {
      if (b.status === 'pending' && b.scheduledTime && b.scheduledTime === currentHM) {
        const key = `${todayKey}_${b.id}_${b.scheduledTime}`;
        if (!alertedScheduledKeys.has(key)) {
          alertedScheduledKeys.add(key);
          triggerAlert(
            {
              title: `🕒 Hora marcada (${b.scheduledTime})`,
              body: `Lembrete para iniciar: "${b.title}"`,
              tag: `dayflow-sched-${key}`,
              kind: 'start'
            },
            onToast
          );
        }
      }
    }
  }
}
