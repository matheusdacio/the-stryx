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
| Perguntas OSC dentro de SysEx pela USB ficaram sem resposta | testado em 28/12 |
| Recepção, transmissão e **OSC podem ser ligados separadamente para a USB MIDI**, em Setup > Audio/MIDI | manual |
| Chave REMOTE: Ethernet, Wifi Client ou Access Point | manual |
| Access Point: rede `MR18-xx-xx-xx`, mesa em 192.168.1.1, **no máximo 4 aparelhos**, sem senha de fábrica (só aceita WEP) | manual |
| Wifi Client: a mesa entra numa rede Wi-Fi existente, 2,4 GHz, WEP/WPA/WPA2 | manual |
| Qualquer aparelho na mesma rede pode controlar a mesa | manual |
| 6 auxiliares para retorno | manual |

O teste de 28/12 pode ter falhado só porque o OSC da USB está desligado. É o que a Etapa 0 resolve.

## Como o app chega na mesa

Uma página web não fala com a mesa direto: ela usa UDP, e o navegador não abre UDP. Por isso **o Mac é o intermediário**:

```
celular (app, logado) → Firebase → aba do app no Mac → mesa
```

- A aba do modo palco no Mac já está logada e já escuta o Firestore. Ela recebe os pedidos e aplica.
- O celular do músico usa qualquer internet (4G serve). Não precisa entrar na rede da mesa, então não esbarra no limite de 4 aparelhos.
- O que muda é só o último trecho, do Mac até a mesa:

| Caminho | Quando | Último trecho | Instala algo? | No estúdio |
|---|---|---|---|---|
| **A** | a USB lê e grava | Web MIDI do Chrome, OSC em SysEx | não | Mac na USB da mesa e em qualquer internet. Roteador dispensado |
| **B** | a USB não responde ou só grava | ponte em Node no Mac, `localhost` ⇄ UDP 10024 | sim, um script do próprio repo | Mac no Wi-Fi do roteador da mesa e internet pelo iPhone no cabo |

**Sem internet no estúdio**, nem isso nem a sincronia do modo palco funcionam. O som continua como está, e o ajuste volta para o M-AIR Edit pelo roteador. Uma página local servida pelo Mac fica para a Etapa 5, se fizer falta.

### Descartado

- **App nativo com UDP:** loja, contas de desenvolvedor e uma segunda versão do app para manter.
- **Celular falando com o Mac pela rede local:** o app é HTTPS, e o navegador barra chamada para endereço local sem HTTPS. O Chrome abriu exceção com permissão; no Safari do iPhone não achei confirmação.
- **Conta de serviço do Firebase no Mac:** desnecessária, a aba já está logada.

---

## Etapa 0: teste em casa (decide A ou B)

Não precisa de cabo de rede. Quem faz os passos 1 a 6 é o Cristiano; o Mac fica sem internet do 2 ao 5.

1. Chave REMOTE em **Access Point**, com a mesa ligada.
2. No Mac, conectar no Wi-Fi `MR18-xx-xx-xx`.
3. Abrir o M-AIR Edit e conectar. Quando ele perguntar o sentido da sincronização, escolher **da mesa para o PC**; o contrário apaga o que está na mesa.
4. Salvar uma cena em arquivo. É o backup.
5. Em Setup > Audio/MIDI, na USB, ligar recepção, transmissão e OSC. Em Setup > Network, preencher em Wifi Client a rede de casa (2,4 GHz) e a senha.
6. Mudar a chave para **Wifi Client** e voltar o Mac para o Wi-Fi de casa.

**Nunca segurar o botão RESET por 10 segundos:** volta tudo para a fábrica. Por 2 segundos, só a rede.

Depois, o Claude testa:

- **T1:** repetir as perguntas pela USB (`/xinfo`, `/ch/01/config/name`, `/ch/01/mix/fader`).
- **T2:** as mesmas perguntas pela rede. Depende da permissão "Rede Local" do macOS para o app Claude, que é decisão do Cristiano.
- **T3:** com o ok dele e nada ligado nas saídas, gravar um valor num envio sem uso, ler de volta e desfazer.
- **T4:** mudar um fader no M-AIR Edit e ver se a mudança chega ao Mac.
- **T5:** no Chrome, abrir o chip 👂 Mesa e contar os canais que aparecem. O esperado pode ser só 2.
- **T6:** tocar uma música do celular num canal da mesa e ver o modo palco avançar sozinho.

