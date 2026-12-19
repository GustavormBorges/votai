# Votaí 🗳️

**Salas de votação em grupo com voto secreto.** Cada pessoa indica uma opção (um livro, um filme, uma série…), todo mundo vota e ninguém fica sabendo quem indicou nem quem votou em quê.

👉 **Acesse:** https://gustavormborges.github.io/votai/

Feito pra usar no celular: o host cria a sala e manda o link no grupo. Ninguém precisa criar conta.
Dá pra **instalar como app** (Android e iPhone) e receber **notificações mesmo com o app fechado**.

---

## Como funciona

1. **O host cria a sala.** Escolhe o nome, o tema e o próprio apelido, e recebe um código (ex.: `K7MQP`) com link pra compartilhar.
2. **Cada pessoa entra** com um apelido e um PIN e **indica 1 opção**. Só ela vê que aquela indicação é dela.
   - Quem já conhece uma indicação marca **"Já li"** (ou "Já vi", "Já joguei"… conforme o tema), e todo mundo vê o apelido de quem marcou.
   - O host pode **desclassificar** a indicação. Quem indicou recebe uma **notificação** dizendo quem já leu e pedindo pra escolher outra, sem a sala descobrir quem era.
3. **O host libera a votação.** Cada um vota em 1 opção e **não pode votar na própria indicação**. Dá pra trocar o voto até o fim.
4. **O host finaliza.** Aparece quantos votos cada opção teve, **sem mostrar quem votou**.
5. **Se der empate**, o site mostra quem **não votou em nenhum dos empatados**. O host escolhe entre:
   - **Voto de minerva:** só essas pessoas votam, e só entre os empatados. Cada uma recebe uma **notificação** pra escolher.
   - **Nova votação** só entre os empatados, com todo mundo votando.
   - **Sorteio** entre os empatados.
6. **O host encerra a sessão**, e o vencedor fica em destaque. Dá pra começar uma nova sessão na mesma sala.

## Funcionalidades

- **8 temas, cada um com seu layout:**

  | Tema | Layout |
  |---|---|
  | Livros | estante |
  | Filmes e Séries | pôsteres |
  | Jogos | cartuchos |
  | Músicas | discos de vinil |
  | Comida | cardápio |
  | Viagem | cartões-postais |
  | Livre | lista simples |

- **Atualização ao vivo:** quem entra, as indicações, quantos já votaram e o resultado aparecem na hora pra todo mundo.
- **Indicação repetida é bloqueada.**
- **App instalável (PWA):** botão "Instalar o Votaí no celular" no Android. No iPhone, o site mostra o passo a passo (Compartilhar → Adicionar à Tela de Início).
- **Notificações:** aviso na tela, vibração e bipe. Quem ativar recebe também a notificação do sistema, **mesmo com o app fechado**, via Web Push. No iPhone, só com o app instalado.
- **PIN por apelido:** se alguém abrir o link em outro navegador ou celular, volta com o mesmo apelido usando o PIN. O aparelho antigo é desconectado.
- **Moderação:** o host pode remover indicações e trocar o nome e o tema da sala.

## Privacidade

A segurança não depende só da tela. Ela é garantida pelas **regras do Firestore** ([`firestore.rules`](firestore.rules)), que o servidor do Google aplica em toda leitura e escrita:

- **Quem indicou o quê** só pode ser lido pela própria pessoa. Nem o host lê. Quando uma indicação é desclassificada, o aviso chega só pra quem indicou, sem revelar quem é.
- **As marcações de "Já li" são públicas** (com o apelido) e ninguém consegue marcar a própria indicação.
- **Cada voto** só pode ser lido pelo próprio dono. A exceção é o aparelho do host: na apuração, ele lê os votos pra somar e mostra apenas os totais.
- **O servidor recusa** voto na própria indicação, voto em nome de outra pessoa, voto fora da rodada e voto depois de a votação fechar.
- **O PIN** fica num registro que nenhum aparelho consegue ler. Quem compara o PIN digitado são as regras do servidor.

## Tecnologias

- **HTML, CSS e JavaScript puro**, sem framework e sem etapa de build
- **Firebase Authentication** (login anônimo), pra identificar cada aparelho
- **Cloud Firestore**, pra guardar os dados e sincronizar em tempo real
- **GitHub Pages**, pra hospedagem
- **Cloudflare Workers + KV** (plano grátis), pro servidor de notificações push ([`worker/votai-push.js`](worker/votai-push.js))

## Estrutura

| Arquivo | Conteúdo |
|---|---|
| `index.html` | estrutura da página e estilos dos temas |
| `app.js` | lógica: salas, indicações, votação, apuração e desempate |
| `config.js` | configuração do projeto Firebase |
| `firestore.rules` | regras de segurança do banco |
| `sw.js` | service worker: notificações (inclusive push), instalação e página offline |
| `manifest.webmanifest`, `icons/` | dados e ícones do app instalável |
| `worker/votai-push.js` | servidor de push (Cloudflare Worker) |

## Rodar sua própria cópia

1. Crie um projeto no [Firebase](https://console.firebase.google.com).
2. Ative o **login Anônimo** em Authentication.
3. Crie um banco **Firestore** com o ID `(default)` e cole o conteúdo de `firestore.rules` na aba **Regras**.
4. Registre um app **Web** e coloque a configuração dele em `config.js`.
5. Publique os arquivos em qualquer hospedagem estática, por exemplo o GitHub Pages: em **Settings → Pages**, escolha a branch `main`, pasta `/ (root)`.
6. **Notificações com o app fechado (opcional, grátis):**
   1. No Cloudflare, crie um Worker com o código de `worker/votai-push.js`.
   2. Ajuste no topo do arquivo o `PROJECT_ID`, a `API_KEY`, o `SITE` e o `ORIGINS`.
   3. Crie um namespace de **KV** e ligue ele ao Worker com o nome `KV`. Não precisa colar nenhuma chave secreta: o Worker gera as chaves de push sozinho e guarda no KV.
   4. Coloque o endereço do Worker em `pushServer` no `config.js`.
