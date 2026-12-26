# Rio Acima

Arcade de voo em Three.js. Represaram um rio brasileiro e puseram um bloqueio
para mantê-lo assim; você pilota um hidroavião bimotor e sobe a correnteza
abrindo as comportas uma a uma. O título mora em `src/art/identity.js` (e na
aba, em `index.html`).

Jogo original: nome, personagens, visual, mundo e som são próprios. O projeto
começou como um estudo de um clássico do gênero; aquela versão está preservada
no commit `a0cd0c2`.

**Estado: pacote 3 — armas, trilha, motivo para voltar e clareza.**

| Máquina | O que faz | Cor |
|---|---|---|
| Lancha | patrulha de margem a margem | laranja |
| Helicóptero | paira e atira, um tiro por vez, a partir do trecho 3 | violeta |
| Caça | desce o rio na sua direção | amarelo |
| Aeróstato | balão ancorado por cabo, fecha um caminho | rosa |
| Bateria | canhão na margem; só o tiro diagonal alcança | vermelho |
| Drones | esquadrilha de três, a partir do trecho 7 | azul |
| Minas | barreira com uma passagem, a partir do trecho 8 | pretas, pontas acesas |
| Comporta | fecha o rio inteiro; atire para abrir | aço com roda dourada |
| Balsas de combustível | quatro em fila; voe por cima para reabastecer | verde, setas acesas |

Cinco lugares, dois trechos cada, e o rio dá a volta: **Chapada**, **Mata
Funda**, **Cidade Afogada**, **Dunas Brancas** e **Serra da Lua**.

**Clímax a cada três trechos** (`src/game/climax.js`), em rodízio e mais duro a
cada volta: *couraçado* (3), que recua atirando uma torre por vez; *dirigível*
(6), que semeia minas; *tempestade* (9), com raios anunciados por círculos na
água 1,15 s antes. Nenhum trava a partida: quem não vence passa e perde o
prêmio. O dano no chefe fica guardado entre vidas.

**Risco que recompensa:** cada alvo ou passagem raspando é um elo; a cada três
elos o multiplicador sobe (até x5) e cinco segundos parado o zeram. Abater em
alta velocidade vale 1,5×, e cruzar o trecho acima do cruzeiro paga na comporta.

**Armas:** o tiro diagonal (`X`) sai sempre para o lado da curva e mira sozinho
no que alcança, baterias primeiro; no toque ele cuida delas por conta própria.
Uma caixa por trecho traz canhão duplo (14 s), blindagem (aguenta um golpe) ou
combustível reserva. Avião extra aos 10 mil pontos e a cada 20 mil depois.

**Trilha:** composição própria em `src/audio/music.js`, um baião sintetizado em
cinco instrumentos que entram conforme o perigo; chefe e tempestade trocam a
harmonia no compasso seguinte. `N` liga e desliga.

**Motivo para voltar:** doze missões, três por vez, que dão patente; ranking dos
cinco melhores voos neste aparelho; e o **desafio do dia** (`H`), um rio
diferente por data, igual para todos que jogam naquele dia.

**Clareza:** ao cair, a tela diz o que te derrubou e como evitar. Celular e
controle vibram (o iPhone não oferece vibração a páginas).

```
npm install
npm run dev      # http://127.0.0.1:5173
npm run sim      # gate de simulação: regras e geração do mundo, em Node puro
npm run shots    # gate de mundo e render (headless, SwiftShader)
npm run music    # mede a trilha: soa, não estoura, cresce com o perigo
npm run interact # gate de interação: início, pausa, mudo, toque, game over
npm run single   # build em um único HTML autocontido (dist/rio-acima.html)
```

