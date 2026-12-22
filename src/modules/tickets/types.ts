import type { HistoryEntry } from '@/modules/financial/types';

/** Preventiva dispensa as fotos da entrada e a inspeção: registra só as avarias, se houver. */
export type ServiceType = 'corrective' | 'preventive';
export const SERVICE_TYPE_LABEL: Record<ServiceType, string> = { corrective: 'Corretiva', preventive: 'Preventiva' };

/** Checklist de entrada: o que a recepção registra ao receber o veículo. */
export interface TicketChecklist {
  serviceType: ServiceType;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  vehiclePlate: string;
  vehicleChassis: string;
  vehicleBrand: string;
  vehicleModel: string;
  vehicleYear: string;
  generalCondition: string;
  damages: string;
  customerReport: string;
  /** Fotos das avarias (obrigatórias quando há avaria descrita). */
  photos: string[];
  entryPhotos: Partial<Record<EntryPhotoKey, string>>;
  inspection: InspectionItem[];
}

export type EntryPhotoKey = 'placa' | 'odometro' | 'horimetro' | 'frente' | 'lado_esquerdo' | 'lado_direito' | 'traseira';
export const ENTRY_PHOTOS: { key: EntryPhotoKey; label: string }[] = [
  { key: 'placa', label: 'Placa' },
  { key: 'odometro', label: 'Odômetro' },
  { key: 'horimetro', label: 'Horímetro' },
  { key: 'frente', label: 'Frente' },
  { key: 'lado_esquerdo', label: 'Lado esquerdo' },
  { key: 'lado_direito', label: 'Lado direito' },
  { key: 'traseira', label: 'Traseira' },
];

export type InspectionResult = 'conforme' | 'nao_conforme';
export interface InspectionItem {
  item: number;
  activity: string;
  detail: string;
  result: InspectionResult | null;
}

const INSPECTION: [string, string][] = [
  ['Códigos de falha', 'Verificar se há falhas ativas com a ferramenta de diagnósticos'],
  ['Filtro de ar do motor', 'Trocar'],
  ['Freio hidráulico: alavanca do freio de estacionamento', 'Verificar curso e regular, se necessário'],
  ['Sistema de arrefecimento', 'Verificar o nível do líquido e a concentração de aditivo e corrigir, se necessário'],
  ['Sensores de nível do sistema de arrefecimento', 'Verificar ligação elétrica'],
  ['Filtro separador de água do combustível', 'Trocar'],
  ['Lonas dos freios', 'Verificar desgaste e regular folga'],
  ['Eixos came e ajustadores dos freios dianteiros e traseiros', 'Lubrificar'],
  ['Reservatórios de ar dos freios', 'Drenar'],
  ['Sistema pneumático', 'Verificar vazamentos e passagem anormal de óleo pelo compressor'],
  ['Óleo do motor', 'Trocar'],
  ['Filtro de óleo', 'Trocar'],
  ['Filtro de combustível', 'Trocar'],
  ['Cardan e diferencial', 'Verificar cruzetas e flanges'],
  ['Alavanca de freio e câmbio', 'Verificar fixação e folga'],
  ['Sistema de arrefecimento: mangueiras e tubulação', 'Verificar quanto a vazamentos e estado'],
  ['Correia do motor', 'Lubrificar'],
  ['Tensor da correia do motor', 'Verificar estado e fixações'],
  ['Tubulação entre o filtro de ar e o motor', 'Verificar estado e fixação'],
  ['Caixa de mudanças', 'Verificar nível, aspecto e se há vazamento'],
  ['Embreagem', 'Verificar curso e operação'],
  ['Terminais esféricos da direção', 'Verificar folga'],
  ['Direção hidráulica', 'Verificar nível do fluido e ruído'],
  ['Eixo traseiro: diferencial e cubo de roda', 'Verificar quanto a vazamentos e nível/aspecto do óleo'],
  ['Árvore de transmissão: luvas deslizantes', 'Lubrificação'],
  ['Limpadores de para-brisa', 'Verificar estado da palheta'],
  ['Mangas de eixo', 'Verificar folga e lubrificação'],
  ['Indicador de próxima manutenção', 'Ajustar no painel e aplicar etiqueta'],
];
export const blankInspection = (): InspectionItem[] => INSPECTION.map(([activity, detail], i) => ({ item: i + 1, activity, detail, result: null }));

/** O que falta no checklist de entrada; vazio quando está completo. O banco repete as mesmas regras (0032). */
export function checklistProblems(c: Pick<TicketChecklist, 'serviceType' | 'entryPhotos' | 'inspection' | 'damages' | 'photos'>): string[] {
  const problems: string[] = [];
  if (c.damages.trim() && c.photos.length === 0) problems.push('Avarias descritas: anexe as fotos das avarias.');
  if (c.serviceType === 'preventive') return problems;
  const missing = ENTRY_PHOTOS.filter((p) => !c.entryPhotos[p.key]).map((p) => p.label);
  if (missing.length) problems.push(`Fotos obrigatórias: ${missing.join(', ')}.`);
  const open = c.inspection.filter((i) => !i.result).map((i) => i.item);
  if (!c.inspection.length || open.length) problems.push(`Marque Conforme ou Não conforme nos itens: ${open.join(', ') || 'todos'}.`);
  return problems;
}

export interface TestItem {
  item: string;
  ok: boolean;
}

export interface Quotation {
  id: string;
  item: string;
  supplierId: string;
  supplierName: string;
  quantity: number;
  unitPrice: number;
  leadTimeDays: number;
  conditions: string;
  selected: boolean;
}

/** Situação dos módulos ligados ao atendimento (lida junto, para calcular o status). */
export interface TicketLinks {
  quote: { id: string; number: string; status: 'draft' | 'sent' | 'approved' | 'rejected' | 'cancelled' } | null;
  purchases: { id: string; number: string; status: 'draft' | 'approved' | 'partial' | 'received' | 'cancelled' }[];
  os: {
    id: string;
    number: string;
    status: 'open' | 'in_progress' | 'finished' | 'cancelled';
    total: number;
    additionals: { status: 'pending' | 'approved' | 'rejected'; amount: number; requestedAt: string }[];
  } | null;
  receivable: { id: string; status: 'open' | 'paid' | 'cancelled'; amount: number; dueDate: string } | null;
  invoice: { id: string; number: string; model: 'nfe' | 'nfse'; status: string } | null;
}

export interface Ticket extends TicketChecklist, TicketLinks {
  id: string;
  number: string;
  receivedByName: string;
  receivedAt: string;
  technicianName: string;
  dueDate: string | null;
  testResult: 'approved' | 'failed' | null;
  testChecklist: TestItem[];
  testOdometer: number | null;
  testNotes: string;
  testedByName: string | null;
  testedAt: string | null;
  releasedAt: string | null;
  releasedByName: string | null;
  finalAmount: number | null;
  boletoBank: string | null;
  boletoNumber: string | null;
  boletoDue: string | null;
  /** 'c6' quando emitido pela API do C6; nulo quando registrado à mão. */
  boletoProvider: 'c6' | null;
  boletoLine: string | null;
  boletoPix: string | null;
  boletoStatus: string | null;
  finishedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  quotations: Quotation[];
  history: HistoryEntry[];
}

/** Itens padrão do teste final (o técnico pode acrescentar). */
export const DEFAULT_TEST_ITEMS = [
  'Serviços executados conferidos',
  'Teste funcional / rodagem',
  'Sem vazamentos',
  'Painel sem alertas',
  'Limpeza e organização do veículo',
];
