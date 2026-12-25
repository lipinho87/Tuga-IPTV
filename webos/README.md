# Tuga IPTV para LG webOS

Aplicação webOS independente, com navegação pelo comando da TV e identidade visual alinhada com as versões Android e Windows.

## Funcionalidades atuais

- Ecrã inicial para TV ao vivo, filmes, séries, favoritos e gestão de listas.
- Adição de listas M3U por URL e contas Xtream Codes.
- Pesquisa por categoria e canal/conteúdo.
- Pré-visualização silenciosa do canal selecionado e reprodução ao vivo; para Xtream, tenta primeiro a extensão indicada pelo servidor (normalmente MPEG-TS), depois as alternativas HLS/TS.
- Logótipo Tuga IPTV e capas com proporção preservada; capas indisponíveis mostram o título em vez de uma imagem partida.
- Reprodução através do leitor nativo da TV quando suporta HLS/MPEG-TS; caso contrário (por exemplo, no simulador) usa `hls.js` e `mpegts.js`, incluídos em `vendor/`.
- Favoritos e listas guardados no armazenamento local da aplicação; o último catálogo carregado fica em cache local e é mostrado ao reabrir a app sem fazer pedidos automáticos ao Xtream.
- A atualização mantém o ecrã atual, mostra o resultado e preserva os últimos canais guardados se a rede falhar. Os pedidos Xtream são sequenciais para reduzir limites HTTP 429; a app informa quando o servidor pede para aguardar.
- A lista ativa pode ser editada (nome, URL M3U ou dados Xtream); as alterações só são guardadas depois de a nova configuração carregar com sucesso.
- Adicionar, atualizar ou editar uma lista mostra um ecrã de carregamento com o logótipo Tuga IPTV, percentagem e progresso por fase.
- Pedidos de lista sem resposta terminam com erro após 60 segundos.
- Menu principal igual ao da versão Windows. Notificações, Portal e Catch Up aparecem, mas indicam que ainda não estão disponíveis na TV LG.
- Navegação por setas, OK/Enter e Voltar do comando LG.

As credenciais introduzidas ficam guardadas localmente no armazenamento da aplicação, sem cifragem específica de hardware. A app não envia essas credenciais para o serviço Tuga IPTV.

## Preparar as ferramentas LG

Instala Node.js e o webOS CLI atual:

```powershell
npm install -g @webos-tools/cli
ares -V
```

Consulta os templates disponíveis e os requisitos da tua versão de webOS:

```powershell
ares-generate --list
```

O projeto já tem `appinfo.json`, `index.html` e os recursos necessários. Depois de instalar o SDK/simulador da versão que pretendes testar, cria e valida o pacote:

```powershell
ares-package .\webos
```

Para instalar numa TV, ativa a aplicação Developer Mode da LG, adiciona a TV ao CLI com `ares-setup-device` e usa:

```powershell
ares-install --device NOME_DA_TV .\pt.tugaiptv.webos_0.1.2_all.ipk
ares-launch --device NOME_DA_TV pt.tugaiptv.webos
```

Confirma os comandos e os passos de Developer Mode na documentação oficial da [LG webOS TV Developer](https://webostv.developer.lge.com/develop/getting-started/build-your-first-web-app).

## Limitações conhecidas

- Os servidores M3U/Xtream têm de permitir pedidos CORS à aplicação web; muitos fornecedores não permitem. Nesse caso, a TV não consegue obter a lista diretamente.
- A compatibilidade de vídeo e HLS depende do modelo e da versão webOS. A app tenta HLS para canais Xtream e recorre a MPEG-TS se o servidor não o aceitar; streams, codecs ou cabeçalhos específicos do fornecedor podem continuar sem funcionar.
- A versão inicial não sincroniza as listas guardadas no portal Tuga IPTV, não carrega EPG e não agrupa episódios de séries Xtream.
- A pré-visualização do canal é silenciosa; usa **Abrir em ecrã inteiro** para ouvir o canal.
- Testa os streams apenas com fontes que tens autorização para usar.

## Testes locais

```powershell
node --test .\webos\tests\playlist.test.js .\webos\tests\media.test.js .\webos\tests\navigation.test.js
node --check .\webos\app.js
node --check .\webos\media.js
node --check .\webos\navigation.js
node --check .\webos\playlist.js
```
