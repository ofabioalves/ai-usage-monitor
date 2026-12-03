# Changelog

## 0.2.2

### Corrigido

- O Codex identifica as cotas pela duração informada. Uma leitura exclusivamente semanal aparece como `7d` e fica disponível na Action **Semanal 7d**.
- O anel **Maior uso** do Codex mostra o horário local de reset, com a data quando o reset cai em outro dia.

## 0.2.1

### Adicionado

- Actions **Sessão 5h**, **Semanal 7d** e **Pool** para acesso direto às cotas no deck.
- Visão Geral em anéis com os três provedores na mesma tela e as demais cotas abaixo de cada anel.
- Anéis com horário de reset nos detalhes de cota de Claude Code e Antigravity.

### Corrigido

- O Antigravity distingue a cota Gemini de cinco horas da semanal e preserva ambas quando disponíveis, além do Pool.
- As Actions individuais evitam detalhes repetidos quando a informação já aparece em outra tela do ciclo.
- A Action Visão Geral percorre Barras, Anéis e os dois layouts de Sessão 5h.

## 0.2.0

### Adicionado

- Property Inspector em português e inglês nas quatro Actions. Cada tecla tem uma visualização inicial própria, com limiares e intervalos de coleta compartilhados pelo plugin.
- Validação das preferências e aplicação das mudanças nas teclas afetadas. Alterações de intervalo preservam o cooldown e o backoff em andamento.
- Comando `npm run package:plugin` para gerar e verificar o ZIP instalável com o bundle, WASM, Property Inspector, ícones, traduções e licenças.
- Telas **Sessão 5h** em colunas verticais e arcos individuais na tecla Visão Geral, com seleção de visualização inicial no Property Inspector.
- Guia atualizado de navegação no README e artes em português e inglês para o marketplace.

### Validação

- O Ulanzi Studio carregou a cópia extraída do ZIP e ativou as quatro Actions.
- O teste com um host simulado confirmou a rejeição de valores inválidos e a restauração das preferências após reiniciar o plugin.
- O funcionamento do Property Inspector foi validado diretamente no Ulanzi Studio.
- A coleta e a exibição de dados no deck foram confirmadas após reiniciar o Ulanzi Studio.

## 0.1.0 — Base de desenvolvimento

- Plugin autônomo em TypeScript para o Ulanzi Studio, com teclas de visão geral, OpenAI / Codex, Claude Code e Google Antigravity.
- Coletores de cotas, cache local de snapshots e scheduler com cooldown e backoff para respostas `429`.
- Visões em barras, anéis e maior uso. Detalhes com hora local de reset e navegação que pula janelas ausentes.
- Simulador local do D200H com dados simulados.
- Logs de diagnóstico da inicialização do plugin.
