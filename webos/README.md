# Tuga IPTV para LG webOS

A app da TV usa os ecrãs da versão Windows (`desktop/`): TV ao vivo, filmes, séries, Catch Up, favoritos e histórico, listas, portal, licença, notificações e definições.

**`app.js`, `styles.css` e `index.html` desta pasta são gerados. Não os edites à mão.** As alterações fazem-se em `desktop/` (ecrãs comuns) ou em `webos-src/` (o que é só da TV).

## Gerar e testar

```powershell
cd webos-src
npm install
npm run build
npm test
```

As permissões da TV estão em `requiredACG`, no `appinfo.json`: `deviceinfo.query` (identificador da TV) e `application.launcher` (abrir o browser). Um novo pedido `luna://` pode precisar de outra.

Se uma mudança no Windows tocar num dos pontos adaptados à TV, `npm run build` para com um erro que indica o texto que mudou, para ser corrigido em `webos-src/build.mjs`.

| Ficheiro de `webos-src/` | Função |
| --- | --- |
| `build.mjs` | Junta os ecrãs do Windows, adapta textos e estilos e converte o código para o webOS 5 (Chromium 68) |
| `bridge.js` | Definições, catálogos, rede e serviços da TV (no Windows: `main.cjs` e `preload.cjs`) |
| `license.js` | Verificação da licença (no Windows: `license.cjs`) |
| `vault.js` | Cifra das listas, favoritos, histórico e catálogos guardados na TV |
| `media.js`, `stream.js` | Leitor da TV, com `hls.js`/`mpegts.js` quando não há suporte nativo (simulador), e motivos de falha |
| `navigation.js`, `remote.js` | Comando: setas, OK, Voltar, CH+/CH−, teclas de reprodução e teclado virtual |
| `texts.js`, `tv.css`, `compat.js` | Textos e estilos só da TV e funções em falta nas TVs antigas |

## Empacotar e instalar

```powershell
npm install -g @webos-tools/cli
ares-package .\webos
ares-install --device NOME_DA_TV .\pt.tugaiptv.webos_0.2.5_all.ipk
ares-launch --device NOME_DA_TV pt.tugaiptv.webos
```

Para instalar numa TV, ativa primeiro a aplicação Developer Mode da LG e adiciona a TV com `ares-setup-device`. Os passos estão na documentação da [LG webOS TV Developer](https://webostv.developer.lge.com/develop/getting-started/build-your-first-web-app).

## Diferenças em relação ao Windows

- Não há botões Copiar nem Ecrã inteiro no leitor: na TV não têm utilidade.
- Não há botão Atualizar nem procura de versões novas: na TV, as atualizações são feitas pela loja da LG.
- Voltar no ecrã inicial entrega o comando à TV (`platformBack`), que mostra o ecrã principal ou pergunta se queres sair, conforme a versão do webOS.
- Não descodifica AC-3/E-AC-3 por si; usa o que o leitor da TV suportar. O simulador não suporta estes formatos.
- Cabeçalhos HTTP próprios de um canal (`User-Agent`, `Referer`) não podem ser enviados.
- Ficheiros EPG comprimidos (`.gz`) só abrem em TVs com Chromium 80 ou superior.
- O efeito dos controlos de brilho e volume da app sobre o vídeo depende do modelo da TV.

As listas, favoritos, histórico e catálogos ficam cifrados na TV (AES-GCM), com uma chave criada em cada TV e não exportável. O MAC e a chave do portal ficam legíveis, para o trial e a assinatura não se perderem se a TV apagar essa chave; nesse caso, as listas adicionadas só na TV têm de ser introduzidas outra vez. Se a base de dados da TV não estiver disponível, a app guarda as listas sem cifra. Testa apenas com fontes que tens autorização para usar.
