# Dayflow — Rotinas Flexíveis, Blocos de Tempo & Metas

PWA pessoal minimalista para acompanhar rotinas flexíveis, registros reais de início e fim de atividades, metas/sprints de férias e tempo acumulado por categoria — sincronizado em tempo real entre PC e celular via Firebase.

## Estrutura de Pastas

```text
Dayflow/
├── index.html                   # Shell HTML5 semântico e tags PWA
├── manifest.json                # Configuração de instalação (display: standalone)
├── sw.js                        # Service Worker para cache offline do app shell
├── firestore.rules              # Regras de segurança sugeridas (trava por UID)
├── assets/
│   ├── icon.svg
│   ├── icon-192.png
│   └── icon-512.png
├── css/
│   └── styles.css               # UI minimalista, mobile-first + painel desktop
└── js/
    ├── app.js                   # Inicialização, eventos e Service Worker
    ├── ai-service.js            # IA Híbrida (Gemini API local + Ponte Prompt/JSON)
    ├── firebase-config.js       # Suas chaves Firebase + ALLOWED_UID
    ├── firebase-config.example.js
    ├── firebase-service.js      # Auth Google + Firestore com cache offline local
    ├── store.js                 # Estado reativo e listeners em tempo real
    ├── ui.js                    # Renderização modular e Progressive Disclosure
    └── utils.js                 # Categorias, datas locais e formatação
```

---

## 1. Configurar o Firebase

1. Acesse o [Firebase Console](https://console.firebase.google.com/) e crie um projeto.
2. **Authentication:** Vá em *Build > Authentication > Sign-in method* e ative o provedor **Google**.
   - Em *Settings > Authorized domains*, adicione `localhost` (já vem por padrão) e, depois do deploy, o seu domínio do GitHub Pages (`seu-usuario.github.io`) ou Vercel (`seu-app.vercel.app`).
3. **Cloud Firestore:** Vá em *Build > Firestore Database > Create database* (modo produção).
4. **App Web:** Em *Project Settings > Your apps*, registre um app **Web (`</>`)** e copie o objeto `firebaseConfig`.
5. Cole as credenciais em `js/firebase-config.js`.
6. **Descubra e trave seu UID:**
   - No primeiro login com `ALLOWED_UID = "SEU_UID_AQUI"`, o painel lateral mostrará seu UID automaticamente (ou copie em *Authentication > Users*).
   - Substitua `"SEU_UID_AQUI"` pelo seu UID real em `js/firebase-config.js` e em `firestore.rules`.
   - Publique as regras no console do Firestore (*Firestore Database > Rules*).

---

## 2. Rodar Localmente

Como o projeto usa ES Modules (`type="module"`) e Service Worker, sirva os arquivos via HTTP local (não abra via `file://`):

```bash
# Opção 1: Python
python -m http.server 8080

# Opção 2: Node.js
npx serve . -l 8080
```

Acesse `http://localhost:8080` no navegador.

---

## 3. Publicar Gratuitamente

### Opção A: Vercel
1. Suba o repositório no GitHub (ou use `npx vercel` na pasta do projeto).
2. Na Vercel, importe o repositório com:
   - **Framework Preset:** `Other`
   - **Build Command:** *(vazio)*
   - **Output Directory:** `.`
3. Adicione o domínio `.vercel.app` em *Firebase Authentication > Settings > Authorized domains*.

### Opção B: GitHub Pages
1. Suba os arquivos para um repositório no GitHub.
2. Vá em **Settings > Pages > Build and deployment**.
3. Selecione **Deploy from a branch**, escolha `main` e pasta `/ (root)`.
4. Adicione `seu-usuario.github.io` nos domínios autorizados do Firebase Auth.

> **Instalar no celular:** Abra a URL publicada no Chrome (Android) ou Safari (iOS) e toque em **Adicionar à tela inicial** / **Instalar aplicativo**.
