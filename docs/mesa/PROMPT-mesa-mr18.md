# Prompt: mesa MR-18 dentro do The Stryx

> Plano de 28/12/2026, escrito sobre o commit `efce4ce` (branch `claude/mr-18-conexao-mixagem-a6a1d4`). **Aguardando aprovação do Cristiano.**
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

Texto aceito pela USB, conferido pela rede em 28/12 no canal 4. 61 ajustes seguidos foram aplicados em 0,67 s, e os 1.013 valores voltaram iguais no fim.

| Ajuste | Texto enviado |
|---|---|
| Envio para retorno, fader, ganho | dB: `/ch/04/mix/02/level -35.5`, `/headamp/04/gain 20` |
| Liga e desliga (canal, corte, compressor) | `OFF` testado; `ON` ainda não |
| Corte de graves e frequência do EQ | Hz: `/ch/04/preamp/hpf 100`, `/ch/04/eq/1/f 200` |
| Compressor | dB, razão e ms: `dyn/thr -20`, `dyn/ratio 2.5`, `dyn/attack 25`, `dyn/release 120`, `dyn/mgain 0` |
| Ganho do EQ | dB: `/ch/04/eq/1/g -3` |
| Nome | `/ch/04/config/name Teste` |

## Como o app chega na mesa

Uma página web não fala com a mesa direto: ela usa UDP, e o navegador não abre UDP. Por isso **o Mac é o intermediário**:

```
celular (app, logado) → Firebase → aba do app no Mac → mesa
```

- A aba do modo palco no Mac já está logada e já escuta o Firestore. Ela recebe os pedidos e aplica.
- O celular do músico usa qualquer internet (4G serve). Não precisa entrar na rede da mesa, então não esbarra no limite de 4 aparelhos.
- **Do Mac até a mesa é pela USB**, com Web MIDI no Chrome. Decisão do Cristiano: a mesa vai a lugares com Wi-Fi diferente, então nada pode depender da rede do lugar.

### Sincronizar antes, nunca passar por cima

Decisão do Cristiano: o app não pode sobrescrever o que já foi feito na mesa. Como a USB não informa os valores atuais, a leitura é pelo Wi-Fi da própria mesa, que é o mesmo em qualquer lugar:

1. O Mac entra no Wi-Fi `MR18-...`, com a chave em Access Point. Se a mesa já estiver na mesma rede do Mac (Wifi Client), este passo e o 3 não são necessários.
2. Um script do repo lê tudo e salva um arquivo. Só leitura.
3. O Mac volta para a internet, e o app carrega o arquivo.

Regras que valem para todas as etapas:

- **Conectar não envia nada.** Só vai para a mesa o que alguém mexeu, um ajuste por vez.
- **Sem sincronizar no dia, os faders ficam travados** e o app mostra a hora da última leitura.
- Se um aviso da USB mostrar valor diferente do esperado, o app atualiza o que vê e sugere sincronizar de novo.
- Mudança de envio ou ganho feita por fora (M-AIR Edit) não gera aviso: mexeu por fora, sincroniza.

**Sem internet no lugar**, o retorno pelo app e a sincronia do modo palco param. O som continua como está, e o ajuste volta para o M-AIR Edit pelo Wi-Fi da mesa.

### Descartado

- **App nativo com UDP:** loja, contas de desenvolvedor e uma segunda versão do app para manter.
- **Celular falando com o Mac pela rede local:** o app é HTTPS, e o navegador barra chamada para endereço local sem HTTPS. O Chrome abriu exceção com permissão; no Safari do iPhone não achei confirmação.
- **Mandar uma base para a mesa ao conectar:** apagaria ajustes feitos por fora.
- **Controlar pela rede do lugar:** muda a cada lugar.
- **Conta de serviço do Firebase no Mac:** desnecessária, a aba já está logada.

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

- **E2-1. `src/mesa/protocolo.js`**, lógica pura: endereços, conversão dB ⇄ 0..1, texto do SysEx e leitura dos CC. Testar com `node`, como em `fimDeMusica.js`.
- **E2-2. `src/mesa/conexao.js`**: `gravar(endereco, dB)`, `aoMudar(fn)`, `estado`. Usa `navigator.requestMIDIAccess({ sysex: true })` e a porta com "MR18" no nome.
- **E2-2b. `mesa/sincronizar/`**: script em Node, sem dependência, que procura a mesa na rede em que o Mac estiver (broadcast de `/xinfo` na porta 10024, mais 192.168.1.1 no Wi-Fi dela), lê a lista de endereços e salva `mesa-AAAA-MM-DD.json` fora do repo. No app, botão "Sincronizar com a mesa" escolhe esse arquivo.
- **E2-3. Lista fechada do que o app pode gravar:** envio de canal para retorno e volume do retorno. Ganho, phantom, Main e roteamento ficam fora, mesmo que alguém peça pelo Firestore.
- **E2-4. Backup:** o arquivo da sincronização é o backup. O botão "Voltar ao começo do ensaio" devolve só o que o app mudou.
- **E2-5. Painel da mesa** no Mac: conectada ou não, último pedido aplicado, quem está em qual retorno.

