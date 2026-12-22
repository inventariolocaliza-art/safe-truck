/* Status do atendimento. Rodar: node src/modules/tickets/ticketStatus.check.ts */
import assert from 'node:assert/strict';
import { ticketFinalTotal, ticketStatus, type StatusInput } from './ticketStatus.ts';

const base: StatusInput = {
  quote: null, purchases: [], os: null, receivable: null, invoice: null,
  quotationCount: 0, testResult: null, releasedAt: null, boletoNumber: null, finishedAt: null, cancelledAt: null,
};
const now = Date.parse('2026-12-21T12:00:00Z');
const q = (status: NonNullable<StatusInput['quote']>['status']) => ({ ...base, quote: { id: 'q', number: 'ORC', status } });
const os = (status: NonNullable<StatusInput['os']>['status'], additionals: NonNullable<StatusInput['os']>['additionals'] = []) => ({
  ...q('approved'), os: { id: 'o', number: 'OS', status, total: 1000, additionals },
});

assert.equal(ticketStatus(base), 'checklist');
assert.equal(ticketStatus(q('draft')), 'quoting');
assert.equal(ticketStatus({ ...q('draft'), quotationCount: 2 }), 'quotation');
assert.equal(ticketStatus(q('sent')), 'awaiting_client');
assert.equal(ticketStatus(q('rejected')), 'quote_rejected');
assert.equal(ticketStatus(q('approved')), 'quote_approved');
assert.equal(ticketStatus({ ...q('approved'), purchases: [{ id: 'p', number: 'C', status: 'draft' }] }), 'awaiting_purchase');
assert.equal(ticketStatus({ ...os('open'), purchases: [{ id: 'p', number: 'C', status: 'approved' }] }), 'awaiting_parts');
assert.equal(ticketStatus(os('open')), 'os_open');
assert.equal(ticketStatus(os('in_progress')), 'os_running');
assert.equal(ticketStatus(os('in_progress', [{ status: 'pending', amount: 50, requestedAt: '2026-12-21T11:30:00Z' }]), now), 'additional_requested');
assert.equal(ticketStatus(os('in_progress', [{ status: 'pending', amount: 50, requestedAt: '2026-12-20T11:30:00Z' }]), now), 'additional_pending');
assert.equal(ticketStatus(os('in_progress', [{ status: 'approved', amount: 50, requestedAt: '2026-12-20T11:30:00Z' }])), 'additional_approved');
assert.equal(ticketStatus({ ...os('in_progress'), dueDate: '2026-12-20' }, now), 'awaiting_completion');
assert.equal(ticketStatus(os('finished')), 'awaiting_test');
assert.equal(ticketStatus({ ...os('in_progress'), testResult: 'failed' }), 'test_failed');
assert.equal(ticketStatus({ ...os('finished'), testResult: 'approved' }), 'test_approved');
assert.equal(ticketStatus({ ...os('finished'), testResult: 'approved', releasedAt: 'x' }), 'released');
assert.equal(ticketStatus({ ...os('finished'), releasedAt: 'x', receivable: { id: 'r', status: 'open', amount: 1, dueDate: '' } }), 'awaiting_finance');
const rec = { id: 'r', status: 'open' as const, amount: 1050, dueDate: '2027-01-10' };
assert.equal(ticketStatus({ ...os('finished'), releasedAt: 'x', receivable: rec, boletoNumber: '123' }), 'boleto_issued');
assert.equal(ticketStatus({ ...os('finished'), releasedAt: 'x', receivable: rec, invoice: { id: 'i', number: '1', model: 'nfse', status: 'authorized' } }), 'awaiting_payment');
assert.equal(ticketStatus({ ...os('finished'), releasedAt: 'x', receivable: { ...rec, status: 'paid' }, invoice: { id: 'i', number: '1', model: 'nfse', status: 'authorized' } }), 'invoice_issued');
assert.equal(ticketStatus({ ...base, finishedAt: 'x' }), 'finished');
assert.equal(ticketStatus({ ...os('in_progress'), cancelledAt: 'x' }), 'cancelled');
assert.equal(ticketFinalTotal({ id: 'o', number: 'OS', status: 'finished', total: 1000, additionals: [
  { status: 'approved', amount: 150.5, requestedAt: '' }, { status: 'rejected', amount: 99, requestedAt: '' }, { status: 'pending', amount: 10, requestedAt: '' },
] }), 1150.5);
console.log('ticketStatus ok');

// Checklist de entrada: fotos obrigatórias, fotos de avaria quando há avaria, todos os itens marcados.
{
  const { checklistProblems, blankInspection, ENTRY_PHOTOS } = await import('./types.ts');
  const allPhotos = Object.fromEntries(ENTRY_PHOTOS.map((p) => [p.key, 'x.jpg']));
  const done = blankInspection().map((i) => ({ ...i, result: 'conforme' as const }));
  assert.equal(blankInspection().length, 28);
  assert.deepEqual(checklistProblems({ serviceType: 'corrective', entryPhotos: allPhotos, inspection: done, damages: '', photos: [] }), []);
  assert.equal(checklistProblems({ serviceType: 'corrective', entryPhotos: { ...allPhotos, horimetro: '' }, inspection: done, damages: '', photos: [] }).length, 1);
  assert.equal(checklistProblems({ serviceType: 'corrective', entryPhotos: allPhotos, inspection: done, damages: 'risco porta', photos: [] }).length, 1);
  assert.match(checklistProblems({ serviceType: 'corrective', entryPhotos: allPhotos, inspection: blankInspection(), damages: '', photos: [] })[0], /itens: 1, 2/);
  // Preventiva: sem fotos nem inspeção; avaria descrita ainda pede foto
  const preventive = { serviceType: 'preventive', entryPhotos: {}, inspection: blankInspection(), photos: [] } as const;
  assert.deepEqual(checklistProblems({ ...preventive, photos: [], damages: '' }), []);
  assert.equal(checklistProblems({ ...preventive, photos: [], damages: 'risco porta' }).length, 1);
}
