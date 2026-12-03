# AI Usage Monitor

Plugin do Ulanzi Studio para acompanhar as cotas de **OpenAI / Codex**, **Claude Code** e **Google Antigravity** no Ulanzi Deck Dock D200H. As teclas mostram o percentual usado e, nos detalhes, o horário local de reset informado pelo provedor.

O plugin roda no Node.js embutido no Ulanzi Studio. O manifesto exige Studio 3.3.0 ou superior. O carregamento foi verificado no Windows com o Studio 3.4.16 e Node 20.12.2.

![Ilustração do Ulanzi D200 com as teclas do AI Usage Monitor](docs/marketplace/d200-demonstracao-pt.png)

**Artes para o marketplace** · [Capa em português](docs/marketplace/capa-pt.png) · [Sessão 5h em português](docs/marketplace/sessao-5h-pt.png) · [Capa em inglês](docs/marketplace/capa-en.png) · [Sessão 5h em inglês](docs/marketplace/sessao-5h-en.png) · [Demonstração do D200 em português](docs/marketplace/d200-demonstracao-pt.png)

## Instalação no Windows

1. Obtenha o ZIP do plugin. Se estiver usando o código-fonte, siga os passos de [build e empacotamento](#build-e-empacotamento).
2. Importe o ZIP no Ulanzi Studio. Para instalar manualmente, feche o Studio e extraia a pasta `com.ulanzi.aiusagemonitor.ulanziPlugin` em `%APPDATA%\Ulanzi\UlanziDeck\Plugins`. O arquivo `manifest.json` deve ficar diretamente dentro da pasta do plugin.
3. Abra o Studio e arraste as Actions da categoria **AI Usage Monitor** para as teclas do D200H.

Se as teclas mostrarem apenas os ícones após uma atualização, feche e reabra o Ulanzi Studio para restabelecer a conexão com o plugin.

## Uso no deck

| Tecla | Visualização padrão | Toque curto |
| --- | --- | --- |
| Visão geral | Barras | Barras → Anéis → Sessão 5h (colunas) → Sessão 5h (arcos). |
| OpenAI / Codex | Maior uso do Codex | Maior uso → Resumo → janela de 5h → janela de 7 dias. |
| Claude Code | Maior uso do Claude Code | Maior uso → Resumo → janela de 5h → janela de 7 dias. |
| Google Antigravity | Maior uso do Antigravity | Maior uso → Resumo → janela de 5h → janela de 7 dias → Pool. |
| Sessão 5h | Barras de 5h | Alterna barras e anéis das janelas de cinco horas. |
| Semanal 7d | Barras semanais | Alterna barras e anéis das janelas semanais. |
| Pool | Anel do Pool | Exibe a cota compartilhada de Claude/GPT no Antigravity. |

A tela geral de barras mostra a cota mais consumida de cada provedor. Em **Anéis**, todos os provedores aparecem juntos, com um anel para a cota mais usada e os outros percentuais abaixo. As Actions **Sessão 5h** e **Semanal 7d** mostram `—` para leituras indisponíveis. Em Claude Code e Antigravity, **Maior uso** já mostra o horário de reset da cota em destaque, então o ciclo pula o detalhe dessa mesma cota.

Segure a tecla por pelo menos **600 ms** para solicitar uma atualização. Na visão geral e nas teclas **Sessão 5h** e **Semanal 7d**, a atualização abrange todos os provedores. Nos detalhes e nas teclas individuais, abrange o provedor exibido. O scheduler respeita o cooldown e o backoff de cada provedor.

As telas de detalhe mostram a data junto da hora quando o reset cai em outro dia. Janelas ausentes são puladas na navegação, e janelas com `0%` continuam visíveis.

### Property Inspector

Selecione uma Action no Studio para abrir o painel de configuração. A **visualização inicial** é salva por tecla. Os **limiares de alerta e crítico** e os **intervalos de coleta** são compartilhados entre todas as teclas. O painel indica valores inválidos e mostra quando o Studio confirma o salvamento.

O Studio carregou as quatro Actions a partir do ZIP extraído. O funcionamento do Property Inspector também foi validado diretamente no Ulanzi Studio.

### Fontes das cotas

- **Codex** usa a sessão local do Codex. Os registros de sessão podem fornecer a última leitura quando a autenticação ou a conexão está indisponível.
- **Claude Code** usa um snapshot local da statusline, quando disponível, ou a sessão local do Claude Code.
- **Antigravity** usa o serviço local do Antigravity. A leitura depende de o serviço estar em execução e expor metadados de conexão.

Veja os formatos aceitos e os critérios de disponibilidade na [SPEC-05](docs/specs/SPEC-05-collectors.md).

## Build e empacotamento

Para trabalhar com o código-fonte, use **Node.js 20.12 ou superior**. O comando de empacotamento também usa o Python disponível como `python` no PATH. A instalação pelo ZIP usa o runtime embutido no Studio.

```sh
npm ci
npm run package:plugin
```

O comando gera `ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin.zip` com o bundle, WASM, Property Inspector, ícones, traduções e licenças. Use `npm run build` para gerar apenas a pasta do plugin.

Para testar as teclas no navegador com dados simulados, rode `npm run simulator` e abra o endereço local impresso no terminal. O simulador funciona sem o D200H conectado.

```sh
npm run typecheck
npm test
npm run check:bundle
```

Consulte o [changelog](CHANGELOG.md), o [índice de especificações](docs/specs/README.md) e os [avisos de terceiros](ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin/THIRD_PARTY_NOTICES.md).
