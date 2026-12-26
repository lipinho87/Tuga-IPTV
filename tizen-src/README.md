# Tuga IPTV para TV Samsung (Tizen)

A app da TV usa os ecrãs da versão Windows (`desktop/`), tal como a da LG: TV ao vivo, filmes, séries, Catch Up, favoritos e histórico, listas, portal, licença, notificações e definições. O alvo são TVs de 2020 ou posteriores (Tizen 5.5).

**Em `tizen/`, os ficheiros `app.js`, `styles.css` e `index.html` são gerados. Não os edites à mão.** As alterações fazem-se em `desktop/` (ecrãs comuns), em `webos-src/` (comum às TVs) ou nesta pasta (só Samsung).

## Gerar e testar

```powershell
cd webos-src
npm install
npm run build
npm test
```

O mesmo comando gera a app LG e a Samsung.

| Ficheiro de `tizen-src/` | Função |
| --- | --- |
| `build.config.mjs` | Diferenças em relação à app LG: textos, teclas do comando, saltos no Catch Up |
| `avplay.js` | Controla o AVPlay, o leitor das TVs Samsung |
| `video.js` | `<tuga-video>`, que ocupa o lugar do `<video>` nos ecrãs |
| `platform.js` | Teclas do comando, volume, saída e nomes de línguas |
| `services.js` | Identificador da TV e abertura do browser |
| `tizen.css` | Estilos só da TV Samsung |

O nome, a versão e as permissões estão em `tizen/config.xml`.

## Empacotar e instalar

Precisa do Tizen SDK com a extensão de TV e de um perfil de certificado (`PERFIL`). O emulador aceita um certificado Tizen criado no Certificate Manager; uma TV real exige um certificado Samsung, com o DUID da TV. Os certificados e as palavras-passe nunca devem ir para o Git.

```powershell
tizen package -t wgt -s PERFIL -- .\tizen
sdb devices
tizen install -n "Tuga IPTV.wgt" -t NOME_DO_DISPOSITIVO -- .\tizen
tizen run -p TugaIPTV87.TugaIPTV -t NOME_DO_DISPOSITIVO
```

## Diferenças em relação às outras versões

- O vídeo é aberto pelo AVPlay. Os formatos aceites (por exemplo AC-3 ou DTS) dependem do modelo da TV.
- O `User-Agent` próprio de um canal é enviado; o `Referer` não pode ser.
- O controlo de volume da app muda o volume da própria TV.
- O brilho escurece ou clareia com uma camada sobre a imagem, porque o vídeo está fora da página.
- Num Catch Up sem saltos, avançar volta a pedir a gravação desde o minuto certo mais próximo.
- A app avisa quando existe uma versão nova (etiqueta `tizen-v1.2.3` no GitHub), mas não a instala sozinha.
- Não há botões Copiar nem Ecrã inteiro no leitor, como na LG.

As credenciais das listas ficam guardadas no armazenamento local da app, sem cifragem.
