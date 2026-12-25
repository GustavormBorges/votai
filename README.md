# Votaí 🗳️

**Salas de votação em grupo com voto secreto.** Cada pessoa indica uma opção (um livro, um filme, uma série…), todo mundo vota e o resultado mostra só os totais, nunca quem votou em quê. As indicações aparecem sem nome; no fim, o host pode revelar quem indicou.

👉 **Acesse:** https://gustavormborges.github.io/votai/

Feito pra usar no celular: o host cria a sala e manda o link no grupo. Ninguém precisa criar conta.
Dá pra **instalar como app** (Android e iPhone) e receber **notificações mesmo com o app fechado**.

---

## Como funciona

1. **O host cria a sala.** Escolhe o nome, o tema, **como votar** e o próprio apelido, e recebe um código (ex.: `K7MQP`) com link e **QR code** pra convidar.
2. **Cada pessoa entra** com um apelido e um PIN e **indica 1 opção**. Só ela vê que aquela indicação é dela.
   - Enquanto digita, aparecem **sugestões com capa, autor e sinopse**. A sinopse é **editável**: quem indica pode contar por que vale a pena.
   - Quem já conhece uma indicação marca **"Já li"** (ou "Já vi", "Já joguei"… conforme o tema), e todo mundo vê o apelido de quem marcou.
   - O host pode **desclassificar** a indicação. Quem indicou recebe uma **notificação** dizendo quem já leu e pedindo pra escolher outra, sem a sala descobrir quem era.
3. **O host libera a votação**, com ou sem **prazo**. Ninguém pode votar na própria indicação, e dá pra mudar o voto até o fim. São 3 modos:
   - **1 voto por pessoa**
   - **até 3 votos por pessoa**
   - **ranking 1º/2º/3º** (3, 2 e 1 pontos)

   Com prazo, aparece um contador, o servidor lembra quem ainda não votou e a votação **fecha sozinha** na hora marcada. O host também pode **cutucar** quem não votou.
4. **O host finaliza.** Aparece quantos votos cada opção teve, **sem mostrar quem votou**.
5. **Se der empate**, o site mostra quem **não votou em nenhum dos empatados**. O host escolhe entre:
   - **Voto de minerva:** só essas pessoas votam, e só entre os empatados. Cada uma recebe uma **notificação** pra escolher.
   - **Nova votação** só entre os empatados, com todo mundo votando.
   - **Sorteio** entre os empatados.
6. **O host marca o encontro:** data, hora e local. Todo mundo recebe um aviso, pode adicionar no **Google Agenda** ou baixar o arquivo **.ics**, e é lembrado na véspera.
7. **O host encerra a sessão.** O vencedor vai pra **estante do clube**, que é o histórico dos escolhidos, e o que está na estante não pode ser indicado de novo. Dá pra começar uma nova sessão na mesma sala quantas vezes quiser: a estante numera cada uma (Sessão 1, Sessão 2…), e tocar num item mostra a capa, a data, como foi escolhido e a sinopse.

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
- **Indicação repetida é bloqueada**, inclusive o que já está na estante.
- **Capas grátis e sem chave de API:**
  - Livros: Google Books, com Open Library de reserva e sinopse da Wikipédia quando faltar
  - Músicas: iTunes
  - Filmes, séries, jogos e o resto: Wikipédia
