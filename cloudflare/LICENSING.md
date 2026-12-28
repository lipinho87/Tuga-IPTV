# Licenciamento por UUID

O licenciamento da app Android usa um identificador em formato UUID v4, derivado por SHA-256 do `ANDROID_ID` (aleatório se este não estiver disponível), guardado cifrado com AES-GCM e uma chave Android Keystore. A API recebe esse UUID; não lê nem consulta o MAC físico. O identificador mostrado na app é uma representação hexadecimal com pares separados por `:`. O botão **Copiar** copia o UUID canónico usado pela API e pelo painel.

O UUID, o MAC e a chave do portal mantêm-se ao desinstalar e reinstalar a app. Mudam com uma reposição de fábrica ou **se o APK for assinado com outra chave**, por isso todas as versões têm de usar a mesma chave de assinatura. As instalações antigas mantêm o UUID aleatório; a app envia também `stable_device_id` e o servidor regista o início do trial nesse ID, que será usado depois de uma reinstalação (no painel, o mesmo equipamento pode por isso aparecer duas vezes).

## Base de dados

Aplica `migrations/0003_device_licensing.sql`. A migração renomeia a tabela antiga `devices` para `portal_devices` para preservar o acesso legado do portal e cria:

- `devices`: UUID, datas, estado, início do trial e licença associada. O índice parcial garante no máximo um dispositivo por licença.
- `licenses`: código de ativação guardado como SHA-256, estado e expiração. O código original só é mostrado uma vez ao administrador.
- `device_rate_limits`: contadores por endereço IP em janelas de 15 minutos.

O código de ativação tem entropia aleatória e não é guardado em texto simples. A licença pode ser transferida: ao associá-la a outro dispositivo, o anterior fica bloqueado.

## Endpoints

- `POST /api/device/check` com `{ "device_id": "<uuid-v4>" }`: regista o dispositivo na primeira chamada e devolve estado/expiração dentro de um envelope assinado RSA-SHA256. Se a instalação tiver um dispositivo de portal legado autenticado, usa a data de início desse trial para não reiniciar a contagem e aceita a ativação desse MAC no painel como licença ativa.
- `POST /api/device/activate` com `{ "device_id": "<uuid-v4>", "activation_code": "TUGA-..." }`: valida o código e associa a licença ao dispositivo. Reintroduzir o código num dispositivo novo transfere a licença e bloqueia o anterior.
- `PUT /api/playlists/:id`: atualiza uma lista guardada no portal. Pode alterar o nome e mudar entre M3U e Xtream; as novas credenciais são novamente cifradas antes de serem guardadas.
- `POST /api/admin/login` com `{ "password": "..." }`: inicia sessão administrativa assinada, válida por oito horas.
- `GET/PUT /api/admin/activations`: lista os MAC ativados; com `{ "mac": "...", "active": true }` ativa (ou desativa, com `false`) um dispositivo do portal sem data de fim.
- `GET/POST /api/admin/licenses`, `GET /api/admin/devices`, `PUT /api/admin/licenses/:id/status`, `PUT /api/admin/devices/:device_id/status` e `POST /api/admin/licenses/:id/transfer`: operações do painel.

O cliente valida a assinatura RSA com a chave pública incorporada na app e só aceita uma resposta correspondente ao seu UUID. Se a rede falhar, aceita a última resposta assinada por até 72 horas. A API pública limita verificações a 120 por IP/15 minutos, ativações e inícios de sessão admin a 8 por IP/15 minutos. A API e o cliente rejeitam HTTP fora de localhost para desenvolvimento.

## Configuração do servidor

O Worker necessita de três segredos, definidos fora do repositório:

```powershell
npx wrangler secret put LICENSE_SIGNING_PRIVATE_KEY
npx wrangler secret put LICENSE_ADMIN_PASSWORD
npx wrangler secret put LICENSE_ADMIN_SECRET
```

`LICENSE_SIGNING_PRIVATE_KEY` é a chave RSA privada em Base64, DER PKCS#8, correspondente à chave pública em `DeviceLicenseClient.java`. `LICENSE_ADMIN_PASSWORD` é a palavra-passe de acesso a `/admin.html`; `LICENSE_ADMIN_SECRET` deve ser uma chave aleatória forte usada para assinar sessões admin. Não reutilizes `TUGA_ENCRYPTION_KEY` para estes fins.

Depois de definir os segredos, aplica a migração e publica:

```powershell
npm run db:migrate:remote
npm run deploy
```

Em desenvolvimento, coloca os mesmos três valores em `cloudflare/.dev.vars` (ficheiro local ignorado pelo Git) e executa `npm run db:migrate:local` e `npm run dev`. Para gerar um par de assinatura novo, atualiza a chave pública em `DeviceLicenseClient.java` e usa a chave privada correspondente no Worker antes de compilar/publicar a app.

## Teste manual

1. Aplica a migração local e inicia `npm run dev` na pasta `cloudflare`.
2. Abre `http://127.0.0.1:8787/admin.html`, autentica e cria uma licença de teste. Guarda o código mostrado; não volta a ser apresentado.
3. Instala a app num Android com acesso ao Worker HTTPS configurado. No primeiro arranque, confirma que aparece o UUID e que **Copiar** copia o UUID canónico.
4. Introduz o código. Confirma que a app abre e que `/api/device/check` devolve `active` com assinatura válida.
5. Testa uma palavra-passe/código inválido, revogação no painel, bloqueio do dispositivo e transferência para um segundo UUID.
6. Desliga a rede depois de uma verificação válida: a app deve abrir pela resposta em cache. Remove os dados cifrados de cache num ambiente de teste ou usa um dispositivo de teste sem cache para confirmar que sem rede e sem resposta válida a app mostra a ativação.

O cliente Android usa o URL de serviço já configurado pela app; para testes remotos, esse endereço tem de ser HTTPS. O modo local do Wrangler é apenas para validar API e painel em desenvolvimento.
