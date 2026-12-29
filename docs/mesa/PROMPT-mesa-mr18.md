# Prompt: mesa MR-18 dentro do The Stryx

> Plano de 28/12/2026, escrito sobre o commit `efce4ce` (branch `claude/mr-18-conexao-mixagem-a6a1d4`). **Aprovado em 28/12.** Etapas 2, 3 e 4 construídas no mesmo dia; em 29/12, a tela única do show, a troca por quem for escolhido e o click individual. Ver `mesa/LEIA-ME.md`. O avanço automático pela mesa saiu do The Stryx: o som só avisa. Faltam publicar, a prova com a banda e o resto da Etapa 5.
> Dá para colar inteiro numa sessão nova do Claude Code aberta neste projeto. Execute uma etapa por vez.

## Objetivo

1. Cada músico regula o próprio retorno pelo The Stryx, sem app de terceiros.
2. O som da banda é medido e regulado com apoio do Claude no estúdio.
3. A mesa e o modo palco trabalham juntos (avanço automático, gravação por música, click).

Tudo precisa ficar pronto e testado em casa. No estúdio, só ligar e regular.

## O que já existe

- **Modo palco sincronizado** (`5872d71`): campo `palco` em `ensaios/{id}`; botão "Ao vivo / Só eu".
- **Ouvido na mesa** (`efce4ce`): `src/components/ensaios/OuvidoMesa.jsx` e `src/utils/fimDeMusica.js`. Avança cerca de 20s antes do fim previsto por `duracaoSeg` e mostra as Observações da anterior.
- Os dois estão sem push e nunca rodaram no app logado nem com a mesa real.

## O que se sabe da mesa

Fonte do que é "manual": manual da linha X AIR da Behringer, irmã da MR-18. Confirmar na mesa real.

| Fato | Origem |
|---|---|
| Pela USB o Mac vê 18 entradas, 18 saídas e uma porta MIDI | testado em 28/12 |
| **A USB grava:** `F0 00 20 32 32 /ch/04/mix/fader -60 F7`, com o nível **em dB no texto**. A mesa aplica | testado no canal 4, firmware 1.25 |
| A USB avisa mudança por CC: canal MIDI 1 fader, 2 mudo, 3 pan; CC 0 a 15 = canais 1 a 16, 21 a 26 = retornos, 31 = Main | testado nos faders dos canais 1, 2 e 4; o resto é do guia de MIDI da XR18 |
| **A USB não responde a perguntas**, nem depois de reiniciar | testado em 28/12 |
| Pelo Wi-Fi da própria mesa, 1.013 ajustes lidos em 16 s | testado em 28/12 |
| Recepção, transmissão e **OSC podem ser ligados separadamente para a USB MIDI**, em Setup > Audio/MIDI | manual |
| Chave REMOTE: Ethernet, Wifi Client ou Access Point | manual |
| Access Point: rede `MR18-xx-xx-xx`, mesa em 192.168.1.1, **no máximo 4 aparelhos**, sem senha de fábrica (só aceita WEP) | manual |
| Wifi Client: a mesa entra numa rede Wi-Fi existente, 2,4 GHz, WEP/WPA/WPA2 | manual |
| Qualquer aparelho na mesma rede pode controlar a mesa | manual |
| 6 auxiliares para retorno | manual |
| A mesa **não responde a broadcast**, só a pergunta direta | testado em 28/12 |
| Com o fader do canal fechado, o envio no ponto 3 (PRE) continua chegando ao retorno | medido em 28/12 |
| Overs (5 e 6) são par: um lado espelha o outro. Vários ajustes em menos de 60 ms fazem o par oscilar por segundos | medido em 28/12, com o M-AIR Edit aberto |

Texto aceito pela USB, conferido pela rede em 28/12 no canal 4. 61 ajustes seguidos foram aplicados em 0,67 s, e os 1.013 valores voltaram iguais no fim.

| Ajuste | Texto enviado |
|---|---|
| Envio para retorno, fader, ganho | dB: `/ch/04/mix/02/level -35.5`, `/headamp/04/gain 20` |
| Liga e desliga (canal, corte, compressor) | `OFF` testado; `ON` ainda não |
| Corte de graves e frequência do EQ | Hz: `/ch/04/preamp/hpf 100`, `/ch/04/eq/1/f 200` |
| Compressor | dB, razão e ms: `dyn/thr -20`, `dyn/ratio 2.5`, `dyn/attack 25`, `dyn/release 120`, `dyn/mgain 0` |
| Ganho do EQ | dB: `/ch/04/eq/1/g -3` |
| Nome | `/ch/04/config/name Teste` |

