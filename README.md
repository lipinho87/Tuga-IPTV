# Tuga IPTV

Aplicação IPTV para Android (telemóveis e TVs com Google TV ou Android TV, como as TCL) e Windows, com portal web para gerir listas através do endereço MAC e do código apresentados pela aplicação.

## Portal e serviço online

O portal e a API estão publicados em <https://tugaiptv-portal.tugaiptv.workers.dev>. A API corre num Cloudflare Worker e guarda dispositivos, sessões e listas numa base Cloudflare D1. A aplicação Android usa este endereço por predefinição.

Para associar a aplicação ao portal, abre **Configurar website** e regista o MAC e o código apresentados no ecrã. Depois, podes gerir e sincronizar as listas pelo portal.

O serviço normal da aplicação é o portal publicado. Não é necessário iniciar `service/server.mjs` nem executar um servidor Node local para usar a app.

## Desenvolvimento local do portal e da API

Segue o [guia de desenvolvimento e publicação na Cloudflare](cloudflare/README.md). Para executar o Worker e o portal localmente, configura `cloudflare/.dev.vars`, aplica as migrações locais e inicia o Wrangler:

```powershell
cd cloudflare
npm install
npm run db:migrate:local
npx wrangler dev
```

O Wrangler serve a versão local em `http://127.0.0.1:8787`. Os dados locais da D1 são separados dos dados publicados. O ficheiro `cloudflare/README.md` explica como configurar `cloudflare/.dev.vars` e publicar alterações.

O servidor Node em `service/server.mjs` continua disponível como alternativa autónoma para desenvolvimento. Requer Node.js 22.5 ou superior e usa SQLite local:

```powershell
cd service
npm.cmd start
```

## Aplicação

- Android: abre a pasta do projeto no Android Studio para compilar.
- Windows: na pasta `desktop`, executa `npm install` e `npm start` para abrir a aplicação; `npm run dist` cria em `desktop/dist` o instalador (`TugaIPTV-Setup.exe`) e o executável portátil. O primeiro arranque pede a associação do dispositivo ao portal.

## Google TV e Android TV

O mesmo APK serve para telemóveis e TVs. Numa TV, a app aparece no ecrã inicial, ajusta o tamanho ao ecrã e usa-se só com o comando:

- setas, OK e Voltar em todos os ecrãs; o destaque dourado mostra onde se está (`TvFocus.java`);
- no leitor, CH+/CH− ou esquerda e direita mudam de canal; num filme, série ou Catch Up, esquerda e direita recuam e avançam;
- Play/Pausa, Stop, avançar e recuar do comando também funcionam.

Para experimentar no Android Studio, cria em *Device Manager* um dispositivo da categoria *TV* e arrasta o APK para o emulador. Nos ramos `claude/…`, o GitHub Actions («Test Android TV») compila a app e percorre-a num emulador de Android TV; o APK e as imagens dos ecrãs ficam 30 dias na página da execução.

As TVs TCL com outro sistema (Roku TV, Fire TV ou sistemas próprios) não estão cobertas.

## Publicar uma versão Android

Todas as versões têm de ser assinadas com a mesma chave; com outra, os utilizadores não conseguem atualizar e o trial reinicia. Os APK compilados no Android Studio não devem ser distribuídos.

1. Uma única vez, com o [GitHub CLI](https://cli.github.com) autenticado, executa `powershell -ExecutionPolicy Bypass -File tools\configurar-assinatura.ps1` e guarda uma cópia da pasta indicada fora do computador.
2. Para cada versão, aumenta `versionCode` e `versionName` em `app/build.gradle.kts`, escreve as novidades em `NOVIDADES.md` (aparecem no aviso de atualização) e junta as alterações a `main`. **Isso publica a versão para os utilizadores:** o GitHub Actions compila, assina, confirma a chave, cria a etiqueta e publica o APK. Se o número não mudar, nada é publicado.

## Publicar uma versão Windows

A aplicação procura atualizações nas versões do GitHub com etiqueta `windows-v…`; as etiquetas `v…` são do Android.

Aumenta `version` em `desktop/package.json` (e em `desktop/package-lock.json`), escreve as novidades em `NOVIDADES-WINDOWS.md` e junta as alterações a `main`. **Isso publica a versão para os utilizadores:** o GitHub Actions cria o instalador, testa a atualização a partir da versão 1.0.0 e publica. Se o número não mudar, nada é publicado.

Nos ramos `claude/…` o instalador é criado e testado, mas não publicado; fica 30 dias na página da execução, em Actions.

O nome `TugaIPTV-Setup.exe` não pode mudar. Uma versão publicada à mão tem de usar `--latest=false`: a versão "latest" tem de ser a do APK, porque é a que o Android e o portal procuram.

## Notas

- O endereço MAC apresentado pela aplicação é um identificador local da app, não o MAC físico do Wi-Fi.
- O portal publicado usa HTTPS. Os segredos da Cloudflare e os dados locais não devem ser adicionados ao Git.