- **App instalável (PWA):** botão "Instalar o Votaí no celular" no Android. No iPhone, o site mostra o passo a passo (Compartilhar → Adicionar à Tela de Início).
- **Notificações:** aviso na tela, vibração e bipe. Quem ativar recebe também a notificação do sistema, **mesmo com o app fechado**, via Web Push. No iPhone, só com o app instalado.
- **PIN por apelido:** se alguém abrir o link em outro navegador ou celular, volta com o mesmo apelido usando o PIN. O aparelho antigo é desconectado. O PIN é 4 números e 1 letra no final (ex.: 4927G): a letra vira maiúscula sozinha, o campo só aceita cada coisa no lugar certo e as mensagens dizem exatamente o que falta. Quem já tinha PIN antigo (só números) continua voltando com ele.
- **Moderação:** o host pode remover indicações, trocar o nome, o tema e o modo de votação, e **mover a sala pra lixeira** pela tela inicial.
- **Lixeira nas salas recentes:** cada sala da tela inicial tem uma lixeira à direita. Participante: sai da sala (a indicação dele sai junto se a votação ainda não começou). Host: escolhe entre **mover a sala pra lixeira** ou **sair e passar o host**, escolhendo o novo host numa lista com os apelidos. O novo host recebe um aviso (e um push, se tiver ativado). Sala que não existe mais só sai da lista.
- **Lixeira com desfazer por 7 dias:** na lixeira, a sala sai do ar pra todo mundo (ninguém entra, indica nem vota), mas nada é perdido: o host restaura pela tela inicial. **Apagar de vez** tem confirmação dupla, não tem volta e remove tudo: indicações, votos, estante, apelidos e PINs. Passados os 7 dias, a sala é apagada quando o host abre a tela inicial no aparelho em que mandou ela pra lixeira.
- **Sinopse igual em todos os temas:** aberta, ela vira um cartão largo com a capa ao lado, o texto numa caixa com rolagem e o fundo nas cores da capa. O botão tem um triângulo que gira quando abre e fecha.
- **Veto (opcional, o host liga nas configurações):** cada pessoa pode vetar 1 indicação, que perde 1 voto na apuração (no ranking, 1 ponto). Não vale no voto de minerva.
- **Indicações escondidas até a votação (opcional):** pra todo mundo, ou pra todo mundo menos o host. Cada um só vê a própria; as outras aparecem borradas, sem o título na tela. É um esconderijo visual, pra ninguém se influenciar: os dados continuam no banco como sempre.
- **Apuração com suspense:** os votos aparecem um por um antes do resultado (com botão Pular). Passa uma vez por aparelho.
- **Revelar quem indicou:** no fim da sessão, o host pode revelar quem indicou cada opção, com animação (o vencedor por último). A estante guarda quem indicou o vencedor.
- **Notas na estante:** cada pessoa dá de 1 a 5 estrelas e um comentário curto em qualquer item da estante; a estante mostra a média.
- **Progresso (livros, séries e jogos):** depois da escolha, cada um diz onde está e quanto tem, e a porcentagem sai sozinha: página 87 de 320 = 27%, ou por capítulo, ou direto em % (pra quem lê no Kindle ou no celular). Em séries é por episódio, em jogos por fase. O total de páginas já vem preenchido quando o livro foi escolhido pela sugestão (dá pra trocar, porque cada edição tem um número). A sala vê quem está mais adiantado, com o avatar de cada um.
- **Avatar:** cada pessoa aparece com um círculo com as iniciais (cor própria) ou um emoji que ela escolhe tocando no próprio nome. O avatar aparece em "Na sala", no topo, no progresso de leitura, na revelação de quem indicou, nas notas e no voto de minerva.
- **Abertura temática da votação:** cortina abrindo (filmes), TV ligando (séries), PRESS START (jogos), carimbo na ficha (livros), vinil girando (músicas), bandeja chegando (comida), carimbo de embarque (viagem). Passa uma vez por aparelho; tocar pula.
- **Comemoração do vencedor com a cara do tema:** pipoca, pixels, páginas voando, batata frita, aviõezinhos, confete…
- **Pódio de 1º, 2º e 3º** com as capas, e **barras com a cara do tema** (fita de filme, barra de vida, rota de avião, ketchup, marcador de livro, equalizador).
- **Sensação de app:** transição suave entre as telas, vibração leve no celular (onde o navegador permite), esqueleto enquanto a sala carrega, texturas de fundo por tema (grão de película, linhas de TV antiga…). Quem pediu "menos movimento" no celular não vê as animações.
- **Salas recentes com a cara do tema:** cada sala da lista usa as cores, a fonte e o ícone do tema dela.

## Privacidade

A segurança não depende só da tela. Ela é garantida pelas **regras do Firestore** ([`firestore.rules`](firestore.rules)), que o servidor do Google aplica em toda leitura e escrita. As garantias abaixo valem com a versão atual do arquivo publicada no Firebase; o que ainda falta publicar está em [`docs/divulgacao.md`](docs/divulgacao.md):

