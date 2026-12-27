# Tuga IPTV para TV Hisense (VIDAA)

A app da TV usa os ecrãs da versão Windows (`desktop/`), tal como as da LG e da Samsung: TV ao vivo, filmes, séries, Catch Up, favoritos e histórico, listas, portal, licença, notificações e definições.

**Em `vidaa/`, os ficheiros `app.js`, `styles.css` e `index.html` são gerados. Não os edites à mão.** As alterações fazem-se em `desktop/` (ecrãs comuns), em `webos-src/` (comum às TVs) ou nesta pasta (só Hisense).

## Simulador para o PC

Não encontrámos um simulador oficial da VIDAA, por isso este abre a app no browser com um comando ao lado. Precisa do [Node.js](https://nodejs.org) 20 ou superior.

No Windows, abre `Simulador-Hisense.cmd` com dois cliques; na primeira vez, instala os descodificadores de som. Em alternativa:

```powershell
cd desktop
npm install
cd ..\vidaa-src
npm install
npm run simulador
```

Abre numa janela própria do Chrome ou do Edge, com perfil separado, porque num separador normal não dá para trocar a faixa de áudio. Se já tens uma lista configurada num separador, o botão "Abrir em janela própria" leva-a para lá.

O som Dolby e DTS e as legendas dentro dos filmes são lidos com o código da versão Windows. Nos canais e no Catch Up, o simulador descodifica também o som MPEG e Dolby, que o browser do PC não toca.

O simulador usa o portal verdadeiro: na primeira abertura regista um dispositivo novo, com o seu período de teste.

Serve para confirmar ecrãs, comando, listas, licença e a lógica do leitor. **Não prova que um canal abre na TV**, porque o vídeo, o som e as legendas são abertos pelo PC. Também não mostra a velocidade nem o teclado no ecrã da TV.

## Gerar e testar

```powershell
cd webos-src
npm install
npm run build
npm test
```

| Ficheiro | Função |
| --- | --- |
| `build.config.mjs` | Diferenças em relação à app LG: teclas do comando, formatos, licença |
| `host.js` | Pedidos a servidores que não autorizam outros sites |
| `crypto.js` | Verificação da licença numa página HTTP, onde o browser não tem `crypto.subtle` |
| `services.js`, `platform.js` | Identificador da TV e ajuste a ecrãs de 1280x720 |
| `server/relay.mjs` | Pedidos que a TV não pode fazer diretamente (`/relay`) |
| `server/simulador.mjs`, `simulador/` | Simulador |
| `server/transport.mjs` | Som dos canais e do Catch Up no simulador |
| `server/worker.mjs`, `wrangler.jsonc` | Publicação na Cloudflare |

A versão está em `package.json`.

## Publicar

Uma app VIDAA não é um ficheiro que se instala: é um endereço que a TV abre. A pasta `vidaa/` e o `/relay` têm de estar num site.

**O endereço tem de abrir em `http://`.** Numa página `https://`, o browser da TV bloqueia servidores de listas e canais em `http://`, que são a maioria. Os endereços `workers.dev` e `pages.dev` obrigam a HTTPS, por isso é preciso um domínio próprio na Cloudflare, com "Always Use HTTPS" e HSTS desligados. Os pedidos ao `/relay` seguem sempre em HTTPS.

1. Junta o domínio a `wrangler.jsonc`: `"routes": [{ "pattern": "tv.exemplo.pt", "custom_domain": true }]`.
2. Nesta pasta, executa `npx wrangler deploy`.

O `/relay` só responde a dispositivos com licença ativa e não transmite vídeo: a TV abre os canais diretamente no servidor da lista. Vê, no entanto, os endereços e as credenciais das listas que a TV lhe pede. Não os guarda.

### Chegar às TVs

- **Numa TV de testes:** com o VIDAA DevKit, instala-se a app pelo endereço, com a resolução 1080p. Em modelos antigos, `hisense://debug` no browser da TV faz o mesmo.
- **Para todos, pela loja:** a VIDAA só aceita apps de parceiros. O contacto é feito em `apps@v-home.com`; há análise, contrato e possível taxa anual. Falta confirmar com a VIDAA se aceita um endereço `http://`.

## Por confirmar numa TV real

- Que canais abrem. A app pede primeiro `.m3u8`, o formato indicado no guia da VIDAA, e só depois `.ts`.
- Som, faixas de áudio e legendas dos filmes. A app mostra os que o leitor da TV lhe apresentar; se a TV não os apresentar, os menus ficam vazios, mesmo que funcionem no simulador.
- Códigos das teclas, sobretudo CH+/CH−, e o teclado no ecrã. O Voltar da VIDAA tem o mesmo código do Backspace: com texto numa caixa, apaga uma letra; com a caixa vazia, sai dela.
- Se os fornecedores das listas aceitam pedidos vindos da Cloudflare.

## Diferenças em relação às outras versões

- A app atualiza-se sozinha: a TV abre sempre a versão publicada.
- Não descodifica AC-3, E-AC-3 ou DTS por si; usa o que o leitor da TV suportar.
- O `User-Agent` e o `Referer` próprios de um canal não são enviados no vídeo.
- Ficheiros EPG comprimidos (`.gz`) só abrem em TVs com Chromium 80 ou superior.
- Não há botões Copiar nem Ecrã inteiro no leitor, como na LG.

As credenciais das listas ficam guardadas no armazenamento local da app, sem cifragem.