| | Pilotar | Acelerar / frear | Atirar | Pausa |
|---|---|---|---|---|
| Teclado | `A` `D` | `W` `S` | `Z` ou `Espaço` reto · `X` diagonal | `P` / `Esc` · `M` som · `Enter` reinicia |
| Toque | arrastar (stick flutuante) | arrastar para cima / baixo | automático; diagonal nas curvas | botão `II` |
| Gamepad | analógico ou d-pad | gatilhos | `A` reto · `B` diagonal | `Start` |

O tiro em diagonal sai para o lado em que você está indo, e abre mais quanto
mais devagar: 26° a toda, 32° no cruzeiro,
37° freando. É o único que alcança as baterias da margem, e estilhaça ao bater
no barranco.

Nada se move até o primeiro input; perder o foco pausa. Parâmetros de URL:
`?engine=a|b|c` (motor), `?debug` (fps, draws, escala), `?auto`, `?warp=N`,
`?lives=N`.

## Arquitetura

| Módulo | Papel |
|---|---|
| `world/river.js` | O mundo como função pura de `(x, z)`: meandro, largura, SDF da margem, altura. Setores ímpares são rio aberto; os pares têm um **canal duplo** de 510 unidades em que o rio para de serpentear e de variar de largura — dois braços retos, paralelos, de largura constante (≥ 28) |
| `world/terrain.js` | Chunks em streaming, 1 por frame; casters de sombra janelados |
| `world/terrainMaterial.js` | Albedo por declive/altitude/margem, camadas de rocha, verde no chão plano, oclusão pré-calculada por vértice, bounce da parede iluminada |
| `world/scenery.js` | Árvores, buritis, palafitas, ruínas e cachoeiras: plantio puro por chunk, uma `InstancedMesh` por tipo (um draw por tipo), fora do reflexo |
| `world/water.js` | Reflexão planar (half-res, far 760), refração por profundidade, flow map, espuma pela SDF |
| `view/lighting.js` | Sol rasante com shadow box que segue o jogador e snap a texel; névoa colorida |
| `view/post.js` | Bloom → grade (ACES, saturação, contraste, vinheta, motion blur por reprojeção) → SMAA → grain |
| `view/shapes.js` | Modelos por loft e slab, um template por tipo, clonados |
| `view/fx.js` | Explosões em três tempos, instanciadas, closed-form no vertex shader; congelam no hitstop |
| `view/shaderGuards.js` | Guarda da normal flat-shaded contra `normalize(0)` |
| `audio/` | Motor por RPM sem batimento, reverb do cânion por largura, mixagem que muda com combustível baixo |
| `game/game.js` | Sim a 120 Hz com interpolação; relógio de tensão (combustível); raspão; projéteis hostis com um dono só |
| `game/entities.js` | Os sete tipos (os `kind` internos seguem `ship`, `heli`, `jet`, `balloon`, `tank`, `bridge`, `fuel`); `DIFFICULTY` por trecho; máquinas distantes são desenhadas até 1,75× maiores e voltam ao tamanho real a 170 unidades, antes de poderem colidir |
| `view/marker.js` | Sombra de gameplay sob o avião — a sombra física, com sol rasante, cairia deslocada e informaria errado |
| `art/direction.js` | Paleta única **e** `BIOMES`: os cinco lugares, blend de 400 unidades a partir da comporta |
| `art/identity.js` | Nome do jogo, frase de abertura, nomes dos lugares |
| `game/climax.js` | Couraçado, dirigível e tempestade: quando, onde e como atacam |
| `view/storm.js` | Chuva, círculos de aviso e raios; só mostra, quem decide é a simulação |
| `game/missions.js`, `core/profile.js` | Missões, patente, ranking e o rio do dia |
| `audio/music.js` | A trilha: partitura, instrumentos e arranjo por intensidade |
| `view/causes.js` | O que derrubou o avião, em palavras |
| `core/input.js` | Teclado, toque e gamepad atrás de uma interface analógica; bordas com latch |
| `view/sky.js` | Domo de céu em três paradas que os biomas pintam; a água reflete |
| `core/autopilot.js` | Piloto determinístico — é o harness, não feature |

