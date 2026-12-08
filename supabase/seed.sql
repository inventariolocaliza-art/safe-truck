-- ============================================================================
-- SAFE TRUCK ERP — Seed Inicial: Catálogo de Permissões e Perfis Padrão (RBAC)
-- ============================================================================

INSERT INTO public.permissions (module, action, description) VALUES
  -- Dashboard
  ('dashboard', 'read', 'Visualizar dashboard gerencial'),
  -- Orçamentos
  ('quotes', 'read', 'Visualizar orçamentos'),
  ('quotes', 'create', 'Criar orçamentos'),
  ('quotes', 'update', 'Editar orçamentos'),
  ('quotes', 'delete', 'Cancelar/excluir orçamentos'),
  ('quotes', 'approve', 'Aprovar/reprovar orçamentos e gerar pedido de compra'),
  ('quotes', 'export', 'Exportar orçamentos'),
  -- Pedidos de Compra
  ('purchase_orders', 'read', 'Visualizar pedidos de compra'),
  ('purchase_orders', 'create', 'Criar pedidos de compra'),
  ('purchase_orders', 'update', 'Editar pedidos de compra'),
  ('purchase_orders', 'delete', 'Cancelar pedidos de compra'),
  ('purchase_orders', 'export', 'Exportar pedidos de compra'),
  -- Compras
  ('purchases', 'read', 'Visualizar compras'),
  ('purchases', 'create', 'Registrar novas compras'),
  ('purchases', 'update', 'Editar compras e conferir recebimentos'),
  ('purchases', 'delete', 'Cancelar compras'),
  ('purchases', 'approve', 'Aprovar compras'),
  ('purchases', 'export', 'Exportar compras'),
  -- Estoque
  ('inventory', 'read', 'Visualizar produtos, saldos e movimentações'),
  ('inventory', 'create', 'Cadastrar produtos/categorias e lançar movimentações'),
  ('inventory', 'update', 'Editar produtos e ajustar inventário'),
  ('inventory', 'delete', 'Inativar produtos/categorias'),
  ('inventory', 'export', 'Exportar relatórios de estoque'),
  -- Financeiro
  ('financial', 'read', 'Visualizar contas a pagar, receber e fluxo de caixa'),
  ('financial', 'create', 'Lançar contas a pagar e receber'),
  ('financial', 'update', 'Editar títulos e realizar baixas'),
  ('financial', 'delete', 'Cancelar lançamentos financeiros'),
  ('financial', 'export', 'Exportar relatórios financeiros em Excel'),
  -- Faturamento e Notas Fiscais
  ('billing', 'read', 'Visualizar faturamento e notas fiscais'),
  ('billing', 'create', 'Emitir ou registrar notas fiscais'),
  ('billing', 'update', 'Atualizar situação de notas fiscais'),
  ('billing', 'delete', 'Cancelar notas fiscais'),
  ('billing', 'export', 'Exportar faturamento'),
  -- Controle de Frotas
  ('fleet', 'read', 'Visualizar veículos, abastecimentos, manutenções e custos'),
  ('fleet', 'create', 'Cadastrar veículos e lançar eventos de frota'),
  ('fleet', 'update', 'Editar veículos e concluir manutenções'),
  ('fleet', 'delete', 'Inativar veículos e remover lançamentos'),
  ('fleet', 'export', 'Exportar indicadores de frota'),
  -- Despesas de Funcionários (PWA + Admin)
  ('expenses', 'read', 'Visualizar despesas de funcionários'),
  ('expenses', 'create', 'Lançar despesas próprias no aplicativo'),
  ('expenses', 'update', 'Editar despesas pendentes'),
  ('expenses', 'delete', 'Cancelar despesas pendentes'),
  ('expenses', 'approve', 'Aprovar, reprovar e integrar despesas ao financeiro'),
  ('expenses', 'export', 'Exportar relatórios de despesas'),
  -- Configurações e Cadastros
  ('settings', 'read', 'Visualizar empresas, usuários, clientes, fornecedores e auditoria'),
  ('settings', 'create', 'Cadastrar clientes, fornecedores, usuários e parâmetros'),
  ('settings', 'update', 'Editar cadastros, permissões e configurações da empresa'),
  ('settings', 'delete', 'Inativar cadastros e remover vínculos')
