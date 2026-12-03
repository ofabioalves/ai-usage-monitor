# SPEC-01 — Fundação TypeScript e domínio

## Objetivo

Definir a base de um plugin standalone em TypeScript para o Node.js embutido no Ulanzi Studio e fornecer contratos compartilhados por coleta, renderização e interface. A fundação não tem dependências funcionais de outras specs.

## Toolchain

O projeto é privado e usa npm, módulos ESM e Node.js a partir da versão 20.12.0. O TypeScript mira ES2022 com resolução `Bundler`, modo estrito, `noUncheckedIndexedAccess` e checagem sem emissão. O Vitest executa `tests/**/*.test.ts` no ambiente Node. O esbuild será usado para gerar o bundle do plugin. Os scripts `generate:icons`, `build` e `check:bundle` estabelecem a interface de build usada na SPEC-03.

## Registro de provedores

| ID | Nome | Código | Cor | Sufixo da Action | Polling | Cooldown | Janelas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `openai_codex` | OpenAI / Codex | OAI | `#10A37F` | `codex` | 120 s | 30 s | `5h`, `7d` |
| `claude_code` | Claude Code | CLD | `#D97757` | `claude` | 240 s | 60 s | `5h`, `7d` |
| `google_antigravity` | Antigravity | AGY | `#4285F4` | `antigravity` | 60 s | 30 s | `5h`, `Pool` |

`ProviderRegistry.default()` cria uma instância independente com os três provedores nativos. O construtor aceita um iterável para inicializar um conjunto próprio ou `includeDefaults: false` para iniciar vazio na ausência de um iterável. As listagens seguem a ordem de inserção. O lookup aceita ID ou sufixo de Action, e `require` lança erro para IDs desconhecidos.

`validateProviderSpec` exige ID, nome, código e sufixo como strings não vazias, uma cor hexadecimal `#RRGGBB`, intervalos inteiros positivos e dois rótulos de janela não vazios. Cada registro guarda uma cópia congelada, inclusive os rótulos. IDs e sufixos são exclusivos. `replace: true` permite substituir a especificação do mesmo ID e remove o antigo dono de um sufixo reassociado.

## Modelos e regras

- `QuotaWindow` representa nome, percentual usado, instante de reset e duração opcional. O uso deve ser nulo ou finito entre 0 e 100. A duração, quando informada, deve ser finita e positiva. O percentual restante tem até duas casas decimais e mínimo zero.
- `ProviderSnapshot` reúne provedor, plano, até duas janelas, origem, instante de coleta, diagnóstico e próximo refresh opcional. Os estados são `ok`, `stale`, `rate_limited`, `auth_missing`, `offline` e `error`. As origens são `api`, `local_rpc`, `passive_log` e `mock`.
- `UsageSummarySnapshot` indexa snapshots por ID e informa quando o resumo foi gerado. `orderedSnapshots` devolve somente os provedores disponíveis, na ordem solicitada.
- `AppConfig` usa os limiares padrão 70 e 90, a visão `overview` e os intervalos de polling e cooldown extraídos do registro.

Datas de reset aceitam `Date` ou string ISO. Datas e horas sem offset são interpretadas em UTC. O countdown retorna segundos inteiros arredondados para baixo e limitados a zero. Um reset ausente ou inválido produz `null`.

A janela crítica é a de maior uso conhecido. A primária vence empates e tem prioridade quando as duas janelas têm uso desconhecido. A severidade avalia o uso em ordem decrescente de limiar, com limites inclusivos para `critical` e `warning`. Valores abaixo do alerta são `normal` e uso indisponível é `unknown`.

## Hash de conteúdo e formatação

`contentHash` produz SHA-256 hexadecimal a partir de uma representação JSON estável, com IDs ordenados. Para cada provedor, inclui ID, estado, plano, código de erro e as duas janelas. Cada janela contribui com nome, percentual usado arredondado para uma casa decimal e reset. Por padrão o reset é `Math.floor(segundosRestantes / 60)`. Com `minuteBucket: false`, o reset é um instante ISO normalizado em UTC. A opção `now` fixa o relógio para renderização e testes. Campos ausentes são representados por `null`. Horários de coleta e geração, origem, mensagem de erro, duração da janela e próximo refresh ficam fora do hash.

`formatPercent` arredonda para um inteiro. Percentuais e countdowns ausentes usam `--`. O countdown compacto usa `now` para zero e `<1m` abaixo de um minuto. A versão expandida usa `0m` para zero e exibe segundos abaixo de um minuto. As demais faixas usam minutos, horas e minutos, ou dias e horas. No formato compacto, os minutos após as horas ocupam dois dígitos.

## Critérios de aceite

- `npm run typecheck` e `npm test` passam após a instalação das dependências.
- Os testes cobrem os provedores nativos, extensão com Grok, colisões, validação, limites de severidade e formatação.
- A representação do hash independe da ordem de inserção e permanece estável no mesmo bucket quando o conteúdo é equivalente. A troca de bucket ou uma mudança de conteúdo incluído altera o hash.
