# SPEC-05 — Coletores reais

## Objetivo e dependências

Coletar cotas de OpenAI / Codex, Claude Code e Antigravity com o domínio da SPEC-01 e o scheduler da SPEC-04.

## Escopo

Cada collector entrega um `ProviderSnapshot` com origem, janelas e estado. Uma janela ausente tem valor nulo. Ao conectar ao Ulanzi Studio, o plugin inicia o polling e solicita a primeira coleta. O controller recebe as mudanças do scheduler e atualiza as contagens de tempo a cada dois segundos. O cache em `%LOCALAPPDATA%\ai-usage-monitor\snapshot-cache.json` persiste campos de cota e reabre as leituras como `stale`. Com `AI_USAGE_MONITOR_MOCK=1`, o plugin usa `MockUsageSource`.

### Codex

O collector lê `auth.json` em `%CODEX_HOME%` ou, por padrão, em `%USERPROFILE%\.codex`. Usa `tokens.access_token` como Bearer, inclui `ChatGPT-Account-ID` quando há `tokens.account_id` e envia `originator: Codex Desktop` a `https://chatgpt.com/backend-api/wham/usage`. Normaliza planos conhecidos, percentual usado e instante de reset das janelas primária (5h) e secundária (7d).

Com credencial indisponível, HTTP 401/403 ou falha de conexão, percorre os arquivos JSONL em `sessions` por modificação decrescente. Lê até os últimos 256 KiB de cada arquivo e busca o último evento com janelas de `rate_limits`. A origem é `passive_log` e a leitura passa a `stale` após 30 minutos. HTTP 429 gera `rate_limited` com o prazo de `Retry-After` quando presente.

### Claude Code

O collector consulta primeiro `%AI_USAGE_MONITOR_CLAUDE_PASSIVE_FILE%` ou `%LOCALAPPDATA%\ai-usage-monitor\claude-statusline.json`. O arquivo aceita `rate_limits.five_hour` e `rate_limits.seven_day`, com `used_percentage` e `resets_at`. A idade usa `timestamp` do registro ou a modificação do arquivo. Uma leitura de até 120 segundos dispensa OAuth. Uma leitura mais antiga pode atender como `stale` diante de falha de autenticação ou de rede.

Para OAuth, lê `%USERPROFILE%\.claude\.credentials.json` e usa `claudeAiOauth.accessToken` ou `accessToken` em `https://api.anthropic.com/api/oauth/usage`, com `anthropic-beta: oauth-2025-04-20`. As janelas usam `utilization` e `resets_at`. O retorno `five_hour: null` preserva a janela semanal. HTTP 429 sempre chega ao scheduler como `rate_limited`, com espera mínima de 120 segundos ou o prazo maior indicado pelo servidor.

Ambos os coletores OAuth aceitam opções de endpoint HTTPS na origem oficial, rejeitam redirects e usam timeout padrão de oito segundos. Credenciais e respostas brutas ficam fora de snapshots, erros de coleta e log do plugin.

### Antigravity no Windows

A descoberta lê exclusivamente arquivos JSON diretamente em `%AI_USAGE_MONITOR_ANTIGRAVITY_DAEMON_DIR%` ou `%USERPROFILE%\.gemini\antigravity\daemon`. Os metadados fornecem `csrfToken` ou `csrf_token` e porta numérica em `httpsPort`, `httpPort`, equivalentes em snake_case ou `port`. Se houver host explícito, deve ser `127.0.0.1`. A descoberta dispensa inspeção de processos e de linhas de comando.

O collector envia POST para `/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary` e tenta `GetUserStatus` quando necessário. Usa ambos os cabeçalhos CSRF locais e fixa o endereço de transporte em `127.0.0.1`. Aceita certificado local em HTTPS e tenta HTTP em loopback como fallback. Converte a fração restante em percentual usado e conserva o reset do modelo mais utilizado em cada grupo (Gemini em 5h, Claude/GPT em Pool). Ausência de metadados utilizáveis ou conexão recusada produz `offline/process_offline`.

## Critérios de aceite

- Cada provedor normaliza a resposta em duas janelas ou indica explicitamente os dados indisponíveis.
- Testes com fixtures exercitam sucesso, autenticação ausente, erro de leitura, indisponibilidade e rate limit aplicáveis a cada fonte.
- O scheduler pode executar cada collector e publicar o snapshot na visão unificada e na Action dedicada.