### Ordem dos canais, desde 28/12

Mudou para casar com o multicabo de 8 vias da bateria. Cada canal levou junto nome, cor, ganho, corte, gate, EQ, compressor, volume, pan, grupos e envios.

| 1 | 2 | 3 | 4 | 5 e 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 a 16 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Bumbo | Caixa | Tom 1 | Tom 2 | Overs (48V) | Surdo | Baixo | Violao | Gtr Base | Gtr Solo | Teclado | Matheus, Marcio, Marcos, Cristiano |

O que este plano diz sobre "canal 1" ou "canal 4" em testes anteriores vale para a ordem antiga. A cena salva na memória da mesa ainda tem a ordem antiga.

**Cores por família:** bateria azul (4), instrumentos e teclado verde (2), vozes magenta (5), retornos ciano (6), efeitos branco (7), Playlist amarelo (3), Main e Talkback vermelho (1). O Playlist é o retorno do efeito 4 com entrada USB: é por ele que sai a música do Mac. Pela USB a cor vai como número. O Stryx Mesa usa as mesmas.

**Talkback do Cristiano:** ele quer um interruptor que mande o microfone ora para o canal 16, ora para a entrada 18. A 17/18 é de linha, e o microfone dele usa 42,5 dB de ganho no canal 16: pode chegar baixo demais. Na leitura, a 17 está com o ganho no máximo e a 18 não. Medir antes de comprar o interruptor. Alternativa no Stryx Mesa: botão ou pedal "Falar" (E3-8).

**Grupos, refeitos em 28/12 sem mudar o volume de ninguém:**

| Família | Canais | Grupo de volume (DCA) | Grupo de mudo |
|---|---|---|---|
| Bateria | 1 a 7 | 1 | 3 |
| Instrumentos | 8 a 12 | 2, em +3,8 dB | 1 |
| Voz | 13 a 16 | 3 | 2 |
| Todos | 1 a 16 | nenhum | 4 |

O grupo de volume 4 ficou livre. O Talkback fica fora de todos.

## Como o app chega na mesa

**Tudo funciona sem internet** (pedido do Cristiano em 28/12). Um programa no Mac, o **Stryx Mesa**, faz a ligação:

```
celulares ──Wi-Fi do roteador da banda──> Mac (Stryx Mesa) ──USB──> MR-18
```

- O programa roda no Mac e abre no navegador. O celular lê um QR code e abre a mesma tela, com a cara do The Stryx. Nada para instalar no celular.
- A rede é o roteador que a banda já usa com a mesa. Vai junto para qualquer lugar e não precisa ter internet.
- **Controle pela USB.** Decisão do Cristiano: a mesa vai a lugares com Wi-Fi diferente.
- **Leitura pela rede do roteador**, com a mesa ligada nele. Sem a mesa no roteador, lê uma vez pelo Wi-Fi dela, que aceita só 4 aparelhos.
- A regulagem é por regras medidas (Etapa 4), sem depender do Claude. Com internet, ele ajuda no que é gosto ou problema fora do comum.

### Sincronizar antes, nunca passar por cima

Decisão do Cristiano: o app não pode sobrescrever o que já foi feito na mesa. Como a USB não informa os valores atuais, a leitura é pelo Wi-Fi da própria mesa, que é o mesmo em qualquer lugar:

1. Com a mesa no roteador, o Stryx Mesa lê tudo sozinho ao abrir. Só leitura.
2. Sem ela no roteador, o Mac entra no Wi-Fi `MR18-...` (chave em Access Point), lê e volta.
3. Se a leitura vier incompleta, repete o que faltou. Nunca grava com leitura incompleta: em 28/12 vieram 1.009 de 1.013 numa tentativa.

Regras que valem para todas as etapas:

- **Conectar não envia nada.** Só vai para a mesa o que alguém mexeu, um ajuste por vez.
- **Sem sincronizar no dia, os faders ficam travados** e o app mostra a hora da última leitura.
- Se um aviso da USB mostrar valor diferente do esperado, o app atualiza o que vê e sugere sincronizar de novo.
- Mudança de envio ou ganho feita por fora (M-AIR Edit) não gera aviso: mexeu por fora, sincroniza.

