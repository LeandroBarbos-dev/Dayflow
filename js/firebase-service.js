import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut as fbSignOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-ai.js';
import { firebaseConfig, ALLOWED_UID } from './firebase-config.js';

let app = null;
let auth = null;
let db = null;
let ai = null;

export function isFirebaseConfigured() {
  return Boolean(
    firebaseConfig &&
      firebaseConfig.apiKey &&
      !firebaseConfig.apiKey.startsWith('COLE_') &&
      !firebaseConfig.apiKey.startsWith('YOUR_') &&
      firebaseConfig.projectId &&
      !firebaseConfig.projectId.startsWith('SEU_')
  );
}

export function isUidLocked() {
  return Boolean(ALLOWED_UID && ALLOWED_UID !== 'SEU_UID_AQUI');
}

export function isAuthorizedUser(user) {
  if (!user) return false;
  if (!isUidLocked()) return true;
  return user.uid === ALLOWED_UID;
}

export function initFirebase() {
  if (!isFirebaseConfigured()) {
    return { configured: false, app: null, auth: null, db: null, ai: null };
  }

  if (!app) {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    try {
      db = initializeFirestore(app, {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager()
        })
      });
    } catch (err) {
      console.warn('Persistent cache unavailable, falling back to default Firestore:', err);
      db = getFirestore(app);
    }
    try {
      ai = getAI(app, { backend: new GoogleAIBackend() });
    } catch (err) {
      console.warn('Firebase AI Logic init warning:', err);
      ai = null;
    }
  }

  return { configured: true, app, auth, db, ai };
}

export async function checkRedirectAuthError() {
  if (!auth) return null;
  try {
    await getRedirectResult(auth);
    return null;
  } catch (err) {
    return err;
  }
}

export function getDb() {
  return db;
}

export function getFirebaseAIModel(modelName, generationConfig) {
  if (!ai) {
    throw new Error('Firebase AI Logic não inicializado.');
  }
  return getGenerativeModel(ai, {
    model: modelName,
    generationConfig
  });
}

export function subscribeAuth(callback) {
  if (!auth) return () => {};
  return onAuthStateChanged(auth, async (user) => {
    if (user && !isAuthorizedUser(user)) {
      const rejectedUid = user.uid;
      await fbSignOut(auth);
      callback(null, {
        code: 'unauthorized-uid',
        message: `Acesso restrito. O UID "${rejectedUid}" não está autorizado em ALLOWED_UID.`
      });
      return;
    }
    callback(user, null);
  });
}

export async function signInWithGoogle() {
  if (!auth) throw new Error('Firebase não inicializado.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    return await signInWithPopup(auth, provider);
  } catch (err) {
    if (err?.code === 'auth/popup-blocked') {
      return signInWithRedirect(auth, provider);
    }
    throw err;
  }
}

export async function signOutUser() {
  if (!auth) return;
  await fbSignOut(auth);
}
