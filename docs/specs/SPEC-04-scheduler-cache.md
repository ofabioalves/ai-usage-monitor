# SPEC-04 — Scheduler e cache de snapshots

## Objetivo e dependências

Orquestrar polling e refresh manual no processo standalone, com o domínio da SPEC-01, o cache de frames da SPEC-02 e os eventos do plugin da SPEC-03.

## Contrato implementado

- Cada `ProviderCollector` declara um `providerId` e implementa `collect(now)` para devolver um `ProviderSnapshot`. Falhas conhecidas usam `CollectorError` com status, código e `retryAfterSeconds` opcional. As mensagens e os códigos dos collectors devem ser seguros para exibição. Exceções inesperadas viram `unexpected_error` com mensagem fixa.
- O `SnapshotStore` agrega os snapshots com `generatedAt` em ISO 8601 e incrementa a revisão a cada gravação em memória. O indicador `changed` compara o `contentHash` com bucket de minuto. Em falhas, o store preserva janelas, plano, origem e `collectedAt` anteriores, além de registrar o status, o erro e `nextRefreshAt`.
- Com `cachePath`, o store grava JSON em arquivo temporário no mesmo diretório e substitui o destino por `renameSync`. O cache contém apenas campos permitidos do snapshot e das janelas. A mensagem de erro fica em memória. No carregamento, entradas válidas de provedores registrados ficam `stale`, entradas inválidas são descartadas e a revisão começa em zero. O store continua disponível em memória se houver falha de I/O.
- O `PollingScheduler` implementa `UsageSource`. `triggerRefresh()` devolve a revisão do store. `refresh()` aceita um ID ou todos os provedores registrados e devolve o resultado por provedor, incluindo a próxima data elegível, quando disponível. Os resultados possíveis são `refreshed`, `coalesced`, `cooldown`, `failed` e `missing_collector`.
- Polling e refresh manual compartilham a coleta em andamento por provedor. Após sucesso, o scheduler agenda o polling e o cooldown a partir dos valores de `AppConfig` ou dos padrões do registro. Usa relógio monotônico para elegibilidade e relógio de parede para os timestamps reportados. `runDuePolls()` executa os pollings elegíveis. `start()` e `stop()` controlam o timer periódico, que só inicia outro tick após o término do anterior.
- Após falha, o backoff começa em 15 segundos, dobra a cada falha consecutiva e tem teto exponencial de 600 segundos por padrão. Um `Retry-After` positivo e finito pode estender a espera além do teto. Polling e refresh manual respeitam o prazo. `ignoreCooldown` permite que o chamador ignore explicitamente a verificação para um refresh manual. Um sucesso zera a contagem de falhas.
- `onSnapshot` recebe o resumo e o ID do provedor no primeiro sucesso, quando o hash muda e a cada falha. A SPEC-05 integra o callback e os collectors reais ao plugin.

## Critérios de aceite

- Polling e refresh simultâneos fazem uma coleta por provedor.
- Testes com relógio controlado cobrem cooldown, backoff, `Retry-After` e recuperação após erro.
- Uma falha transitória preserva a última leitura válida, sinaliza o estado degradado e informa o próximo refresh quando aplicável.
- O cache restaura snapshots como `stale`, descarta dados inválidos e grava somente os campos permitidos.
