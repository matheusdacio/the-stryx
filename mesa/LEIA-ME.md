# Stryx Mesa

A tela única da banda no show, sem internet: músicas, retorno, Falar e click. No Mac, também passagem de som guiada e medição das caixas.

## Abrir

1. Mac na USB da mesa. Mac e mesa no roteador da banda.
2. O M-AIR Edit pode ficar aberto junto.
3. Abra o aplicativo **Stryx Mesa**. O navegador abre a tela do Mac. Deixe o aplicativo aberto enquanto a banda usa, e saia pelo botão Encerrar.
4. Na primeira vez o Mac pede duas permissões: rede local e microfone. A rede acha a mesa; o microfone é como o som dela chega.

Abrir não muda nada na mesa. Se ela não aparecer, entre por um minuto no Wi-Fi dela (`MR18-…`): o programa lê tudo, e depois é só voltar. O controle é sempre pela USB.

Na mesa, em Setup > Audio/MIDI, `USB Rx`, `USB Tx` e `USB/OSC` precisam estar marcados.

## Antes de sair, com internet

No The Stryx, neste Mac e com o Stryx Mesa aberto, abra o evento e clique em **🎒 Levar pro show**. Se o navegador não deixar, ele baixa um arquivo: abra pelo botão da aba Show. Daí em diante não precisa de internet. Mudou o repertório? Leve de novo.

## No celular

- Cada um aponta a câmera para o QR code, escolhe o nome, e você libera no Mac. Só na primeira vez. Quem não tem retorno pode usar **Só ver as músicas**.
- **Músicas:** quem pode trocar passa de música, e a tela de todos acompanha. De início todos podem; na aba Show do Mac você marca quem, um ou vários. Os outros só espiam. Se dois tocarem juntos, vale um só. Escolher pela lista é só para olhar; "Levar todos pra esta" leva a banda. Um pedal Bluetooth que mande seta ou Page Down no celular também serve.
- O som da mesa só **avisa** quando parecer que a música acabou. Nunca troca sozinho.
- **Retorno:** arraste o fader para mudar. Encostar o dedo não muda nada. Vai até +10 dB; para baixar esse limite, use a coluna Limite na aba Retornos do Mac. O limite vale para subir; o que já estava mais alto continua como estava.
- **Falar** liga com um toque e desliga com outro. Ligado, o seu microfone sai do PA e vai para os retornos. Vários podem falar ao mesmo tempo. Se o celular bloquear a tela ou perder o Wi-Fi, desliga sozinho em 2 segundos. No Mac também dá para desligar.
- **Click** toca só no retorno de quem ligou, no BPM da música. Quem liga depois entra no mesmo tempo. Trocou a música, ele para e espera alguém tocar em Começar. Só para quem usa fone.
- **Tela acesa:** um toque na página basta para o celular não apagar enquanto ela estiver aberta. Se apagar mesmo assim, ponha o Bloqueio Automático em Nunca durante o show.

Na primeira vez, clique em **Preparar o click** na aba Show. Ele usa o retorno do efeito 3 da mesa, com a saída para o PA fechada, e "Tirar o click da mesa" devolve como era.

## Passagem de som

Clique no canal e peça para só ele tocar por 20 segundos. O programa mostra o que mudaria, deixa ouvir antes e depois, e aplica com um clique. O volume no PA e nos retornos fica igual. Phantom, gate, efeitos e volume final são com você.

## Gravação

Grava os 16 canais separados enquanto a banda toca, e depois toca tudo pela mesa, com os microfones desligados.

1. Faça a passagem de som de cada instrumento antes. O ganho fica gravado e não muda depois.
2. **Gravar a banda**, toquem uma música inteira, **Parar e guardar**. Ele diz quem estourou e quem ficou sem som.
3. **Ouvir a gravação.** Ninguém toca: a mesa toca o que foi gravado, com os microfones desligados. Cada um acerta o retorno no celular, e você acerta o PA. O que mudar continua valendo.
4. **Ligar os microfones** antes de tocar de verdade.

Enquanto ela toca, o Falar e o Playlist ficam fechados. As gravações ficam em `~/Library/Application Support/Stryx Mesa/gravacoes`, em WAV de 16 canais, e abrem em programas de gravação. Cada 5 minutos ocupam uns 700 MB.

## Caixas

Um microfone onde fica o público, a banda em silêncio e o ruído subindo aos poucos. O programa só sugere cortes. Para microfonia, clique em "Procurar o apito" enquanto ele acontece.

## Cópias e histórico

- **O que mudou:** quem mexeu em quê e quando, inclusive ganhos e volumes mexidos fora do Stryx Mesa.
- **Cópias:** o programa guarda uma toda vez que encontra a mesa. Escolha uma, veja o que está diferente e devolva só o que quiser. Dá para desfazer. Ela não mexe em phantom, Main, nomes, EQ dos canais nem efeitos.
- **Ganho mudado por fora:** aparece um aviso no topo. **Compensar nos volumes** fica com o ganho novo e deixa o PA e os retornos soando como antes; dá também para voltar o ganho.

## Se algo sair errado

- **Desfazer** em cada canal, **Desfazer o último** nas caixas e **Voltar ao começo do ensaio** na tela de retornos.
- A cada leitura, uma cópia da mesa vai para `~/Library/Application Support/Stryx Mesa/leituras`. Ela não inclui os efeitos: guarde também uma cena no M-AIR Edit.

## Para quem mexe no código

- Aplicativo do Mac: `mesa/mac/criar-app.sh` monta e instala em `~/Applications`. A cada versão montada, o Mac pode pedir as permissões de novo. Sem montar, dá para abrir pelo `Stryx Mesa.command`.
- Testes, com uma mesa simulada: `npm run mesa:teste`. Telas sem a mesa: `node mesa/app/teste/demo.js`.
- O que pode ser gravado está em duas listas fechadas: `protocolo.js` (músicos) e `regulagem.js` (tela do Mac).