Decisões que sustentam o resto: mundo como função pura (colisão exata,
determinismo, terreno infinito); zero `Math.random()` na simulação; timestep
fixo com câmera em tempo de frame; **nenhuma cor literal fora de
`direction.js`**.

## Verificação

`npm run shots` sobe o build headless, pilota com o autopilot e captura estados
fixos em `shots/`. Aceita uma lista de instantes, para rodar em duas metades
(`SHOTS_PORT=4183 node tools/shots.mjs 14 52 84 122`). Reprova em:

- erro de console **ou warning de GL** — o Chrome reporta draw call descartado
  como warning;
- **frame preto** (luma média do screenshot < 5);
- **morte contra o terreno** — canal impossível é bug, não dificuldade;
- draws > 220 ou triângulos > 800k — tetos derivados da decomposição por passe
  medida em `tools/probe-cost.mjs`, documentada no próprio gate.

- card cobrindo a tela durante o voo;
- **três mortes no mesmo ponto** — uma morte para inimigo é o bot jogando mal;
  três no mesmo lugar é um lugar por onde ninguém passa.

`npm run sim` roda em Node, sem navegador: 71 asserções sobre o que os
playtests reclamaram, cada uma fixada como regra — pista livre no início e no
respawn, nada atira de volta antes do setor 3, navio nunca sai da água (testado
nos dois canais de cada ilha), posto perde uma letra por tiro com 0,35 s de
graça, voar devagar reabastece mais, ângulos do tiro diagonal, e a janela real
para destruir uma casamata (0,40–0,47 s de aproximação, medida de 2 em 2
unidades). Um voo inteiro do piloto por sete setores registra **todo** tiro
inimigo — origem, direção, intervalo — e reprova se algum sair de trás, se um
helicóptero atirar duas vezes seguidas, ou se mirar antes do setor 5.

`npm run interact` cobre o que o piloto automático nunca toca — os caminhos que
uma pessoa usa: tela de início, pausa, mudo, polegar no vidro (eventos de toque
reais via CDP), lockout do game over, e a escala de resolução, acionada pela
própria lentidão do SwiftShader.

Morte para inimigo ou por tanque vazio é reportada, não reprova; cada morte por
tiro registra origem e velocidade do projétil. O piloto roda com `lives=9`
porque game over interrompe a medição — o que se mede é sobrevivência por
trecho, não vidas. Frame time é tendência: SwiftShader não diz nada sobre GPU
real.

Ferramentas de investigação em `tools/`: `bisect.mjs` (trial por patch em
runtime, luma de screenshot real), `probe-nan-object.mjs` (atribui NaN a um
objeto), `probe-gl.mjs` e `probe-tick1.mjs` (atribuem erros de GL a programa
e frame), `probe-cost.mjs` (custo por passe).

## Bugs reais que o harness pegou

Fase 1: ilhas estreitando os canais abaixo da envergadura; piloto mirando
posição em vez de velocidade; overshoot da lei proporcional; escolha de canal
tardia; economia de combustível quebrada; vales interiores inundados.

Fase 2:

1. **Quadro preto intermitente.** `flatShading` deriva a normal por
   `normalize(cross(dFdx, dFdy))`; da câmera espelhada da reflexão sobram
   slivers sub-pixel com derivadas zero → NaN → half-float da reflexão → água
   amostra → cinco mips de bloom espalham pelo frame. Guardado em
   `shaderGuards.js`.
2. **Primeiro frame lixo.** Shadow map nascido dentro de um render para target
   custom sobe mal parametrizado; 31 draws falhavam. Um render de aquecimento
   para o framebuffer padrão resolve.
3. **Espuma como neon.** Calibrada contra a luz placeholder, saturava sob o sol
   novo e cruzava o limiar de bloom.
