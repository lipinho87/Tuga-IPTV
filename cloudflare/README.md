# Publicar o portal TugaIPTV gratuitamente na Cloudflare

Esta configuração publica os ficheiros em `../site`, serve a API pelo Worker e guarda dispositivos, sessões e listas numa base Cloudflare D1. O serviço local em `../service` continua disponível para desenvolvimento.

## Portal publicado

O portal está publicado em <https://tugaiptv-portal.tugaiptv.workers.dev>. A aplicação Android usa este endereço como serviço predefinido; também pode ser configurado no ecrã inicial através de **Configurar website**.

## Pagamento e período de teste

O portal oferece dez dias de teste por dispositivo. Depois, um pagamento único de 4,99 € ativa o dispositivo sem data de fim. O cliente paga com PayPal ou MB WAY e os dois são cobrados pela [API do PayPal](https://developer.paypal.com/mbway). O dispositivo só fica ativo depois de o PayPal confirmar ao Worker que recebeu o dinheiro.

É preciso uma conta PayPal Business e a [aprovação do MB WAY pelo PayPal](https://developer.paypal.com/mbway). O botão MB WAY só aparece com `PAYPAL_MBWAY` igual a `on` (`npx wrangler secret put PAYPAL_MBWAY`), para definir depois dessa aprovação. Até lá, o cliente só vê o PayPal. Cria uma aplicação "Live" em <https://developer.paypal.com/dashboard/applications/live>, com um webhook para `https://tugaiptv-portal.tugaiptv.workers.dev/api/billing/webhook` e os eventos `CHECKOUT.ORDER.APPROVED`, `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.REFUNDED` e `PAYMENT.CAPTURE.REVERSED`. Guarda os dados no Worker, nunca no repositório ou na app:

```powershell
npx wrangler secret put PAYPAL_CLIENT_ID
npx wrangler secret put PAYPAL_CLIENT_SECRET
npx wrangler secret put PAYPAL_WEBHOOK_ID
```

Enquanto faltar algum destes três segredos, o portal esconde os botões de pagamento. **Antes de os definires**, acrescenta a `site/termos.html` o nome, o NIF e a morada de quem vende.

Um reembolso total ou um pagamento revertido pelo PayPal desativa o dispositivo. O preço está em `PRICE`, no Worker. O administrador também pode ativar um dispositivo à mão em `/admin.html` > **Ativar sem pagamento**, com o MAC mostrado na aplicação.

Depois de configurar os segredos, publica o Worker e aplica a nova migração D1:

```powershell
npm run db:migrate:remote
npm run deploy
```

### Testar um pagamento com dinheiro fictício

```powershell
cd cloudflare
npm ci
cd ..
node tools/testar-paypal.mjs
```

O teste pede o Client ID e o Secret da **sandbox** do PayPal, recusa chaves reais e corre o portal só neste computador, com uma base temporária que é apagada no fim. Não uses chaves da sandbox no portal publicado: qualquer pessoa poderia ativar a app com dinheiro fictício.

## Preparar a conta e a base de dados

É necessária uma conta Cloudflare gratuita. Não é necessário comprar um domínio: o Worker recebe um endereço `workers.dev`.

Na pasta `cloudflare`, executa:

```powershell
npm install
npx wrangler login
npx wrangler d1 create tugaiptv
```

O comando da base de dados mostra o `database_id`. Substitui `SUBSTITUIR_PELO_ID_DA_BASE_D1` por esse valor em `wrangler.jsonc`.

## Criar o segredo

O segredo protege os dados Xtream e as chaves dos dispositivos. Gera-o e guarda uma cópia segura: a mesma chave tem de ser mantida nas futuras publicações.

```powershell
$tugaSecret = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$tugaSecret | npx wrangler secret put TUGA_ENCRYPTION_KEY
Remove-Variable tugaSecret
```

Se precisares de publicar novamente, configura o mesmo segredo; não geres outro. Alterá-lo sem migrar os dados impede desencriptar listas guardadas e validar chaves existentes.

## Migrar a base de dados e publicar

```powershell
npx wrangler d1 migrations apply tugaiptv --remote
npx wrangler deploy
```

O endereço será mostrado no fim do `deploy`, normalmente `https://tugaiptv-portal.<conta>.workers.dev`. Testa `https://<endereço>/api/health`; deve responder `{"ok":true,"service":"TugaIPTV"}`.

Na aplicação, abre **Configurar website** e guarda esse endereço. A sincronização do site e da app usa a mesma API e base de dados.

## Desenvolvimento local

Cria `cloudflare/.dev.vars` (não é enviado ao Git) com um segredo de teste base64 de 32 bytes:

```text
TUGA_ENCRYPTION_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
```

Depois executa:

```powershell
npm run db:migrate:local
npx wrangler dev
```

O Wrangler fornece bindings locais para D1 e os ficheiros do portal. A base local é separada da base publicada.

## Notas de segurança e dados

- Não coloques `TUGA_ENCRYPTION_KEY` no repositório, no `wrangler.jsonc` nem em mensagens. Usa `wrangler secret`.
- A base D1 criada pela Cloudflare começa vazia. Os dispositivos autenticados depois da publicação registam-se no primeiro acesso; listas que só existam na base local não são copiadas automaticamente.
- As chaves de dispositivo são guardadas como HMAC com segredo do serviço; os dados Xtream/M3U são cifrados com AES-GCM.
- O plano gratuito tem limites diários de pedidos e operações D1. Se esses limites forem excedidos, a API pode parar até ao reset diário.

## Licenciamento Android

O licenciamento independente do MAC usa UUID v4, códigos de ativação e um painel administrativo em `/admin.html`. A migração D1, configuração dos segredos e passos de validação estão em [LICENSING.md](LICENSING.md).
