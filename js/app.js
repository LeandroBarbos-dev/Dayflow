import {
  initFirebase,
  isUidLocked,
  subscribeAuth,
  signInWithGoogle,
  signOutUser
} from './firebase-service.js';
import { store } from './store.js';
import { shiftDateKey, getLocalDateKey } from './utils.js';
import {
  setCurrentView,
  renderCurrentView,
  updateActiveTimerDisplay,
  updateTopbarAndBanner,
  openBlockModal,
  openRoutineModal,
  openGoalModal,
  openManualLogModal,
  closeModal,
  setExpandedBlockId,
  setInsightsRange,
  createSubtaskFromInput
} from './ui.js';

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('SW registration failed:', err);
      });
    });
  }
}

function showAuthError(msg) {
  const el = document.getElementById('auth-error');
  if (!el) return;
  if (msg) {
    el.textContent = msg;
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

function bindGlobalEvents() {
  // Navigation
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => setCurrentView(btn.dataset.view));
  });

  // Date navigation
  document.getElementById('btn-prev-day')?.addEventListener('click', () => {
    store.setDate(shiftDateKey(store.state.selectedDate, -1));
  });
  document.getElementById('btn-next-day')?.addEventListener('click', () => {
    store.setDate(shiftDateKey(store.state.selectedDate, 1));
  });
  document.getElementById('btn-today')?.addEventListener('click', () => {
    store.setDate(getLocalDateKey());
  });

  // Topbar quick add
  document.getElementById('btn-quick-add')?.addEventListener('click', () => {
    openBlockModal();
  });

  // Active banner actions
  document.getElementById('btn-pause-active')?.addEventListener('click', () => {
    store.stopActiveSession({ markDone: false });
  });
  document.getElementById('btn-finish-active')?.addEventListener('click', () => {
    store.stopActiveSession({ markDone: true });
  });

  // Auth buttons
  document.getElementById('btn-google-login')?.addEventListener('click', async () => {
    showAuthError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      showAuthError(err?.message || 'Erro ao autenticar com Google.');
    }
  });

  [document.getElementById('btn-logout-desktop'), document.getElementById('btn-logout-mobile')].forEach((btn) => {
    btn?.addEventListener('click', () => signOutUser());
  });

  // Modal close
  document.getElementById('modal-close')?.addEventListener('click', closeModal);
  document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  // Delegated view clicks
  document.getElementById('view-container')?.addEventListener('click', async (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    const id = target.dataset.id;

    if (action === 'toggle-expand') {
      setExpandedBlockId(id);
      renderCurrentView(store.state);
    } else if (action === 'toggle-done') {
      e.stopPropagation();
      await store.toggleBlockDone(id);
    } else if (action === 'start-block') {
      await store.startBlockSession(id);
    } else if (action === 'finish-active') {
      await store.stopActiveSession({ markDone: true });
    } else if (action === 'move-up') {
      await store.moveBlock(id, -1);
    } else if (action === 'move-down') {
      await store.moveBlock(id, 1);
    } else if (action === 'open-add-block') {
      openBlockModal();
    } else if (action === 'edit-block') {
      const block = store.state.dayBlocks.find((b) => b.id === id);
      if (block) openBlockModal(block);
    } else if (action === 'delete-block') {
      await store.deleteBlock(id);
    } else if (action === 'apply-routine') {
      await store.applyRoutineToDay(id);
    } else if (action === 'apply-routine-go') {
      await store.applyRoutineToDay(id);
      setCurrentView('today');
    } else if (action === 'open-add-routine') {
      openRoutineModal();
    } else if (action === 'edit-routine') {
      const routine = store.state.routines.find((r) => r.id === id);
      if (routine) openRoutineModal(routine);
    } else if (action === 'delete-routine') {
      await store.deleteRoutine(id);
    } else if (action === 'open-add-goal') {
      openGoalModal();
    } else if (action === 'edit-goal') {
      const goal = store.state.goals.find((g) => g.id === id);
      if (goal) openGoalModal(goal);
    } else if (action === 'delete-goal') {
      await store.deleteGoal(id);
    } else if (action === 'delete-subtask') {
      await store.deleteGoalSubtask(target.dataset.goalId, target.dataset.subId);
    } else if (action === 'open-manual-log') {
      openManualLogModal();
    } else if (action === 'delete-log') {
      await store.deleteTimeLog(id);
    } else if (action === 'set-range') {
      setInsightsRange(target.dataset.range);
      renderCurrentView(store.state);
    }
  });

  // Delegated checkbox & form submits in views
  document.getElementById('view-container')?.addEventListener('change', async (e) => {
    const target = e.target;
    if (target.dataset.action === 'toggle-subtask') {
      await store.toggleGoalSubtask(target.dataset.goalId, target.dataset.subId);
    }
  });

  document.getElementById('view-container')?.addEventListener('submit', async (e) => {
    if (e.target.classList.contains('add-subtask-form')) {
      e.preventDefault();
      const input = e.target.querySelector('input[name="subtaskTitle"]');
      if (input && input.value.trim()) {
        await store.addGoalSubtask(e.target.dataset.goalId, input.value);
        input.value = '';
      }
    }
  });

  // Delegated modal events
  document.getElementById('modal-body')?.addEventListener('click', (e) => {
    const removeBtn = e.target.closest('[data-action="remove-routine-row"]');
    if (removeBtn) {
      const rows = document.querySelectorAll('.routine-block-row');
      if (rows.length > 1) {
        removeBtn.closest('.routine-block-row')?.remove();
      }
    }
  });

  document.getElementById('modal-body')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const fd = new FormData(form);

    if (form.id === 'form-block') {
      const editId = form.dataset.editId;
      const payload = {
        title: String(fd.get('title') || ''),
        category: String(fd.get('category') || 'projetos'),
        plannedMinutes: Number(fd.get('plannedMinutes') || 0),
        goalId: String(fd.get('goalId') || ''),
        notes: String(fd.get('notes') || '')
      };
      if (editId) {
        await store.updateBlock(editId, payload);
      } else {
        await store.addBlock(payload);
      }
      closeModal();
    } else if (form.id === 'form-routine') {
      const editId = form.dataset.editId;
      const rows = [...form.querySelectorAll('.routine-block-row')];
      const blocks = rows
        .map((row) => ({
          title: row.querySelector('[name="rTitle"]').value.trim(),
          category: row.querySelector('[name="rCat"]').value,
          plannedMinutes: Number(row.querySelector('[name="rMin"]').value || 30)
        }))
        .filter((b) => b.title);

      await store.saveRoutine({
        id: editId || undefined,
        name: String(fd.get('name') || ''),
        description: String(fd.get('description') || ''),
        blocks
      });
      closeModal();
    } else if (form.id === 'form-goal') {
      const editId = form.dataset.editId;
      const existing = editId ? store.state.goals.find((g) => g.id === editId) : null;
      const subtasksText = String(fd.get('subtasksText') || '');
      const subtasks = existing
        ? existing.subtasks || []
        : subtasksText
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map(createSubtaskFromInput);

      await store.saveGoal({
        id: editId || undefined,
        createdAt: existing?.createdAt,
        title: String(fd.get('title') || ''),
        category: String(fd.get('category') || 'projetos'),
        sprint: String(fd.get('sprint') || ''),
        targetDate: String(fd.get('targetDate') || ''),
        subtasks
      });
      closeModal();
    } else if (form.id === 'form-manual-log') {
      const date = String(fd.get('date'));
      const startHM = String(fd.get('startHM'));
      const endHM = String(fd.get('endHM'));
      const startTime = new Date(`${date}T${startHM}:00`).getTime();
      let endTime = new Date(`${date}T${endHM}:00`).getTime();
      if (endTime <= startTime) {
        endTime += 24 * 60 * 60 * 1000;
      }
      await store.addManualLog({
        date,
        title: String(fd.get('title') || ''),
        category: String(fd.get('category') || 'projetos'),
        startTime,
        endTime
      });
      closeModal();
    }
  });

  // Online/offline listeners
  window.addEventListener('online', () => store.setOnline(true));
  window.addEventListener('offline', () => store.setOnline(false));
}

