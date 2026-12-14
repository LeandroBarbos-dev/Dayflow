import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  limit
} from 'https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js';
import { getDb } from './firebase-service.js';
import { getLocalDateKey, generateId } from './utils.js';

class DayflowStore {
  constructor() {
    this.uid = null;
    this.state = {
      selectedDate: getLocalDateKey(),
      dayBlocks: [],
      activeSession: null,
      timeLogs: [],
      routines: [],
      goals: [],
      fromCache: false,
      online: typeof navigator !== 'undefined' ? navigator.onLine : true
    };
    this.listeners = new Set();
    this.unsubscribes = [];
    this.unsubDay = null;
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

  connectUser(uid) {
    this.disconnect();
    this.uid = uid;
    const db = getDb();
    if (!db || !uid) return;

    this.subscribeDay(this.state.selectedDate);

    // Active session (real-time across PC & phone)
    const activeRef = doc(db, 'users', uid, 'meta', 'activeSession');
    this.unsubscribes.push(
      onSnapshot(activeRef, { includeMetadataChanges: true }, (snap) => {
        this.state.activeSession = snap.exists() ? snap.data() : null;
        this.state.fromCache = snap.metadata.fromCache;
        this.emit();
      })
    );

    // Time logs
    const logsQuery = query(
      collection(db, 'users', uid, 'timeLogs'),
      orderBy('startTime', 'desc'),
      limit(200)
    );
    this.unsubscribes.push(
      onSnapshot(logsQuery, (snap) => {
        this.state.timeLogs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        this.emit();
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
    });
  }

  disconnect() {
    if (this.unsubDay) {
      this.unsubDay();
      this.unsubDay = null;
    }
    this.unsubscribes.forEach((u) => u());
    this.unsubscribes = [];
    this.uid = null;
    this.state.dayBlocks = [];
    this.state.activeSession = null;
    this.state.timeLogs = [];
    this.state.routines = [];
    this.state.goals = [];
    this.emit();
  }

  setDate(dateKey) {
    this.subscribeDay(dateKey);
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

  async addBlock({ title, category = 'projetos', plannedMinutes = 30, goalId = '', notes = '' }) {
    const newBlock = {
      id: generateId('blk'),
      title: title.trim(),
      category,
      plannedMinutes: Number(plannedMinutes) || 0,
      status: 'pending',
      order: this.state.dayBlocks.length,
      goalId: goalId || '',
      notes: notes.trim()
    };
    await this.saveDayBlocks([...this.state.dayBlocks, newBlock]);
    return newBlock;
  }

  async updateBlock(blockId, patch) {
    const updated = this.state.dayBlocks.map((b) =>
      b.id === blockId ? { ...b, ...patch } : b
    );
    await this.saveDayBlocks(updated);
  }

  async deleteBlock(blockId) {
    if (this.state.activeSession?.blockId === blockId) {
      await this.clearActiveSession();
    }
    const filtered = this.state.dayBlocks.filter((b) => b.id !== blockId);
    await this.saveDayBlocks(filtered);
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

  async toggleBlockDone(blockId) {
    const block = this.state.dayBlocks.find((b) => b.id === blockId);
    if (!block) return;
    const nextStatus = block.status === 'done' ? 'pending' : 'done';
    await this.updateBlock(blockId, { status: nextStatus });
  }

  async startBlockSession(blockId) {
    const db = getDb();
    if (!db || !this.uid) return;

    // If another session is already running, pause & log it first
    if (this.state.activeSession) {
      await this.stopActiveSession({ markDone: false });
    }

    const block = this.state.dayBlocks.find((b) => b.id === blockId);
    if (!block) return;

    await this.updateBlock(blockId, { status: 'active' });

    const activeRef = doc(db, 'users', this.uid, 'meta', 'activeSession');
    await setDoc(activeRef, {
      blockId: block.id,
      date: this.state.selectedDate,
      title: block.title,
      category: block.category,
      startTime: Date.now()
    });
  }

  async clearActiveSession() {
    const db = getDb();
    if (!db || !this.uid) return;
    await deleteDoc(doc(db, 'users', this.uid, 'meta', 'activeSession'));
  }

  async stopActiveSession({ markDone = true } = {}) {
    const db = getDb();
    const session = this.state.activeSession;
    if (!db || !this.uid || !session) return;

    const endTime = Date.now();
    const durationSeconds = Math.max(1, Math.round((endTime - session.startTime) / 1000));
    const logId = generateId('log');

    await setDoc(doc(db, 'users', this.uid, 'timeLogs', logId), {
      id: logId,
      date: session.date || getLocalDateKey(),
      blockId: session.blockId || '',
      title: session.title,
      category: session.category || 'outros',
      startTime: session.startTime,
      endTime,
      durationSeconds,
      createdAt: endTime
    });

    await this.clearActiveSession();

    // Update block status if we are viewing that day
    if (session.blockId && session.date === this.state.selectedDate) {
      await this.updateBlock(session.blockId, {
        status: markDone ? 'done' : 'pending'
      });
    }
  }

  async addManualLog({ date, title, category, startTime, endTime }) {
    const db = getDb();
    if (!db || !this.uid) return;
    const durationSeconds = Math.max(60, Math.round((endTime - startTime) / 1000));
    const logId = generateId('log');
    await setDoc(doc(db, 'users', this.uid, 'timeLogs', logId), {
      id: logId,
      date,
      blockId: '',
      title: title.trim(),
      category,
      startTime,
      endTime,
      durationSeconds,
      createdAt: Date.now()
    });
  }

  async deleteTimeLog(logId) {
    const db = getDb();
    if (!db || !this.uid) return;
    await deleteDoc(doc(db, 'users', this.uid, 'timeLogs', logId));
  }

  async applyRoutineToDay(routineId) {
    const routine = this.state.routines.find((r) => r.id === routineId);
    if (!routine || !Array.isArray(routine.blocks)) return;
    const startOrder = this.state.dayBlocks.length;
    const newBlocks = routine.blocks.map((b, idx) => ({
      id: generateId('blk'),
      title: b.title,
      category: b.category || 'outros',
      plannedMinutes: Number(b.plannedMinutes) || 30,
      status: 'pending',
      order: startOrder + idx,
      goalId: '',
      notes: ''
    }));
    await this.saveDayBlocks([...this.state.dayBlocks, ...newBlocks]);
  }

  async saveRoutine(routine) {
    const db = getDb();
    if (!db || !this.uid) return;
    const id = routine.id || generateId('rtn');
    await setDoc(doc(db, 'users', this.uid, 'routines', id), {
      id,
      name: routine.name.trim(),
      description: (routine.description || '').trim(),
      blocks: routine.blocks || [],
      updatedAt: Date.now()
    });
  }

  async deleteRoutine(routineId) {
    const db = getDb();
    if (!db || !this.uid) return;
    await deleteDoc(doc(db, 'users', this.uid, 'routines', routineId));
  }

  async saveGoal(goal) {
    const db = getDb();
    if (!db || !this.uid) return;
    const id = goal.id || generateId('gol');
    await setDoc(doc(db, 'users', this.uid, 'goals', id), {
      id,
      title: goal.title.trim(),
      category: goal.category || 'projetos',
      sprint: (goal.sprint || '').trim(),
      targetDate: goal.targetDate || '',
      subtasks: goal.subtasks || [],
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
}

export const store = new DayflowStore();
