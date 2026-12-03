# SPEC-06 — Property Inspector e empacotamento

## Objetivo e dependências

Configurar e distribuir o plugin autocontido. A entrega depende da integração com o Studio (SPEC-03), do scheduler (SPEC-04) e dos coletores reais (SPEC-05).

## Escopo

O Property Inspector configura modo de exibição, limiares e intervalos aplicáveis usando as APIs de settings do Studio. Valide as preferências antes de aplicá-las e publique atualizações para os contextos afetados. Mantenha nomes e descrições em `en.json` e `pt_PT.json`.

O build reúne manifesto, bundle, recursos WASM, ícones, locales, Property Inspector e avisos de licença aplicáveis na pasta do plugin. Gere o artefato instalável a partir desse conteúdo e valide a instalação no Ulanzi Studio.

## Critérios de aceite

- As configurações persistem após reiniciar o Studio e valores inválidos recebem feedback no Property Inspector.
- O pacote contém os recursos necessários e funciona no Node embutido de uma instalação limpa do Studio.
- As quatro Actions aparecem no Studio, exibem os estados esperados e aplicam as preferências configuradas.
