# Stryx Mesa

Liga a banda à MR-18 sem internet: retorno no celular, botão Falar, passagem de som guiada e medição das caixas.

## Abrir

1. Mac na USB da mesa. Mac e mesa no roteador da banda.
2. **Feche o M-AIR Edit.** Com os dois abertos, os overs (canais em par) podem ficar oscilando.
3. Dois cliques em `Stryx Mesa.command`. O navegador abre a tela do Mac.
4. Na primeira vez o Mac pede duas permissões para o Terminal: rede local e microfone. A rede acha a mesa; o microfone é como o som dela chega.

Abrir não muda nada na mesa. Se ela não aparecer, entre por um minuto no Wi-Fi dela (`MR18-…`): o programa lê tudo, e depois é só voltar. O controle é sempre pela USB.

Na mesa, em Setup > Audio/MIDI, `USB Rx`, `USB Tx` e `USB/OSC` precisam estar marcados.

## Retorno e Falar

- Cada um aponta a câmera para o QR code, escolhe o nome, e você libera no Mac. Só na primeira vez.
- Arraste o fader para mudar. Encostar o dedo não muda nada.
- **Falar** liga com um toque e desliga com outro. Ligado, a voz sai do PA e abre nos retornos. Se o celular bloquear a tela ou perder o Wi-Fi, desliga sozinho em 2 segundos. No Mac também dá para desligar.
- O limite vale para subir. O que já estava mais alto continua como estava.

## Passagem de som

Clique no canal e peça para só ele tocar por 20 segundos. O programa mostra o que mudaria, deixa ouvir antes e depois, e aplica com um clique. O volume no PA e nos retornos fica igual. Phantom, gate, efeitos e volume final são com você.

## Caixas

Um microfone onde fica o público, a banda em silêncio e o ruído subindo aos poucos. O programa só sugere cortes. Para microfonia, clique em "Procurar o apito" enquanto ele acontece.

## Se algo sair errado

- **Desfazer** em cada canal, **Desfazer o último** nas caixas e **Voltar ao começo do ensaio** na tela de retornos.
- A cada leitura, uma cópia da mesa vai para `~/Library/Application Support/Stryx Mesa/leituras`. Ela não inclui os efeitos: guarde também uma cena no M-AIR Edit.

## Para quem mexe no código

- Testes, com uma mesa simulada: `npm run mesa:teste`. Telas sem a mesa: `node mesa/app/teste/demo.js`.
- O que pode ser gravado está em duas listas fechadas: `protocolo.js` (músicos) e `regulagem.js` (tela do Mac).
