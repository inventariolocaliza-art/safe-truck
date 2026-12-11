import { DEMO_ENABLED } from '@/lib/demoAuth';
import { movementDelta, round3, validateQuantity } from '@/modules/inventory/stockMath';
import {
  ORIGINS_BY_TYPE,
  type MovementInput,
  type MovementType,
  type ProductWithBalance,
  type StockCategory,
  type StockMovement,
  type StockProduct,
} from '@/modules/inventory/types';

/**
 * shortcut: dados guardados no localStorage do navegador (por empresa) enquanto o banco não está
 * conectado. Ao conectar o Supabase, trocar o corpo destas funções por consultas às tabelas da
 * migração 0004_inventory.sql — a assinatura (async, mesmos tipos) já é a que as telas usam.
 */

/** Espelha company_settings.allow_negative_stock (padrão: bloqueado). */
export const INVENTORY_SETTINGS = { allowNegativeStock: false };

interface Store {
  categories: StockCategory[];
  products: StockProduct[];
  movements: StockMovement[];
}

const storageKey = (companyId: string) => `elevatruck-demo-inventory:${companyId}`;
const uid = () => crypto.randomUUID();
export const localToday = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso do usuário

function load(companyId: string): Store {
  const raw = localStorage.getItem(storageKey(companyId));
  if (raw) return JSON.parse(raw) as Store;
  // Dados de exemplo só no modo demonstração; conectado ao banco começa vazio.
  const seeded = DEMO_ENABLED ? seed(companyId) : { categories: [], products: [], movements: [] };
  persist(companyId, seeded);
  return seeded;
}

function persist(companyId: string, store: Store) {
  localStorage.setItem(storageKey(companyId), JSON.stringify(store));
}

function balanceOf(store: Store, productId: string) {
  return round3(store.movements.filter((m) => m.productId === productId).reduce((s, m) => s + m.quantity, 0));
}

