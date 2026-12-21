import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

/** Cliente sem os tipos gerados (as tabelas do schema safetruck não estão em database.types). */
export const db = supabase as unknown as SupabaseClient;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

const FRIENDLY: [RegExp, string][] = [
  [/duplicate key value.*uq_stock_categories/i, 'Já existe uma categoria com esse nome.'],
  [/duplicate key value.*uq_stock_products_company_code/i, 'Esse código de produto já está em uso.'],
  [/purchase_orders_quote_id_fkey/i, 'Este orçamento tem OS (mesmo cancelada). Apague a OS antes.'],
  [/row-level security|permission denied/i, 'Sem permissão para esta operação.'],
];

/** Lança o erro do banco com mensagem legível (as regras de negócio do banco já vêm em português). */
export const fail = (error: { message: string } | null) => {
  if (!error) return;
  const hit = FRIENDLY.find(([re]) => re.test(error.message));
  throw new Error(hit ? hit[1] : error.message);
};

/** Resultado de uma consulta: lança se der erro, senão devolve os dados. */
export async function must<T = Row[]>(q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await q;
  fail(error);
  return data as T;
}

/** Nome de cada usuário (histórico). Sem permissão para ver algum perfil, ele fica fora do mapa. */
export async function profileNames(ids: Array<string | null | undefined>) {
  const unique = [...new Set(ids.filter(Boolean))] as string[];
  if (!unique.length) return new Map<string, string>();
  const { data } = await db.from('profiles').select('id, full_name').in('id', unique);
  return new Map(((data ?? []) as Row[]).map((p) => [p.id as string, p.full_name as string]));
}