function startApp() {
  registerServiceWorker();
  bindGlobalEvents();

  const { configured } = initFirebase();
  const setupWarning = document.getElementById('setup-warning');
  const loginBtn = document.getElementById('btn-google-login');

  if (!configured) {
    setupWarning?.classList.remove('hidden');
    if (loginBtn) loginBtn.disabled = true;
    return;
  }

  store.subscribe((state) => {
    renderCurrentView(state);
  });

  setInterval(() => {
    if (store.state.activeSession) {
      updateActiveTimerDisplay(store.state);
    }
  }, 1000);

  subscribeAuth((user, err) => {
    const authScreen = document.getElementById('auth-screen');
    const appShell = document.getElementById('app-shell');

    if (err) {
      showAuthError(err.message);
    }

    if (user) {
      authScreen?.classList.add('hidden');
      appShell?.classList.remove('hidden');

      const nameEl = document.getElementById('user-name');
      const avatarEl = document.getElementById('user-avatar');
      const uidBanner = document.getElementById('uid-banner');

      if (nameEl) nameEl.textContent = user.displayName || user.email || 'Usuário';
      if (avatarEl && user.photoURL) avatarEl.src = user.photoURL;

      if (uidBanner) {
        if (!isUidLocked()) {
          uidBanner.innerHTML = `<strong>Seu UID:</strong><br/><code>${user.uid}</code><br/>Cole em <code>js/firebase-config.js</code> e <code>firestore.rules</code>.`;
          uidBanner.classList.remove('hidden');
        } else {
          uidBanner.classList.add('hidden');
        }
      }

      store.connectUser(user.uid);
      updateTopbarAndBanner(store.state);
    } else {
      store.disconnect();
      appShell?.classList.add('hidden');
      authScreen?.classList.remove('hidden');
    }
  });
}

startApp();
