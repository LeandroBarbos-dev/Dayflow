import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  arrayUnion,
  arrayRemove,
  deleteField
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { getDb } from './firebase-service.js';
import {
  getLocalDateKey,
  shiftDateKey,
  generateId,
  generateShortCode,
  normalizeCategoryId,
  matchesRecurrence,
  CATEGORY_COLOR_PALETTE
} from './utils.js';
import { calculateDailyScore, calculateStreak } from './gamification.js';

function sanitizeCategory(cat) {
  const extra = typeof store !== 'undefined' ? store.getExtraCategories() : [];
  return normalizeCategoryId(cat, extra);
}

class DayflowStore {
  constructor() {
    this.uid = null;
    this.state = {
      selectedDate: getLocalDateKey(),
      dayBlocks: [],
      activeSession: null,
      activeBreak: null,
      timeLogs: [],
      routines: [],
      recurringBlocks: [],
      workouts: [],
      notes: [],
      goals: [],
      customCategories: [],
      groupCategoriesMap: {},
      profile: null,
      friendProfiles: {},
      groups: [],
      activeGroupTasks: [],
      activeGroupCheers: [],
      activeGroupTemplates: [],
      activeFriendCheers: [],
      preferences: {
        viewMode: typeof localStorage !== 'undefined' ? localStorage.getItem('dayflow_view_mode') || 'pages' : 'pages',
        autoApplyRecurring: false,
        recurringPromptSeen: false
      },
      fromCache: false,
      online: typeof navigator !== 'undefined' ? navigator.onLine : true
    };
    this.listeners = new Set();
    this.unsubscribes = [];
    this.unsubDay = null;
    this.peerUnsubs = new Map();
    this.groupCatUnsubs = new Map();
    this.detailUnsubs = [];
    this.syncTimer = null;
    this.userMeta = { displayName: 'Usuário', photoURL: '' };
  }

  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) {
      fn(this.state);
    }
  }

  setOnline(online) {
    this.state.online = online;
    this.emit();
  }

  connectUser(uid, userMeta = {}) {
    this.disconnect();
    this.uid = uid;
    this.userMeta = {
      displayName: userMeta.displayName || userMeta.email || 'Usuário',
      photoURL: userMeta.photoURL || ''
    };
    const db = getDb();
    if (!db || !uid) return;

    this.ensureProfile();
    this.subscribeDay(this.state.selectedDate);

    // Active session (real-time across PC & phone)
    const activeRef = doc(db, 'users', uid, 'meta', 'activeSession');
    this.unsubscribes.push(
      onSnapshot(activeRef, { includeMetadataChanges: true }, (snap) => {
        this.state.activeSession = snap.exists() ? snap.data() : null;
        this.state.fromCache = snap.metadata.fromCache;
        this.emit();
        this.schedulePublicSync();
      })
    );

    // Active break (real-time across PC & phone)
    const breakRef = doc(db, 'users', uid, 'meta', 'activeBreak');
    this.unsubscribes.push(
      onSnapshot(breakRef, (snap) => {
        const data = snap.exists() ? snap.data() : null;
        this.state.activeBreak = data;
        this.emit();
      })
    );

    // Time logs
    const logsQuery = query(
      collection(db, 'users', uid, 'timeLogs'),
      orderBy('startTime', 'desc'),
      limit(250)
    );
    this.unsubscribes.push(
      onSnapshot(logsQuery, (snap) => {
        this.state.timeLogs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
        this.schedulePublicSync();
      })
    );

    // Routines
    const routinesQuery = query(
      collection(db, 'users', uid, 'routines'),
      orderBy('name', 'asc')
    );
    this.unsubscribes.push(
      onSnapshot(routinesQuery, (snap) => {
        this.state.routines = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
      })
    );

    // Recurring blocks
    const recurringQuery = query(
      collection(db, 'users', uid, 'recurringBlocks'),
      orderBy('title', 'asc')
    );
    this.unsubscribes.push(
      onSnapshot(recurringQuery, (snap) => {
        this.state.recurringBlocks = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
      })
    );

    // Workouts (Fichas de treino)
    const workoutsQuery = query(
      collection(db, 'users', uid, 'workouts'),
      orderBy('name', 'asc')
    );
    this.unsubscribes.push(
      onSnapshot(workoutsQuery, (snap) => {
        this.state.workouts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
      })
    );

    // Notes (Área de notas leves)
    const notesQuery = query(
      collection(db, 'users', uid, 'notes'),
      orderBy('updatedAt', 'desc')
    );
    this.unsubscribes.push(
      onSnapshot(notesQuery, (snap) => {
        this.state.notes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
      })
    );

    // User Preferences (viewMode, autoApplyRecurring, recurringPromptSeen)
    const prefsRef = doc(db, 'users', uid, 'meta', 'preferences');
    this.unsubscribes.push(
      onSnapshot(prefsRef, (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const vm = data?.viewMode === 'scroll' ? 'scroll' : 'pages';
          this.state.preferences = {
            ...this.state.preferences,
            ...data,
            viewMode: vm,
            autoApplyRecurring: Boolean(data?.autoApplyRecurring),
            recurringPromptSeen: Boolean(data?.recurringPromptSeen)
          };
          try {
            localStorage.setItem('dayflow_view_mode', vm);
          } catch {
            // ignore storage errors
          }
          this.emit();
          if (this.state.preferences.autoApplyRecurring) {
            this.maybeAutoApplyRecurring();
          }
        }
      })
    );

    // Goals & Sprints
    const goalsQuery = query(
      collection(db, 'users', uid, 'goals'),
      orderBy('createdAt', 'desc')
    );
    this.unsubscribes.push(
      onSnapshot(goalsQuery, (snap) => {
        this.state.goals = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
      })
    );

    // Own public profile
    const profileRef = doc(db, 'profiles', uid);
    this.unsubscribes.push(
      onSnapshot(profileRef, (snap) => {
        if (snap.exists()) {
          this.state.profile = snap.data();
          this.refreshPeerListeners();
          this.emit();
        }
      })
    );

    // Custom personal categories (weight: 0)
    const customCatQuery = query(
      collection(db, 'users', uid, 'customCategories'),
      orderBy('label', 'asc')
    );
    this.unsubscribes.push(
      onSnapshot(customCatQuery, (snap) => {
        this.state.customCategories = snap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
          weight: 0,
          scope: 'personal'
        }));
        this.emit();
      })
    );

    // Groups I belong to
    const groupsQuery = query(
      collection(db, 'groups'),
      where('memberUids', 'array-contains', uid)
    );
    this.unsubscribes.push(
      onSnapshot(groupsQuery, (snap) => {
        this.state.groups = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.refreshPeerListeners();
        this.refreshGroupCategoryListeners();
        this.emit();
      })
    );
  }

  getExtraCategories() {
    const groupCats = Object.values(this.state.groupCategoriesMap || {}).flat();
    return [...(this.state.customCategories || []), ...groupCats];
  }

  sanitizeCat(cat) {
    return normalizeCategoryId(cat, this.getExtraCategories());
  }

  refreshGroupCategoryListeners() {
    const db = getDb();
    if (!db || !this.uid) return;
    const activeIds = new Set(this.state.groups.map((g) => g.id));

    for (const [gid, unsub] of this.groupCatUnsubs.entries()) {
      if (!activeIds.has(gid)) {
        unsub();
        this.groupCatUnsubs.delete(gid);
        const nextMap = { ...this.state.groupCategoriesMap };
        delete nextMap[gid];
        this.state.groupCategoriesMap = nextMap;
      }
    }

    for (const g of this.state.groups) {
      if (this.groupCatUnsubs.has(g.id)) continue;
      const q = query(collection(db, 'groups', g.id, 'categories'), orderBy('label', 'asc'));
      const unsub = onSnapshot(q, (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...d.data(),
          groupId: g.id,
          groupName: g.name,
          scope: 'group'
        }));
        this.state.groupCategoriesMap = {
          ...this.state.groupCategoriesMap,
          [g.id]: list
        };
        this.emit();
      });
      this.groupCatUnsubs.set(g.id, unsub);
    }
  }

  async saveCustomCategory({ label, colorIdx = 0 }) {
    const db = getDb();
    if (!db || !this.uid) return null;
    const cleanLabel = String(label || '').trim();
    if (!cleanLabel) throw new Error('Informe o nome da categoria.');
    const palette = CATEGORY_COLOR_PALETTE[colorIdx % CATEGORY_COLOR_PALETTE.length] || CATEGORY_COLOR_PALETTE[0];
    const id = generateId('cat');
    const payload = {
      id,
      label: cleanLabel,
      color: palette.color,
      bg: palette.bg,
      weight: 0,
      scope: 'personal',
      createdAt: Date.now()
    };
    await setDoc(doc(db, 'users', this.uid, 'customCategories', id), payload);
    return payload;
  }

  async deleteCustomCategory(catId) {
    const db = getDb();
    if (!db || !this.uid || !catId) return;
    await deleteDoc(doc(db, 'users', this.uid, 'customCategories', catId));
  }

  async saveGroupCategory(groupId, { label, weight = 1.0, colorIdx = 0 }) {
    const db = getDb();
    if (!db || !this.uid || !groupId) return null;
    const cleanLabel = String(label || '').trim();
    if (!cleanLabel) throw new Error('Informe o nome da categoria.');
    const palette = CATEGORY_COLOR_PALETTE[colorIdx % CATEGORY_COLOR_PALETTE.length] || CATEGORY_COLOR_PALETTE[0];
    const id = generateId('gcat');
    const payload = {
      id,
      label: cleanLabel,
      color: palette.color,
      bg: palette.bg,
      weight: Number(weight) || 1.0,
      scope: 'group',
      groupId,
      createdBy: this.uid,
      createdAt: Date.now()
    };
    await setDoc(doc(db, 'groups', groupId, 'categories', id), payload);
    return payload;
  }

  async deleteGroupCategory(groupId, catId) {
    const db = getDb();
    if (!db || !this.uid || !groupId || !catId) return;
    await deleteDoc(doc(db, 'groups', groupId, 'categories', catId));
  }

  subscribeDay(dateKey) {
    if (this.unsubDay) {
      this.unsubDay();
      this.unsubDay = null;
    }
    this.state.selectedDate = dateKey;
    const db = getDb();
    if (!db || !this.uid) {
      this.emit();
      return;
    }

    const dayRef = doc(db, 'users', this.uid, 'days', dateKey);
    this.unsubDay = onSnapshot(dayRef, { includeMetadataChanges: true }, (snap) => {
      const data = snap.exists() ? snap.data() : null;
      const blocks = Array.isArray(data?.blocks) ? [...data.blocks] : [];
      blocks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      this.state.dayBlocks = blocks;
      this.state.fromCache = snap.metadata.fromCache;
      this.emit();
      if (dateKey === getLocalDateKey()) {
        this.schedulePublicSync();
        if (this.state.preferences.autoApplyRecurring) {
          this.maybeAutoApplyRecurring();
        }
      }
    });
  }

  disconnect() {
    if (this.syncTimer) {
      clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.unsubDay) {
      this.unsubDay();
      this.unsubDay = null;
    }
    this.unsubscribes.forEach((u) => u());
    this.unsubscribes = [];
    for (const unsub of this.peerUnsubs.values()) {
      unsub();
    }
    this.peerUnsubs.clear();
    for (const unsub of this.groupCatUnsubs.values()) {
      unsub();
    }
    this.groupCatUnsubs.clear();
    this.clearDetailSubscriptions();
    this.uid = null;
    this.state.dayBlocks = [];
    this.state.activeSession = null;
    this.state.timeLogs = [];
    this.state.routines = [];
    this.state.recurringBlocks = [];
    this.state.workouts = [];
    this.state.notes = [];
    this.state.goals = [];
    this.state.customCategories = [];
    this.state.groupCategoriesMap = {};
    this.state.profile = null;
    this.state.friendProfiles = {};
    this.state.groups = [];
    this.emit();
  }

  setDate(dateKey) {
    this.subscribeDay(dateKey);
  }

  async getDayBlocks(dateKey) {
    const db = getDb();
    if (!db || !this.uid) return [];
    if (dateKey === this.state.selectedDate) {
      return [...this.state.dayBlocks];
    }
    const snap = await getDoc(doc(db, 'users', this.uid, 'days', dateKey));
    const blocks = snap.exists() && Array.isArray(snap.data()?.blocks) ? [...snap.data().blocks] : [];
    blocks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return blocks;
  }

  async saveDayBlocks(blocks, dateKey = this.state.selectedDate) {
    const db = getDb();
    if (!db || !this.uid) return;
    const normalized = blocks.map((b, idx) => ({ ...b, order: idx }));
    const dayRef = doc(db, 'users', this.uid, 'days', dateKey);
    await setDoc(
      dayRef,
      {
        date: dateKey,
        blocks: normalized,
        updatedAt: Date.now()
      },
      { merge: true }
    );
  }

  async addBlock(
    {
      title,
      category = 'projetos',
      plannedMinutes = 30,
      scheduledTime = '',
      goalId = '',
      workoutId = '',
      notes = '',
      aiFootnote = '',
      recurringId = '',
      recurrence = null
    },
    dateKey = this.state.selectedDate
  ) {
    const current = await this.getDayBlocks(dateKey);
    let savedRecurringId = recurringId || '';

    if (recurrence && recurrence.type && recurrence.type !== 'none' && !savedRecurringId) {
      const saved = await this.saveRecurringBlock({
        title,
        category,
        plannedMinutes,
        notes,
        recurrence
      });
      savedRecurringId = saved?.id || '';
    }

    const newBlock = {
      id: generateId('blk'),
      title: title.trim(),
      category: sanitizeCategory(category),
      plannedMinutes: Number(plannedMinutes) || 0,
      scheduledTime: String(scheduledTime || '').trim(),
      status: 'pending',
      wasPostponed: false,
      order: current.length,
      goalId: goalId || '',
      workoutId: workoutId || '',
      groupId: arguments[0]?.groupId || '',
      groupTaskId: arguments[0]?.groupTaskId || '',
      exerciseProgress: {},
      notes: (notes || '').trim(),
      aiFootnote: (aiFootnote || '').trim(),
      recurringId: savedRecurringId,
      _isTutorial: Boolean(arguments[0]?._isTutorial)
    };
    await this.saveDayBlocks([...current, newBlock], dateKey);
    return newBlock;
  }

  async updateBlock(blockId, patch, dateKey = this.state.selectedDate) {
    const current = await this.getDayBlocks(dateKey);
    const updated = current.map((b) =>
      b.id === blockId ? { ...b, ...patch } : b
    );
    await this.saveDayBlocks(updated, dateKey);
  }

  async deleteBlock(blockId) {
    const removed = this.state.dayBlocks.find((b) => b.id === blockId) || null;
    if (this.state.activeSession?.blockId === blockId) {
      await this.clearActiveSession();
    }
    const filtered = this.state.dayBlocks.filter((b) => b.id !== blockId);
    await this.saveDayBlocks(filtered);
    return removed;
  }

  async restoreBlock(block, dateKey = this.state.selectedDate) {
    if (!block) return;
    const current = await this.getDayBlocks(dateKey);
    if (current.some((b) => b.id === block.id)) return;
    const list = [...current];
    const insertAt = Math.min(Math.max(0, block.order ?? list.length), list.length);
    list.splice(insertAt, 0, block);
    await this.saveDayBlocks(list, dateKey);
  }

  async moveBlock(blockId, direction) {
    const list = [...this.state.dayBlocks];
    const idx = list.findIndex((b) => b.id === blockId);
    if (idx === -1) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const [item] = list.splice(idx, 1);
    list.splice(targetIdx, 0, item);
    await this.saveDayBlocks(list);
  }

  async reorderBlock(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const list = [...this.state.dayBlocks];
    const fromIdx = list.findIndex((b) => b.id === fromId);
    const toIdx = list.findIndex((b) => b.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [item] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, item);
    await this.saveDayBlocks(list);
  }

  async duplicateBlock(blockId) {
    const list = [...this.state.dayBlocks];
    const idx = list.findIndex((b) => b.id === blockId);
    if (idx === -1) return;
    const orig = list[idx];
    const copy = {
      ...orig,
      id: generateId('blk'),
      status: 'pending'
    };
    list.splice(idx + 1, 0, copy);
    await this.saveDayBlocks(list);
  }

  async postponeBlockToTomorrow(blockId) {
    const block = this.state.dayBlocks.find((b) => b.id === blockId);
    if (!block) return null;

    if (this.state.activeSession?.blockId === blockId) {
      await this.stopActiveSession({ markDone: false });
    }

    const fromDateKey = this.state.selectedDate;
    const prevStatus = block.status || 'pending';
    const tomorrowKey = shiftDateKey(fromDateKey, 1);
    const targetBlocks = await this.getDayBlocks(tomorrowKey);
    const existingTomorrow = targetBlocks.find(
      (b) => b.title.trim().toLowerCase() === block.title.trim().toLowerCase()
    );

    let addedBlockId = existingTomorrow?.id || '';
    if (!existingTomorrow) {
      addedBlockId = generateId('blk');
      const nextCopy = {
        ...block,
        id: addedBlockId,
        status: 'pending',
        wasPostponed: true,
        order: targetBlocks.length
      };
      await this.saveDayBlocks([...targetBlocks, nextCopy], tomorrowKey);
    }

    await this.updateBlock(
      blockId,
      {
        status: 'postponed',
        postponedToDate: tomorrowKey,
        postponedCopyId: addedBlockId
      },
      fromDateKey
    );
    return { fromDateKey, tomorrowKey, addedBlockId, prevStatus };
  }

  async cancelPostponeBlock(blockId, meta = null) {
    const fromDateKey = meta?.fromDateKey || this.state.selectedDate;
    const currentBlocks = await this.getDayBlocks(fromDateKey);
    const block = currentBlocks.find((b) => b.id === blockId);
    if (!block) return false;

    const tomorrowKey = meta?.tomorrowKey || block.postponedToDate || shiftDateKey(fromDateKey, 1);
    const copyId = meta?.addedBlockId || block.postponedCopyId || '';
    const restoreStatus = meta?.prevStatus || 'pending';

    if (tomorrowKey && copyId) {
      const targetBlocks = await this.getDayBlocks(tomorrowKey);
      const filtered = targetBlocks.filter((b) => b.id !== copyId);
      if (filtered.length !== targetBlocks.length) {
        await this.saveDayBlocks(filtered, tomorrowKey);
      }
    }

    await this.updateBlock(
      blockId,
      {
        status: restoreStatus,
        postponedToDate: '',
        postponedCopyId: ''
      },
      fromDateKey
    );
    return true;
  }

  async pullPendingFromYesterday() {
    const yesterdayKey = shiftDateKey(this.state.selectedDate, -1);
    const yesterdayBlocks = await this.getDayBlocks(yesterdayKey);
    const pendingYesterday = yesterdayBlocks.filter(
      (b) => b.status === 'pending' || b.status === 'postponed'
    );
    if (pendingYesterday.length === 0) return 0;

    const existingTitles = new Set(
      this.state.dayBlocks.map((b) => b.title.trim().toLowerCase())
    );
    const toAdd = pendingYesterday
      .filter((b) => !existingTitles.has(b.title.trim().toLowerCase()))
      .map((b) => ({
        id: generateId('blk'),
        title: b.title,
        category: sanitizeCategory(b.category),
        plannedMinutes: Number(b.plannedMinutes) || 0,
        status: 'pending',
        order: 0,
        goalId: b.goalId || '',
        notes: b.notes || '',
        aiFootnote: b.aiFootnote || '',
        recurringId: b.recurringId || ''
      }));

    if (toAdd.length === 0) return 0;
    await this.saveDayBlocks([...this.state.dayBlocks, ...toAdd], this.state.selectedDate);
    return toAdd.length;
  }

  async setBlockStatus(blockId, status) {
    const allowed = new Set(['pending', 'done', 'postponed', 'cancelled']);
    if (!allowed.has(status)) return;
    if (this.state.activeSession?.blockId === blockId) {
      if (status === 'cancelled') {
        await this.clearActiveSession();
      } else {
        await this.stopActiveSession({ markDone: status === 'done' });
      }
    }
    await this.updateBlock(blockId, { status });
  }

  async toggleBlockDone(blockId) {
    const block = this.state.dayBlocks.find((b) => b.id === blockId);
    if (!block) return;
    const nextStatus = block.status === 'done' ? 'pending' : 'done';
    await this.setBlockStatus(blockId, nextStatus);
  }

  async startBlockSession(blockId) {
    const db = getDb();
    if (!db || !this.uid) return;

    if (this.state.activeSession) {
      await this.stopActiveSession({ markDone: false });
    }

    const block = this.state.dayBlocks.find((b) => b.id === blockId);
    if (!block) return;

    await this.updateBlock(blockId, { status: 'active' });

    const startTime = Date.now();
    this.clearBreak();
    const activeRef = doc(db, 'users', this.uid, 'meta', 'activeSession');
    await setDoc(activeRef, {
      blockId: block.id,
      date: this.state.selectedDate,
      title: block.title,
      category: block.category,
      plannedMinutes: Number(block.plannedMinutes) || 0,
      groupId: block.groupId || '',
      groupTaskId: block.groupTaskId || '',
      startTime
    });

    if (block.groupId && block.groupTaskId) {
      await this.setGroupTaskActiveMember(block.groupId, block.groupTaskId, startTime);
    }
  }

  getNextPendingBlock(excludeBlockId = null) {
    return (
      this.state.dayBlocks.find(
        (b) => b.status === 'pending' && b.id !== excludeBlockId
      ) || null
    );
  }

  async startBreak(minutes = 15, nextBlock = null) {
    const mins = Math.max(1, Number(minutes) || 15);
    const brk = {
      id: generateId('brk'),
      minutes: mins,
      startTime: Date.now(),
      endTime: Date.now() + mins * 60 * 1000,
      nextBlockId: nextBlock?.id || '',
      nextBlockTitle: nextBlock?.title || ''
    };
    this.state.activeBreak = brk;
    this.emit();
    const db = getDb();
    if (db && this.uid) {
      await setDoc(doc(db, 'users', this.uid, 'meta', 'activeBreak'), brk).catch(() => {});
    }
    return brk;
  }

  async clearBreak() {
    if (!this.state.activeBreak) return;
    this.state.activeBreak = null;
    this.emit();
    const db = getDb();
    if (db && this.uid) {
      await deleteDoc(doc(db, 'users', this.uid, 'meta', 'activeBreak')).catch(() => {});
    }
  }

  async clearActiveSession() {
    const db = getDb();
    if (!db || !this.uid) return;
    const session = this.state.activeSession;
    if (session?.groupId && session?.groupTaskId) {
      await this.clearGroupTaskActiveMember(session.groupId, session.groupTaskId);
    }
    await deleteDoc(doc(db, 'users', this.uid, 'meta', 'activeSession'));
  }

  async stopActiveSession({ markDone = true } = {}) {
    const db = getDb();
    const session = this.state.activeSession;
    if (!db || !this.uid || !session) return;

    const endTime = Date.now();
    const durationSeconds = Math.max(1, Math.round((endTime - session.startTime) / 1000));
    const logId = generateId('log');
    const sessionDate = session.date || getLocalDateKey();

    await setDoc(doc(db, 'users', this.uid, 'timeLogs', logId), {
      id: logId,
      date: sessionDate,
      blockId: session.blockId || '',
      title: session.title,
      category: sanitizeCategory(session.category),
      startTime: session.startTime,
      endTime,
      durationSeconds,
      createdAt: endTime
    });

    if (session.groupId && session.groupTaskId && markDone) {
      await updateDoc(doc(db, 'groups', session.groupId, 'tasks', session.groupTaskId), {
        completedBy: arrayUnion(this.uid),
        updatedAt: Date.now()
      }).catch(() => {});
    }

    await this.clearActiveSession();

    // Update block status even if the user is currently viewing a different date!
    if (session.blockId) {
      await this.updateBlock(
        session.blockId,
        { status: markDone ? 'done' : 'pending' },
        sessionDate
      );
    }
  }

  async addManualLog({ date, title, category, startTime, endTime, blockId = '' }) {
    const db = getDb();
    if (!db || !this.uid) return;
    const durationSeconds = Math.max(60, Math.round((endTime - startTime) / 1000));
    const logId = generateId('log');
    await setDoc(doc(db, 'users', this.uid, 'timeLogs', logId), {
      id: logId,
      date,
      blockId: blockId || '',
      title: title.trim(),
      category: sanitizeCategory(category),
      startTime,
      endTime,
      durationSeconds,
      createdAt: Date.now()
    });
  }

  async logBlockTime(blockId, { startTime, endTime, markDone = true }) {
    const block = this.state.dayBlocks.find((b) => b.id === blockId);
    if (!block) return;

    if (this.state.activeSession?.blockId === blockId) {
      await this.clearActiveSession();
    }

    await this.addManualLog({
      date: this.state.selectedDate,
      title: block.title,
      category: block.category,
      startTime,
      endTime,
      blockId: block.id
    });

    if (markDone) {
      await this.updateBlock(blockId, { status: 'done' });
    }
  }

  async updateTimeLog(logId, { date, title, category, startTime, endTime }) {
    const db = getDb();
    if (!db || !this.uid) return;
    const existing = this.state.timeLogs.find((l) => l.id === logId);
    const durationSeconds = Math.max(60, Math.round((endTime - startTime) / 1000));
    await setDoc(
      doc(db, 'users', this.uid, 'timeLogs', logId),
      {
        id: logId,
        blockId: existing?.blockId || '',
        createdAt: existing?.createdAt || Date.now(),
        date,
        title: title.trim(),
        category: sanitizeCategory(category),
        startTime,
        endTime,
        durationSeconds,
        updatedAt: Date.now()
      },
      { merge: true }
    );
  }

  async deleteTimeLog(logId) {
    const db = getDb();
    if (!db || !this.uid) return null;
    const removed = this.state.timeLogs.find((l) => l.id === logId) || null;
    await deleteDoc(doc(db, 'users', this.uid, 'timeLogs', logId));
    return removed;
  }

  async restoreTimeLog(log) {
    const db = getDb();
    if (!db || !this.uid || !log?.id) return;
    await setDoc(doc(db, 'users', this.uid, 'timeLogs', log.id), log);
  }

  async applyRoutineToDay(routineId) {
    const routine = this.state.routines.find((r) => r.id === routineId);
    if (!routine || !Array.isArray(routine.blocks)) return 0;
    const startOrder = this.state.dayBlocks.length;
    const newBlocks = routine.blocks.map((b, idx) => ({
      id: generateId('blk'),
      title: b.title,
      category: sanitizeCategory(b.category),
      plannedMinutes: Number(b.plannedMinutes) || 30,
      status: 'pending',
      order: startOrder + idx,
      goalId: '',
      notes: ''
    }));
    await this.saveDayBlocks([...this.state.dayBlocks, ...newBlocks]);
    return newBlocks.length;
  }

  async saveRoutine(routine) {
    const db = getDb();
    if (!db || !this.uid) return;
    const id = routine.id || generateId('rtn');
    const sched = routine.schedule || { type: 'none', days: [], date: '' };
    await setDoc(doc(db, 'users', this.uid, 'routines', id), {
      id,
      name: routine.name.trim(),
      description: (routine.description || '').trim(),
      schedule: {
        type: sched.type || 'none',
        days: Array.isArray(sched.days) ? sched.days.map(Number) : [],
        date: String(sched.date || '').trim()
      },
      blocks: (routine.blocks || []).map((b) => ({
        title: String(b.title || '').trim(),
        category: sanitizeCategory(b.category),
        plannedMinutes: Number(b.plannedMinutes) || 30
      })).filter((b) => b.title),
      _isTutorial: Boolean(routine._isTutorial),
      updatedAt: Date.now()
    });
  }

  getScheduledRoutinesForDate(dateKey = this.state.selectedDate) {
    return this.state.routines.filter((r) => {
      const s = r.schedule;
      if (!s || s.type === 'none') return false;
      if (s.type === 'date') return s.date === dateKey;
      if (s.type === 'weekdays') return matchesRecurrence({ type: 'weekdays', days: s.days }, dateKey);
      return false;
    });
  }

  async deleteRoutine(routineId) {
    const db = getDb();
    if (!db || !this.uid) return;
    await deleteDoc(doc(db, 'users', this.uid, 'routines', routineId));
  }

  async saveRecurringBlock(item) {
    const db = getDb();
    if (!db || !this.uid) return null;
    const id = item.id || generateId('rec');
    const payload = {
      id,
      title: String(item.title || '').trim(),
      category: sanitizeCategory(item.category),
      plannedMinutes: Number(item.plannedMinutes) || 30,
      notes: String(item.notes || '').trim(),
      recurrence: {
        type: item.recurrence?.type || 'daily',
        days: Array.isArray(item.recurrence?.days) ? item.recurrence.days.map(Number) : [],
        intervalDays: Number(item.recurrence?.intervalDays) || 1,
        startDate: item.recurrence?.startDate || getLocalDateKey()
      },
      updatedAt: Date.now()
    };
    await setDoc(doc(db, 'users', this.uid, 'recurringBlocks', id), payload);
    return payload;
  }

  async deleteRecurringBlock(recurringId) {
    const db = getDb();
    if (!db || !this.uid) return;
    await deleteDoc(doc(db, 'users', this.uid, 'recurringBlocks', recurringId));
  }

  getDueRecurringBlocks(dateKey = this.state.selectedDate) {
    const existingIds = new Set(this.state.dayBlocks.map((b) => b.recurringId).filter(Boolean));
    const existingTitles = new Set(
      this.state.dayBlocks.map((b) => b.title.trim().toLowerCase())
    );
    return this.state.recurringBlocks.filter(
      (r) =>
        matchesRecurrence(r.recurrence, dateKey) &&
        !existingIds.has(r.id) &&
        !existingTitles.has(r.title.trim().toLowerCase())
    );
  }

  async applyDueRecurringBlocks(dateKey = this.state.selectedDate) {
    const due = this.getDueRecurringBlocks(dateKey);
    if (due.length === 0) return 0;
    const startOrder = this.state.dayBlocks.length;
    const toAdd = due.map((r, idx) => ({
      id: generateId('blk'),
      title: r.title,
      category: sanitizeCategory(r.category),
      plannedMinutes: Number(r.plannedMinutes) || 30,
      status: 'pending',
      order: startOrder + idx,
      goalId: '',
      notes: r.notes || '',
      aiFootnote: '',
      recurringId: r.id
    }));
    await this.saveDayBlocks([...this.state.dayBlocks, ...toAdd], dateKey);
    return toAdd.length;
  }

  async saveGoal(goal) {
    const db = getDb();
    if (!db || !this.uid) return;
    const id = goal.id || generateId('gol');
    await setDoc(doc(db, 'users', this.uid, 'goals', id), {
      id,
      title: goal.title.trim(),
      category: sanitizeCategory(goal.category),
      sprint: (goal.sprint || '').trim(),
      targetDate: goal.targetDate || '',
      notes: (goal.notes || '').trim(),
      aiFootnote: (goal.aiFootnote || '').trim(),
      recurrence: goal.recurrence && goal.recurrence.type && goal.recurrence.type !== 'none'
        ? {
            type: goal.recurrence.type,
            days: Array.isArray(goal.recurrence.days) ? goal.recurrence.days.map(Number) : [],
            intervalDays: Number(goal.recurrence.intervalDays) || 1,
            startDate: goal.recurrence.startDate || getLocalDateKey()
          }
        : { type: 'none', days: [], intervalDays: 1, startDate: '' },
      subtasks: (goal.subtasks || []).map((st) => ({
        id: st.id || generateId('sub'),
        title: String(st.title || '').trim(),
        done: Boolean(st.done)
      })).filter((st) => st.title),
      _isTutorial: Boolean(goal._isTutorial),
      createdAt: goal.createdAt || Date.now(),
      updatedAt: Date.now()
    });
  }

  async deleteGoal(goalId) {
    const db = getDb();
    if (!db || !this.uid) return;
    await deleteDoc(doc(db, 'users', this.uid, 'goals', goalId));
  }

  async toggleGoalSubtask(goalId, subtaskId) {
    const goal = this.state.goals.find((g) => g.id === goalId);
    if (!goal) return;
    const subtasks = (goal.subtasks || []).map((st) =>
      st.id === subtaskId ? { ...st, done: !st.done } : st
    );
    await this.saveGoal({ ...goal, subtasks });
  }

  async addGoalSubtask(goalId, title) {
    const goal = this.state.goals.find((g) => g.id === goalId);
    if (!goal || !title.trim()) return;
    const subtasks = [
      ...(goal.subtasks || []),
      { id: generateId('sub'), title: title.trim(), done: false }
    ];
    await this.saveGoal({ ...goal, subtasks });
  }

  async deleteGoalSubtask(goalId, subtaskId) {
    const goal = this.state.goals.find((g) => g.id === goalId);
    if (!goal) return;
    const subtasks = (goal.subtasks || []).filter((st) => st.id !== subtaskId);
    await this.saveGoal({ ...goal, subtasks });
  }

  /* Preferences (View Mode, Auto-Apply Recurring) */
  async setViewMode(mode) {
    const vm = mode === 'scroll' ? 'scroll' : 'pages';
    this.state.preferences = { ...this.state.preferences, viewMode: vm };
    try {
      localStorage.setItem('dayflow_view_mode', vm);
    } catch {
      // ignore
    }
    this.emit();
    const db = getDb();
    if (!db || !this.uid) return;
    await setDoc(
      doc(db, 'users', this.uid, 'meta', 'preferences'),
      { viewMode: vm, updatedAt: Date.now() },
      { merge: true }
    );
  }

  async setAutoApplyRecurring(enabled) {
    const val = Boolean(enabled);
    this.state.preferences = {
      ...this.state.preferences,
      autoApplyRecurring: val,
      recurringPromptSeen: true
    };
    this.emit();
    const db = getDb();
    if (!db || !this.uid) return;
    await setDoc(
      doc(db, 'users', this.uid, 'meta', 'preferences'),
      { autoApplyRecurring: val, recurringPromptSeen: true, updatedAt: Date.now() },
      { merge: true }
    );
    if (val) {
      await this.maybeAutoApplyRecurring();
    }
  }

  async markRecurringPromptSeen() {
    this.state.preferences = { ...this.state.preferences, recurringPromptSeen: true };
    const db = getDb();
    if (!db || !this.uid) return;
    await setDoc(
      doc(db, 'users', this.uid, 'meta', 'preferences'),
      { recurringPromptSeen: true, updatedAt: Date.now() },
      { merge: true }
    );
  }

  async maybeAutoApplyRecurring() {
    if (!this.uid || !this.state.preferences.autoApplyRecurring) return;
    const todayKey = getLocalDateKey();
    if (this.state.selectedDate !== todayKey) return;
    const due = this.getDueRecurringBlocks(todayKey);
    if (due.length > 0 && !this._autoApplying) {
      this._autoApplying = true;
      try {
        await this.applyDueRecurringBlocks(todayKey);
      } finally {
        this._autoApplying = false;
      }
    }
  }

  async updateWorkoutExerciseLoad(workoutId, exerciseId, newLoadNote) {
    const workout = this.state.workouts.find((w) => w.id === workoutId);
    if (!workout) return;
    const exercises = (workout.exercises || []).map((ex) =>
      ex.id === exerciseId ? { ...ex, loadNote: String(newLoadNote || '').trim() } : ex
    );
    await this.saveWorkout({ ...workout, exercises });
  }

  /* Workouts (Fichas de Treino + Sub-Exercícios) */
  async saveWorkout(workout) {
    const db = getDb();
    if (!db || !this.uid) return null;
    const id = workout.id || generateId('wrk');
    const exercises = (workout.exercises || [])
      .map((ex) => ({
        id: ex.id || generateId('ex'),
        name: String(ex.name || '').trim(),
        prescription: String(ex.prescription || '').trim(),
        loadNote: String(ex.loadNote || '').trim()
      }))
      .filter((ex) => ex.name);

    const payload = {
      id,
      name: String(workout.name || '').trim(),
      type: String(workout.type || 'Treino').trim(),
      estimatedMinutes: Number(workout.estimatedMinutes) || 45,
      notes: String(workout.notes || '').trim(),
      exercises,
      updatedAt: Date.now()
    };
    await setDoc(doc(db, 'users', this.uid, 'workouts', id), payload);
    return payload;
  }

  async deleteWorkout(workoutId) {
    const db = getDb();
    if (!db || !this.uid) return;
    await deleteDoc(doc(db, 'users', this.uid, 'workouts', workoutId));
  }

  async addWorkoutToDay(workoutId, dateKey = this.state.selectedDate) {
    const workout = this.state.workouts.find((w) => w.id === workoutId);
    if (!workout) return null;
    return this.addBlock(
      {
        title: workout.name,
        category: 'saude',
        plannedMinutes: workout.estimatedMinutes || 45,
        workoutId: workout.id,
        notes: workout.notes || ''
      },
      dateKey
    );
  }

  async toggleBlockExercise(blockId, exerciseId) {
    const block = this.state.dayBlocks.find((b) => b.id === blockId);
    if (!block) return;
    const current = { ...(block.exerciseProgress || {}) };
    current[exerciseId] = !current[exerciseId];
    await this.updateBlock(blockId, { exerciseProgress: current });
  }

  /* Notes (Área leve de Notas — WYSIWYG + plain text) */
  async saveNote(note) {
    const db = getDb();
    if (!db || !this.uid) return null;
    const id = note.id || generateId('nte');
    const now = Date.now();
    const payload = {
      id,
      title: String(note.title || '').trim(),
      category: sanitizeCategory(note.category || 'outros'),
      content: String(note.content || '').trim(),
      contentHtml: String(note.contentHtml || '').trim(),
      aiFootnote: String(note.aiFootnote || '').trim(),
      createdAt: note.createdAt || now,
      updatedAt: now
    };
    await setDoc(doc(db, 'users', this.uid, 'notes', id), payload);
    return payload;
  }

  async deleteNote(noteId) {
    const db = getDb();
    if (!db || !this.uid) return;
    await deleteDoc(doc(db, 'users', this.uid, 'notes', noteId));
  }

  /* =========================================================
     SOCIAL: Profiles, Friends, Groups & Anti-Cheat Score Sync
     ========================================================= */
  async ensureProfile() {
    const db = getDb();
    if (!db || !this.uid) return;
    const profileRef = doc(db, 'profiles', this.uid);
    const snap = await getDoc(profileRef);

    if (!snap.exists()) {
      const friendCode = generateShortCode(6);
      const initial = {
        uid: this.uid,
        displayName: this.userMeta.displayName,
        photoURL: this.userMeta.photoURL,
        friendCode,
        shareTitles: true,
        friends: [],
        todayDate: getLocalDateKey(),
        todayPoints: 0,
        todayMinutes: 0,
        todayDoneCount: 0,
        todayTotalCount: 0,
        streak: 0,
        activeTitle: '',
        publicBlocks: [],
        updatedAt: Date.now()
      };
      await setDoc(profileRef, initial);
      await setDoc(doc(db, 'friendCodes', friendCode), {
        uid: this.uid,
        displayName: this.userMeta.displayName
      });
      this.state.profile = initial;
    } else {
      const existing = snap.data();
      if (!existing.friendCode) {
        const friendCode = generateShortCode(6);
        await setDoc(profileRef, { friendCode }, { merge: true });
        await setDoc(doc(db, 'friendCodes', friendCode), {
          uid: this.uid,
          displayName: this.userMeta.displayName
        });
      }
    }
    this.schedulePublicSync();
  }

  refreshPeerListeners() {
    const db = getDb();
    if (!db || !this.uid) return;

    const neededUids = new Set(this.state.profile?.friends || []);
    for (const g of this.state.groups) {
      for (const mUid of g.memberUids || []) {
        if (mUid !== this.uid) neededUids.add(mUid);
      }
    }

    // Remove stale listeners
    for (const [peerUid, unsub] of this.peerUnsubs.entries()) {
      if (!neededUids.has(peerUid)) {
        unsub();
        this.peerUnsubs.delete(peerUid);
        delete this.state.friendProfiles[peerUid];
      }
    }

    // Add missing listeners
    for (const peerUid of neededUids) {
      if (this.peerUnsubs.has(peerUid)) continue;
      const unsub = onSnapshot(doc(db, 'profiles', peerUid), (snap) => {
        if (snap.exists()) {
          this.state.friendProfiles = {
            ...this.state.friendProfiles,
            [peerUid]: snap.data()
          };
          this.emit();
        }
      });
      this.peerUnsubs.set(peerUid, unsub);
    }
  }

  schedulePublicSync() {
    if (!this.uid) return;
    if (this.syncTimer) clearTimeout(this.syncTimer);
    this.syncTimer = setTimeout(() => {
      this.syncPublicProfile().catch((err) => console.warn('Public sync error:', err));
    }, 650);
  }

  async syncPublicProfile() {
    const db = getDb();
    if (!db || !this.uid) return;

    const todayKey = getLocalDateKey();
    const todayBlocks = await this.getDayBlocks(todayKey);
    const extraCats = this.getExtraCategories();
    const score = calculateDailyScore(todayBlocks, this.state.timeLogs, todayKey, extraCats);
    const streak = calculateStreak(this.state.timeLogs, todayKey);
    const shareTitles = this.state.profile?.shareTitles !== false;

    // 7-day real time & points (anti-cheat capped per day)
    let weeklyMinutes = 0;
    let weeklyPoints = 0;
    for (let i = 0; i < 7; i++) {
      const dk = shiftDateKey(todayKey, -i);
      const dayScore =
        dk === todayKey
          ? score
          : calculateDailyScore([], this.state.timeLogs, dk, extraCats);
      weeklyMinutes += dayScore.totalMinutes;
      weeklyPoints += dayScore.totalPoints;
    }

    const activeScope = todayBlocks.filter((b) => b.status !== 'cancelled');
    const publicBlocks = shareTitles
      ? activeScope.slice(0, 12).map((b) => ({
          title: b.title,
          category: b.category,
          status: b.status,
          adherence: score.detailsByBlockId[b.id]?.adherence || 'none'
        }))
      : [];

    const activeTitle =
      shareTitles && this.state.activeSession?.title ? this.state.activeSession.title : '';

    const effectiveName = this.state.profile?.customDisplayName || this.userMeta.displayName;

    await setDoc(
      doc(db, 'profiles', this.uid),
      {
        uid: this.uid,
        displayName: effectiveName,
        photoURL: this.userMeta.photoURL,
        todayDate: todayKey,
        todayPoints: score.totalPoints,
        todayMinutes: score.totalMinutes,
        todayDoneCount: score.completedCount,
        todayTotalCount: activeScope.length,
        onTimeCount: score.onTimeCount,
        weeklyPoints,
        weeklyMinutes,
        streak,
        activeTitle,
        publicBlocks,
        updatedAt: Date.now()
      },
      { merge: true }
    );
  }

  async setCustomDisplayName(nickname) {
    const db = getDb();
    if (!db || !this.uid) return;
    const clean = String(nickname || '').trim().slice(0, 28);
    const effective = clean || this.userMeta.displayName;
    await setDoc(
      doc(db, 'profiles', this.uid),
      { customDisplayName: clean, displayName: effective },
      { merge: true }
    );
    if (this.state.profile?.friendCode) {
      await setDoc(
        doc(db, 'friendCodes', this.state.profile.friendCode),
        { uid: this.uid, displayName: effective },
        { merge: true }
      );
    }
  }

  /* Interactive Tutorial Sample Creation & Full Cleanup */
  hasTutorialItems() {
    return (
      this.state.dayBlocks.some((b) => b._isTutorial) ||
      this.state.goals.some((g) => g._isTutorial) ||
      this.state.routines.some((r) => r._isTutorial)
    );
  }

  async createTutorialSampleBlock() {
    const todayKey = getLocalDateKey();
    const current = await this.getDayBlocks(todayKey);
    if (current.some((b) => b._isTutorial)) return current.find((b) => b._isTutorial);
    const sampleBlock = {
      id: generateId('tutblk'),
      title: 'Exemplo: Sessão de Foco',
      category: 'estudos',
      plannedMinutes: 25,
      scheduledTime: '',
      status: 'pending',
      wasPostponed: false,
      order: current.length,
      goalId: '',
      workoutId: '',
      groupId: '',
      groupTaskId: '',
      exerciseProgress: {},
      notes: 'Clique aqui para ver estados, chips de tempo e notas rápidas.',
      aiFootnote: '',
      recurringId: '',
      _isTutorial: true
    };
    await this.saveDayBlocks([...current, sampleBlock], todayKey);
    return sampleBlock;
  }

  async createTutorialSampleGoal() {
    if (this.state.goals.some((g) => g._isTutorial)) return;
    const db = getDb();
    if (!db || !this.uid) return;
    const goalId = generateId('tutgol');
    await setDoc(doc(db, 'users', this.uid, 'goals', goalId), {
      id: goalId,
      title: 'Exemplo: Meta da Semana',
      category: 'projetos',
      sprint: 'Sprint Tutorial',
      targetDate: '',
      notes: 'Quebre metas em submetas menores.',
      aiFootnote: '',
      recurrence: { type: 'none', days: [], intervalDays: 1, startDate: '' },
      subtasks: [
        { id: generateId('sub'), title: 'Conhecer o fluxo do dia', done: true },
        { id: generateId('sub'), title: 'Testar o cronômetro ou ⏱', done: false }
      ],
      _isTutorial: true,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });
  }

  async keepTutorialItems() {
    const todayKey = getLocalDateKey();
    const current = await this.getDayBlocks(todayKey);
    if (current.some((b) => b._isTutorial)) {
      await this.saveDayBlocks(
        current.map((b) => {
          const copy = { ...b };
          delete copy._isTutorial;
          return copy;
        }),
        todayKey
      );
    }
    for (const g of this.state.goals.filter((x) => x._isTutorial)) {
      const copy = { ...g };
      delete copy._isTutorial;
      await this.saveGoal(copy);
    }
    for (const r of this.state.routines.filter((x) => x._isTutorial)) {
      const copy = { ...r };
      delete copy._isTutorial;
      await this.saveRoutine(copy);
    }
  }

  async cleanupTutorialItems() {
    const db = getDb();
    if (!db || !this.uid) return;
    const todayKey = getLocalDateKey();
    const current = await this.getDayBlocks(todayKey);
    const tutorialBlockIds = new Set(current.filter((b) => b._isTutorial).map((b) => b.id));

    if (this.state.activeSession && tutorialBlockIds.has(this.state.activeSession.blockId)) {
      await this.clearActiveSession();
    }

    const cleanedBlocks = current.filter((b) => !b._isTutorial);
    if (cleanedBlocks.length !== current.length) {
      await this.saveDayBlocks(cleanedBlocks, todayKey);
    }

    for (const g of this.state.goals.filter((x) => x._isTutorial)) {
      await this.deleteGoal(g.id);
    }
    for (const r of this.state.routines.filter((x) => x._isTutorial)) {
      await this.deleteRoutine(r.id);
    }
    for (const l of this.state.timeLogs.filter((x) => tutorialBlockIds.has(x.blockId))) {
      await this.deleteTimeLog(l.id);
    }
  }

  async setShareTitles(enabled) {
    const db = getDb();
    if (!db || !this.uid) return;
    await setDoc(
      doc(db, 'profiles', this.uid),
      { shareTitles: Boolean(enabled) },
      { merge: true }
    );
    await this.syncPublicProfile();
  }

  async addFriendByCode(rawCode) {
    const db = getDb();
    if (!db || !this.uid) throw new Error('Faça login primeiro.');
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) throw new Error('Digite o código do amigo.');

    const codeSnap = await getDoc(doc(db, 'friendCodes', code));
    if (!codeSnap.exists()) {
      throw new Error('Código de amigo não encontrado.');
    }
    const targetUid = codeSnap.data().uid;
    if (!targetUid || targetUid === this.uid) {
      throw new Error('Você não pode adicionar seu próprio código.');
    }

    await updateDoc(doc(db, 'profiles', this.uid), {
      friends: arrayUnion(targetUid)
    });
    return codeSnap.data().displayName || 'Amigo';
  }

  async removeFriend(friendUid) {
    const db = getDb();
    if (!db || !this.uid) return;
    await updateDoc(doc(db, 'profiles', this.uid), {
      friends: arrayRemove(friendUid)
    });
  }

  async createGroup({ name }) {
    const db = getDb();
    if (!db || !this.uid) throw new Error('Faça login primeiro.');
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Informe um nome para o grupo.');

    const groupId = generateId('grp');
    const inviteCode = generateShortCode(6);
    const groupData = {
      id: groupId,
      name: cleanName,
      inviteCode,
      createdBy: this.uid,
      memberUids: [this.uid],
      createdAt: Date.now()
    };

    await setDoc(doc(db, 'groups', groupId), groupData);
    await setDoc(doc(db, 'groupInvites', inviteCode), {
      groupId,
      name: cleanName,
      createdBy: this.uid
    });
    return groupData;
  }

  async joinGroupByCode(rawCode) {
    const db = getDb();
    if (!db || !this.uid) throw new Error('Faça login primeiro.');
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) throw new Error('Digite o código do grupo.');

    const invSnap = await getDoc(doc(db, 'groupInvites', code));
    if (!invSnap.exists()) {
      throw new Error('Código de grupo não encontrado.');
    }
    const { groupId, name } = invSnap.data();
    await updateDoc(doc(db, 'groups', groupId), {
      memberUids: arrayUnion(this.uid)
    });
    return name || 'Grupo';
  }

  async leaveGroup(groupId) {
    const db = getDb();
    if (!db || !this.uid) return;
    await updateDoc(doc(db, 'groups', groupId), {
      memberUids: arrayRemove(this.uid)
    });
  }

  clearDetailSubscriptions() {
    this.detailUnsubs.forEach((u) => u());
    this.detailUnsubs = [];
    this.state.activeGroupTasks = [];
    this.state.activeGroupCheers = [];
    this.state.activeGroupTemplates = [];
    this.state.activeFriendCheers = [];
  }

  subscribeGroupDetail(groupId) {
    this.clearDetailSubscriptions();
    const db = getDb();
    if (!db || !groupId) return;

    const tasksQ = query(
      collection(db, 'groups', groupId, 'tasks'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    this.detailUnsubs.push(
      onSnapshot(tasksQ, (snap) => {
        this.state.activeGroupTasks = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
      })
    );

    const cheersQ = query(
      collection(db, 'groups', groupId, 'cheers'),
      orderBy('createdAt', 'desc'),
      limit(30)
    );
    this.detailUnsubs.push(
      onSnapshot(cheersQ, (snap) => {
        this.state.activeGroupCheers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
      })
    );

    const templatesQ = query(
      collection(db, 'groups', groupId, 'templates'),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    this.detailUnsubs.push(
      onSnapshot(templatesQ, (snap) => {
        this.state.activeGroupTemplates = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
      })
    );
  }

  subscribeFriendDetail(friendUid) {
    this.clearDetailSubscriptions();
    const db = getDb();
    if (!db || !friendUid) return;

    const cheersQ = query(
      collection(db, 'profiles', friendUid, 'cheers'),
      orderBy('createdAt', 'desc'),
      limit(20)
    );
    this.detailUnsubs.push(
      onSnapshot(cheersQ, (snap) => {
        this.state.activeFriendCheers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
      })
    );
  }

  async saveGroupTask(groupId, task) {
    const db = getDb();
    if (!db || !this.uid || !groupId) return;
    const id = task.id || generateId('gtask');
    await setDoc(doc(db, 'groups', groupId, 'tasks', id), {
      id,
      title: String(task.title || '').trim(),
      category: sanitizeCategory(task.category || 'projetos'),
      plannedMinutes: Number(task.plannedMinutes) || 30,
      notes: String(task.notes || '').trim(),
      assignedToUid: String(task.assignedToUid || '').trim(),
      assignedToName: String(task.assignedToName || '').trim(),
      createdBy: task.createdBy || this.uid,
      createdByName: task.createdByName || this.userMeta.displayName,
      completedBy: Array.isArray(task.completedBy) ? task.completedBy : [],
      createdAt: task.createdAt || Date.now(),
      updatedAt: Date.now()
    });
  }

  async toggleGroupTaskDone(groupId, taskId) {
    const db = getDb();
    if (!db || !this.uid || !groupId) return;
    const task = this.state.activeGroupTasks.find((t) => t.id === taskId);
    if (!task) return;
    const doneSet = new Set(task.completedBy || []);
    if (doneSet.has(this.uid)) {
      doneSet.delete(this.uid);
    } else {
      doneSet.add(this.uid);
    }
    await updateDoc(doc(db, 'groups', groupId, 'tasks', taskId), {
      completedBy: [...doneSet],
      updatedAt: Date.now()
    });
  }

  async deleteGroupTask(groupId, taskId) {
    const db = getDb();
    if (!db || !this.uid || !groupId) return;
    await deleteDoc(doc(db, 'groups', groupId, 'tasks', taskId));
  }

  async addGroupTaskToMyDay(groupId, task, { autoStart = false } = {}) {
    if (!task) return null;
    const existing = this.state.dayBlocks.find((b) => b.groupTaskId === task.id);
    const block =
      existing ||
      (await this.addBlock({
        title: task.title,
        category: task.category || 'projetos',
        plannedMinutes: task.plannedMinutes || 30,
        groupId,
        groupTaskId: task.id,
        notes: task.notes || `Desafio do grupo (${task.createdByName || 'grupo'})`
      }));

    if (autoStart && block) {
      await this.startBlockSession(block.id);
    }
    return block;
  }

  async setGroupTaskActiveMember(groupId, taskId, startTime = Date.now()) {
    const db = getDb();
    if (!db || !this.uid || !groupId || !taskId) return;
    await updateDoc(doc(db, 'groups', groupId, 'tasks', taskId), {
      [`activeSessions.${this.uid}`]: {
        uid: this.uid,
        displayName: this.userMeta.displayName,
        photoURL: this.userMeta.photoURL || '',
        startTime
      }
    }).catch(() => {});
  }

  async clearGroupTaskActiveMember(groupId, taskId) {
    const db = getDb();
    if (!db || !this.uid || !groupId || !taskId) return;
    await updateDoc(doc(db, 'groups', groupId, 'tasks', taskId), {
      [`activeSessions.${this.uid}`]: deleteField()
    }).catch(() => {});
  }

  async sendGroupCheer(groupId, emoji = '👏', message = '') {
    const db = getDb();
    if (!db || !this.uid || !groupId) return;
    const id = generateId('chr');
    await setDoc(doc(db, 'groups', groupId, 'cheers', id), {
      id,
      fromUid: this.uid,
      fromName: this.userMeta.displayName,
      emoji,
      message: String(message || '').trim(),
      createdAt: Date.now()
    });
  }

  async sendFriendCheer(friendUid, emoji = '👏', message = '') {
    const db = getDb();
    if (!db || !this.uid || !friendUid) return;
    const id = generateId('chr');
    await setDoc(doc(db, 'profiles', friendUid, 'cheers', id), {
      id,
      fromUid: this.uid,
      fromName: this.userMeta.displayName,
      emoji,
      message: String(message || '').trim(),
      createdAt: Date.now()
    });
  }

  async setGroupGoal(groupId, { title, targetMinutes }) {
    const db = getDb();
    if (!db || !this.uid || !groupId) return;
    const cleanTitle = String(title || '').trim();
    const mins = Math.max(30, Number(targetMinutes) || 600);
    await updateDoc(doc(db, 'groups', groupId), {
      collectiveGoal: cleanTitle ? { title: cleanTitle, targetMinutes: mins } : deleteField(),
      updatedAt: Date.now()
    });
  }

  async shareTemplateToGroup(groupId, { kind, sourceId }) {
    const db = getDb();
    if (!db || !this.uid || !groupId || !sourceId) return null;

    let payload = null;
    if (kind === 'workout') {
      const w = this.state.workouts.find((x) => x.id === sourceId);
      if (!w) throw new Error('Ficha de treino não encontrada.');
      payload = {
        kind: 'workout',
        name: w.name,
        description: w.type || 'Treino',
        estimatedMinutes: w.estimatedMinutes || 45,
        notes: w.notes || '',
        exercises: w.exercises || []
      };
    } else {
      const r = this.state.routines.find((x) => x.id === sourceId);
      if (!r) throw new Error('Rotina não encontrada.');
      payload = {
        kind: 'routine',
        name: r.name,
        description: r.description || '',
        blocks: r.blocks || []
      };
    }

    const id = generateId('gtpl');
    await setDoc(doc(db, 'groups', groupId, 'templates', id), {
      id,
      ...payload,
      sharedByUid: this.uid,
      sharedByName: this.userMeta.displayName,
      createdAt: Date.now()
    });
    return payload;
  }

  async importGroupTemplate(template, { applyToday = false } = {}) {
    if (!template) return null;
    if (template.kind === 'workout') {
      const saved = await this.saveWorkout({
        name: template.name,
        type: template.description || 'Treino',
        estimatedMinutes: template.estimatedMinutes || 45,
        notes: template.notes || '',
        exercises: (template.exercises || []).map((ex) => ({
          name: ex.name,
          prescription: ex.prescription || '',
          loadNote: ex.loadNote || ''
        }))
      });
      if (applyToday && saved) {
        await this.addWorkoutToDay(saved.id);
      }
      return saved;
    }

    const routineId = generateId('rtn');
    await this.saveRoutine({
      id: routineId,
      name: template.name,
      description: template.description || '',
      blocks: template.blocks || []
    });
    if (applyToday) {
      await this.applyRoutineToDay(routineId);
    }
    return { id: routineId, name: template.name };
  }

  async deleteGroupTemplate(groupId, tplId) {
    const db = getDb();
    if (!db || !this.uid || !groupId || !tplId) return;
    await deleteDoc(doc(db, 'groups', groupId, 'templates', tplId));
  }

  /**
   * Applies a structured AI plan (from Gemini direct or external AI JSON import).
   * Supports: dayBlocks (append or replace), routines (create), goals (create).
   */
  async applyAIPlan(plan, { replaceTodayPending = false } = {}) {
    const summary = { blocks: 0, routines: 0, goals: 0 };

    if (Array.isArray(plan.dayBlocks) && plan.dayBlocks.length > 0) {
      const baseBlocks = replaceTodayPending
        ? this.state.dayBlocks.filter((b) => b.status === 'done' || b.status === 'active')
        : [...this.state.dayBlocks];

      const mapped = plan.dayBlocks
        .filter((b) => b && String(b.title || '').trim())
        .map((b, idx) => ({
          id: generateId('blk'),
          title: String(b.title).trim(),
          category: sanitizeCategory(b.category),
          plannedMinutes: Number(b.plannedMinutes) || 30,
          status: 'pending',
          order: baseBlocks.length + idx,
          goalId: b.goalId || '',
          notes: String(b.notes || '').trim()
        }));

      if (mapped.length > 0) {
        await this.saveDayBlocks([...baseBlocks, ...mapped], this.state.selectedDate);
        summary.blocks = mapped.length;
      }
    }

    if (Array.isArray(plan.routines) && plan.routines.length > 0) {
      for (const r of plan.routines) {
        if (!r || !String(r.name || '').trim()) continue;
        await this.saveRoutine({
          name: r.name,
          description: r.description || '',
          blocks: Array.isArray(r.blocks) ? r.blocks : []
        });
        summary.routines += 1;
      }
    }

    if (Array.isArray(plan.goals) && plan.goals.length > 0) {
      for (const g of plan.goals) {
        if (!g || !String(g.title || '').trim()) continue;
        const subtasks = Array.isArray(g.subtasks)
          ? g.subtasks.map((st) =>
              typeof st === 'string'
                ? { id: generateId('sub'), title: st, done: false }
                : { id: generateId('sub'), title: String(st?.title || ''), done: Boolean(st?.done) }
            )
          : [];
        await this.saveGoal({
          title: g.title,
          category: g.category || 'projetos',
          sprint: g.sprint || '',
          targetDate: g.targetDate || '',
          subtasks
        });
        summary.goals += 1;
      }
    }

    return summary;
  }

  /**
   * Builds a portable JSON backup of current state.
   */
  exportBackup() {
    return {
      version: 3,
      exportedAt: new Date().toISOString(),
      selectedDate: this.state.selectedDate,
      dayBlocks: this.state.dayBlocks,
      routines: this.state.routines,
      recurringBlocks: this.state.recurringBlocks,
      workouts: this.state.workouts,
      notes: this.state.notes,
      goals: this.state.goals,
      timeLogs: this.state.timeLogs
    };
  }

  async importBackup(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('Arquivo de backup inválido.');
    }
    const counts = { blocks: 0, routines: 0, goals: 0, logs: 0, workouts: 0, notes: 0 };

    if (Array.isArray(data.dayBlocks) && data.dayBlocks.length > 0) {
      const targetDate = data.selectedDate || this.state.selectedDate;
      await this.saveDayBlocks(data.dayBlocks, targetDate);
      counts.blocks = data.dayBlocks.length;
    }

    if (Array.isArray(data.routines)) {
      for (const r of data.routines) {
        if (r?.name) {
          await this.saveRoutine(r);
          counts.routines += 1;
        }
      }
    }

    if (Array.isArray(data.workouts)) {
      for (const w of data.workouts) {
        if (w?.name) {
          await this.saveWorkout(w);
          counts.workouts += 1;
        }
      }
    }

    if (Array.isArray(data.notes)) {
      for (const n of data.notes) {
        if (n?.title) {
          await this.saveNote(n);
          counts.notes += 1;
        }
      }
    }

    if (Array.isArray(data.goals)) {
      for (const g of data.goals) {
        if (g?.title) {
          await this.saveGoal(g);
          counts.goals += 1;
        }
      }
    }

    if (Array.isArray(data.timeLogs)) {
      const db = getDb();
      if (db && this.uid) {
        for (const l of data.timeLogs) {
          if (l?.title && l?.startTime && l?.endTime) {
            const id = l.id || generateId('log');
            await setDoc(doc(db, 'users', this.uid, 'timeLogs', id), {
              ...l,
              id,
              category: sanitizeCategory(l.category)
            });
            counts.logs += 1;
          }
        }
      }
    }

    return counts;
  }
}

export const store = new DayflowStore();
