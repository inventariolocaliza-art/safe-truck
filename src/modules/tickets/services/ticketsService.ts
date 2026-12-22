import { DEMO_ENABLED } from '@/lib/demoAuth';
import { db, must, type Row } from '@/lib/db';
import { supabase } from '@/lib/supabase';
import { uploadPhoto } from '@/lib/storageImage';
import { isValidChassis, isValidPlate, normalizeChassis, normalizePlate } from '@/modules/fleet/services/fleetService';
import { checklistProblems, type Quotation, type TestItem, type Ticket, type TicketChecklist } from '@/modules/tickets/types';

/**
 * Atendimento: liga checklist, orçamento, cotação, compras, OS, teste, financeiro e nota (migração 0020).
 * Só existe com o banco conectado: cada etapa é uma função do banco que confere os pré-requisitos.
 */

const TICKET_SELECT = [
  '*',
  'quote:quotes(id, number, status)',
  'os:purchase_orders(id, number, status, total, purchase_order_additionals(status, amount, requested_at))',
  'receivable:financial_entries(id, status, amount, due_date)',
  'invoice:invoices(id, number, model, status)',
  'service_ticket_quotations(*, supplier:suppliers(name, trade_name))',
  'service_ticket_events(*)',
].join(', ');

function requireDb() {
  if (DEMO_ENABLED) throw new Error('Atendimentos exigem o banco de dados conectado.');
}

async function purchasesByQuote(companyId: string, quoteIds: string[]) {
  if (!quoteIds.length) return new Map<string, Ticket['purchases']>();
  const rows = await must(db.from('purchases').select('id, number, status, order_quote_id').eq('company_id', companyId).in('order_quote_id', quoteIds));
  const map = new Map<string, Ticket['purchases']>();
  for (const r of rows) map.set(r.order_quote_id, [...(map.get(r.order_quote_id) ?? []), { id: r.id, number: r.number, status: r.status }]);
  return map;
}

function toTicket(r: Row, purchases: Ticket['purchases']): Ticket {
  return {
    id: r.id,
    number: r.number,
    serviceType: r.service_type ?? 'corrective',
    customerId: r.customer_id,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    customerEmail: r.customer_email,
    vehiclePlate: r.vehicle_plate,
    vehicleChassis: r.vehicle_chassis ?? '',
    vehicleBrand: r.vehicle_brand,
    vehicleModel: r.vehicle_model,
    vehicleYear: r.vehicle_year,
    generalCondition: r.general_condition,
    damages: r.damages,
    customerReport: r.customer_report,
    photos: r.photo_paths ?? [],
    entryPhotos: r.entry_photos ?? {},
    inspection: r.inspection ?? [],
    receivedByName: r.received_by_name,
    receivedAt: r.received_at,
    technicianName: r.technician_name,
    dueDate: r.due_date,
    testResult: r.test_result,
    testChecklist: r.test_checklist ?? [],
    testOdometer: r.test_odometer,
    testNotes: r.test_notes,
    testedByName: r.tested_by_name,
    testedAt: r.tested_at,
    releasedAt: r.released_at,
    releasedByName: r.released_by_name,
    finalAmount: r.final_amount === null ? null : Number(r.final_amount),
    boletoBank: r.boleto_bank,
    boletoNumber: r.boleto_number,
    boletoDue: r.boleto_due,
    boletoProvider: r.boleto_provider === 'c6' ? 'c6' : null,
    boletoLine: r.boleto_line,
    boletoPix: r.boleto_pix,
    boletoStatus: r.boleto_status,
    finishedAt: r.finished_at,
    cancelledAt: r.cancelled_at,
    cancelReason: r.cancel_reason,
    createdAt: r.created_at,
    quote: r.quote ?? null,
    purchases,
    os: r.os
      ? {
          id: r.os.id,
          number: r.os.number,
          status: r.os.status,
          total: Number(r.os.total),
          additionals: ((r.os.purchase_order_additionals ?? []) as Row[]).map((a) => ({ status: a.status, amount: Number(a.amount), requestedAt: a.requested_at })),
        }
      : null,
    receivable: r.receivable ? { id: r.receivable.id, status: r.receivable.status, amount: Number(r.receivable.amount), dueDate: r.receivable.due_date } : null,
    invoice: r.invoice ?? null,
    quotations: ((r.service_ticket_quotations ?? []) as Row[])
      .sort((a, b) => a.item.localeCompare(b.item, 'pt-BR') || Number(a.unit_price) - Number(b.unit_price))
      .map(
        (q): Quotation => ({
          id: q.id,
          item: q.item,
          supplierId: q.supplier_id,
          supplierName: q.supplier?.trade_name || q.supplier?.name || '',
          quantity: Number(q.quantity),
          unitPrice: Number(q.unit_price),
          leadTimeDays: q.lead_time_days,
          conditions: q.conditions,
          selected: q.selected,
        }),
      ),
    history: ((r.service_ticket_events ?? []) as Row[])
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((e) => ({ id: e.id, at: e.created_at, userName: e.user_name || 'Sistema', summary: e.summary, details: e.details ?? [] })),
  };
}