### Descartado

- **App nativo com UDP:** loja, contas de desenvolvedor e uma segunda versão do app para manter.
- **Celular → Firebase → Mac:** era o desenho anterior. Parava sem internet e exigia mudar as regras do Firestore.
- **A tela do retorno dentro do site do The Stryx:** o site é HTTPS, e o navegador barra chamada para endereço local. Por isso a página do retorno é servida pelo próprio Mac.
- **Mandar uma base para a mesa ao conectar:** apagaria ajustes feitos por fora.
- **Controlar pela rede do lugar:** muda a cada lugar.
---

## Etapa 0: teste em casa

Feito em 28/12: OSC ligado na USB em Setup > Audio/MIDI (`USB Rx`, `USB Tx`, `USB/OSC`), gravação e aviso de fader pela USB, leitura completa pelo Wi-Fi, e gravação pela USB de envio, ganho, corte, compressor, EQ, mudo e nome.

Falta:

- **T5.** No Chrome, abrir o chip 👂 Mesa e contar os canais que aparecem. Podem ser só 2.
- **T6.** Tocar uma música do celular num canal e ver o modo palco avançar sozinho.

- **T7.** Com o amplificador de fone na saída do auxiliar 1 (retorno do Cristiano), volume do amplificador no mínimo, mudar pela USB o envio de um instrumento ligado e ouvir a diferença. Depois, repetir pela tela Meu retorno.

Todo teste com som começa com o fone fora do ouvido.

**Nunca segurar o botão RESET por 10 segundos:** volta tudo para a fábrica. Por 2 segundos, só a rede. No M-AIR Edit, sincronizar sempre **da mesa para o PC**.

## Etapa 1: publicar o que está pronto

- **E1-1.** Testar no app logado, com dois aparelhos: Próxima, Anterior, "Só eu" e o quadro "Terminando". Rodar `npm run dev` e abrir no Chrome do Mac.
- **E1-2.** Ver se as regras do Firestore deixam membro gravar `palco` em `ensaios/{id}`.
- **E1-3. Duração aprendida.** Quando o ouvido registrar começo e silêncio de fim da mesma música, oferecer: "Essa durou 3:42. Salvar como duração?". Grava `duracaoSeg`. Nunca sobrescreve sozinho.
- **E1-4.** PR, com versão e CHANGELOG cobrindo também os 5 `feat` anteriores que ficaram sem versão.

## Etapa 2: conexão com a mesa e proteção

- **E2-1. `mesa/app/protocolo.js`**, lógica pura: endereços, conversão dB ⇄ 0..1, texto do SysEx e leitura dos CC. Testar com `node`, como em `fimDeMusica.js`.
- **E2-2. `mesa/app/servidor.js`**, só módulos do Node: serve as telas na rede do roteador, recebe os pedidos e avisa todos os aparelhos quando algo muda.
- **E2-2b. `mesa/app/usb/`**, em Swift: MIDI (gravar e ouvir avisos) e áudio dos 18 canais. O Chrome pode entregar só 2, por isso não passa por ele. Protótipos já testados em 28/12: enviar SysEx, gravar um canal e tocar num canal USB.
- **E2-2c. Abrir com dois cliques** (`Stryx Mesa.command`), mostrando o QR code e se a mesa está na USB e na rede.
- **E2-3. Lista fechada do que o app pode gravar:** envio de canal para retorno e volume do retorno. Ganho, phantom, Main e roteamento ficam fora, mesmo que alguém peça. A regulagem da Etapa 4 só roda na tela do Mac, com confirmação.
- **E2-4. Backup:** o arquivo da sincronização é o backup. O botão "Voltar ao começo do ensaio" devolve só o que o app mudou.
- **E2-5. Painel da mesa** no Mac: conectada ou não, último pedido aplicado, quem está em qual retorno.

## Etapa 3: Meu retorno

- **E3-1. Tela** servida pelo Mac, com o visual do The Stryx (mesmas cores e botões de `src/index.css`).
- **E3-2. Conteúdo:** volume geral do meu retorno em cima; depois um fader por canal, com o nome e a cor que estão na mesa. O canal da pessoa vem primeiro, com o rótulo "Eu".
- **E3-3. Quem usa qual:** na primeira vez, a pessoa escolhe o nome e o Mac confirma. O aparelho fica lembrado. Os nomes já estão na mesa: 1 Cristiano, 2 Juninho, 3 Matheus, 4 Marcio, 5 Marcos, 6 Albano.
- **E3-4. Proteção do ouvido**, aplicada no Mac, não só na tela:
  - teto por retorno, que só o técnico muda. Padrão: +10 dB, o máximo da mesa (mudado em 29/12, a pedido dele; antes era 0 dB). O teto nunca abaixa nada sozinho;
  - subida limitada a 6 dB por segundo; descida imediata.