4. **Gate cego.** `renderer.info.autoReset` zerava as estatísticas a cada passe
   fullscreen; o teto de draw calls lia ~1 e nunca reprovaria.

Fase 3:

5. **Rajada à queima-roupa.** O tell do helicóptero começava numa janela de
   distância, mas a rajada saía depois dele — meio segundo em que o avião fecha
   ~60 unidades. Três mortes com 0,08–0,16 s até o impacto, indesviáveis por
   qualquer um. Piso de distância por tiro; rajada abandonada se o alvo passou.
6. **Piloto cego a projéteis.** Somar empurrões por tiro falha numa rajada
   aberta: esquerda, direita e nada se cancelam e o avião voa no tiro do meio.
   Virou busca de brecha por tempo de interceptação, com qualquer sinal de dz.
7. **Reflexo de inimigo custa igual ao inimigo.** 27 entidades no setor 6
   dobradas pela reflexão: 252 draws. Entidades em layer própria que a câmera
   espelhada não vê; o avião continua refletindo porque é pista de posição.

Rodada "jogável por qualquer um":

8. **O jogo começava sem o jogador.** Dentro de um iframe a página não tem foco
   ao carregar; o avião voava sozinho até bater. Três modos no laço — pronto,
   rodando, pausado — e nada se move antes do primeiro input.
9. **Tiro inimigo invisível.** Dardo no vermelho escuro de acento sobre água
   escura: uma ameaça que o jogador devia desviar e não via. Cor própria em
   HDR, acima do limiar de bloom.
10. **Escala de resolução cega para máquina lenta.** O filtro de hitch
    descartava todo frame acima de 100 ms — ou seja, todos os frames de quem
    roda a 8 fps. Mediana em vez de média filtrada. Pego pelo gate de
    interação.
11. **Título por cima do jogo.** O card nascia visível no HTML e o primeiro
    "esconder" era tratado como não-mudança. Nenhum gate numérico viu; um
    screenshot em retrato viu. Virou gate.

Segundo playtest ("navios dentro das montanhas", "helicóptero na cara",
"muitos inimigos", "impossível escapar dos canhões", "o posto morre junto"):

12. **Navio atravessando ilha.** Patrulhava de margem a margem do rio inteiro.
    Agora fica no canal em que nasceu.
13. **Ilha na linha de largada.** Descoberto pelo teste, não pelo jogador: o
    avião nasce na linha de centro e havia uma ilha a 100 unidades do início —
    quem não desviasse no primeiro segundo morria. Pior, o respawn usava a
    mesma linha, que dentro de uma faixa de ilha é sempre terra. Ilhas não
    existem mais perto de uma largada ou de uma ponte.
14. **Casamata à queima-roupa.** Descer o canhão para a beira d'água o deixou
    16 unidades mais perto do alvo; num canal estreito ao lado de uma ilha o
    obus tinha 0,15 s de voo. O piloto morreu sete vezes seguidas ali. Sem
    casamata ao lado de ilha; piso de distância para atirar.
15. **Piso de rajada medido em distância, não em tempo.** 70 unidades eram um
    terço de segundo até o impacto. Subiu para ~0,6 s.
16. **Piloto atravessando a linha do tiro.** A busca de brecha avaliava o
    destino, não o caminho: saía de uma posição segura e cruzava o rio pelo
    ponto exato onde o obus chegaria.
17. **Sem reabastecer durante a invulnerabilidade.** O teste de posto ficava
    abaixo do retorno antecipado de invulnerável.
18. **Zona livre do posto só valia no próprio chunk.** A posição do posto virou
    função pura do índice, para os chunks vizinhos também respeitarem.

Terceiro playtest ("canal estreito e curvo em dupla, fica bem difícil"):

19. **Ilha curta em rio que serpenteia.** As ilhas eram manchas de 230
    unidades largadas num rio que continuava fazendo curva por baixo: canal
    estreito *e* curvo. Viraram trechos: 510 unidades com o meandro e a
    largura travados, um por setor par.
