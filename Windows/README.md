# Tuga IPTV para Windows

Aplicação desktop Windows baseada no projeto Android existente, com interface escura azul/ciano e funcionalidades equivalentes.

## Funcionalidades
- Importação de listas M3U/M3U8 por ficheiro ou URL.
- Ligação Xtream Codes (canais em direto, filmes e séries).
- Pesquisa, secções, favoritos e histórico.
- Reprodução integrada com LibVLC para os formatos e streams suportados.
- Preferências guardadas no perfil local do Windows.

A aplicação não inclui listas, canais, credenciais ou fontes de conteúdos. O utilizador deve fornecer serviços e listas a que tenha autorização.

## Requisitos
- Windows 10/11 x64.
- .NET 8 Desktop Runtime (ou publicar como self-contained).

## Compilar
Abrir a solução TugaIPTV.sln no Visual Studio 2022 com a carga de trabalho .NET desktop development, ou executar:

    dotnet restore Windows/TugaIPTV/TugaIPTV.csproj
    dotnet build Windows/TugaIPTV/TugaIPTV.csproj -c Release
    dotnet publish Windows/TugaIPTV/TugaIPTV.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o Windows/publish

O executável publicado encontra-se na pasta publish. A versão Windows vive nesta pasta e não altera os ficheiros da aplicação Android.