function checkChecklist(c: TicketChecklist) {
  if (c.customerName.trim().length < 2) throw new Error('Informe o cliente.');
  if (c.vehiclePlate && !isValidPlate(c.vehiclePlate)) throw new Error('Placa inválida. Use ABC1234 ou ABC1D23.');
  if (c.vehicleChassis && !isValidChassis(c.vehicleChassis)) throw new Error('O chassi tem 17 letras e números.');
  const problems = checklistProblems(c);
  if (problems.length) throw new Error(problems.join(' '));
}

const checklistRow = async (companyId: string, c: TicketChecklist) => ({
  service_type: c.serviceType,
  customer_id: c.customerId,
  customer_name: c.customerName.trim(),
  customer_phone: c.customerPhone.trim(),
  customer_email: c.customerEmail.trim(),
  vehicle_plate: normalizePlate(c.vehiclePlate),
  vehicle_chassis: normalizeChassis(c.vehicleChassis),
  vehicle_brand: c.vehicleBrand.trim(),
  vehicle_model: c.vehicleModel.trim(),
  vehicle_year: c.vehicleYear.trim(),
  general_condition: c.generalCondition.trim(),
  damages: c.damages.trim(),
  customer_report: c.customerReport.trim(),
  photo_paths: await Promise.all(c.photos.map((p) => uploadPhoto(p, `${companyId}/tickets`))),
  entry_photos: Object.fromEntries(
    await Promise.all(Object.entries(c.entryPhotos).filter(([, v]) => v).map(async ([k, v]) => [k, await uploadPhoto(v!, `${companyId}/tickets`)])),
  ),
  // Preventiva não mostra a inspeção: não grava a lista em branco (mantém se já havia resposta).
  inspection: c.serviceType === 'preventive' && !c.inspection.some((i) => i.result) ? [] : c.inspection,
});

const rpc = (fn: string, args: Record<string, unknown>) => must(db.rpc(fn, args));

