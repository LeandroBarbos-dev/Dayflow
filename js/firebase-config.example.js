/**
 * Copie este arquivo para `js/firebase-config.js` e preencha com as credenciais
 * do seu projeto no Firebase Console (Configurações do Projeto > Seus apps > Web).
 */
export const firebaseConfig = {
  apiKey: "COLE_SUA_API_KEY_AQUI",
  authDomain: "SEU_PROJETO.firebaseapp.com",
  projectId: "SEU_PROJETO",
  storageBucket: "SEU_PROJETO.firebasestorage.app",
  messagingSenderId: "SEU_MESSAGING_SENDER_ID",
  appId: "SEU_APP_ID"
};

/**
 * Restrição de acesso pessoal:
 * Deixe como "SEU_UID_AQUI" no primeiro acesso para o app exibir seu UID após o login,
 * depois cole seu UID real aqui e nas regras do Firestore (`firestore.rules`).
 */
export const ALLOWED_UID = "SEU_UID_AQUI";