Passou em T1, T3 e T4 pela USB: caminho A. Senão, caminho B.

## Etapa 1: publicar o que está pronto

- **E1-1.** Testar no app logado, com dois aparelhos: Próxima, Anterior, "Só eu" e o quadro "Terminando". Rodar `npm run dev` e abrir no Chrome do Mac.
- **E1-2.** Ver se as regras do Firestore deixam membro gravar `palco` em `ensaios/{id}`.
- **E1-3. Duração aprendida.** Quando o ouvido registrar começo e silêncio de fim da mesma música, oferecer: "Essa durou 3:42. Salvar como duração?". Grava `duracaoSeg`. Nunca sobrescreve sozinho.
- **E1-4.** PR, com versão e CHANGELOG cobrindo também os 5 `feat` anteriores que ficaram sem versão.

## Etapa 2: conexão com a mesa e proteção

- **E2-1. `src/mesa/protocolo.js`**, lógica pura: endereços, conversão dB ⇄ 0..1, montar e ler mensagem (binária para UDP, texto para SysEx). Testar com `node`, como em `fimDeMusica.js`.
- **E2-2. `src/mesa/conexao.js`**: `ler(endereco)`, `gravar(endereco, valor)`, `aoMudar(fn)`, `estado`. As telas só conhecem essa interface.
  - Caminho A: `navigator.requestMIDIAccess({ sysex: true })`, porta com "MR18" no nome.
  - Caminho B: `mesa/ponte/ponte.js`, só módulos do Node, ouvindo **apenas em 127.0.0.1** e aceitando só a origem do app. Renovar `/xremote` a cada 8s (expira em 10s).
- **E2-3. Lista fechada do que o app pode gravar:** envio de canal para retorno e volume do retorno. Ganho, phantom, Main e roteamento ficam fora, mesmo que alguém peça pelo Firestore.
- **E2-4. Backup:** ao conectar, ler e guardar nomes, envios e volumes dos retornos. Botão "Voltar ao começo do ensaio".
- **E2-5. Painel da mesa** no Mac: conectada ou não, último pedido aplicado, quem está em qual retorno.

## Etapa 3: Meu retorno

- **E3-1. Tela** `src/components/retorno/RetornoPage.jsx`, rota `/retorno`. Entrada por um botão 🎧 no modo palco e no card do evento. A barra de baixo já tem 6 itens: não acrescentar outro.
- **E3-2. Conteúdo:** volume geral do meu retorno em cima; depois um fader por canal, com o nome e a cor que estão na mesa. O canal da pessoa vem primeiro, com o rótulo "Eu".
- **E3-3. Quem usa qual:** o técnico liga cada retorno a uma ou mais pessoas. Quem não está ligado a nenhum vê "Pede pro Cristiano te colocar num retorno".
- **E3-4. Proteção do ouvido**, aplicada no Mac, não só na tela:
  - teto por retorno, padrão 0 dB, que só o técnico muda;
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
- **E4-9. Sem medir:** os demais canais recebem corte e compressor da tabela, com o compressor **desligado** até o ganho ser acertado no estúdio.
- **E4-10. Cena "Base casa"** salva em arquivo no M-AIR Edit, à parte do backup da Etapa 0.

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

1. Mac na USB da mesa. Conferir internet no Mac e nos celulares.
2. Caminho B: Mac no Wi-Fi do roteador, iPhone no cabo e a ponte rodando.
3. Em Ajustes > Som, tirar os efeitos sonoros do Mac da MR18.
4. Abrir o modo palco no Chrome do Mac e deixar a aba à vista. Conferir "mesa conectada" e o backup.
5. Carregar a cena "Base casa". Acertar o ganho dos canais não medidos, conferir o dos medidos com a banda tocando e ligar os compressores que faltam.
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

Não confirmados: pan do envio, snapshots da mesa, parâmetros de efeito e o formato da resposta em SysEx (`F0 00 20 32 32 <texto> F7`).

## Decisões do Cristiano

- Todos os aparelhos andam juntos no modo palco.
- O avanço é na reta final, pela duração, mostrando as Observações que já existem.
- O retorno fica no The Stryx, sem software de terceiros.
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