- **E3-5. Mesa fora do ar:** se o Mac perder a USB ou o celular perder o Mac, travar os faders e avisar "A mesa não está conectada". Pedido antigo não pode ser aplicado depois: ignorar os com mais de 10s.
- **E3-6. Guardar e voltar:** "Salvar meu retorno" e "Usar o do último ensaio".
- **E3-7. Gravação:** arrastando, no máximo 20 ajustes por segundo, mais um ao soltar. A mesa aplicou 61 em 0,67 s.

- **E3-8. Botão "Falar"** para cada vocalista, na tela do próprio retorno (pedido do Cristiano em 28/12). Um toque liga, outro desliga (mudado em 29/12, a pedido dele; antes era segurar):
  - fecha o fader do canal no PA e abre a voz nos retornos, no nível combinado. Os envios estão antes do fader, então os retornos continuam ouvindo. Não usar o mudo do canal: ele cala os retornos também;
  - ao desligar, devolve fader e envios exatos de antes. Se o celular cair, travar ou bloquear a tela, desliga sozinho em 2 segundos, e só religa com outro toque;
  - quantos quiserem ao mesmo tempo, cada um com o próprio microfone (mudado em 29/12, a pedido dele; antes era um por vez). As telas mostram quem está falando;
  - ao desligar, volta tudo que o Falar mexeu, mesmo que pareça igual: a mesa ocupada aplica atrasado (visto em 29/12);
  - (29/12) gravação da banda (`fita.js`, `ponte gravarbanda` e `tocarbanda`): canal N sai na USB N e volta nela (`rtnsw`), conferido na mesa. Ao tocar, desconta o `rtntrim` e acompanha o ganho atual. O Playlist fecha porque ouve a USB 1/2, por onde voltam bumbo e caixa. Provado na mesa em 29/12 com um bipe por canal: os 16 voltaram no lugar certo e em -30,0 dB, a troca leva 1,1 s e a volta 0,8 s. Matar o programa no meio deixa os microfones desligados, e ao abrir de novo "Devolver como estava" conserta;
  - (29/12) o ganho do Baixo subiu 18 dB fora do programa e ninguém percebeu. Por isso existem `vigia.js` (avisa), `historico.js` (anota) e `copias.js` (devolve). O M-AIR Edit pode ficar aberto: o Cristiano usa os dois. Com ele aberto, um par às vezes fica indo e voltando por até 2 s, mas o programa confere e termina certo: 30 de 30 arrastos em até 0,3 s, e 14 de 14 grupos de 5 ajustes (o pior levou 10 s), medido em 29/12. Não ajudou: mandar os dois lados, esperar a confirmação de cada valor, nem desligar `linkcfg/fdrmute`, que não vale para os envios; A devolução recusa cópia com outra ordem de canais e nunca toca em phantom, Main nem no retorno do click;
  - ler a mesa toda é devagar de propósito, 3 perguntas a cada 40 ms, e para enquanto alguém mexe. Com 6 já houve atraso, com 12 ou mais ela para de responder.
  - aceita pedal Bluetooth ou USB ligado ao Mac, para quem está com as mãos ocupadas.

### Dados

Ficam num arquivo no Mac: quem usa qual retorno, tetos, o retorno salvo de cada um e as leituras da mesa. Nada vai para o Firebase.

## Etapa 4: regular o som

**Passagem de som guiada**, na tela do Mac e sem internet: "agora só o bumbo", grava 20 segundos, mostra antes e depois, aplica com um toque e deixa comparar. Depois do último canal, mede o PA.

