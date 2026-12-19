// Configuração do projeto Firebase "votai1".
// Esses dados podem ficar públicos: quem protege o banco são as regras (firestore.rules).
export const firebaseConfig = {
  apiKey: "AIzaSyALvXZ-ByKnbFY3EbBw8M6W8bpTrWtCaus",
  authDomain: "votai1.firebaseapp.com",
  projectId: "votai1",
  storageBucket: "votai1.firebasestorage.app",
  messagingSenderId: "94489962184",
  appId: "1:94489962184:web:e4fdc3a5f029cb42a8a7fd",
  measurementId: "G-J9VD7HNBDN"
};

// Endereço do servidor de notificações (Cloudflare Worker). Vazio = desligado.
export const pushServer = "https://votai-push.gustavormborges.workers.dev";
