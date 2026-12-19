# Votaí: salas de votação com voto secreto

Cada pessoa entra na sala com um apelido, indica uma opção (livro, filme, série…) e todo mundo vota.
O site sabe quem indicou o quê, mas não mostra pra ninguém. Ninguém pode votar na própria indicação.
O host libera a votação, finaliza e decide o desempate.

## O que tem no site

- **Salas com nome e código** (ex.: `K7MQP`) e link pra compartilhar no WhatsApp.
- **8 temas que mudam o layout:** Livros (estante), Filmes e Séries (pôsteres), Jogos (cartuchos), Músicas (vinil), Comida (cardápio), Viagem (cartões-postais) e Livre. O host pode trocar o nome e o tema enquanto a sala está recebendo indicações.
- **Indicação secreta:** cada pessoa vê só a própria marcada como "sua". Indicação repetida é bloqueada.
- **Votação:** 1 voto por pessoa, sem poder votar no próprio. Dá pra trocar o voto até o host finalizar. Aparece "X de Y já votaram", mas não quem votou.
- **Resultado:** votos de cada opção, sem mostrar quem votou.
- **Empate:** mostra os apelidos de quem **não votou em nenhum dos empatados**. O host escolhe uma destas opções:
  - **Voto de minerva:** só essas pessoas votam, e só entre os empatados.
  - **Nova votação** só entre os empatados, com todo mundo votando.
  - **Sorteio** entre os empatados.
- **PIN:** se alguém abrir o link em outro navegador ou celular, entra de volta com o mesmo apelido e o mesmo PIN. O aparelho antigo é desconectado.
- **Nova sessão na mesma sala:** o host limpa as indicações e começa de novo com as mesmas pessoas.

## Passo a passo (uns 10 minutos, tudo grátis)

### 1. Criar o projeto no Firebase
1. Entre em https://console.firebase.google.com com sua conta Google.
2. Clique em **Criar projeto** e dê um nome, por exemplo `votai`. O Google Analytics pode ficar desativado.

### 2. Ativar o login anônimo
1. No menu da esquerda, abra **Criação > Authentication** e clique em **Vamos começar**.
2. Na aba **Método de login**, escolha **Anônimo**, ative e salve.

> Ninguém precisa criar conta. Esse login anônimo só serve pra identificar cada aparelho.

### 3. Criar o banco (Firestore)
1. No menu da esquerda, abra **Criação > Firestore Database** e clique em **Criar banco de dados**.
2. Escolha a localização `southamerica-east1 (São Paulo)`.
3. Escolha o **modo de produção** e clique em **Criar**.
4. Abra a aba **Regras**, apague tudo o que estiver lá e **cole o conteúdo inteiro do arquivo `firestore.rules`**.
5. Clique em **Publicar**.

### 4. Pegar a configuração do app
1. Clique na engrenagem e depois em **Configurações do projeto**.
2. Em **Seus apps**, clique no ícone **`</>`** (Web).
3. Dê o apelido `votai` e clique em **Registrar app**. Não precisa marcar o Hosting.
4. Copie os valores do `firebaseConfig` que aparecem e cole no arquivo **`config.js`**, no lugar dos `COLE_AQUI`.

### 5. Publicar no GitHub Pages
No terminal do VS Code, dentro da pasta do projeto:

```bash
git init
git add .
git commit -m "Votaí: site de votação"
git branch -M main
git remote add origin https://github.com/SEU_USUARIO/votai.git
git push -u origin main
```

> Antes, crie o repositório **público** `votai` no GitHub, vazio e sem README.

Depois, no GitHub, abra **Settings > Pages**:
1. Em **Source**, escolha **Deploy from a branch**.
2. Escolha a branch **main**, a pasta **/ (root)** e clique em **Save**.

Em 1 ou 2 minutos o site estará em `https://SEU_USUARIO.github.io/votai/`.

### 6. Autorizar o domínio (só por garantia)
Abra **Authentication > Configurações > Domínios autorizados** e adicione `SEU_USUARIO.github.io`.

Pronto: abra o link no celular, crie a sala e mande o link pra galera. 🎉

## Como funciona o segredo

As regras do Firestore (`firestore.rules`) são aplicadas no servidor do Google. Elas valem até pra quem tentar mexer no código do site.

- **Quem indicou o quê** fica num registro que **só a própria pessoa** consegue ler. Nem o host lê.
- **Cada voto** só pode ser lido pelo próprio dono. A exceção é o **celular do host**, que lê os votos na hora da apuração pra fazer a conta e mostra só os totais. Nenhum nome aparece na tela.
- **Ninguém vota na própria indicação**, nem 2 vezes, nem fora da rodada. O servidor recusa.
- **O PIN** fica guardado num registro que ninguém consegue ler. Só as regras do servidor comparam o PIN digitado.

Limite do plano grátis do Firebase (Spark): 50 mil leituras e 20 mil escritas por dia. Dá pra muitas salas por dia.

## Arquivos

| Arquivo | O que é |
|---|---|
| `index.html` | página e visual (os temas estão no CSS) |
| `app.js` | toda a lógica do site |
| `config.js` | a configuração do **seu** Firebase (passo 4) |
| `firestore.rules` | as regras de segurança do banco (passo 3) |