export const ticketsService = {
  async listTickets(companyId: string): Promise<Ticket[]> {
    if (DEMO_ENABLED) return [];
    const rows = await must(db.from('service_tickets').select(TICKET_SELECT).eq('company_id', companyId).order('created_at', { ascending: false }));
    const purchases = await purchasesByQuote(companyId, rows.map((r) => r.quote_id).filter(Boolean));
    return rows.map((r) => toTicket(r, purchases.get(r.quote_id) ?? []));
  },

  async getTicket(companyId: string, id: string): Promise<Ticket> {
    requireDb();
    const r = await must<Row | null>(db.from('service_tickets').select(TICKET_SELECT).eq('company_id', companyId).eq('id', id).maybeSingle());
    if (!r) throw new Error('Atendimento não encontrado.');
    const purchases = r.quote_id ? (await purchasesByQuote(companyId, [r.quote_id])).get(r.quote_id) ?? [] : [];
    return toTicket(r, purchases);
  },

  async createTicket(companyId: string, c: TicketChecklist): Promise<string> {
    requireDb();
    checkChecklist(c);
    const row = await must<Row>(db.from('service_tickets').insert({ ...(await checklistRow(companyId, c)), company_id: companyId }).select('id, number').single());
    await must(db.from('service_ticket_events').insert({ ticket_id: row.id, company_id: companyId, summary: `Veículo recebido — checklist ${row.number} aberto` }));
    return row.id;
  },

  async updateChecklist(companyId: string, id: string, c: TicketChecklist) {
    requireDb();
    checkChecklist(c);
    await must(db.from('service_tickets').update(await checklistRow(companyId, c)).eq('id', id).eq('company_id', companyId));
    await must(db.from('service_ticket_events').insert({ ticket_id: id, company_id: companyId, summary: 'Checklist de entrada atualizado' }));
  },

  linkQuote: (id: string, quoteId: string) => rpc('ticket_link_quote', { p_ticket_id: id, p_quote_id: quoteId }),

  async addQuotation(companyId: string, ticketId: string, q: Omit<Quotation, 'id' | 'supplierName' | 'selected'>) {
    if (!q.item.trim()) throw new Error('Informe a peça ou serviço cotado.');
    if (!q.supplierId) throw new Error('Selecione o fornecedor.');
    if (!(q.quantity > 0) || !(q.unitPrice >= 0)) throw new Error('Informe quantidade e preço.');
    await must(
      db.from('service_ticket_quotations').insert({
        ticket_id: ticketId, company_id: companyId, item: q.item.trim(), supplier_id: q.supplierId, quantity: q.quantity,
        unit_price: Math.round(q.unitPrice * 100) / 100, lead_time_days: Math.max(0, Math.round(q.leadTimeDays || 0)), conditions: q.conditions.trim(),
      }),
    );
  },
  removeQuotation: async (id: string) => void (await must(db.from('service_ticket_quotations').delete().eq('id', id))),
  selectQuotation: (id: string) => rpc('ticket_select_quotation', { p_quotation_id: id }),

  generateOs: (id: string, technician: string, dueDate: string) => rpc('ticket_generate_os', { p_ticket_id: id, p_technician: technician, p_due_date: dueDate || null }),
  recordTest: (id: string, checklist: TestItem[], odometer: number, approved: boolean, notes: string) =>
    rpc('ticket_record_test', { p_ticket_id: id, p_checklist: checklist, p_odometer: odometer, p_approved: approved, p_notes: notes }),
  release: (id: string) => rpc('ticket_release', { p_ticket_id: id }),
  sendToFinance: (id: string, categoryId: string, dueDate: string) =>
    rpc('ticket_send_to_finance', { p_ticket_id: id, p_category_id: categoryId || null, p_due_date: dueDate || null }),
  registerBoleto: (id: string, bank: string, number: string, due: string) =>
    rpc('ticket_register_boleto', { p_ticket_id: id, p_bank: bank, p_number: number, p_due: due || null }),
  /** Boleto C6: a função da Vercel fala com o banco usando o certificado; aqui só vai o token do usuário. */
  async c6Boleto(action: 'issue' | 'cancel' | 'pdf', ticketId: string): Promise<Blob | null> {
    const { data } = await supabase.auth.getSession();
    const res = await fetch('/api/c6-boleto', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
      body: JSON.stringify({ action, ticketId }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Não foi possível falar com o C6 Bank.');
    return action === 'pdf' ? res.blob() : null;
  },
  linkInvoice: (id: string, invoiceId: string) => rpc('ticket_link_invoice', { p_ticket_id: id, p_invoice_id: invoiceId }),
  finish: (id: string) => rpc('ticket_finish', { p_ticket_id: id }),
  cancel: (id: string, reason: string) => rpc('ticket_cancel', { p_ticket_id: id, p_reason: reason }),

  /** Link público para o cliente aprovar um adicional. */
  async additionalLinks(orderId: string): Promise<Record<string, string>> {
    if (DEMO_ENABLED) return {};
    const rows = await must(db.from('purchase_order_additionals').select('id, approval_token').eq('purchase_order_id', orderId));
    return Object.fromEntries(rows.map((r) => [r.id, `${window.location.origin}/aprovar-adicional/${r.approval_token}`]));
  },
  getAdditionalForApproval: (token: string) => must<Row | null>(db.rpc('get_additional_for_approval', { p_token: token })),
  respondAdditional: (token: string, approve: boolean, name: string, note: string) =>
    rpc('respond_additional', { p_token: token, p_approve: approve, p_name: name, p_note: note }),
};