- **E4-1. `captar.swift`:** grava N segundos dos 18 canais pela USB. O macOS vai pedir acesso ao microfone.
- **E4-2. `analisar.py`** (só numpy): por canal, volume médio, pico e folga até estourar; do microfone da sala, curva em terços de oitava; do conjunto, faixas em que um instrumento cobre outro.
- **E4-3. Ruído rosa** a -20 dBFS, tocado pelo Mac num retorno USB da mesa.
- **E4-4. Sugestão de EQ do Main:** cortar antes de reforçar, até 3 dB por passo e 6 dB no total. Com over no lugar de microfone de medição, não mexer sozinho acima de 8 kHz.
- **E4-5. Microfonia:** achar o pico estreito que cresce e sugerir o corte só ali.
- **E4-6.** Testar em casa com o microfone do Mac e um arquivo de som conhecido.

### Base do som, feita em casa

Pedido do Cristiano em 28/12: sair de casa com ganho, corte e compressor prontos, e no estúdio só ajustar.

- **E4-7. Medidos em casa:** violão, baixo e microfones de voz, um por vez, no mesmo canal que usam no estúdio. 30 segundos tocando ou cantando no trecho mais forte. Ganho para o pico ficar entre -12 e -10 dBFS; a folga cobre quem toca mais forte com a banda.
- **E4-8. Compressor dos medidos:** depois do ganho, porque o threshold depende dele. Calcular na gravação o threshold que reduz de 3 a 6 dB nos trechos fortes.
  - Medir a redução na própria mesa, não por simulação: tocar a gravação no canal USB com `preamp/rtnsw ON`, ler `/meters/6` (0 a 15 gate, 16 a 31 compressor) e voltar para `OFF`. No baixo, a simulação deu o triplo do real.
  - Comparar antes e depois sempre com o volume igualado.
  - **Baixo, feito em 28/12:** ganho mantido em 20 dB (pico em -10,8 dBFS); compressor -31 → -22 dB, release 18 → 120 ms, ganho de saída +6 → +1 dB; corte ligado em 30 Hz. Ficou uns 3 dB mais baixo que antes: conferir no estúdio.
- **E4-9. O que já existe manda.** A mesa já tem ganho, EQ e compressor feitos pela banda. Comparar com a tabela e propor só as diferenças que valem a pena, canal por canal, com antes e depois. Nunca aplicar a tabela inteira.
- **Feito em 28/12, sem medir:** pan de Baixo (36 à direita) e Caixa (100 à esquerda) no centro. Corte ligado em todos: violão e caixa 80 Hz; guitarras 90; overs 150; bumbo 30; surdo e teclado 40; tons 60; vozes 100. O pan aceita texto de -100 a 100 pela USB.
- **E4-10. Cena "Base casa"** salva em arquivo no M-AIR Edit, à parte da cena original.

Referência para comparar:

| Canal | Corte de graves | Compressor (razão, ataque, release) | Medido em casa |
|---|---|---|---|
| Voz | 100 Hz | 3:1, 10 ms, 120 ms | sim |
| Violão | 90 Hz | 2,5:1, 20 ms, 150 ms | sim |
| Baixo | 35 Hz | 4:1, 25 ms, 120 ms | sim |
| Guitarra | 90 Hz | sem | não |
| Bumbo | 30 Hz | 4:1, 25 ms, 100 ms | não |
| Caixa | 90 Hz | 3:1, 10 ms, 100 ms | não |
| Tons | 60 Hz | sem | não |
| Overs | 250 Hz | sem | não |

São pontos de partida, não regra. Gate, EQ fino, efeitos e retornos ficam para o estúdio: dependem do vazamento entre microfones e da sala.

### Aplicação

O Claude propõe, o Cristiano aprova, o Claude aplica e guarda o valor anterior. Sem controle pela USB ou pela rede, ele diz os valores e o Cristiano põe no M-AIR Edit. O Main só muda por esse caminho, nunca pelo app.

## Etapa 5: o que seria legal

Por ordem de valor sobre esforço. Cada uma é independente e só entra com o ok do Cristiano.

| Ideia | O que faz | Tamanho | A confirmar |
|---|---|---|---|
| **Gravar o ensaio por música** | grava os 18 canais separados pela USB (perto de 9 GB por hora) e corta por música; dá para remixar depois | M | espaço no Mac |
| **Delay no tempo da música** | ajusta o tempo do delay pelo BPM ao trocar de música | P | endereço do efeito |
| **Ajustes por música** | mutar microfone sem uso, subir a guitarra no solo | G | só depois de meses estáveis: erra na frente do público |

## No estúdio

