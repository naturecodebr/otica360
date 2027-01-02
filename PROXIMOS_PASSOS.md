# Próximos passos — Ótica 360

## P0 — Quebrado/travado

## P1 — Falta para lançar (MVP)
- [MANUAL] Aplicar as migrations 005 a 010 em homologação, em ordem, com backup do dia e os rollbacks à mão; rodar lá `supabase/tests/008_optical_core_test.sql` , `009_security_hardening_test.sql` e `010_protect_owner_test.sql` antes de produção.
- [MANUAL] No painel do Supabase de produção: confirmar que o cadastro público está desligado e que as URLs de redirect do reset de senha apontam para o domínio real.
- [MANUAL] Antes do piloto, revisar em produção os perfis existentes: antes da 009 a organização e o papel podiam ser escolhidos por quem se cadastrava.
- Aguardando homologação (corrigido em código, migration 009): usuário desativado sem acesso pela API; onboarding só por `app_metadata` (ver `docs/convite-usuarios.md`); receita oculta para viewer, com auditoria de escrita.
- Aguardando homologação (corrigido no app): importação do acervo local só com confirmação; senha mínima 8 em `supabase/config.toml` (conferir o mesmo valor no painel).
- Aguardando homologação (corrigido em código, migration 010): perfil do owner protegido e organização nunca sem owner ativo.
- Decisão LGPD: auditar a LEITURA de receitas (policy não faz isso; exigiria ler por RPC) e se alguém além de owner/admin/operator pode vê-las.
- Ligar a venda ao caixa: hoje a venda (create_sale_with_items) não lança recebimento no caixa; o operador registra pelo botão "Recebimento".
- Ótica360 guarda receita (dado de saúde, LGPD art. 11): decidir se o repositório (hoje público) fica privado. O README ainda diz que o sistema não armazena receitas.
- `supabase/rls_verification.sql` para na escrita direta em `sales`, fechada pela 007: atualizar o script.
- Conferir no navegador as telas novas (Receitas, Ordens de serviço, Crediário, Caixa) com dados reais.
- Revisar visualmente as telas de Leads, Pós-venda, Mensagens, Marketing, Produtos e Relatórios com dados reais (hoje o app abre sem dados, então só as telas vazias foram conferidas no navegador).
- Validar o movimento em Safari/iOS e em dispositivos de baixo desempenho (perfil de FPS no Chrome DevTools) antes do lançamento.
- Testar manualmente o `prefers-reduced-motion` no Windows/macOS (Ver animações: desligado) em todas as telas principais.

## P2 — Melhoria
- Decidir o nome da marca: a sidebar mostra "Ateliê da Ótica" (texto original) e o projeto se chama "Ótica 360".
- Redesenhar tela de login no novo padrão visual (hoje só herdou a paleta e a tipografia).
- Adotar GSAP para timelines de entrada do dashboard, se fizer sentido: não está instalado; o movimento atual usa CSS e `framer-motion` já presente.
- Animações de saída em modais e toasts (hoje só há entrada; a saída exige `AnimatePresence` do `framer-motion`, já instalado e ainda não usado).
- Contagem animada (count-up) nos valores dos KPIs do dashboard.
- Feedback de sucesso (ícone de confirmação) em botões de salvar.
- Estados de carregamento com skeleton, quando houver carregamento assíncrono (hoje os dados são locais e síncronos).
- Aviso de WebSocket do HMR (`ws://localhost:3000`) no console em desenvolvimento: configuração do Vite, não afeta o build.

## Feito
- 2027-01-02 — Correções de segurança pré-piloto escritas e testadas em Postgres local (migration 009, rollback, confirmação de importação); nada aplicado em banco remoto.
- 2026-12-23 — Núcleo de ótica: receita (OD/OE com validação), laboratórios, ordem de serviço com status de laboratório e histórico, caixa (abertura, sangria, suprimento, fechamento com diferença) e crediário (carnê sem juros, parcelas em centavos, recebimento parcial). Migration 008 com RLS e RPCs; nota fiscal só como estrutura (`fiscal_documents`), sem emissor. Testes SQL locais em `supabase/tests/run_local.sh`.
- 2026-12-23 — Migration 005 corrigida: tinha 262 linhas duplicadas no fim (colagem quebrada) e não aplicava do zero.
- 2026-11-28 — Reformulação visual: identidade em tokens (paleta slate + azul de marca, raio, sombras), sidebar escura agrupada por fluxo (Comercial, Relacionamento, Gestão), cabeçalho com trilha do módulo, dashboard reorganizado em indicador principal, KPIs de apoio, gráficos com legenda, operação e últimas vendas; cartões, tabelas e modais padronizados em todas as telas. Sem mudança de regras de negócio, rotas ou dados.
- 2026-11-28 — Sistema de movimento em CSS (tokens de easing/duração, transições de página, entrada de modais, toasts, feedback de pressão em botões, entrada escalonada e elevação dos KPIs, gráficos com animação curta) e suporte a `prefers-reduced-motion`.
