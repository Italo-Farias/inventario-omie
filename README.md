# Inventário por lote | Contagem cega com Omie

**Duas contagens de 44 unidades podem divergir.** Se uma indica 44 no lote A e a outra aponta 2 no A e 42 no B, a quantidade fecha, mas a rastreabilidade não. Este projeto compara a distribuição por lote e validade, além do total.

| Etapa | Quem participa | O que acontece |
|---|---|---|
| 1 e 2 | Dois contadores | Registram quantidades de forma independente, sem ver o saldo esperado ou a outra contagem. |
| 3 | Conferente | Recebe só as divergências. Se confirmar uma das respostas, prevalece a coincidência. |
| 4 | Administração | Resolve os casos sem consenso, pode solicitar recontagem e exporta o resultado. |

![Tela de desempate com dois itens fictícios](demonstracao.png)

*Demonstração com dados fictícios. Edição independente para uma empresa por instalação, sem acesso à operação original.*

## Escopo da edição compartilhável

Aplicação independente em português para celular e computador. Uma família por vez, com uma base Cloudflare D1 por empresa. O administrador importa uma posição por CSV ou cola quatro colunas. O utilitário local opcional consulta o Omie e gera o CSV. O painel não consulta o ERP ao abrir e **não grava movimentos de estoque**.

## Instalar

Use Node.js 24, uma conta Cloudflare com Workers e D1 e um computador seguro. O app não depende de servidor de outra empresa além da sua hospedagem. Não há dados de produção no projeto.

1. Rode `npm test`. A suíte usa SQLite em memória e respostas simuladas do ERP.
2. Execute `npx wrangler login` e `npx wrangler d1 create inventario`. Substitua o valor de database_id em wrangler.toml pelo ID retornado. O vínculo deve se chamar DB. Se necessário, mude o nome do Worker.
3. Rode `node ativar.mjs` em terminal privado. Guarde a chave e seu hash em um gerenciador de senhas. A chave é usada uma única vez. O hash deve permanecer estável para autenticação.
4. Rode `npx wrangler deploy`, depois `npx wrangler secret put SETUP_HASH` e cole somente o hash. As tabelas são criadas na primeira chamada à API.
5. Defina SETUP_KEY no ambiente local com a chave original. Execute `node ativar.mjs https://SEU-WORKER` com o endereço HTTPS da sua instalação. Guarde os quatro PINs exibidos uma única vez e entregue cada um em particular, na ordem A, B, Conferente, Administrador. Remova SETUP_KEY do ambiente. Não existe cadastro público nem recuperação automática de PIN.
6. Proteja a instalação com acesso restrito à equipe, por exemplo Cloudflare Access, antes de usar dados reais. PINs têm quatro dígitos, limite de tentativas por perfil e sessões de 12 horas. Cada função aceita uma sessão de cada vez. Use banco separado para treinamento. Faça backup antes de atualizar.

## Piloto em cinco minutos

Abra o painel como administrador. Digite uma família fictícia, carregue exemplo.txt, clique em **Conferir lista** e confirme a pausa em ambiente de treinamento. Entre com os outros PINs em aparelhos ou perfis separados.

- A e B contam sem ver o saldo nem a resposta do colega. Pesquise por descrição, código ou EAN. A câmera depende do navegador.
- Teste EX01 com 12 unidades em ambos, EX02 com zero em ambos e EX03 com 9 e 10. O conferente receberá só EX03. Se ele contar 9, prevalecem 9. Se contar 11, o administrador faz a revisão antes de ver as respostas.
- Registre uma linha por lote. Lote e validade são opcionais. Para validade mensal use o último dia do mês como referência. Quantidades são inteiras. Zero não aceita lote. Divergências na composição de lotes também precisam de desempate.
- Antes de encerrar, use **Recontar item** com justificativa em caso de erro. O histórico anterior fica arquivado. Exporte os resultados validados em CSV e encerre. No histórico, consulte registros e diferenças. O saldo é o de abertura, não o saldo atual.

## Usar com o Omie

Opção manual: CSV UTF-8 separado por ponto e vírgula ou colunas copiadas de uma planilha, nesta ordem: **Código;Descrição;EAN;Saldo físico**. Preserve zeros à esquerda. Informe saldo real, sem separador de milhares; não preencha posição ausente com zero. Até 1.500 produtos e 900 kB de catálogo por rodada.

Opção por API: defina OMIE_KEY e OMIE_SECRET somente no ambiente do terminal local. Use uma conta por execução e rode apenas um processo por vez.

- `node omie.mjs listar`: mostra códigos das famílias ativas com produtos, descrição quando disponível e quantidade de itens.
- `node omie.mjs 123`: substitua 123 pelo código de família da sua conta.
- `node omie.mjs sortear`: escolhe uma família com produtos ativos ao acaso e baixa sua posição.

O arquivo posicao-*.csv fica no diretório atual. Confira a família exibida e carregue o CSV na tela. O utilitário soma o escopo de **todos os locais** conforme a posição física retornada pelo Omie, na data de São Paulo. Só use quando a contagem abranger o mesmo escopo. Catálogo limitado a 100 páginas de 100 produtos; consultas de saldo em grupos de até 50 códigos. Não há repetição automática. Se detectar limitação, o arquivo .omie-pausa sinaliza espera de 31 minutos nesse diretório. Não execute de outra pasta para contornar a pausa. Antes de uso real, valide um grupo pequeno contra a tela do seu ERP.

## Rotina mensal ou avulsa

Escolha **Conferência pontual** ao importar a família. Defina a data de referência, marque códigos, selecione todos ou sorteie uma amostra sem repetição dentro da rodada. A busca não limita o sorteio. Cada execução é independente e manual; não há agendamento. Para várias famílias, repita uma de cada vez. Uma amostra não certifica os itens restantes.

## Fechamento e prevenção de erros

Conclua o recebimento físico e separe o que já foi vendido antes do corte. Pause integrações, retiradas e entradas daquela família. Gere a posição somente então. A validade de 15 minutos da prévia manual conta da leitura do arquivo, não da geração dele. Se o estoque mudou, gere outro CSV. Registre o horário do corte e confira os movimentos posteriores antes de corrigir diferenças. Não trate venda posterior como falta física.

No ERP, verifique o estoque físico, o local, o custo médio e a soma por lote. Confira a separação FEFO (primeiro a vencer, primeiro a sair). Se desenvolver sua própria integração de escrita, envie uma entrada por lote com cNumLote, dDataVal e nQtdLote. Verifique o protocolo, o saldo e a rastreabilidade antes de prosseguir. Em caso de retorno incerto, não reenvie sem consultar o extrato. Não invente lote, fabricação ou custo. Não há certificação automática de saldo ou de rastreabilidade nesta edição.

## Compartilhar no GitHub

Extraia e revise somente os arquivos deste pacote. Não publique chaves, PINs, exports, pastas de implantação ou cópias do banco. Mantenha o .gitignore. Escolha a licença de distribuição antes de abrir o repositório.

