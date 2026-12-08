# Tuga IPTV — projeto Android

Aplicação Android em Kotlin + Jetpack Compose, preparada para telemóveis e Android TV. Não inclui listas, canais, credenciais ou conteúdos.

## Funcionalidades implementadas nesta revisão
- Interface escura futurista com separadores TV, Filmes e Séries.
- Importação de listas M3U locais e análise de `#EXTINF`, grupo e logótipo.
- Ligação Xtream Codes através de `player_api.php` e carregamento de canais em direto.
- Reprodução integrada com AndroidX Media3 / ExoPlayer.
- Pesquisa local de canais.
- Ação de compilação APK com GitHub Actions.

## Ainda não implementado
Esta revisão **não é ainda a versão Premium completa**. Catálogo VOD de filmes e séries, EPG/XMLTV, catch-up, perfis, PIN/controlo parental, backup/restauro, seleção multiaudio e gestão segura/persistente de várias contas ainda precisam de desenvolvimento e testes. Os separadores Filmes e Séries estão presentes na interface, mas o conector Xtream desta revisão carrega apenas canais em direto.

## Requisitos
- Android Studio recente ou JDK 17 + Android SDK.
- Android SDK Platform 35.
- Android Gradle Plugin 8.7.3 e Gradle 8.9.

## Compilar
1. Descompacta o ZIP.
2. Abre a pasta `TugaIPTV` no Android Studio.
3. Aguarda a sincronização do Gradle e a instalação do SDK 35.
4. Seleciona **Build > Build Bundle(s) / APK(s) > Build APK(s)**.
5. O APK debug será criado em `app/build/outputs/apk/debug/app-debug.apk`.

Também podes enviar o projeto para um repositório GitHub e executar o workflow **Build Tuga IPTV APK** no separador Actions. O APK ficará disponível nos artefactos da execução.

## Nota de rede e segurança
O Manifest permite tráfego HTTP para compatibilidade com servidores IPTV antigos. Sempre que possível, utiliza servidores HTTPS. As credenciais Xtream são introduzidas no ecrã de definições e não são guardadas de forma persistente nesta versão. Usa apenas serviços e conteúdos para os quais tens autorização.


## Revisão 0.3.0

- A área de configuração reserva espaço para a barra de estado e mantém o botão de voltar visível.
- A importação M3U/M3U8 permite escolher um ficheiro no dispositivo.
- A importação por URL permite colar um endereço HTTP/HTTPS direto para uma lista M3U.
- São apresentadas mensagens de carregamento e de erro quando o ficheiro ou URL não contém uma lista válida.
- A área de configuração pode ser percorrida verticalmente em ecrãs pequenos.

A lista deve ser fornecida pelo utilizador e o acesso deve ser autorizado.
