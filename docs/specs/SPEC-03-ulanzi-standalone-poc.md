# SPEC-03 — POC standalone no Ulanzi D200H

## Objetivo e dependências

Demonstrar no D200H físico com Ulanzi Studio v3.4.16 que o plugin standalone atualiza imagens e responde a pressões curtas e longas. A POC usa o domínio da SPEC-01, os PNGs da SPEC-02 e uma fonte de mock em memória compartilhada pelas Actions.

## Manifesto e build

O pacote fica em `ulanzi-plugin/com.ulanzi.aiusagemonitor.ulanziPlugin/`. O `manifest.json` declara a categoria `AI Usage Monitor`, `Type: "JavaScript"`, `CodePath: "dist/app.js"` e `Software.MinVersion: "3.3.0"`. O bundle mira o Node 20 e carrega o SDK oficial `plugin-common-node` de `vendor/ulanzi-api/`.

O UUID do plugin tem quatro segmentos (`com.ulanzi.ulanzistudio.aiusagemonitor`). Cada Action tem cinco segmentos, formados pelo UUID do plugin seguido do sufixo abaixo. Cada item em `Actions[]` declara exatamente uma entrada em `States`, com ícone inicial e `DisableAutomaticStates: true` na Action. Os nomes e as descrições são localizáveis.

| Sufixo | Destino em `ACTION_ROUTES` | Pressão curta |
| --- | --- | --- |
| `unified` | Monitor unificado | Alterna pelas páginas do `Overview` e pelos provedores na ordem do registro. |
| `codex` | `openai_codex` | Alterna resumo, foco em `5h` e foco em `7d`. |
| `claude` | `claude_code` | Alterna resumo, foco em `5h` e foco em `7d`. |
| `antigravity` | `google_antigravity` | Alterna resumo, foco em `5h` e foco em `Pool`. |

Gere os ícones iniciais com `npm run generate:icons`, o bundle com `npm run build` e confira a sintaxe do entry point com `npm run check:bundle`.

## Protocolo e ciclo de vida

- Mantenha visão corrente, pressão pendente e última imagem enviada por contexto. Duas instâncias da mesma Action podem exibir visões independentes.
- Envie o PNG ao contexto correspondente por `setImage` do protocolo V3.1, com `data:image/png;base64,...`. Use `setBaseDataIcon` como fallback quando necessário. O texto é desenhado no PNG.
- No `keydown`, registre o tempo monotônico. No `keyup` correspondente, uma duração inferior a `600 ms` alterna a visão. Uma duração de pelo menos `600 ms` solicita um refresh com feedback visual e cooldown. Ignore `keyup` sem pressão pendente.
- Na Action unificada, o refresh da visão geral abrange os provedores registrados e o refresh da visão dedicada usa o provedor em foco. As Actions dedicadas solicitam refresh do próprio provedor.
- Em `setactive` com `active: false`, limpe a pressão pendente e suspenda envios ao contexto. Com `active: true`, retome a visão corrente e envie a imagem atual. O mock continua compartilhado pelo processo do plugin.

## Validação por Junction

Com o Studio fechado, confira se a Junction em `%APPDATA%\Ulanzi\UlanziDeck\Plugins\com.ulanzi.aiusagemonitor.ulanziPlugin` aponta para a pasta do plugin no workspace. Caso ela ainda não exista e o destino esteja livre, crie a Junction:

```powershell
$plugin = 'com.ulanzi.aiusagemonitor.ulanziPlugin'
$source = (Resolve-Path -LiteralPath "ulanzi-plugin\$plugin").Path
$destination = Join-Path $env:APPDATA "Ulanzi\UlanziDeck\Plugins\$plugin"
New-Item -ItemType Junction -Path $destination -Target $source
```

Abra o Studio v3.4.16, arraste as Actions da categoria `AI Usage Monitor` para as teclas do D200H e exercite a troca de páginas.

## Critérios de aceite

- O Studio carrega o plugin no Node v20.12.2 embutido e lista as quatro Actions.
- As teclas exibem PNGs dinâmicos de mock. A validação cobre `setImage` e o fallback `setBaseDataIcon`.
- Pressões abaixo de `600 ms` alternam a visão. A partir desse limiar, cada pressão dispara um único pedido de refresh.
- Duas instâncias mantêm modos independentes. Contextos inativos deixam de receber imagens e recuperam o estado mais recente ao voltar à página visível.
