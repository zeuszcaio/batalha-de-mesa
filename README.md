# Batalha de Mesa

Guerra em miniatura em realidade mista para Meta Quest 3S. Roda no navegador (WebXR + three.js), sem instalar nada e sem etapa de build.

Você comanda o exército azul, a IA comanda o vermelho. Quem controlar o ponto **A** acumula pontos; vence quem chegar primeiro a 550. Depois de 15 minutos, com o ponto em disputa, pontua quem tiver mais unidades nele. A versão aparece na tela inicial.

## Como jogar
1. Abra o link no navegador do Quest e toque em **Entrar em Realidade Mista**.
2. Escolha a superfície (mesa, chão ou cama), a dificuldade e **Iniciar**.
3. Toque os 4 cantos da superfície com a pinça (ou o controle). Ajuste tamanho e altura se quiser e **Confirme**.
4. Comandos:

| Ação | Mãos | Controles |
|---|---|---|
| Selecionar unidade | pinça ou toque com o indicador | gatilho |
| Selecionar grupo | pinça (ou dedo na mesa) no vazio e arraste | segurar gatilho e arrastar |
| Mover / atacar | toque ou pinça no destino ou no inimigo | gatilho |
| Aproximar o mapa | pinça no vazio com as duas mãos e afaste | gatilho dos dois controles |
| Limpar seleção | botão Limpar | lateral ou A/X |
| Pausar | aba Jogo | B/Y ou aba Jogo |

O painel na borda distante do campo tem três abas:
- **Ordens:** Mover, Atacar andando, Patrulhar, Pontos (cada toque acrescenta uma parada, até 8), Segurar, Parar, Recuar, Atirar sim/não, Todos, Soldados, Tanques.
- **Comprar:** Esquadrão de 4 soldados (100) e Tanque (300). Começa com 150; rende 2 por segundo, mais 1,5 com o ponto A.
- **Jogo:** Pausar, Reiniciar, Reposicionar, Zoom e setas para arrastar o mapa aproximado.

## Testar no PC
```
npm start            # abre em http://localhost:8080 -> "Testar no PC"
```
Mouse: clique e arraste como a pinça; botão direito gira; roda dá zoom na câmera; Z/X aproximam o mapa e IJKL arrastam; WASD move; Esc limpa; P pausa.

## Testes
```
npm install
npm test              # simulação, névoa, IA, controles e posicionamento
npm run test:browser  # Chrome: modo PC e Quest emulado (IWER)
node tools/medir-partidas.js 16   # duração das partidas IA x IA
```

## Publicação
Publicado em <https://zeuszcaio.github.io/batalha-de-mesa/> a partir de `main` / `(root)`: cada envio à `main` publica sozinho.
Antes de publicar uma mudança, suba o número em `src/version.js` e rode `node tools/versao.js`, para o navegador não usar arquivos antigos do cache.

## Decisões tomadas
- Sem build: módulos ES puros e `three` copiado em `vendor/`.
- O mapa lógico tem área fixa e se ajusta ao retângulo marcado; o maior lado nunca fica menor que 60 cm (pode passar um pouco das bordas em lugares pequenos). Unidades são ampliadas em mapas pequenos.
- Lado azul é o mais próximo de você; em superfícies muito largas, as bases ficam à esquerda (azul) e à direita.
- Ritmo lento de "visto de longe": infantaria 1,5 u/s, tanque 2,9 u/s com aceleração e giro lentos (o mapa tem cerca de 240 u).
- Terreno sorteado espelhado em 180°, igual para os dois lados.
- Limite de 36 soldados e 5 tanques por lado. Reforços grátis a cada 30 s; quem está em desvantagem de soldados recebe uma onda maior (mesma regra para os dois).
- A IA compra pelas mesmas regras, só recebe a visão da névoa e não ganha vida, dano, visão ou velocidade em nenhum nível.
- Menus são painéis 3D, iguais no óculos e no PC.

## Ainda precisa ser testado no óculos
Nada abaixo foi validado em um Quest real (só no Chrome sem placa de vídeo e no emulador):
- Toque do dedo na mesa (sem ordens acidentais) e zoom com as duas mãos.
- Desempenho com o cenário novo (cerca de 250 a 280 mil triângulos por olho).
- 72 fps e aquecimento.
- Precisão da pinça, do toque nos botões e da marcação dos cantos em mesa, chão e cama.
- Estabilidade do campo ao andar, recentralizar e tirar/recolocar o óculos.
- Legibilidade dos painéis, especialmente com o campo no chão.
- Tamanho das unidades e contraste da névoa sobre o passthrough.
- Volume e posição do som (ninguém ouviu o áudio ainda).
- Se o ritmo lento agrada e se a partida dura o esperado contra um jogador humano.

## Limitações conhecidas
- Partidas IA x IA duram de 10 a 23 minutos (mediana perto de 13).
- Na marcação com as duas mãos, o ponto-fantasma segue só uma delas.
- "Reiniciar" age na hora, sem confirmação.
- Pinça até 25 cm acima do campo conta como toque vertical, mesmo que a intenção fosse apontar.

## Créditos
Texturas e a pedra em 3D são do [Poly Haven](https://polyhaven.com), licença **CC0** (domínio público), obtidas pelas cópias no GitHub em [zuujis-cc0](https://github.com/zuujis-cc0): Leafy Grass, Forest Ground 04, Gravel Floor 02, Dirt, Castle Brick 07 e Boulder 01 (só a forma, reduzida para 200 triângulos).

- Folhas, ramo de pinheiro e cascas (`assets/tex/folhas.png`): texturas do *Stylized Nature* da [Quaternius](https://quaternius.com) (**CC0**), da cópia em [walterpalladino/godot-quaternius-ultimate-stylized-nature](https://github.com/walterpalladino/godot-quaternius-ultimate-stylized-nature) (repositório sob licença **MIT**, © 2025 Walter H. Palladino), remontadas num atlas de 512 px. As cores do degradê da grama seguem a textura de grama do mesmo pacote.
- Pedra das encostas (`assets/tex/rocha.jpg`): Rock023 do [ambientCG](https://ambientcg.com/a/Rock023) (**CC0**), da cópia em [zuujis-cc0/ambientcg-materials-rock](https://github.com/zuujis-cc0/ambientcg-materials-rock).

O tanque e o restante do cenário (formas das árvores, grama, vento, nuvens, sombras e misturas do solo) são modelados ou gerados por código neste projeto.

Arquitetura interna: `docs/ARQUITETURA.md`.
