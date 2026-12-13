# TugaIPTV

IPTV program

Aplicação Android para telefone em orientação horizontal, com um portal web para gerir listas IPTV através do endereço MAC e da chave apresentados pela aplicação.

## Serviço web local

O serviço está em `service/server.mjs` e usa apenas módulos incluídos no Node.js, incluindo SQLite. Requer Node.js 22.5 ou superior.

```powershell
cd service
npm.cmd start
```

Depois, abre `http://127.0.0.1:8787`. Na primeira autenticação de um MAC, o serviço regista esse dispositivo e associa-lhe a chave de seis dígitos. Os acessos seguintes verificam o hash da chave. O limite é de oito tentativas por endereço IP em cada janela de 15 minutos.

As listas e sessões ficam em `service/data/tugaiptv.sqlite`. Utilizadores e palavras-passe Xtream são cifrados com AES-256-GCM antes de serem guardados. A chave de cifragem é criada automaticamente em `service/data/encryption.key`; guarda cópias seguras da base de dados e dessa chave em conjunto. O conteúdo de `service/data` está excluído do controlo de versões.

O serviço escuta por predefinição apenas em `127.0.0.1`. Para acesso pela Internet, coloca-o atrás de um proxy HTTPS, configura o domínio permitido em `ALLOWED_ORIGINS` (se necessário) e mantém a porta interna inacessível publicamente. No primeiro ecrã da app, toca em **Configurar website** e introduz o endereço HTTPS público do serviço. Exemplos de configuração:

```powershell
$env:HOST = '127.0.0.1'
$env:PORT = '8787'
$env:ALLOWED_ORIGINS = 'https://tugaiptv.example'
npm start
```

Também podes definir `TUGA_ENCRYPTION_KEY` como uma chave base64 com 32 bytes, gerada com `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Se a variável estiver definida, o serviço usa-a em vez do ficheiro local.

## Limites atuais

- O endereço MAC apresentado pela app é um identificador local em formato MAC, não o MAC físico do Wi-Fi. O primeiro login associa esse valor à chave no serviço.
- O portal guarda as listas no serviço e a app sincroniza-as ao abrir ou atualizar o gestor de listas. A app carrega canais M3U e canais ao vivo Xtream no ecrã TV ao vivo, incluindo EPG XMLTV quando o M3U informa `url-tvg` e programação Xtream quando o servidor a disponibiliza. O catálogo VOD de filmes e séries continua por integrar.
- O serviço deve ser publicado com HTTPS antes de aceitar dados reais pela Internet.

Abre a pasta do projeto no Android Studio para compilar a aplicação Android.