- **Quem indicou o quê** só pode ser lido pela própria pessoa. Nem o host lê, a não ser que ele escolha **revelar pra todo mundo** no fim da sessão. Se a pessoa ativar as notificações, o servidor de push também guarda essa ligação por até 30 dias, só pra conseguir avisar quem teve a indicação desclassificada. Quando uma indicação é desclassificada, o aviso chega só pra quem indicou, sem revelar quem é.
- **As marcações de "Já li" são públicas** (com o apelido) e ninguém consegue marcar a própria indicação.
- **Cada voto** só pode ser lido pelo próprio dono. A exceção é o aparelho do host: depois que a votação fecha, ele lê os votos pra somar e mostra apenas os totais. A tela nunca mostra quem votou em quê, mas um host que entenda de programação conseguiria ver isso no próprio aparelho.
- **O servidor recusa** voto na própria indicação (de quem continua na sala com o mesmo apelido), voto em nome de outra pessoa, voto fora da rodada e voto depois de a votação fechar.
- **O PIN** fica num registro que nenhum aparelho consegue ler. Quem compara o PIN digitado são as regras do servidor, e só cabe 1 tentativa a cada 10 segundos por apelido.
- **O host só anda pra frente:** as regras não deixam ele fechar a votação, ler os votos e reabrir a mesma rodada, nem revelar quem indicou antes de encerrar a sessão.
- **Capas** só são aceitas das fontes conhecidas, e as regras recusam qualquer outro link.
- **O prazo** é conferido pela hora do servidor do Google: antes da hora, só o host pode fechar a votação.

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
| `scripts/bump.mjs` | troca e confere a versão dos arquivos |
| `tests/`, `tests/rules/` | testes em Node puro e testes das regras no emulador |
| `docs/divulgacao.md` | checklist de divulgação, riscos conhecidos e textos prontos |

## Testar e publicar

```bash
node --test "tests/*.test.mjs"      # testes em Node puro, sem instalar nada
npm ci --prefix tests/rules         # só na 1ª vez
npm test --prefix tests/rules       # regras no emulador do Firestore (precisa de Java e da porta 8080 livre)
node scripts/bump.mjs v99           # troca a versão em todos os pontos (use a próxima)
node scripts/bump.mjs --check       # confere se está tudo na mesma versão
```

- **Site:** um push na `main` publica no GitHub Pages em alguns minutos.
- **Regras do Firestore:** não vão junto com o push. Cole `firestore.rules` no console do Firebase (Firestore > Regras) e publique.
- **Worker:** também é à parte. Cole `worker/votai-push.js` no painel do Cloudflare.

## Rodar sua própria cópia

1. Crie um projeto no [Firebase](https://console.firebase.google.com).
2. Ative o **login Anônimo** em Authentication.
3. Crie um banco **Firestore** com o ID `(default)` e cole o conteúdo de `firestore.rules` na aba **Regras**.
4. Registre um app **Web** e coloque a configuração dele em `config.js`.
   - Opcional, pra ter capas e sinopses do Google Books: no Google Cloud, ative a **Books API** e adicione ela às APIs permitidas da chave "Browser key (auto created by Firebase)". Sem isso, os livros vêm do Open Library com sinopse da Wikipédia.
5. Publique os arquivos em qualquer hospedagem estática, por exemplo o GitHub Pages: em **Settings → Pages**, escolha a branch `main`, pasta `/ (root)`.
6. **Notificações com o app fechado (opcional, grátis):**
   1. No Cloudflare, crie um Worker com o código de `worker/votai-push.js`.
   2. Ajuste no topo do arquivo o `PROJECT_ID`, a `API_KEY`, o `SITE` e o `ORIGINS`.
   3. Crie um namespace de **KV** e ligue ele ao Worker com o nome `KV`. Não precisa colar nenhuma chave secreta: o Worker gera as chaves de push sozinho e guarda no KV.
   4. Adicione um **Cron Trigger** `*/10 * * * *`. É ele que fecha as votações com prazo vencido, manda os lembretes e avisa do encontro na véspera.
   5. Coloque o endereço do Worker em `pushServer` no `config.js`.
   6. No log do Worker, copie o valor de `cron uid:`, troque o UID em `allow list` da sala no `firestore.rules` e publique as regras de novo. Sem isso, o cron não consegue listar as salas.
