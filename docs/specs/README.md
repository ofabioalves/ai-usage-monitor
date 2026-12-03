# Especificações do AI Usage Monitor

O plugin standalone roda integralmente no Node.js v20.12.2 embutido no Ulanzi Studio. O mesmo processo hospeda o adapter do SDK oficial, o domínio, a coleta, o scheduler e a renderização de PNGs para o D200H. A arquitetura dispensa daemon externo, ícone na bandeja do Windows e IPC próprio. A conexão do plugin com o Studio é gerenciada pelo SDK. A base Python com Windows Tray está arquivada na branch `python-windows-tray`.

| Spec | Escopo | Dependências | Status |
| --- | --- | --- | --- |
| [SPEC-01](SPEC-01-foundation-domain.md) | Fundação TypeScript e domínio extensível | — | Implementada |
| [SPEC-02](SPEC-02-renderer-wasm.md) | Renderer SVG → PNG com WebAssembly | SPEC-01 | Implementada |
| [SPEC-03](SPEC-03-ulanzi-standalone-poc.md) | POC standalone no Ulanzi D200H | SPEC-01, SPEC-02 | Implementada |
| [SPEC-04](SPEC-04-scheduler-cache.md) | Scheduler e armazenamento de snapshots | SPEC-01, SPEC-02, SPEC-03 | Implementada |
| [SPEC-05](SPEC-05-collectors.md) | Coletores de uso reais | SPEC-01, SPEC-04 | Implementada |
| [SPEC-06](SPEC-06-property-inspector-packaging.md) | Property Inspector e empacotamento | SPEC-03, SPEC-04, SPEC-05 | Implementada e validada |

## Como adicionar um novo LLM (ex.: Grok)

1. Registre a especificação em `ProviderRegistry` com ID `xai_grok`, sufixo `grok`, cor, código curto, rótulos de janelas e intervalos de coleta. Use o mesmo registro ao gerar a configuração padrão.
2. Implemente e conecte um collector que publique `ProviderSnapshot` para o ID registrado.
3. Acrescente uma entrada a `Actions[]` em `manifest.json`, com UUID `com.ulanzi.ulanzistudio.aiusagemonitor.grok` e um estado. Em `ACTION_ROUTES` associe o UUID ao ID `xai_grok`.
4. Inclua nome e descrição localizados em `en.json` e `pt_PT.json`.
5. O `Overview` usa a ordem do registro e pagina automaticamente conforme a quantidade de provedores disponíveis. Valide a exibição do novo provedor na visão unificada e na Action dedicada.
