import {
  initFirebase,
  checkRedirectAuthError,
  isUidLocked,
  subscribeAuth,
  signInWithGoogle,
  signOutUser
} from './firebase-service.js';
import { store } from './store.js';
import {
  shiftDateKey,
  getLocalDateKey,
  formatDateLabel,
  getCategoryMeta,
  sanitizeRichHtml,
  stripHtmlToText
} from './utils.js';
import { generateShortFootnote } from './ai-service.js';
import { checkAlarms, requestNotificationPermission, unlockAudio } from './alarms.js';
import { calculateDailyScore, calculateStreak } from './gamification.js';
import { buildSummaryText, shareOrDownloadCard } from './share-card.js';
import { startTutorial } from './tutorial.js';
import {
  applyTheme,
  getSavedTheme,
  cycleTheme,
  showToast,
  setCurrentView,
  setToolsTab,
  setSearchQuery,
  renderCurrentView,
  updateActiveTimerDisplay,
  updateTopbarAndBanner,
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
  openAutoRecurringPromptModal,
  openAIModal,
  openSettingsModal,
  closeModal,
  setExpandedBlockId,
  setExpandedPeerUid,
  setActiveSocialDetail,
  setGroupRankRange,
  setActiveNoteEditorId,
  getActiveNoteEditorId,
  setInlineEditBlockId,
  setInsightsRange,
  getInsightsContext,
  shiftAgendaMonth,
  setAgendaSelectedDate,
  openFocusMode,
  closeFocusMode,
  createSubtaskFromInput
} from './ui.js';

let currentUser = null;
let noteAutoSaveTimer = null;

async function saveCurrentNoteFromEditor({ silent = false } = {}) {
  const card = document.querySelector('.note-editor-card');
  if (!card) return null;
  const titleEl = document.getElementById('note-editor-title');
  const catEl = document.getElementById('note-editor-category');
  const wysiwygEl = document.getElementById('note-editor-wysiwyg');
  const statusEl = document.getElementById('note-editor-status');

  const currentId = card.dataset.noteId;
  const existing = currentId && currentId !== 'new' ? store.state.notes.find((n) => n.id === currentId) : null;

  const title = String(titleEl?.value || '').trim();
  // Sync checkbox checked attributes in DOM before reading innerHTML
  wysiwygEl?.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    if (cb.checked) cb.setAttribute('checked', 'checked');
    else cb.removeAttribute('checked');
  });

  const contentHtml = wysiwygEl ? sanitizeRichHtml(wysiwygEl.innerHTML) : existing?.contentHtml || '';
  const content = wysiwygEl ? stripHtmlToText(contentHtml) : existing?.content || '';
  const category = String(catEl?.value || existing?.category || 'outros');

  if (!title && !content.trim()) {
    return null;
  }

  if (statusEl) statusEl.textContent = 'Salvando...';
  const saved = await store.saveNote({
    id: existing?.id || undefined,
    createdAt: existing?.createdAt,
    aiFootnote: existing?.aiFootnote || '',
    title: title || 'Sem título',
    category,
    content,
    contentHtml
  });

  if (saved?.id) {
    card.dataset.noteId = saved.id;
    setActiveNoteEditorId(saved.id);
  }
  const nowHM = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (statusEl) statusEl.textContent = `Salvo às ${nowHM}`;
  if (!silent) showToast('Nota salva!');
  return saved;
}

function findAncestorTag(node, tagName, boundaryEl) {
  let cur = node?.nodeType === 3 ? node.parentElement : node;
  const upper = tagName.toUpperCase();
  while (cur && cur !== boundaryEl) {
    if (cur.tagName === upper) return cur;
    cur = cur.parentElement;
  }
  return null;
}

function exitBlockElementToNewLine(blockEl, editor) {
  const newLine = document.createElement('div');
  newLine.innerHTML = '<br>';
  blockEl.insertAdjacentElement('afterend', newLine);
  const range = document.createRange();
  range.setStart(newLine, 0);
  range.collapse(true);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  editor.dispatchEvent(new Event('input', { bubbles: true }));
}

function applyRichCommand(cmd) {
  const editor = document.getElementById('note-editor-wysiwyg');
  if (!editor) return;
  editor.focus();

  const sel = window.getSelection();
  const anchorNode = sel?.anchorNode || editor;

  if (cmd === 'bold') {
    document.execCommand('bold', false);
  } else if (cmd === 'italic') {
    document.execCommand('italic', false);
  } else if (cmd === 'underline') {
    document.execCommand('underline', false);
  } else if (cmd === 'ul') {
    document.execCommand('insertUnorderedList', false);
  } else if (cmd === 'ol') {
    document.execCommand('insertOrderedList', false);
  } else if (cmd === 'h2') {
    const existingH2 = findAncestorTag(anchorNode, 'H2', editor);
    if (existingH2) {
      document.execCommand('formatBlock', false, 'div');
    } else {
      document.execCommand('formatBlock', false, 'h2');
    }
  } else if (cmd === 'quote') {
    const existingQuote = findAncestorTag(anchorNode, 'BLOCKQUOTE', editor);
    if (existingQuote) {
      // Toggle off: exit blockquote cleanly to a normal line below (no nesting!)
      const isEmpty = !existingQuote.textContent.trim();
      if (isEmpty) {
        const div = document.createElement('div');
        div.innerHTML = '<br>';
        existingQuote.replaceWith(div);
        const range = document.createRange();
        range.setStart(div, 0);
        range.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(range);
      } else {
        exitBlockElementToNewLine(existingQuote, editor);
      }
    } else {
      document.execCommand('formatBlock', false, 'blockquote');
    }
  } else if (cmd === 'hr') {
    document.execCommand('insertHorizontalRule', false);
  } else if (cmd === 'check') {
    const existingQuote = findAncestorTag(anchorNode, 'BLOCKQUOTE', editor);
    if (existingQuote) {
      exitBlockElementToNewLine(existingQuote, editor);
    }
    document.execCommand(
      'insertHTML',
      false,
      '<div class="wysiwyg-check-row"><input type="checkbox" /> <span>Item da lista</span></div><div><br></div>'
    );
  }

  editor.dispatchEvent(new Event('input', { bubbles: true }));
}