## Etapa 3: Meu retorno

- **E3-1. Tela** `src/components/retorno/RetornoPage.jsx`, rota `/retorno`. Entrada por um botão 🎧 no modo palco e no card do evento. A barra de baixo já tem 6 itens: não acrescentar outro.
- **E3-2. Conteúdo:** volume geral do meu retorno em cima; depois um fader por canal, com o nome e a cor que estão na mesa. O canal da pessoa vem primeiro, com o rótulo "Eu".
- **E3-3. Quem usa qual:** o técnico liga cada retorno a uma ou mais pessoas. Quem não está ligado a nenhum vê "Pede pro Cristiano te colocar num retorno".
- **E3-4. Proteção do ouvido**, aplicada no Mac, não só na tela:
  - teto por retorno, que só o técnico muda. Padrão: 0 dB, ou o valor que já está na mesa, se for maior (há envios em +10 dB). O teto nunca abaixa nada sozinho;
  - subida limitada a 6 dB por segundo; descida imediata.
- **E3-5. Mesa fora do ar:** se `mesa/status` tiver mais de 60s, travar os faders e avisar "A mesa não está conectada". Pedido antigo não pode ser aplicado depois: ignorar os com mais de 10s.
- **E3-6. Guardar e voltar:** "Salvar meu retorno" e "Usar o do último ensaio".
- **E3-7. Gravação:** arrastando, no máximo 3 por segundo, mais uma ao soltar.

### Dados

```
mesa/config    { tecnicos: [uid], canais: [{ id: 'ch01', nome, cor }], retornos: { '1': { nome, uids: [uid], teto: 0.75 } } }
mesa/status    { em, por }                      // a aba do Mac renova a cada 30s
retornos/{n}   { pedido: { volume, envios: { ch01: 0.6 }, em, por }, aplicado: { volume, envios, em } }
```

`pedido` é do músico; `aplicado` é da aba do Mac e mostra o que está valendo na mesa.

### Regras do Firestore

As regras não estão no repo. Copiar as atuais do console para `firestore.rules` antes de mexer, e pedir a quem administra o Firebase para publicar.

**Atenção:** hoje, qualquer pessoa que entra com Google vira membro automaticamente (`AuthContext.jsx`). Ser membro não pode bastar para mexer no som: vale a lista de `mesa/config`.

```
function tecnico() {
  return request.auth.uid in get(/databases/$(database)/documents/mesa/config).data.tecnicos;
}
match /mesa/config   { allow read: if request.auth != null; allow write: if tecnico(); }
match /mesa/status   { allow read: if request.auth != null; allow write: if tecnico(); }
match /retornos/{n}  {
  allow read: if request.auth != null;
  allow write: if tecnico() ||
    request.auth.uid in get(/databases/$(database)/documents/mesa/config).data.retornos[n].uids;
}
```

O primeiro `mesa/config` é criado à mão no console, com o uid do Cristiano em `tecnicos`.

## Etapa 4: regular o som

Ferramenta de terminal em `mesa/medicao/`, fora do app. Independe das Etapas 1 a 3.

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
| **Gravar o ensaio por música** | grava o L/R pela USB e corta sozinho, porque o modo palco sabe quando cada uma começou | M | rota do Main para a USB |
| **Click só no fone** | o metrônomo do app sai por um canal da mesa que só vai ao retorno do batera | M | saída de áudio do Chrome para a MR18 |
| **Passagem de som guiada** | canal por canal: "toca o bumbo", mostra se o ganho está bom | M | depende da Etapa 4 |
| **Delay no tempo da música** | ajusta o tempo do delay pelo BPM ao trocar de música | P | endereço do efeito |
| **Ajustes por música** | mutar microfone sem uso, subir a guitarra no solo | G | só depois de meses estáveis: erra na frente do público |
| **Retorno sem internet** | página local servida pelo Mac no roteador da mesa | M | só se a internet do estúdio falhar |

## No estúdio

1. Mac na USB da mesa. Entrar no Wi-Fi dela, sincronizar e voltar para a internet.
2. Conferir internet nos celulares e carregar a sincronização no app.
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

Pela rede o valor vai em 0..1; pela USB, em dB no texto. Não confirmados: pan do envio, snapshots da mesa e parâmetros de efeito.

## Decisões do Cristiano

- Todos os aparelhos andam juntos no modo palco.
- O avanço é na reta final, pela duração, mostrando as Observações que já existem.
- O retorno fica no The Stryx, sem software de terceiros.
- A mesa é controlada pela USB. O Wi-Fi dela serve só para sincronizar no começo.
- O app nunca passa por cima do que já está na mesa.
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
