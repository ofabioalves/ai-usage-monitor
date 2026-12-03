# SPEC-02 — Renderer WASM para o D200H

## Objetivo e dependência

Rasterizar as visões do monitor de uso em PNGs de `196 × 196` pixels. A SPEC-01 fornece os snapshots, o registro, a severidade, a formatação e o hash usados pelo renderer.

## Pipeline de renderização

1. Receba o snapshot, o modo, a página do `Overview` ou a janela em foco e o instante de renderização.
2. Gere um SVG determinístico de `196 × 196`, com `viewBox="0 0 196 196"`. Escape textos dinâmicos antes de interpolá-los no XML. Use o código curto e a cor cadastrados para identificar cada provedor.
3. Use `@resvg/resvg-wasm` no processo Node.js do plugin. Inicialize a instância WebAssembly uma vez, disponibilize os buffers das fontes ao rasterizador e produza um PNG de `196 × 196`. O WebAssembly evita dependências de ABI nativa.

No Windows, carregue os buffers de `segoeui.ttf` e `segoeuib.ttf` no diretório `Fonts` do sistema. Se indisponíveis, use `arial.ttf` e `arialbd.ttf`. Permita fornecer buffers explicitamente em testes. Use no SVG a família efetivamente carregada, pois o rasterizador WASM recebe as fontes pela configuração.

## Visões e estados

O `Overview` agrega os provedores disponíveis em páginas na ordem do registro. A visão dedicada mostra o resumo das duas janelas e permite dar foco a cada uma. Exiba percentual de uso, severidade e countdown quando houver dados. Para informações ausentes, use `--` e um rótulo de estado legível.

| Estado | Comportamento visual |
| --- | --- |
| `ok` | Exibe o uso e o reset coletados. |
| `stale` | Exibe a última leitura e sinaliza desatualização. |
| `rate_limited` | Sinaliza o limite de requisições e preserva a última leitura disponível. |
| `auth_missing` | Indica que a autenticação é necessária. |
| `offline` | Indica indisponibilidade e preserva a última leitura disponível. |
| `error` | Indica falha de coleta e preserva a última leitura disponível. |

## Cache LRU

Armazene os PNGs em um cache LRU de capacidade limitada. A chave inclui o hash de conteúdo com bucket de minuto e os parâmetros que mudam o resultado visual, como modo, provedor, página, janela em foco e limiares aplicados. Use o mesmo `now` para calcular a chave e os countdowns. Reutilize o PNG em um hit, marque a entrada como recente e descarte a menos recente ao atingir a capacidade.

## Critérios de aceite

- PNGs válidos de `196 × 196` são gerados no Node 20 sem módulos nativos.
- As fontes carregadas por buffer produzem texto legível e as visões cobrem os seis estados.
- A paginação inclui novos provedores do registro. O cache reutiliza frames equivalentes, recalcula ao mudar o conteúdo visível ou o bucket e respeita a política LRU.