ON CONFLICT (module, action) DO NOTHING;

-- Perfis de sistema (company_id IS NULL)
INSERT INTO public.roles (company_id, code, name, description, is_system) VALUES
  (NULL, 'admin', 'Administrador', 'Acesso irrestrito a todos os módulos, configurações e auditoria da empresa.', true),
  (NULL, 'manager', 'Gerente', 'Visão gerencial completa, aprovações e exportação de relatórios.', true),
  (NULL, 'commercial', 'Comercial', 'Gestão de clientes, orçamentos, aprovação e geração de pedidos de compra.', true),
  (NULL, 'purchasing', 'Compras e Estoque', 'Gestão de fornecedores, pedidos de compra, compras e movimentações de estoque.', true),
  (NULL, 'financial', 'Financeiro', 'Gestão de contas a pagar/receber, fluxo de caixa, faturamento e relatórios.', true),
  (NULL, 'fleet_manager', 'Gestor de Frota', 'Controle de veículos, abastecimentos, manutenções, documentos e custos.', true),
  (NULL, 'employee', 'Funcionário (App Despesas)', 'Acesso restrito ao aplicativo PWA para envio e acompanhamento de despesas.', true)
ON CONFLICT DO NOTHING;

-- Mapeamento de permissões por perfil de sistema
-- Admin recebe todas as permissões
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
CROSS JOIN public.permissions p
WHERE r.company_id IS NULL AND r.code = 'admin'
ON CONFLICT DO NOTHING;

-- Manager recebe tudo exceto exclusão em settings
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
JOIN public.permissions p ON NOT (p.module = 'settings' AND p.action = 'delete')
WHERE r.company_id IS NULL AND r.code = 'manager'
ON CONFLICT DO NOTHING;

-- Commercial
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
JOIN public.permissions p ON (
  (p.module = 'dashboard' AND p.action = 'read')
  OR p.module IN ('quotes', 'purchase_orders')
  OR (p.module = 'inventory' AND p.action = 'read')
  OR (p.module = 'settings' AND p.action IN ('read', 'create', 'update'))
)
WHERE r.company_id IS NULL AND r.code = 'commercial'
ON CONFLICT DO NOTHING;

-- Purchasing
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
JOIN public.permissions p ON (
  (p.module = 'dashboard' AND p.action = 'read')
  OR p.module IN ('purchase_orders', 'purchases', 'inventory')
  OR (p.module = 'settings' AND p.action IN ('read', 'create', 'update'))
)
WHERE r.company_id IS NULL AND r.code = 'purchasing'
ON CONFLICT DO NOTHING;

-- Financial
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
JOIN public.permissions p ON (
  (p.module = 'dashboard' AND p.action = 'read')
  OR p.module IN ('financial', 'billing')
  OR (p.module = 'expenses' AND p.action IN ('read', 'approve', 'export'))
  OR (p.module = 'settings' AND p.action IN ('read', 'create', 'update'))
)
WHERE r.company_id IS NULL AND r.code = 'financial'
ON CONFLICT DO NOTHING;

-- Fleet Manager
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
JOIN public.permissions p ON (
  (p.module = 'dashboard' AND p.action = 'read')
  OR p.module = 'fleet'
  OR (p.module = 'inventory' AND p.action = 'read')
)
WHERE r.company_id IS NULL AND r.code = 'fleet_manager'
ON CONFLICT DO NOTHING;

-- Employee (PWA Despesas)
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM public.roles r
JOIN public.permissions p ON (
  p.module = 'expenses' AND p.action IN ('read', 'create', 'update', 'delete')
)
WHERE r.company_id IS NULL AND r.code = 'employee'
ON CONFLICT DO NOTHING;