/** Monta a movimentação validada; usada pelo serviço e pela carga de demonstração. */
function buildMovement(store: Store, input: MovementInput, userName: string, createdAt = new Date().toISOString()): StockMovement {
  const product = store.products.find((p) => p.id === input.productId);
  if (!product) throw new Error('Produto não encontrado.');
  if (!product.isActive) throw new Error('Produto inativo não recebe movimentações.');
  if (!ORIGINS_BY_TYPE[input.type].includes(input.origin)) throw new Error('Origem inválida para este tipo de movimentação.');
  if (input.reason.trim().length < 3) throw new Error('Informe o motivo da movimentação.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('Informe a data da movimentação.');
  if (input.date > localToday()) throw new Error('A data não pode ser futura.');

  const balance = balanceOf(store, product.id);
  const error = validateQuantity(input.type, balance, input.quantity, INVENTORY_SETTINGS.allowNegativeStock);
  if (error) throw new Error(error);

  const quantity = movementDelta(input.type, balance, input.quantity);
  return {
    id: uid(),
    productId: product.id,
    type: input.type,
    origin: input.origin,
    reference: input.reference.trim(),
    quantity,
    balanceAfter: round3(balance + quantity),
    date: input.date,
    reason: input.reason.trim(),
    userName,
    createdAt,
  };
}

export const inventoryService = {
  async listCategories(companyId: string) {
    return load(companyId).categories.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  },

  async saveCategory(companyId: string, input: Omit<StockCategory, 'id'> & { id?: string }) {
    const store = load(companyId);
    const name = input.name.trim();
    if (name.length < 2) throw new Error('Informe o nome da categoria.');
    if (store.categories.some((c) => c.id !== input.id && c.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`Já existe a categoria "${name}".`);
    }
    const category: StockCategory = { id: input.id ?? uid(), name, isActive: input.isActive };
    store.categories = input.id ? store.categories.map((c) => (c.id === input.id ? category : c)) : [...store.categories, category];
    persist(companyId, store);
    return category;
  },

  async listProducts(companyId: string): Promise<ProductWithBalance[]> {
    const store = load(companyId);
    return store.products
      .map((p) => {
        const own = store.movements.filter((m) => m.productId === p.id);
        return {
          ...p,
          balance: balanceOf(store, p.id),
          lastMovementAt: own.reduce<string | null>((last, m) => (!last || m.createdAt > last ? m.createdAt : last), null),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  },

  /** Cadastra/edita o produto. Na criação, `initialBalance` > 0 gera a entrada de saldo inicial. */
  async saveProduct(
    companyId: string,
    input: Omit<StockProduct, 'id' | 'createdAt'> & { id?: string; initialBalance?: number },
    userName: string,
  ) {
    const store = load(companyId);
    const code = input.code.trim().toUpperCase();
    if (!code) throw new Error('Informe o código.');
    if (input.name.trim().length < 2) throw new Error('Informe o nome do produto.');
    if (!input.unit.trim()) throw new Error('Informe a unidade.');
    if (!(input.minStock >= 0) || !(input.unitCost >= 0)) throw new Error('Estoque mínimo e custo não podem ser negativos.');
    if (input.categoryId && !store.categories.some((c) => c.id === input.categoryId)) throw new Error('Categoria inválida.');
    if (store.products.some((p) => p.id !== input.id && p.code === code)) throw new Error(`O código ${code} já está em uso.`);

    const existing = input.id ? store.products.find((p) => p.id === input.id) : undefined;
    if (input.id && !existing) throw new Error('Produto não encontrado.');
    const product: StockProduct = {
      id: existing?.id ?? uid(),
      code,
      name: input.name.trim(),
      categoryId: input.categoryId || null,
      unit: input.unit.trim(),
      minStock: round3(input.minStock),
      unitCost: Math.round(input.unitCost * 100) / 100,
      location: input.location.trim(),
      isActive: input.isActive,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    const next: Store = {
      ...store,
      products: existing ? store.products.map((p) => (p.id === product.id ? product : p)) : [...store.products, product],
    };
    if (!existing && input.initialBalance && input.initialBalance > 0) {
      next.movements = [
        ...next.movements,
        buildMovement(
          next,
          { productId: product.id, type: 'in', origin: 'initial', reference: '', quantity: input.initialBalance, date: localToday(), reason: 'Saldo inicial no cadastro do produto' },
          userName,
        ),
      ];
    }
    persist(companyId, next);
    return product;
  },

  async listMovements(companyId: string) {
    return load(companyId).movements.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async registerMovement(companyId: string, input: MovementInput, userName: string) {
    const store = load(companyId);
    const movement = buildMovement(store, input, userName);
    store.movements.push(movement);
    persist(companyId, store);
    return movement;
  },
};

/* ---------- Dados de demonstração ---------- */

function seed(companyId: string): Store {
  const safe = companyId === 'demo-safe';
  const store: Store = { categories: [], products: [], movements: [] };
  const cat = (name: string) => {
    const c = { id: uid(), name, isActive: true };
    store.categories.push(c);
    return c.id;
  };
  const prod = (code: string, name: string, categoryId: string, unit: string, minStock: number, unitCost: number, location: string) => {
    store.products.push({ id: uid(), code, name, categoryId, unit, minStock, unitCost, location, isActive: true, createdAt: daysAgoIso(60) });
  };
  type Mv = [code: string, type: MovementType, origin: MovementInput['origin'], qty: number, daysAgo: number, reason: string, reference: string, user: string];
  const run = (moves: Mv[]) => {
    for (const [code, type, origin, quantity, days, reason, reference, user] of moves) {
      const product = store.products.find((p) => p.code === code)!;
      const date = daysAgoIso(days);
      store.movements.push(
        buildMovement(store, { productId: product.id, type, origin, quantity, reason, reference, date: date.slice(0, 10) }, user, date),
      );
    }
  };

  const ALM = 'Carlos Almoxarife';
  const MEC = 'Paulo Mecânico';
  const ADM = 'Administrador (demo)';

  if (safe) {
    const pneus = cat('Pneus');
    const lub = cat('Filtros e lubrificantes');
    const amarr = cat('Amarração de carga');
    prod('PNE-001', 'Pneu 295/80 R22.5', pneus, 'un', 8, 1850, 'Galpão B · rack 1');
    prod('LUB-001', 'Óleo motor 15W40', lub, 'L', 60, 24.5, 'Galpão B · tambor 2');
    prod('FIL-001', 'Filtro de combustível', lub, 'un', 10, 88, 'Galpão B · prateleira 3');
    prod('AMA-001', 'Cinta de amarração 5 t', amarr, 'un', 20, 145, 'Galpão A · armário 1');
    prod('AMA-002', 'Lona de cobertura 8x10 m', amarr, 'un', 4, 520, 'Galpão A · prateleira 2');
    run([
      ['PNE-001', 'in', 'initial', 12, 58, 'Implantação do estoque', '', ADM],
      ['LUB-001', 'in', 'initial', 200, 58, 'Implantação do estoque', '', ADM],
      ['FIL-001', 'in', 'initial', 14, 58, 'Implantação do estoque', '', ADM],
      ['AMA-001', 'in', 'initial', 30, 58, 'Implantação do estoque', '', ADM],
      ['AMA-002', 'in', 'initial', 6, 58, 'Implantação do estoque', '', ADM],
      ['PNE-001', 'out', 'fleet', 6, 30, 'Troca de pneus do eixo traseiro', 'Placa RTA-4C21', MEC],
      ['LUB-001', 'out', 'fleet', 38, 21, 'Troca de óleo preventiva', 'Placa QWE-8F10', MEC],
      ['AMA-001', 'out', 'loss', 3, 15, 'Cintas rompidas em viagem', 'Viagem 1187', ALM],
      ['FIL-001', 'out', 'fleet', 6, 9, 'Revisão de 3 cavalos mecânicos', 'Placas RTA-4C21, QWE-8F10, PLX-2B44', MEC],
      ['LUB-001', 'in', 'purchase', 100, 6, 'Reposição de lubrificante', 'NF 20.448', ALM],
      ['AMA-002', 'adjust', 'inventory', 5, 2, 'Contagem mensal: uma lona não localizada', '', ALM],
    ]);
  } else {
    const cabos = cat('Cabos e correntes');
    const hidr = cat('Hidráulica');
    const lub = cat('Filtros e lubrificantes');
    const epi = cat('EPI');
    prod('PRD-001', 'Cabo de aço 12mm', cabos, 'm', 150, 18.5, 'Almoxarifado · bobina 1');
    prod('PRD-002', 'Mangueira hidráulica 1/2"', hidr, 'm', 30, 140, 'Almoxarifado · prateleira 4');
    prod('PRD-003', 'Filtro de óleo hidráulico', lub, 'un', 6, 95, 'Almoxarifado · prateleira 2');
    prod('PRD-004', 'Óleo hidráulico ISO 68', lub, 'L', 100, 21.9, 'Almoxarifado · tambor 1');
    prod('PRD-005', 'Manilha 3/4" 4,75 t', cabos, 'un', 10, 62, 'Almoxarifado · gaveta 3');
    prod('PRD-006', 'Engate rápido hidráulico', hidr, 'un', 8, 118, 'Almoxarifado · gaveta 5');
    prod('EPI-001', 'Luva de vaqueta', epi, 'par', 24, 14.9, 'Almoxarifado · armário EPI');
    prod('EPI-002', 'Cinto paraquedista', epi, 'un', 4, 389, 'Almoxarifado · armário EPI');
    run([
      ['PRD-001', 'in', 'initial', 400, 58, 'Implantação do estoque', '', ADM],
      ['PRD-002', 'in', 'initial', 45, 58, 'Implantação do estoque', '', ADM],
      ['PRD-003', 'in', 'initial', 10, 58, 'Implantação do estoque', '', ADM],
      ['PRD-004', 'in', 'initial', 180, 58, 'Implantação do estoque', '', ADM],
      ['PRD-005', 'in', 'initial', 16, 58, 'Implantação do estoque', '', ADM],
      ['PRD-006', 'in', 'initial', 9, 58, 'Implantação do estoque', '', ADM],
      ['EPI-001', 'in', 'initial', 40, 58, 'Implantação do estoque', '', ADM],
      ['EPI-002', 'in', 'initial', 5, 58, 'Implantação do estoque', '', ADM],
      ['PRD-001', 'out', 'service', 180, 40, 'Troca de cabos do guindaste 30t', 'ORC-000004', MEC],
      ['PRD-002', 'out', 'service', 12, 33, 'Substituição de mangueiras do munck', 'ORC-000002', MEC],
      ['PRD-003', 'out', 'fleet', 4, 26, 'Revisão preventiva da frota', 'Placa ELV-3A90', MEC],
      ['EPI-001', 'out', 'consumption', 22, 20, 'Entrega de EPI à equipe de montagem', 'Ficha de EPI 0311', ALM],
      ['PRD-001', 'in', 'purchase', 60, 14, 'Reposição de cabo de aço', 'NF 7.812', ALM],
      ['PRD-004', 'out', 'fleet', 95, 11, 'Troca de óleo hidráulico de 2 munck', 'Placas ELV-3A90, ELV-7K12', MEC],
      ['PRD-006', 'out', 'loss', 2, 7, 'Engates danificados na obra', 'ORC-000001', MEC],
      ['PRD-005', 'adjust', 'inventory', 15, 4, 'Contagem mensal do almoxarifado', '', ALM],
      ['EPI-001', 'in', 'return', 2, 3, 'Devolução de luvas sem uso', 'Ficha de EPI 0311', ALM],
    ]);
  }
  return store;
}

function daysAgoIso(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(9 + (days % 8), (days * 7) % 60, 0, 0);
  return d.toISOString();
}