async function getInsightsSummaryParams() {
  const { range, dateKey } = getInsightsContext();
  const todayKey = getLocalDateKey();
  const extraCats = store.getExtraCategories();
  const logs =
    range === '7d'
      ? store.state.timeLogs.filter((l) => (l.startTime || 0) >= Date.now() - 7 * 86400000)
      : range === 'all'
        ? store.state.timeLogs
        : store.state.timeLogs.filter((l) => l.date === dateKey);

  const totalSeconds = logs.reduce((s, l) => s + (l.durationSeconds || 0), 0);
  const byCat = {};
  for (const l of logs) {
    byCat[l.category] = (byCat[l.category] || 0) + (l.durationSeconds || 0);
  }
  const topCategories = Object.entries(byCat)
    .sort((a, b) => b[1] - a[1])
    .map(([id, seconds]) => {
      const m = getCategoryMeta(id, extraCats);
      return { id, label: m.label, color: m.color, seconds };
    });

  const blocks = await store.getDayBlocks(dateKey);
  const activeScope = blocks.filter((b) => b.status !== 'cancelled');
  const score = calculateDailyScore(blocks, store.state.timeLogs, dateKey, extraCats);
  const streak = calculateStreak(store.state.timeLogs, todayKey);
  const dateLabel =
    range === '7d'
      ? 'Últimos 7 dias'
      : range === 'all'
        ? 'Todo o período'
        : formatDateLabel(dateKey);

  return {
    userName: store.state.profile?.displayName || currentUser?.displayName || 'Dayflow',
    dateKey,
    dateLabel,
    totalSeconds,
    doneCount: score.completedCount,
    totalCount: activeScope.length,
    points: score.totalPoints,
    streak,
    topCategories
  };
}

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

  // Topbar & Sidebar tools
  document.getElementById('btn-quick-add')?.addEventListener('click', () => {
    openBlockModal();
  });

  [document.getElementById('btn-open-ai-desktop'), document.getElementById('btn-open-ai-topbar')].forEach((btn) => {
    btn?.addEventListener('click', () => openAIModal());
  });

  document.getElementById('btn-theme-desktop')?.addEventListener('click', () => {
    cycleTheme();
  });

  const handleOpenSettings = () => openSettingsModal(currentUser, signOutUser);
  [document.getElementById('btn-settings-desktop'), document.getElementById('btn-settings-mobile')].forEach((btn) => {
    btn?.addEventListener('click', handleOpenSettings);
  });
  document.addEventListener('dayflow:open-settings', handleOpenSettings);

  // Active banner & break banner actions
  const finishActiveAndPromptNext = async () => {
    const finished = store.state.activeSession;
    await store.stopActiveSession({ markDone: true });
    showToast('Atividade finalizada e registrada!');
    const nextBlock = store.getNextPendingBlock(finished?.blockId);
    openPostTaskFlowModal({
      finishedTitle: finished?.title || 'Atividade',
      nextBlock
    });
  };

  document.getElementById('btn-focus-mode')?.addEventListener('click', () => {
    openFocusMode();
  });

  document.getElementById('focus-overlay')?.addEventListener('click', async (e) => {
    if (e.target.closest('#btn-close-focus')) {
      closeFocusMode();
    } else if (e.target.closest('#btn-focus-pause')) {
      closeFocusMode();
      await store.stopActiveSession({ markDone: false });
      showToast('Atividade pausada e tempo registrado.');
    } else if (e.target.closest('#btn-focus-finish')) {
      closeFocusMode();
      await finishActiveAndPromptNext();
    }
  });

  document.getElementById('focus-overlay')?.addEventListener('change', async (e) => {
    if (e.target.dataset.action === 'toggle-block-ex') {
      await store.toggleBlockExercise(e.target.dataset.blockId, e.target.dataset.exId);
    }
  });

  const launchTour = () => {
    startTutorial({
      navigateView: setCurrentView,
      onDone: (res) => {
        if (res === 'exploring') {
          showToast('Explore à vontade! Use o botão no topo para limpar os exemplos quando quiser.');
        }
      }
    });
  };
  document.addEventListener('dayflow:start-tutorial', launchTour);

  document.getElementById('btn-tutorial-clean')?.addEventListener('click', async () => {
    await store.cleanupTutorialItems();
    showToast('Itens do tutorial apagados! Seu histórico está limpo.');
  });
  document.getElementById('btn-tutorial-keep')?.addEventListener('click', async () => {
    await store.keepTutorialItems();
    showToast('Itens mantidos na sua rotina!');
  });

  document.getElementById('btn-pause-active')?.addEventListener('click', async () => {
    await store.stopActiveSession({ markDone: false });
    showToast('Atividade pausada e tempo registrado.');
  });
  document.getElementById('btn-finish-active')?.addEventListener('click', finishActiveAndPromptNext);

  document.getElementById('btn-start-from-break')?.addEventListener('click', async () => {
    const nextId = store.state.activeBreak?.nextBlockId;
    store.clearBreak();
    if (nextId) {
      await store.startBlockSession(nextId);
      showToast('Próxima atividade iniciada!');
    }
  });
  document.getElementById('btn-cancel-break')?.addEventListener('click', () => {
    store.clearBreak();
    showToast('Pausa encerrada.');
  });

  // Auth buttons
  document.getElementById('btn-google-login')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    showAuthError('');
    btn.disabled = true;
    const origHtml = btn.innerHTML;
    btn.textContent = 'Conectando com Google...';
    try {
      await signInWithGoogle();
    } catch (err) {
      const code = err?.code || '';
      let msg = err?.message || 'Erro ao autenticar com Google.';
      if (code === 'auth/unauthorized-domain') {
        msg = `Domínio "${window.location.hostname}" não autorizado no Firebase Auth. Adicione em Authentication > Settings > Authorized domains.`;
      } else if (code === 'auth/operation-not-allowed') {
        msg = 'Login com Google não está ativado no Firebase Console (Authentication > Sign-in method).';
      } else if (code === 'auth/popup-closed-by-user') {
        msg = 'Janela de login fechada antes de concluir.';
      }
      showAuthError(msg);
    } finally {
      btn.disabled = false;
      btn.innerHTML = origHtml;
    }
  });

  document.getElementById('btn-logout-desktop')?.addEventListener('click', () => signOutUser());

  // Modal close (click + Esc key)
  document.getElementById('modal-close')?.addEventListener('click', closeModal);
  document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.getElementById('modal-backdrop')?.classList.contains('hidden')) {
      closeModal();
    }
  });

  // Delegated view clicks
  document.getElementById('view-container')?.addEventListener('click', async (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    const id = target.dataset.id;

    if (action === 'toggle-expand') {
      if (e.target.closest('.inline-edit-form')) return;
      setExpandedBlockId(id);
      renderCurrentView(store.state);
    } else if (action === 'clear-search') {
      setSearchQuery(target.dataset.view, '');
      renderCurrentView(store.state);
    } else if (action === 'start-inline-edit') {
      e.stopPropagation();
      setInlineEditBlockId(id);
      renderCurrentView(store.state);
      document.querySelector('.inline-edit-form input[name="inlineTitle"]')?.select();
    } else if (action === 'cancel-inline-edit') {
      e.stopPropagation();
      setInlineEditBlockId(null);
      renderCurrentView(store.state);
    } else if (action === 'set-status') {
      const status = target.dataset.status;
      await store.setBlockStatus(id, status);
      const statusLabels = {
        pending: 'Pendente',
        done: 'Concluído',
        postponed: 'Postergado',
        cancelled: 'Cancelado'
      };
      showToast(`Status: ${statusLabels[status] || status}`);
    } else if (action === 'postpone-tomorrow') {
      const meta = await store.postponeBlockToTomorrow(id);
      if (meta) {
        showToast('Postergado hoje e agendado para amanhã!', {
          actionLabel: 'Desfazer',
          onAction: async () => {
            await store.cancelPostponeBlock(id, meta);
            showToast('Adiamento cancelado!');
          }
        });
      }
    } else if (action === 'cancel-postpone') {
      const ok = await store.cancelPostponeBlock(id);
      if (ok) showToast('Adiamento cancelado e cópia de amanhã removida!');
    } else if (action === 'apply-due-recurring') {
      const count = await store.applyDueRecurringBlocks();
      if (count > 0) showToast(`${count} bloco(s) recorrente(s) adicionado(s)!`);
      if (!store.state.preferences.recurringPromptSeen && !store.state.preferences.autoApplyRecurring) {
        openAutoRecurringPromptModal();
      }
    } else if (action === 'start-tutorial') {
      document.dispatchEvent(new CustomEvent('dayflow:start-tutorial'));
    } else if (action === 'quick-edit-load') {
      const wId = target.dataset.workoutId;
      const exId = target.dataset.exId;
      const cur = target.dataset.currentLoad || '';
      const next = window.prompt('Nova carga / observação (ex: 65kg):', cur);
      if (next !== null) {
        await store.updateWorkoutExerciseLoad(wId, exId, next);
        showToast('Carga atualizada na ficha!');
      }
    } else if (action === 'agenda-prev-month') {
      shiftAgendaMonth(-1);
      renderCurrentView(store.state);
    } else if (action === 'agenda-next-month') {
      shiftAgendaMonth(1);
      renderCurrentView(store.state);
    } else if (action === 'select-agenda-date') {
      setAgendaSelectedDate(target.dataset.date);
      renderCurrentView(store.state);
    } else if (action === 'jump-to-date') {
      store.setDate(target.dataset.date);
      setCurrentView('today');
    } else if (action === 'share-summary-card') {
      try {
        const params = await getInsightsSummaryParams();
        await shareOrDownloadCard(params, showToast);
      } catch (err) {
        showToast(err?.message || 'Erro ao gerar card.', { isError: true });
      }
    } else if (action === 'copy-summary-text') {
      const params = await getInsightsSummaryParams();
      const text = buildSummaryText(params);
      await navigator.clipboard.writeText(text).catch(() => {});
      showToast('Resumo copiado!');
    } else if (action === 'delete-recurring') {
      await store.deleteRecurringBlock(id);
      showToast('Recorrência removida.');
    } else if (action === 'ai-footnote-block') {
      const block = store.state.dayBlocks.find((b) => b.id === id);
      if (!block) return;
      target.disabled = true;
      const orig = target.textContent;
      target.textContent = '...';
      try {
        const siblings = store.state.dayBlocks
          .filter((b) => b.id !== id && b.category === block.category)
          .map((b) => b.title);
        const footnote = await generateShortFootnote({
          title: block.title,
          notes: block.notes,
          siblings
        });
        await store.updateBlock(id, { aiFootnote: footnote });
        showToast('Nota de rodapé gerada!');
      } catch (err) {
        showToast(err?.message || 'Erro ao gerar resumo.', { isError: true });
      } finally {
        target.disabled = false;
        target.textContent = orig;
      }
    } else if (action === 'ai-footnote-goal') {
      const goal = store.state.goals.find((g) => g.id === id);
      if (!goal) return;
      target.disabled = true;
      const orig = target.textContent;
      target.textContent = '...';
      try {
        const siblings = store.state.goals
          .filter((g) => g.id !== id)
          .map((g) => g.title);
        const footnote = await generateShortFootnote({
          title: goal.title,
          notes: goal.notes,
          siblings
        });
        await store.saveGoal({ ...goal, aiFootnote: footnote });
        showToast('Nota de rodapé gerada!');
      } catch (err) {
        showToast(err?.message || 'Erro ao gerar resumo.', { isError: true });
      } finally {
        target.disabled = false;
        target.textContent = orig;
      }
    } else if (action === 'adjust-min') {
      const block = store.state.dayBlocks.find((b) => b.id === id);
      if (block) {
        const delta = Number(target.dataset.delta || 0);
        const nextMin = Math.max(0, (Number(block.plannedMinutes) || 0) + delta);
        await store.updateBlock(id, { plannedMinutes: nextMin });
      }
    } else if (action === 'quick-cat') {
      const cat = target.dataset.cat;
      if (cat) {
        await store.updateBlock(id, { category: cat });
      }
    } else if (action === 'duplicate-block') {
      await store.duplicateBlock(id);
      showToast('Bloco duplicado!');
    } else if (action === 'go-goals') {
      setCurrentView('goals');
    } else if (action === 'open-tools-tab') {
      setToolsTab(target.dataset.tab || 'workouts');
    } else if (action === 'open-ai') {
      openAIModal();
    } else if (action === 'open-ai-direct') {
      openAIModal('direct');
    } else if (action === 'open-ai-bridge') {
      openAIModal('bridge');
    } else if (action === 'open-add-workout') {
      openWorkoutModal();
    } else if (action === 'edit-workout') {
      const workout = store.state.workouts.find((w) => w.id === id);
      if (workout) openWorkoutModal(workout);
    } else if (action === 'delete-workout') {
      if (!window.confirm('Excluir esta ficha de treino?')) return;
      await store.deleteWorkout(id);
      showToast('Ficha de treino excluída.');
    } else if (action === 'add-workout-to-day') {
      const added = await store.addWorkoutToDay(id);
      if (added) showToast(`Treino "${added.title}" adicionado ao dia!`);
    } else if (action === 'add-workout-to-day-go') {
      const added = await store.addWorkoutToDay(id);
      setCurrentView('today');
      if (added) showToast(`Treino "${added.title}" adicionado ao dia!`);
    } else if (action === 'open-add-note') {
      setActiveNoteEditorId('new');
      renderCurrentView(store.state);
      document.getElementById('note-editor-title')?.focus();
    } else if (action === 'open-note-editor') {
      if (e.target.closest('button[data-action="ai-footnote-note"], button[data-action="delete-note"]')) return;
      setActiveNoteEditorId(id);
      renderCurrentView(store.state);
    } else if (action === 'close-note-editor') {
      if (noteAutoSaveTimer) {
        clearTimeout(noteAutoSaveTimer);
        noteAutoSaveTimer = null;
      }
      await saveCurrentNoteFromEditor({ silent: true });
      setActiveNoteEditorId(null);
      renderCurrentView(store.state);
    } else if (action === 'save-note-editor') {
      if (noteAutoSaveTimer) {
        clearTimeout(noteAutoSaveTimer);
        noteAutoSaveTimer = null;
      }
      await saveCurrentNoteFromEditor({ silent: false });
    } else if (action === 'edit-note') {
      const note = store.state.notes.find((n) => n.id === id);
      if (note) openNoteModal(note);
    } else if (action === 'delete-note') {
      if (!window.confirm('Excluir esta nota?')) return;
      if (getActiveNoteEditorId() === id) {
        setActiveNoteEditorId(null);
      }
      await store.deleteNote(id);
      showToast('Nota excluída.');
    } else if (action === 'ai-footnote-note') {
      const note = store.state.notes.find((n) => n.id === id);
      if (!note) return;
      target.disabled = true;
      const orig = target.textContent;
      target.textContent = '...';
      try {
        const siblings = store.state.notes.filter((n) => n.id !== id).map((n) => n.title);
        const footnote = await generateShortFootnote({
          title: note.title,
          notes: note.content,
          siblings
        });
        await store.saveNote({ ...note, aiFootnote: footnote });
        showToast('Nota de rodapé gerada!');
      } catch (err) {
        showToast(err?.message || 'Erro ao gerar resumo.', { isError: true });
      } finally {
        target.disabled = false;
        target.textContent = orig;
      }
    } else if (action === 'toggle-done') {
      e.stopPropagation();
      await store.toggleBlockDone(id);
    } else if (action === 'complete-with-time') {
      e.stopPropagation();
      const block = store.state.dayBlocks.find((b) => b.id === id);
      if (block) openCompleteWithTimeModal(block);
    } else if (action === 'start-block') {
      await store.startBlockSession(id);
      showToast('Cronômetro iniciado!');
    } else if (action === 'finish-active') {
      const finished = store.state.activeSession;
      await store.stopActiveSession({ markDone: true });
      showToast('Atividade finalizada e registrada!');
      const nextBlock = store.getNextPendingBlock(finished?.blockId);
      openPostTaskFlowModal({
        finishedTitle: finished?.title || 'Atividade',
        nextBlock
      });
    } else if (action === 'enable-notifications') {
      const perm = await requestNotificationPermission();
      showToast(perm === 'granted' ? 'Alertas ativados!' : 'Permissão não concedida.');
      renderCurrentView(store.state);
    } else if (action === 'move-up') {
      await store.moveBlock(id, -1);
    } else if (action === 'move-down') {
      await store.moveBlock(id, 1);
    } else if (action === 'pull-yesterday') {
      const count = await store.pullPendingFromYesterday();
      if (count > 0) {
        showToast(`${count} bloco(s) pendente(s) trazido(s) de ontem!`);
      } else {
        showToast('Nenhum pendente novo encontrado no dia anterior.');
      }
    } else if (action === 'open-add-block') {
      openBlockModal();
    } else if (action === 'edit-block') {
      const block = store.state.dayBlocks.find((b) => b.id === id);
      if (block) openBlockModal(block);
    } else if (action === 'delete-block') {
      const dateKey = store.state.selectedDate;
      const removed = await store.deleteBlock(id);
      showToast('Bloco removido.', {
        actionLabel: removed ? 'Desfazer' : '',
        onAction: removed ? () => store.restoreBlock(removed, dateKey) : null
      });
    } else if (action === 'apply-routine') {
      const added = await store.applyRoutineToDay(id);
      if (added) showToast(`Rotina aplicada (+${added} blocos)!`);
    } else if (action === 'apply-routine-go') {
      const added = await store.applyRoutineToDay(id);
      setCurrentView('today');
      if (added) showToast(`Rotina aplicada (+${added} blocos)!`);
    } else if (action === 'open-add-routine') {
      openRoutineModal();
    } else if (action === 'edit-routine') {
      const routine = store.state.routines.find((r) => r.id === id);
      if (routine) openRoutineModal(routine);
    } else if (action === 'delete-routine') {
      if (!window.confirm('Excluir esta rotina?')) return;
      await store.deleteRoutine(id);
      showToast('Rotina removida.');
    } else if (action === 'open-add-goal') {
      openGoalModal();
    } else if (action === 'edit-goal') {
      const goal = store.state.goals.find((g) => g.id === id);
      if (goal) openGoalModal(goal);
    } else if (action === 'delete-goal') {
      if (!window.confirm('Excluir esta meta?')) return;
      await store.deleteGoal(id);
      showToast('Meta removida.');
    } else if (action === 'delete-subtask') {
      await store.deleteGoalSubtask(target.dataset.goalId, target.dataset.subId);
    } else if (action === 'open-manual-log') {
      openManualLogModal();
    } else if (action === 'edit-log') {
      const log = store.state.timeLogs.find((l) => l.id === id);
      if (log) openManualLogModal(log);
    } else if (action === 'delete-log') {
      const removed = await store.deleteTimeLog(id);
      showToast('Registro excluído.', {
        actionLabel: removed ? 'Desfazer' : '',
        onAction: removed ? () => store.restoreTimeLog(removed) : null
      });
    } else if (action === 'set-range') {
      setInsightsRange(target.dataset.range);
      renderCurrentView(store.state);
    } else if (action === 'copy-friend-code') {
      const code = store.state.profile?.friendCode;
      if (code) {
        await navigator.clipboard.writeText(code).catch(() => {});
        showToast(`Código ${code} copiado!`);
      }
    } else if (action === 'copy-group-code') {
      const code = target.dataset.code;
      if (code) {
        await navigator.clipboard.writeText(code).catch(() => {});
        showToast(`Convite ${code} copiado!`);
      }
    } else if (action === 'open-create-group') {
      openGroupModal();
    } else if (action === 'leave-group') {
      if (!window.confirm('Sair deste grupo?')) return;
      await store.leaveGroup(id);
      store.clearDetailSubscriptions();
      setActiveSocialDetail(null);
      showToast('Você saiu do grupo.');
    } else if (action === 'remove-friend') {
      await store.removeFriend(target.dataset.uid);
      store.clearDetailSubscriptions();
      setActiveSocialDetail(null);
      showToast('Amigo removido.');
    } else if (action === 'toggle-peer-expand') {
      setExpandedPeerUid(target.dataset.uid);
      renderCurrentView(store.state);
    } else if (action === 'open-friend-detail') {
      const fUid = target.dataset.uid;
      if (fUid) {
        store.subscribeFriendDetail(fUid);
        setActiveSocialDetail({ type: 'friend', uid: fUid });
        renderCurrentView(store.state);
      }
    } else if (action === 'open-group-detail') {
      if (e.target.closest('button[data-action="copy-group-code"]')) return;
      if (id) {
        store.subscribeGroupDetail(id);
        setActiveSocialDetail({ type: 'group', id });
        renderCurrentView(store.state);
      }
    } else if (action === 'close-social-detail') {
      store.clearDetailSubscriptions();
      setActiveSocialDetail(null);
      renderCurrentView(store.state);
    } else if (action === 'open-add-group-task') {
      const grp = store.state.groups.find((g) => g.id === id);
      const members = (grp?.memberUids || []).map((mUid) => {
        if (mUid === store.state.profile?.uid) {
          return { uid: mUid, displayName: `${store.state.profile?.displayName || 'Você'} (Você)` };
        }
        const fp = store.state.friendProfiles[mUid];
        return { uid: mUid, displayName: fp?.displayName || 'Membro' };
      });
      openGroupTaskModal(id, members);
    } else if (action === 'open-group-goal') {
      const grp = store.state.groups.find((g) => g.id === id);
      if (grp) openGroupGoalModal(grp);
    } else if (action === 'open-share-template') {
      openShareTemplateModal(id);
    } else if (action === 'set-group-range') {
      setGroupRankRange(target.dataset.range);
      renderCurrentView(store.state);
    } else if (action === 'import-group-template') {
      const tpl = store.state.activeGroupTemplates.find((t) => t.id === target.dataset.tplId);
      if (tpl) {
        await store.importGroupTemplate(tpl, { applyToday: false });
        showToast(`"${tpl.name}" salvo nos seus modelos!`);
      }
    } else if (action === 'apply-group-template') {
      const tpl = store.state.activeGroupTemplates.find((t) => t.id === target.dataset.tplId);
      if (tpl) {
        await store.importGroupTemplate(tpl, { applyToday: true });
        showToast(`"${tpl.name}" salvo e aplicado no seu dia!`);
      }
    } else if (action === 'delete-group-template') {
      await store.deleteGroupTemplate(target.dataset.groupId, target.dataset.tplId);
      showToast('Modelo removido da biblioteca do grupo.');
    } else if (action === 'open-add-group-cat') {
      openCategoryModal({ groupId: id });
    } else if (action === 'delete-group-cat') {
      await store.deleteGroupCategory(target.dataset.groupId, target.dataset.catId);
      showToast('Categoria do grupo removida.');
    } else if (action === 'toggle-group-task') {
      await store.toggleGroupTaskDone(target.dataset.groupId, target.dataset.taskId);
    } else if (action === 'delete-group-task') {
      await store.deleteGroupTask(target.dataset.groupId, target.dataset.taskId);
      showToast('Tarefa removida do grupo.');
    } else if (action === 'add-group-task-day') {
      const task = store.state.activeGroupTasks.find((t) => t.id === target.dataset.taskId);
      if (task) {
        await store.addGroupTaskToMyDay(target.dataset.groupId, task, { autoStart: false });
        showToast(`"${task.title}" adicionada ao seu dia!`);
      }
    } else if (action === 'start-group-task') {
      const task = store.state.activeGroupTasks.find((t) => t.id === target.dataset.taskId);
      if (task) {
        await store.addGroupTaskToMyDay(target.dataset.groupId, task, { autoStart: true });
        showToast(`Iniciada! O grupo já vê você em atividade.`);
      }
    } else if (action === 'cheer-friend') {
      await store.sendFriendCheer(target.dataset.uid, target.dataset.emoji || '👏');
      showToast('Incentivo enviado!');
    } else if (action === 'cheer-group') {
      await store.sendGroupCheer(id, target.dataset.emoji || '👏');
      showToast('Reação enviada no mural!');
    }
  });

  // Preserve selection when clicking WYSIWYG toolbar buttons
  document.getElementById('view-container')?.addEventListener('mousedown', (e) => {
    if (e.target.closest('[data-rich-cmd]')) {
      e.preventDefault();
    }
  });

  // Note editor WYSIWYG formatting toolbar clicks
  document.getElementById('view-container')?.addEventListener('click', (e) => {
    const richBtn = e.target.closest('[data-rich-cmd]');
    if (richBtn) {
      applyRichCommand(richBtn.dataset.richCmd);
    }
  });

  // Keyboard behavior inside WYSIWYG editor:
  // - Enter inside blockquote exits blockquote to normal line (Shift+Enter adds line break inside)
  // - Enter inside checklist row adds fresh unchecked row or exits if empty
  document.getElementById('view-container')?.addEventListener('keydown', (e) => {
    const editor = e.target.closest?.('#note-editor-wysiwyg');
    if (!editor || e.key !== 'Enter') return;

    const sel = window.getSelection();
    const anchorNode = sel?.anchorNode;
    if (!anchorNode) return;

    const quoteEl = findAncestorTag(anchorNode, 'BLOCKQUOTE', editor);
    if (quoteEl) {
      e.preventDefault();
      if (e.shiftKey) {
        document.execCommand('insertLineBreak', false);
      } else {
        exitBlockElementToNewLine(quoteEl, editor);
      }
      return;
    }

    const checkRow =
      anchorNode.nodeType === 3
        ? anchorNode.parentElement?.closest('.wysiwyg-check-row')
        : anchorNode.closest?.('.wysiwyg-check-row');
    if (checkRow && !e.shiftKey) {
      e.preventDefault();
      const text = checkRow.textContent.trim();
      if (!text) {
        const div = document.createElement('div');
        div.innerHTML = '<br>';
        checkRow.replaceWith(div);
        const range = document.createRange();
        range.setStart(div, 0);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } else {
        const nextRow = document.createElement('div');
        nextRow.className = 'wysiwyg-check-row';
        nextRow.innerHTML = '<input type="checkbox" /> <span></span>';
        checkRow.insertAdjacentElement('afterend', nextRow);
        const span = nextRow.querySelector('span');
        const range = document.createRange();
        range.setStart(span, 0);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });

  // Delegated checkbox & form submits in views
  document.getElementById('view-container')?.addEventListener('change', async (e) => {
    const target = e.target;
    if (target.dataset.action === 'toggle-subtask') {
      await store.toggleGoalSubtask(target.dataset.goalId, target.dataset.subId);
    } else if (target.dataset.action === 'toggle-block-ex') {
      await store.toggleBlockExercise(target.dataset.blockId, target.dataset.exId);
    } else if (target.dataset.action === 'toggle-share-titles') {
      await store.setShareTitles(target.checked);
      showToast(target.checked ? 'Títulos compartilhados no Social.' : 'Modo privado: apenas números compartilhados.');
    } else if (target.id === 'insights-date-picker' && target.value) {
      setInsightsRange('date', target.value);
      renderCurrentView(store.state);
    } else if (target.id === 'note-editor-category') {
      await saveCurrentNoteFromEditor({ silent: true });
    } else if (target.closest('#note-editor-wysiwyg') && target.type === 'checkbox') {
      if (noteAutoSaveTimer) clearTimeout(noteAutoSaveTimer);
      noteAutoSaveTimer = setTimeout(() => {
        saveCurrentNoteFromEditor({ silent: true });
      }, 450);
    }
  });

  // Live search filtering + WYSIWYG Note Editor auto-save
  document.getElementById('view-container')?.addEventListener('input', (e) => {
    const searchInput = e.target.closest('input[data-search-view]');
    if (searchInput) {
      setSearchQuery(searchInput.dataset.searchView, searchInput.value);
      renderCurrentView(store.state);
      return;
    }

    if (e.target.id === 'note-editor-title' || e.target.closest('#note-editor-wysiwyg')) {
      const wysiwyg = document.getElementById('note-editor-wysiwyg');
      const plain = stripHtmlToText(wysiwyg?.innerHTML || '');
      const words = plain ? plain.split(/\s+/).length : 0;
      const countsEl = document.getElementById('note-editor-counts');
      if (countsEl) {
        countsEl.textContent = `${words} palavra(s) · ${plain.length} caracteres`;
      }
      const statusEl = document.getElementById('note-editor-status');
      if (statusEl) statusEl.textContent = 'Alterações pendentes...';

      if (noteAutoSaveTimer) clearTimeout(noteAutoSaveTimer);
      noteAutoSaveTimer = setTimeout(() => {
        saveCurrentNoteFromEditor({ silent: true });
      }, 900);
    }
  });

  document.getElementById('view-container')?.addEventListener('submit', async (e) => {
    if (e.target.id === 'quick-add-inline-form') {
      e.preventDefault();
      const fd = new FormData(e.target);
      const title = String(fd.get('quickTitle') || '').trim();
      const category = String(fd.get('quickCategory') || 'projetos');
      const isTut = e.target.dataset.tutorial === 'true';
      if (!title) return;
      await store.addBlock({ title, category, plannedMinutes: 30, _isTutorial: isTut });
      e.target.dataset.tutorial = '';
      e.target.reset();
      showToast('Bloco adicionado!');
    } else if (e.target.classList.contains('inline-edit-form')) {
      e.preventDefault();
      const blockId = e.target.dataset.blockId;
      const input = e.target.querySelector('input[name="inlineTitle"]');
      const nextTitle = String(input?.value || '').trim();
      setInlineEditBlockId(null);
      if (blockId && nextTitle) {
        await store.updateBlock(blockId, { title: nextTitle });
        showToast('Título atualizado!');
      } else {
        renderCurrentView(store.state);
      }
    } else if (e.target.classList.contains('inline-note-form')) {
      e.preventDefault();
      const blockId = e.target.dataset.blockId;
      const input = e.target.querySelector('input[name="noteText"]');
      const notes = String(input?.value || '').trim();
      if (blockId) {
        await store.updateBlock(blockId, { notes });
        showToast(notes ? 'Nota salva!' : 'Nota removida.');
      }
    } else if (e.target.classList.contains('add-subtask-form')) {
      e.preventDefault();
      const input = e.target.querySelector('input[name="subtaskTitle"]');
      if (input && input.value.trim()) {
        await store.addGoalSubtask(e.target.dataset.goalId, input.value);
        input.value = '';
      }
    } else if (e.target.id === 'form-add-friend') {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const name = await store.addFriendByCode(fd.get('friendCode'));
        e.target.reset();
        showToast(`${name} adicionado aos amigos!`);
      } catch (err) {
        showToast(err?.message || 'Erro ao adicionar amigo.', { isError: true });
      }
    } else if (e.target.id === 'form-join-group') {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const groupName = await store.joinGroupByCode(fd.get('inviteCode'));
        e.target.reset();
        showToast(`Você entrou no grupo "${groupName}"!`);
      } catch (err) {
        showToast(err?.message || 'Erro ao entrar no grupo.', { isError: true });
      }
    } else if (e.target.id === 'form-friend-cheer') {
      e.preventDefault();
      const fd = new FormData(e.target);
      const msg = String(fd.get('cheerMsg') || '').trim();
      if (!msg) return;
      await store.sendFriendCheer(e.target.dataset.uid, '💬', msg);
      e.target.reset();
      showToast('Incentivo enviado!');
    } else if (e.target.id === 'form-group-cheer') {
      e.preventDefault();
      const fd = new FormData(e.target);
      const msg = String(fd.get('cheerMsg') || '').trim();
      if (!msg) return;
      await store.sendGroupCheer(e.target.dataset.id, '💬', msg);
      e.target.reset();
      showToast('Mensagem enviada no mural!');
    }
  });

  // Double-click to inline rename block title
  document.getElementById('view-container')?.addEventListener('dblclick', (e) => {
    const titleEl = e.target.closest('[data-inline-dblclick]');
    if (!titleEl) return;
    e.stopPropagation();
    setInlineEditBlockId(titleEl.dataset.inlineDblclick);
    renderCurrentView(store.state);
    document.querySelector('.inline-edit-form input[name="inlineTitle"]')?.select();
  });

  // Drag-and-drop reordering for day blocks
  let draggedBlockId = null;
  const viewContainer = document.getElementById('view-container');
  viewContainer?.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.block-card[data-block-id]');
    if (!card || e.target.closest('input, button, form')) {
      e.preventDefault();
      return;
    }
    draggedBlockId = card.dataset.blockId;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', draggedBlockId);
  });
  viewContainer?.addEventListener('dragover', (e) => {
    const card = e.target.closest('.block-card[data-block-id]');
    if (!card || !draggedBlockId || card.dataset.blockId === draggedBlockId) return;
    e.preventDefault();
    card.classList.add('is-drag-over');
  });
  viewContainer?.addEventListener('dragleave', (e) => {
    const card = e.target.closest('.block-card[data-block-id]');
    card?.classList.remove('is-drag-over');
  });
  viewContainer?.addEventListener('drop', async (e) => {
    const card = e.target.closest('.block-card[data-block-id]');
    if (!card || !draggedBlockId) return;
    e.preventDefault();
    card.classList.remove('is-drag-over');
    const targetId = card.dataset.blockId;
    if (targetId && targetId !== draggedBlockId) {
      await store.reorderBlock(draggedBlockId, targetId);
    }
    draggedBlockId = null;
  });
  viewContainer?.addEventListener('dragend', () => {
    draggedBlockId = null;
    document.querySelectorAll('.block-card.is-drag-over').forEach((el) => el.classList.remove('is-drag-over'));
  });

  // Delegated modal events
  document.getElementById('modal-body')?.addEventListener('click', async (e) => {
    const flowBtn = e.target.closest('[data-flow-action]');
    if (flowBtn) {
      const flowAction = flowBtn.dataset.flowAction;
      const nextId = flowBtn.dataset.nextId;
      if (flowAction === 'start-next' && nextId) {
        closeModal();
        await store.startBlockSession(nextId);
        showToast('Próxima atividade iniciada!');
      } else if (flowAction === 'break') {
        const mins = Number(flowBtn.dataset.min || 15);
        const nextBlock = nextId ? store.state.dayBlocks.find((b) => b.id === nextId) : null;
        store.startBreak(mins, nextBlock);
        closeModal();
        showToast(`Pausa de ${mins} min iniciada — alarme ligado!`);
      } else {
        closeModal();
      }
      return;
    }

    const autoRecBtn = e.target.closest('[data-autorec-choice]');
    if (autoRecBtn) {
      const choice = autoRecBtn.dataset.autorecChoice;
      if (choice === 'yes') {
        await store.setAutoApplyRecurring(true);
        showToast('Recorrentes automáticos ativados! (Alterável em ⚙ Configurações)');
      } else {
        await store.markRecurringPromptSeen();
        showToast('Ok! Você pode ativar quando quiser em ⚙ Configurações.');
      }
      closeModal();
      return;
    }

    const removeBtn = e.target.closest('[data-action="remove-routine-row"]');
    if (removeBtn) {
      const rows = document.querySelectorAll('.routine-block-row');
      if (rows.length > 1) {
        removeBtn.closest('.routine-block-row')?.remove();
      }
      return;
    }
    const removeExBtn = e.target.closest('[data-action="remove-ex-row"]');
    if (removeExBtn) {
      const rows = document.querySelectorAll('.workout-ex-row');
      if (rows.length > 1) {
        removeExBtn.closest('.workout-ex-row')?.remove();
      }
    }
  });

  document.getElementById('modal-body')?.addEventListener('submit', async (e) => {
    const form = e.target;
    if (
      ![
        'form-block',
        'form-routine',
        'form-goal',
        'form-workout',
        'form-note',
        'form-manual-log',
        'form-complete-time',
        'form-create-group',
        'form-group-task',
        'form-group-goal',
        'form-share-template',
        'form-create-category'
      ].includes(form.id)
    ) {
      return;
    }
    e.preventDefault();
    const fd = new FormData(form);

    if (form.id === 'form-block') {
      const editId = form.dataset.editId;
      const recType = String(fd.get('recurrenceType') || 'none');
      const recDays = fd.getAll('recurrenceDays').map(Number);
      const recurrence =
        recType !== 'none'
          ? {
              type: recType,
              days: recType === 'weekdays' ? recDays : [],
              intervalDays: recType === 'interval' ? Math.max(2, Number(fd.get('intervalDays') || 15)) : 1,
              startDate: String(fd.get('intervalStartDate') || getLocalDateKey())
            }
          : null;

      const payload = {
        title: String(fd.get('title') || ''),
        category: String(fd.get('category') || 'projetos'),
        plannedMinutes: Number(fd.get('plannedMinutes') || 0),
        scheduledTime: String(fd.get('scheduledTime') || ''),
        goalId: String(fd.get('goalId') || ''),
        workoutId: String(fd.get('workoutId') || ''),
        notes: String(fd.get('notes') || ''),
        recurrence
      };
      if (editId) {
        const nextStatus = String(fd.get('status') || '');
        await store.updateBlock(editId, {
          title: payload.title,
          category: payload.category,
          plannedMinutes: payload.plannedMinutes,
          scheduledTime: payload.scheduledTime,
          goalId: payload.goalId,
          workoutId: payload.workoutId,
          notes: payload.notes
        });
        if (nextStatus) {
          await store.setBlockStatus(editId, nextStatus);
        }
        showToast('Bloco atualizado!');
      } else {
        await store.addBlock(payload);
        showToast(recurrence ? 'Bloco e recorrência adicionados!' : 'Bloco adicionado!');
      }
      closeModal();
    } else if (form.id === 'form-workout') {
      const editId = form.dataset.editId;
      const rows = [...form.querySelectorAll('.workout-ex-row')];
      const exercises = rows
        .map((row) => ({
          id: row.dataset.exId || undefined,
          name: row.querySelector('[name="exName"]').value.trim(),
          prescription: row.querySelector('[name="exPresc"]').value.trim(),
          loadNote: row.querySelector('[name="exLoad"]').value.trim()
        }))
        .filter((ex) => ex.name);

      await store.saveWorkout({
        id: editId || undefined,
        name: String(fd.get('name') || ''),
        type: String(fd.get('type') || 'Treino'),
        estimatedMinutes: Number(fd.get('estimatedMinutes') || 45),
        notes: String(fd.get('notes') || ''),
        exercises
      });
      closeModal();
      showToast('Ficha de treino salva!');
    } else if (form.id === 'form-note') {
      const editId = form.dataset.editId;
      const existing = editId ? store.state.notes.find((n) => n.id === editId) : null;
      await store.saveNote({
        id: editId || undefined,
        createdAt: existing?.createdAt,
        aiFootnote: existing?.aiFootnote || '',
        title: String(fd.get('title') || ''),
        category: String(fd.get('category') || 'outros'),
        content: String(fd.get('content') || '')
      });
      closeModal();
      showToast('Nota salva!');
    } else if (form.id === 'form-routine') {
      const editId = form.dataset.editId;
      const isTut = form.dataset.tutorial === 'true';
      const rows = [...form.querySelectorAll('.routine-block-row')];
      const blocks = rows
        .map((row) => ({
          title: row.querySelector('[name="rTitle"]').value.trim(),
          category: row.querySelector('[name="rCat"]').value,
          plannedMinutes: Number(row.querySelector('[name="rMin"]').value || 30)
        }))
        .filter((b) => b.title);

      const schedType = String(fd.get('scheduleType') || 'none');
      const schedule = {
        type: schedType,
        days: schedType === 'weekdays' ? fd.getAll('scheduleDays').map(Number) : [],
        date: schedType === 'date' ? String(fd.get('scheduleDate') || '') : ''
      };

      await store.saveRoutine({
        id: editId || undefined,
        name: String(fd.get('name') || ''),
        description: String(fd.get('description') || ''),
        schedule,
        blocks,
        _isTutorial: isTut
      });
      closeModal();
      showToast('Rotina salva!');
    } else if (form.id === 'form-goal') {
      const editId = form.dataset.editId;
      const isTut = form.dataset.tutorial === 'true';
      const existing = editId ? store.state.goals.find((g) => g.id === editId) : null;
      const subtasksText = String(fd.get('subtasksText') || '');
      const subtasks = existing
        ? existing.subtasks || []
        : subtasksText
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .map(createSubtaskFromInput);

      const recType = String(fd.get('recurrenceType') || 'none');
      const recDays = fd.getAll('recurrenceDays').map(Number);
      const recurrence =
        recType !== 'none'
          ? {
              type: recType,
              days: recType === 'weekdays' ? recDays : [],
              intervalDays: recType === 'interval' ? Math.max(2, Number(fd.get('intervalDays') || 15)) : 1,
              startDate: String(fd.get('intervalStartDate') || getLocalDateKey())
            }
          : { type: 'none', days: [], intervalDays: 1, startDate: '' };

      await store.saveGoal({
        id: editId || undefined,
        createdAt: existing?.createdAt,
        aiFootnote: existing?.aiFootnote || '',
        title: String(fd.get('title') || ''),
        category: String(fd.get('category') || 'projetos'),
        sprint: String(fd.get('sprint') || ''),
        targetDate: String(fd.get('targetDate') || ''),
        notes: String(fd.get('notes') || ''),
        recurrence,
        subtasks,
        _isTutorial: existing ? Boolean(existing._isTutorial) : isTut
      });
      closeModal();
      showToast('Meta salva!');
    } else if (form.id === 'form-manual-log') {
      const editId = form.dataset.editId;
      const date = String(fd.get('date'));
      const startHM = String(fd.get('startHM'));
      const endHM = String(fd.get('endHM'));
      const startTime = new Date(`${date}T${startHM}:00`).getTime();
      let endTime = new Date(`${date}T${endHM}:00`).getTime();
      if (endTime <= startTime) {
        endTime += 24 * 60 * 60 * 1000;
      }
      const payload = {
        date,
        title: String(fd.get('title') || ''),
        category: String(fd.get('category') || 'projetos'),
        startTime,
        endTime
      };
      if (editId) {
        await store.updateTimeLog(editId, payload);
        showToast('Registro atualizado!');
      } else {
        await store.addManualLog(payload);
        showToast('Registro adicionado!');
      }
      closeModal();
    } else if (form.id === 'form-complete-time') {
      const blockId = form.dataset.blockId;
      const mode = form.dataset.mode || 'duration';
      const date = store.state.selectedDate || getLocalDateKey();
      const markDone = Boolean(fd.get('markDone'));

      let startTime;
      let endTime;

      if (mode === 'range') {
        const startHM = String(fd.get('startHM') || '09:00');
        const endHM = String(fd.get('endHM') || '10:00');
        startTime = new Date(`${date}T${startHM}:00`).getTime();
        endTime = new Date(`${date}T${endHM}:00`).getTime();
        if (endTime <= startTime) {
          endTime += 24 * 60 * 60 * 1000;
        }
      } else {
        const minutes = Math.max(1, Number(fd.get('durationMinutes') || 30));
        const endHM = String(fd.get('durationEndHM') || '').trim();
        endTime = endHM ? new Date(`${date}T${endHM}:00`).getTime() : Date.now();
        startTime = endTime - minutes * 60 * 1000;
      }

      await store.logBlockTime(blockId, { startTime, endTime, markDone });
      closeModal();
      showToast(markDone ? 'Bloco concluído com tempo registrado!' : 'Tempo registrado no bloco!');
    } else if (form.id === 'form-create-group') {
      try {
        const grp = await store.createGroup({ name: String(fd.get('name') || '') });
        closeModal();
        showToast(`Grupo "${grp.name}" criado! Convite: ${grp.inviteCode}`);
      } catch (err) {
        showToast(err?.message || 'Erro ao criar grupo.', { isError: true });
      }
    } else if (form.id === 'form-group-task') {
      const groupId = form.dataset.groupId;
      const assignedToUid = String(fd.get('assignedToUid') || '').trim();
      let assignedToName = '';
      if (assignedToUid) {
        if (assignedToUid === store.state.profile?.uid) {
          assignedToName = store.state.profile?.displayName || 'Você';
        } else {
          assignedToName = store.state.friendProfiles[assignedToUid]?.displayName || 'Membro';
        }
      }
      await store.saveGroupTask(groupId, {
        title: String(fd.get('title') || ''),
        category: String(fd.get('category') || 'projetos'),
        plannedMinutes: Number(fd.get('plannedMinutes') || 30),
        assignedToUid,
        assignedToName,
        notes: String(fd.get('notes') || '')
      });
      closeModal();
      showToast('Tarefa publicada no grupo!');
    } else if (form.id === 'form-group-goal') {
      const groupId = form.dataset.groupId;
      const hours = Number(fd.get('targetHours') || 10);
      await store.setGroupGoal(groupId, {
        title: String(fd.get('title') || ''),
        targetMinutes: Math.round(hours * 60)
      });
      closeModal();
      showToast('Meta coletiva atualizada!');
    } else if (form.id === 'form-share-template') {
      const groupId = form.dataset.groupId;
      const ref = String(fd.get('templateRef') || '');
      const [kind, sourceId] = ref.split(':');
      try {
        const shared = await store.shareTemplateToGroup(groupId, { kind, sourceId });
        closeModal();
        if (shared) showToast(`"${shared.name}" compartilhado com o grupo!`);
      } catch (err) {
        showToast(err?.message || 'Erro ao compartilhar.', { isError: true });
      }
    } else if (form.id === 'form-create-category') {
      const groupId = form.dataset.groupId;
      const label = String(fd.get('label') || '');
      const colorIdx = Number(fd.get('colorIdx') || 0);
      try {
        if (groupId) {
          const weight = Number(fd.get('weight') || 1.0);
          await store.saveGroupCategory(groupId, { label, weight, colorIdx });
          showToast('Categoria criada no grupo!');
        } else {
          await store.saveCustomCategory({ label, colorIdx });
          showToast('Categoria pessoal criada!');
        }
        closeModal();
      } catch (err) {
        showToast(err?.message || 'Erro ao criar categoria.', { isError: true });
      }
    }
  });

  // Online/offline listeners
  window.addEventListener('online', () => {
    store.setOnline(true);
    showToast('Conexão restabelecida — sincronizando...');
  });
  window.addEventListener('offline', () => {
    store.setOnline(false);
    showToast('Modo offline ativo (alterações salvas localmente).');
  });
}

