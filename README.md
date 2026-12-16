# Tuga IPTV

Aplicação IPTV para Android e Windows, com portal web para gerir listas através do endereço MAC e do código apresentados pela aplicação.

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
- Windows: na pasta `desktop`, executa `npm install` e `npm start` para abrir a aplicação; `npm run dist` cria o executável portátil. O primeiro arranque pede a associação do dispositivo ao portal.

## Notas

- O endereço MAC apresentado pela aplicação é um identificador local da app, não o MAC físico do Wi-Fi.
- O portal publicado usa HTTPS. Os segredos da Cloudflare e os dados locais não devem ser adicionados ao Git.
