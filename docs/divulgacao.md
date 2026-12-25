# Divulgar o Votaí

## Antes de divulgar

### 1. Publicar à mão (o push na `main` não faz isso)

- [ ] **Regras do Firestore:** cole `firestore.rules` no [console do Firebase](https://console.firebase.google.com) (Firestore > Regras) e publique. Até lá, em produção:
  - dá pra votar na própria indicação (apagando o registro de que ela é sua);
  - um host mal-intencionado consegue espiar votos ou quem indicou e voltar a sala pra fase anterior;
  - dá pra tentar adivinhar o PIN de alguém sem limite de tentativas.
- [ ] **Worker de push:** cole `worker/votai-push.js` no painel do Cloudflare e publique. Até lá, uma sala com dados estranhos pode atrapalhar o fechamento automático das outras, e o servidor aceita inscrição de push de qualquer endereço.
- [ ] Não há ordem obrigatória: o site funciona com as regras antigas e com as novas.

### 2. Conferir em aparelhos de verdade (5 minutos)

- [ ] Criar uma sala de teste no celular e mandar o link pelo WhatsApp: a prévia aparece com imagem e texto?
- [ ] Abrir o link em outro aparelho, entrar, indicar e votar. Ler também o QR code pela câmera.
- [ ] Instalar no Android e no iPhone (Safari > Compartilhar > Adicionar à Tela de Início).
- [ ] Ativar as notificações, fechar o app e usar "Cutucar quem não votou".
- [ ] Voltar à sala com apelido e PIN em outro aparelho. Depois do PIN errado, esperar 10 segundos.
- [ ] Mandar a sala de teste pra lixeira, restaurar e, por fim, apagar de vez.

## Riscos conhecidos

- **Uma pessoa pode votar mais de uma vez** entrando com outro apelido em outro navegador, ou saindo e voltando. É o preço de não ter conta. Serve pra grupo de amigos, não pra eleição.
- **O host é de confiança:** o aparelho dele soma os votos. A tela só mostra os totais, mas quem entende de programação conseguiria ver os votos depois que a votação fecha, ou gravar um resultado falso.
- **O PIN é curto:** com as regras novas cabe 1 tentativa a cada 10 segundos por apelido. Em troca, quem quiser incomodar consegue atrasar a volta de alguém. PINs antigos, só de números, são mais fracos.
- **Indicações escondidas são só um borrão na tela.** Não é segurança.
- **A lixeira não se esvazia sozinha:** depois dos 7 dias, a sala só é apagada quando o host abre a tela inicial no aparelho em que mandou ela pra lá.
- **Planos grátis têm limite diário** (Firebase e Cloudflare). Se muita gente chegar no mesmo dia, o site pode parar até o dia seguinte. Vale olhar o uso no console no dia da divulgação.
- **App instalado que fica aberto por dias** continua na versão antiga até ser recarregado.

## Textos prontos

**Curto (WhatsApp):**

> Fiz um site pra acabar com o "tanto faz" do grupo 🗳️
> Cada um indica uma opção, todo mundo vota em segredo e sai o vencedor. Livro, filme, série, jogo, comida, viagem…
> É grátis e não precisa de conta: https://gustavormborges.github.io/votai/

**Pra clube do livro ou cineclube:**

> Como vocês escolhem o próximo livro (ou filme)? No Votaí, cada pessoa indica um, com capa e sinopse, e o grupo vota em segredo. Se empatar, tem voto de minerva. O escolhido vai pra estante do clube, com notas de cada um e progresso de leitura.
> Grátis, sem conta, direto no celular: https://gustavormborges.github.io/votai/

**Redes sociais:**

> Decide junto, vota em segredo. 🗳️
> Crie uma sala, mande o link no grupo e pronto: cada um indica, todo mundo vota e o resultado mostra só os totais.
> https://gustavormborges.github.io/votai/

**Se perguntarem se é secreto mesmo:**

> A tela nunca mostra quem votou em quê, e ninguém lê o voto dos outros enquanto a votação está aberta. Quem soma no final é o aparelho do host. No fim, o host pode escolher revelar quem indicou cada opção.
