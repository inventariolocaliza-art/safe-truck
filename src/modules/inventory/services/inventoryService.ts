import { uploadPhoto } from '@/lib/storageImage';
import { DEMO_ENABLED } from '@/lib/demoAuth';
import { db, must, type Row } from '@/lib/db';
import type { ImportRow } from '@/modules/inventory/importSheet';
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
 * Modo demonstração (sem Supabase): dados no localStorage. Conectado: tabelas da migração
 * 0004_inventory.sql, onde o saldo só muda pelo trigger de movimentação (regra no banco).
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

function checkMovement(input: MovementInput) {
  if (!ORIGINS_BY_TYPE[input.type].includes(input.origin)) throw new Error('Origem inválida para este tipo de movimentação.');
  if (input.reason.trim().length < 3) throw new Error('Informe o motivo da movimentação.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('Informe a data da movimentação.');
  if (input.date > localToday()) throw new Error('A data não pode ser futura.');
}

type ProductInput = Omit<StockProduct, 'id' | 'createdAt'> & { id?: string; initialBalance?: number };

function checkProduct(input: ProductInput) {
  if (!input.code.trim()) throw new Error('Informe o código.');
  if (input.name.trim().length < 2) throw new Error('Informe o nome do produto.');
  if (!input.unit.trim()) throw new Error('Informe a unidade.');
  if (!(input.minStock >= 0) || !(input.unitCost >= 0)) throw new Error('Estoque mínimo e custo não podem ser negativos.');
}

/** Monta a movimentação validada; usada pelo serviço e pela carga de demonstração. */
function buildMovement(store: Store, input: MovementInput, userName: string, createdAt = new Date().toISOString()): StockMovement {
  const product = store.products.find((p) => p.id === input.productId);
  if (!product) throw new Error('Produto não encontrado.');
  if (!product.isActive) throw new Error('Produto inativo não recebe movimentações.');

  checkMovement(input);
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

const initialMovement = (productId: string, quantity: number): MovementInput => ({
  productId, type: 'in', origin: 'initial', reference: '', quantity, date: localToday(), reason: 'Saldo inicial por importação de planilha',
});

/** Cria as categorias da planilha que ainda não existem; devolve o id da categoria de cada linha. */
async function ensureCategories(service: Pick<typeof localInventory, 'listCategories' | 'saveCategory'>, companyId: string, rows: ImportRow[]) {
  const ids = new Map((await service.listCategories(companyId)).map((c) => [c.name.toLowerCase(), c.id]));
  for (const { category } of rows) {
    const key = category.toLowerCase();
    if (key && !ids.has(key)) ids.set(key, (await service.saveCategory(companyId, { name: category, isActive: true })).id);
  }
  return (r: ImportRow) => ids.get(r.category.toLowerCase()) ?? null;
}

const localInventory = {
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
    input: ProductInput,
    userName: string,
  ) {
    const store = load(companyId);
    checkProduct(input);
    const code = input.code.trim().toUpperCase();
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
      photo: input.photo ?? null,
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

  /** Itens conferidos da planilha (status new ou balance): cadastra e lança o saldo inicial. */
  async importProducts(companyId: string, rows: ImportRow[], userName: string) {
    const categoryId = await ensureCategories(localInventory, companyId, rows);
    for (const r of rows) {
      if (r.productId) await localInventory.registerMovement(companyId, initialMovement(r.productId, r.quantity), userName);
      else await localInventory.saveProduct(companyId, { ...r, categoryId: categoryId(r), isActive: true, initialBalance: r.quantity }, userName);
    }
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

/* ---------- Banco (Supabase) ---------- */

const toCategory = (r: Row): StockCategory => ({ id: r.id, name: r.name, isActive: r.is_active });
const toMovement = (r: Row): StockMovement => ({
  id: r.id,
  productId: r.product_id,
  type: r.type,
  origin: r.origin,
  reference: r.reference,
  quantity: Number(r.quantity),
  balanceAfter: Number(r.balance_after),
  date: r.movement_date,
  reason: r.reason,
  userName: r.user_name,
  createdAt: r.created_at,
});
const toProduct = (r: Row): StockProduct => ({
  id: r.id,
  code: r.code,
  name: r.name,
  categoryId: r.category_id,
  unit: r.unit,
  minStock: Number(r.min_stock),
  unitCost: Number(r.unit_cost),
  location: r.location,
  isActive: r.is_active,
  photo: r.photo_path ?? null,
  createdAt: r.created_at,
});

const dbInventory: typeof localInventory = {
  async listCategories(companyId) {
    return (await must(db.from('stock_categories').select('*').eq('company_id', companyId).order('name'))).map(toCategory);
  },

  async saveCategory(companyId, input) {
    const name = input.name.trim();
    if (name.length < 2) throw new Error('Informe o nome da categoria.');
    const row = { name, is_active: input.isActive };
    const q = input.id
      ? db.from('stock_categories').update(row).eq('id', input.id).eq('company_id', companyId)
      : db.from('stock_categories').insert({ ...row, company_id: companyId });
    return toCategory(await must<Row>(q.select().single()));
  },

  async listProducts(companyId) {
    const [rows, moves] = await Promise.all([
      must(db.from('stock_products').select('*').eq('company_id', companyId).order('name')),
      must(db.from('stock_movements').select('product_id, created_at').eq('company_id', companyId).order('created_at', { ascending: false })),
    ]);
    const last = new Map<string, string>();
    for (const m of moves) if (!last.has(m.product_id)) last.set(m.product_id, m.created_at);
    return rows.map((r) => ({ ...toProduct(r), balance: Number(r.balance), lastMovementAt: last.get(r.id) ?? null }));
  },

  async saveProduct(companyId, input, userName) {
    checkProduct(input);
    const row = {
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      category_id: input.categoryId || null,
      unit: input.unit.trim(),
      min_stock: round3(input.minStock),
      unit_cost: Math.round(input.unitCost * 100) / 100,
      location: input.location.trim(),
      is_active: input.isActive,
      photo_path: input.photo ? await uploadPhoto(input.photo, `${companyId}/products`) : null,
    };
    const q = input.id
      ? db.from('stock_products').update(row).eq('id', input.id).eq('company_id', companyId)
      : db.from('stock_products').insert({ ...row, company_id: companyId });
    const product = toProduct(await must<Row>(q.select().single()));
    if (!input.id && input.initialBalance && input.initialBalance > 0) {
      await dbInventory.registerMovement(
        companyId,
        { productId: product.id, type: 'in', origin: 'initial', reference: '', quantity: input.initialBalance, date: localToday(), reason: 'Saldo inicial no cadastro do produto' },
        userName,
      );
    }
    return product;
  },

  // Em lotes: cada insert é uma transação. Se parar no meio, reenviar a planilha importa só o que faltou.
  async importProducts(companyId, rows) {
    const categoryId = await ensureCategories(dbInventory, companyId, rows);
    for (let i = 0; i < rows.length; i += 200) {
      const batch = rows.slice(i, i + 200);
      const fresh = batch.filter((r) => !r.productId);
      const created = fresh.length
        ? await must<Row[]>(
            db.from('stock_products').insert(
              fresh.map((r) => ({
                company_id: companyId, code: r.code, name: r.name, category_id: categoryId(r), unit: r.unit,
                min_stock: r.minStock, unit_cost: r.unitCost, location: r.location,
              })),
            ).select('id, code'),
          )
        : [];
      const idByCode = new Map(created.map((p) => [p.code, p.id as string]));
      const moves = batch.filter((r) => r.quantity > 0).map((r) => {
        const m = initialMovement(r.productId ?? idByCode.get(r.code)!, r.quantity);
        return { company_id: companyId, product_id: m.productId, type: m.type, origin: m.origin, reference: m.reference, input_quantity: m.quantity, movement_date: m.date, reason: m.reason };
      });
      if (moves.length) await must(db.from('stock_movements').insert(moves).select('id'));
    }
  },

  async listMovements(companyId) {
    return (await must(db.from('stock_movements').select('*').eq('company_id', companyId).order('created_at', { ascending: false }))).map(toMovement);
  },

  // Saldo, bloqueio de negativo, permissão de ajuste e usuário são conferidos pelo trigger stock_movements_apply.
  async registerMovement(companyId, input) {
    checkMovement(input);
    const row = {
      company_id: companyId,
      product_id: input.productId,
      type: input.type,
      origin: input.origin,
      reference: input.reference.trim(),
      input_quantity: input.quantity,
      movement_date: input.date,
      reason: input.reason.trim(),
    };
    return toMovement(await must<Row>(db.from('stock_movements').insert(row).select().single()));
  },
};

// Estoque compartilhado: empresa com companies.stock_company_id (Safe → Eleva) lê e lança no estoque da outra.
const owners = new Map<string, Promise<string>>();
function stockOwner(companyId: string) {
  let p = owners.get(companyId);
  if (!p) {
    p = must<Row>(db.from('companies').select('stock_company_id').eq('id', companyId).single()).then((r) => r.stock_company_id ?? companyId);
    p.catch(() => owners.delete(companyId));
    owners.set(companyId, p);
  }
  return p;
}
const sharedInventory = Object.fromEntries(
  Object.entries(dbInventory).map(([name, fn]) => [
    name,
    async (companyId: string, ...rest: unknown[]) => (fn as (...a: unknown[]) => unknown)(await stockOwner(companyId), ...rest),
  ]),
) as typeof dbInventory;

export const inventoryService: typeof localInventory = DEMO_ENABLED ? localInventory : sharedInventory;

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
