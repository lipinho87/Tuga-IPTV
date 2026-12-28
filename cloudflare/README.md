# Publicar o portal TugaIPTV gratuitamente na Cloudflare

Esta configuração publica os ficheiros em `../site`, serve a API pelo Worker e guarda dispositivos, sessões e listas numa base Cloudflare D1. O serviço local em `../service` continua disponível para desenvolvimento.

## Portal publicado

O portal está publicado em <https://tugaiptv-portal.tugaiptv.workers.dev>. A aplicação Android usa este endereço como serviço predefinido; também pode ser configurado no ecrã inicial através de **Configurar website**.

## Pagamento e período de teste

O portal oferece dez dias de teste por dispositivo. Depois, um pagamento único de 4,99 € ativa o dispositivo sem data de fim. O checkout é alojado pela Stripe; a aplicação e o site só recebem o pagamento confirmado pelo webhook assinado da Stripe. Para aceitar pagamentos reais, cria uma conta Stripe e configura os seguintes segredos no Worker. Nunca coloques as chaves no repositório ou na app:

```powershell
npx wrangler secret put STRIPE_SECRET_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
```

Na Stripe, cria um endpoint webhook para `https://tugaiptv-portal.tugaiptv.workers.dev/api/billing/webhook` e ativa `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded` e `charge.dispute.closed`. Um reembolso total ou uma contestação perdida desativa o dispositivo. Guarda o segredo de assinatura desse endpoint como `STRIPE_WEBHOOK_SECRET`. O preço está em `PRICE_CENTS`, no Worker.

O cliente paga com PayPal ou MB WAY. Ativa os dois em [Métodos de pagamento](https://dashboard.stripe.com/settings/payment_methods): enquanto um deles estiver desligado, a Stripe recusa abrir o checkout. O PayPal pede uma conta PayPal Business, ligada nessa mesma página.

Depois de configurar os segredos, publica o Worker e aplica a nova migração D1:

```powershell
npm run db:migrate:remote
npm run deploy
```

Enquanto não houver chaves Stripe configuradas, o portal continua a mostrar o estado do trial, mas o botão de pagamento indica que o pagamento ainda não está configurado.

### Testar um pagamento com dinheiro fictício

```powershell
cd cloudflare
npm ci
cd ..
node tools/testar-stripe.mjs
```

O teste pede a chave secreta de **teste** da Stripe (`sk_test_…`), recusa chaves reais e corre o portal só neste computador, com uma base temporária que é apagada no fim. Não uses chaves de teste no portal publicado: qualquer pessoa poderia ativar a app com um cartão fictício.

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