function startApp() {
  applyTheme(getSavedTheme());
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

  checkRedirectAuthError().then((redirectErr) => {
    if (redirectErr) {
      showAuthError(redirectErr.message || 'Erro no retorno do login Google.');
    }
  });

  store.subscribe((state) => {
    renderCurrentView(state);
  });

  const runAlarmCheck = () => {
    checkAlarms(store.state, showToast, () => {
      if (!store.state.activeBreak?.nextBlockId) {
        store.clearBreak();
      }
    });
  };

  // Unlock Web Audio on first user interaction so background timers can play sound
  const handleFirstGesture = () => {
    unlockAudio();
  };
  document.addEventListener('pointerdown', handleFirstGesture, { passive: true });
  document.addEventListener('keydown', handleFirstGesture, { passive: true });

  // Catch up immediately when returning to tab or unlocking phone
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (store.state.activeSession || store.state.activeBreak) {
        updateActiveTimerDisplay(store.state);
      }
      runAlarmCheck();
    }
  });

  setInterval(() => {
    if (store.state.activeSession || store.state.activeBreak || document.querySelector('[data-live-since]')) {
      updateActiveTimerDisplay(store.state);
    }
    runAlarmCheck();
  }, 1000);

  subscribeAuth((user, err) => {
    currentUser = user;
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

      store.connectUser(user.uid, {
        displayName: user.displayName,
        email: user.email,
        photoURL: user.photoURL
      });
      updateTopbarAndBanner(store.state);
    } else {
      store.disconnect();
      appShell?.classList.add('hidden');
      authScreen?.classList.remove('hidden');
    }
  });
}

startApp();