20. **Sorteio de setor distribui mal.** Uma moeda por setor deu quatro canais
    duplos seguidos e nenhum trecho aberto para casamata até o setor 8.
    Alternância fixa: aberto, duplo, aberto, duplo.
21. **Dois inimigos no mesmo braço.** Um por braço por chunk, braços
    alternados entre chunks, longe das pontas do chunk; balão não divide braço
    com vizinho. Menor distância medida entre dois no mesmo braço: 88.
22. **Tiro inimigo atravessando o morro.** Com uma faixa de terra no meio do
    rio, um helicóptero num braço alcançava quem estava no outro. Tiros
    inimigos param no terreno, como os do jogador.

Quarto playtest ("triplo direcionado é covardia", "tomei tiro vindo de trás"):

23. **Rajada tripla com predição.** Três tiros por rajada, cada um mirado em
    onde o avião *estaria*. Agora é um tiro por vez; nos setores 3 e 4 ele
    sai reto pela linha do próprio helicóptero (desvia-se saindo da frente),
    e do setor 5 em diante mira onde o avião *está*, sem predição — quem se
    move, escapa.
24. **Casamata atirando pelas costas.** O cone de tiro era medido só em
    ângulo e alcance; com o avião já passando, o tiro vinha de lado ou de
    trás, fora da tela. A casamata só atira em quem ainda está chegando (25
    unidades antes dela, no mínimo) e todo projétil viaja rio abaixo.
25. **Relógio de tiro que nunca vencia.** Achado pelo teste novo: o relógio do
    helicóptero só corria dentro da janela de tiro, que o avião atravessa em
    um segundo e meio — com o intervalo dos setores 3–4 ele quase nunca
    atirava, e a regra "reto no começo" não teria o que mostrar. O relógio
    corre desde que o helicóptero entra em vista; o aviso (tell) continua só
    podendo começar dentro da janela.

Pacote 2:

26. **Caça atravessando a comporta fechada.** Descia do trecho seguinte e surgia
    por trás do chefe. Agora caças e drones esperam a comporta abrir.
27. **Progresso salvo de longe.** Atirar na comporta a meio trecho já movia o
    ponto de retorno; morrer em seguida levava o avião para a frente. Salva ao
    passar por ela.
28. **Chefe fechando a saída.** Parado diante da comporta, o couraçado tomava
    metade de um rio estreito. Sem rio à frente, ele encalha na margem.

29. **Tiro cruzado na bifurcação.** Dois helicópteros atiravam juntos, um de cada
    lado, na entrada do canal duplo do trecho 10: o piloto morreu 22 vezes
    seguidas ali. Eles se revezam, e um voo de dezesseis trechos virou teste.

Pacote 3:

30. **Baterias frente a frente.** Atiravam juntas e fechavam o rio; achado num dos
    rios do desafio diário. Agora se revezam, e sete rios diferentes viraram teste.
31. **Esquadrilha de margem a margem.** Em rio estreito os drones ocupavam a
    largura toda. Voam junto a uma margem, com a outra livre.
32. **Caixa que nunca saía.** O rodízio pulava sempre o combustível, porque os
    trechos de clímax consumiam a vez dele.

## Como a fase 2 foi feita

Seis agentes em paralelo, cada um dono de um conjunto disjunto de arquivos,
todos lendo `direction.js` e nenhum tocando `main.js`, `terrain.js` ou
`game.js`. Integração, gates e depuração ficaram com um único integrador.
Depuração não paraleliza: os quatro bugs acima só existiam com os módulos
juntos.

## Próximo

Os três pacotes do plano estão feitos. Em aberto, e só uma pessoa resolve:
ouvir a trilha, sentir a dificuldade, jogar num celular de verdade e medir fps
em GPU real. O ranking é local; um ranking entre jogadores pede servidor.
