# Batalha de Mesa

Guerra em miniatura em realidade mista para Meta Quest 3S. Roda no navegador (WebXR + three.js), sem instalar nada e sem etapa de build.

Você comanda o exército azul, a IA comanda o vermelho. Quem controlar o ponto **A** acumula pontos; vence quem chegar primeiro a 500.

## Como jogar
1. Abra o link no navegador do Quest e toque em **Entrar em Realidade Mista**.
2. Escolha a superfície (mesa, chão ou cama), a dificuldade e **Iniciar**.
3. Toque os 4 cantos da superfície com a pinça (ou o controle). Ajuste tamanho e altura se quiser e **Confirme**.
4. Comandos:

| Ação | Mãos | Controles |
|---|---|---|
| Selecionar unidade | pinça sobre ela | gatilho |
| Selecionar grupo | pinça no vazio e arraste | segurar gatilho e arrastar |
| Mover / atacar | pinça no destino ou no inimigo | gatilho |
| Ordem em um gesto | arraste de uma unidade selecionada até o destino | igual |
| Limpar seleção | círculo vazio | lateral ou A/X |
| Pausar | botão no painel | B/Y ou painel |

O painel na borda distante do campo tem **Pausar**, **Reiniciar** e **Reposicionar**.

## Testar no PC
```
npm start            # abre em http://localhost:8080 -> "Testar no PC"
```
Mouse: clique e arraste como a pinça; botão direito gira; roda dá zoom; WASD move; Esc limpa; P pausa.

## Testes
```
npm install
npm test              # simulação, névoa, IA, controles e posicionamento
npm run test:browser  # Chrome: modo PC e Quest emulado (IWER)
node tools/medir-partidas.js 16   # duração das partidas IA x IA
```

## Publicação no GitHub Pages (ainda não feita)
Settings → Pages → *Deploy from a branch* → `main` / `(root)`. No plano gratuito o repositório precisa ser **público**.
O endereço esperado é `https://zeuszcaio.github.io/batalha-de-mesa/`.

## Decisões tomadas
- Sem build: módulos ES puros e `three` copiado em `vendor/`.
- O mapa lógico tem área fixa e se ajusta ao retângulo marcado; o maior lado nunca fica menor que 60 cm (pode passar um pouco das bordas em lugares pequenos). Unidades são ampliadas em mapas pequenos.
- Lado azul é o mais próximo de você; em superfícies muito largas, as bases ficam à esquerda (azul) e à direita.
- Ritmo lento de "visto de longe": infantaria 1,15 u/s, tanque 2,3 u/s com aceleração e giro lentos (o mapa tem cerca de 160 u).
- Terreno sorteado espelhado em 180°, igual para os dois lados.
- Reforços a cada 30 s; quem está em desvantagem de soldados recebe uma onda maior (mesma regra para os dois).
- A IA só recebe a visão da névoa e não ganha vida, dano, visão ou velocidade em nenhum nível.
- Menus são painéis 3D, iguais no óculos e no PC.

## Ainda precisa ser testado no óculos
Nada abaixo foi validado em um Quest real (só no Chrome sem placa de vídeo e no emulador):
- 72 fps e aquecimento.
- Precisão da pinça, do toque nos botões e da marcação dos cantos em mesa, chão e cama.
- Estabilidade do campo ao andar, recentralizar e tirar/recolocar o óculos.
- Legibilidade dos painéis, especialmente com o campo no chão.
- Tamanho das unidades e contraste da névoa sobre o passthrough.
- Volume e posição do som (ninguém ouviu o áudio ainda).
- Se o ritmo lento agrada e se a partida dura o esperado contra um jogador humano.

## Limitações conhecidas
- Partidas equilibradas às vezes passam de 15 minutos (máximo medido: 24 min, IA x IA).
- Na marcação com as duas mãos, o ponto-fantasma segue só uma delas.
- "Reiniciar" age na hora, sem confirmação.
- Pinça até 25 cm acima do campo conta como toque vertical, mesmo que a intenção fosse apontar.

## Créditos
Texturas e a pedra em 3D são do [Poly Haven](https://polyhaven.com), licença **CC0** (domínio público), obtidas pelas cópias no GitHub em [zuujis-cc0](https://github.com/zuujis-cc0): Leafy Grass, Forest Ground 04, Gravel Floor 02, Dirt, Rocky Terrain 02, Castle Brick 07 e Boulder 01 (só a forma, reduzida para 200 triângulos). O tanque e o restante do cenário são modelados por código neste projeto.

Arquitetura interna: `docs/ARQUITETURA.md`.