1. Roteador ligado, com a mesa e o Mac nele. Mac na USB da mesa.
2. Abrir o Stryx Mesa, conferir a leitura e mostrar o QR code para a banda.
3. Em Ajustes > Som, tirar os efeitos sonoros do Mac da MR18.
4. Abrir o modo palco no Chrome do Mac e deixar a aba à vista. Conferir "mesa conectada" e o backup.
5. Acertar o ganho dos canais não medidos, e conferir o dos medidos com a banda tocando.
6. Over no lugar do público, com o canal fora do Main e dos retornos. Ruído rosa começando baixo.
7. Microfonia, PA e depois os retornos.
8. Cada músico ajusta o próprio retorno no celular.
9. Uma música inteira com o avanço automático ligado.

## Endereços OSC

Origem: código da biblioteca `xair-api-python`, testada pelo autor numa MR18. Conferir na Etapa 0.

| O quê | Endereço | Valor |
|---|---|---|
| Identificação | `/xinfo` | leitura |
| Nome e cor do canal | `/ch/01/config/name`, `/ch/01/config/color` | texto, inteiro |
| Envio do canal para o retorno 1 | `/ch/01/mix/01/level` | 0..1 |
| Envio da entrada 17/18 e dos efeitos | `/rtn/aux/mix/01/level`, `/rtn/1/mix/01/level` | 0..1 |
| Volume do retorno | `/bus/1/mix/fader` | 0..1 |
| Mudo do retorno | `/bus/1/mix/on` | 1 ligado, 0 mudo |
| Retornos em estéreo | `/config/buslink/1-2` | 0 ou 1 |
| Main | `/lr/mix/fader` | 0..1 |
| EQ do Main | `/lr/eq/mode`, `/lr/eq/1..6/{type,f,g,q}` | modo 0 paramétrico, 1 gráfico, 2 TEQ |
| Ganho | `/headamp/01/gain` | -12 a 60 dB, linear em 0..1 |

Nível em dB para 0..1: de -10 a +10, `(dB+30)/40`; de -30 a -10, `(dB+50)/80`; de -60 a -30, `(dB+70)/160`; de -90 a -60, `(dB+90)/480`. 0 dB = 0,75.

Pela rede o valor vai em 0..1; pela USB, em dB no texto. O retorno de efeito aceita entrada USB: `config/rtnsrc` pela USB é `U0102` a `U1718` (na rede, 0 a 8), e o nome vai entre aspas. Não confirmados: pan do envio, snapshots da mesa e parâmetros de efeito.

## Decisões do Cristiano

- Todos os aparelhos andam juntos no modo palco, e **quem pode trocar é configurável**, um ou vários (29/12; de início, todos). Antes, o avanço seria automático na reta final; o Cristiano desistiu porque há paradas imprevistas e a mesa não reconhece a música.
- Depois da troca, as Observações da música anterior ficam à vista.
- No show, uma tela só: músicas, retorno, Falar e click (29/12).
- Click individual: só ouve e só vê quem ligou (29/12).
- O retorno e a regulagem funcionam sem internet e sem software de terceiros.
- A mesa é controlada pela USB. O Wi-Fi dela serve só para sincronizar no começo.
- O app nunca passa por cima do que já está na mesa.
- Ajustes técnicos: o Claude faz o mais indicado, porque o Cristiano se considera inexperiente. Sempre com cópia de antes e relatório do que mudou.
- Tudo é preparado e testado em casa antes do estúdio, inclusive ganho, corte e compressor do que dá para ligar.

## Regras de trabalho

1. Uma etapa por vez, um commit por item, em português, no estilo do histórico. Sem push nem merge sem pedido.
2. Nos arquivos tocados, `npx eslint <arquivos>` e `npm run build`. O lint geral já tem erros antigos: não corrigir.
3. Localizar pelo trecho com `grep -n`, não por número de linha.
4. Tom informal da banda nos textos. Sem TypeScript e sem biblioteca nova.
5. Nada é gravado na mesa sem o ok do Cristiano, fora os envios que o próprio músico move na Etapa 3.

## Não mexer

- `src/utils/fimDeMusica.js` e a sincronia do modo palco, além do que está na Etapa 1.
- Regras do Firestore publicadas, sem quem administra o projeto.
- Ganho, phantom, roteamento e Main pelo app.

## Como reportar

Por etapa: o que ficou pronto, o que foi testado e como, o que só dá para testar na mesa e o que contrariou este plano. Se um fato da mesa não bater, parar e avisar em vez de adaptar por conta própria.
