import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/contexts/CompanyContext';
import { useToast } from '@/contexts/ToastContext';
import { ActionModal } from '@/modules/quotes/components/QuoteModals';
import { localToday } from '@/modules/inventory/services/inventoryService';
import { fleetService } from '@/modules/fleet/services/fleetService';
import { RecordModal, VehicleModal, blankRecord } from '@/modules/fleet/components/FleetParts';
import { KIND_LABEL, type FleetRecord, type RecordDraft, type Vehicle } from '@/modules/fleet/types';
import { formatCurrencyBRL } from '@/utils/formatters';

/** Dados da frota + modais de veículo e lançamento (novo, editar, concluir, excluir). */
export function useFleet() {
  const { activeCompany, hasPermission } = useCompany();
  const companyId = activeCompany?.id ?? '';
  const { profile, user } = useAuth();
  const userName = profile?.full_name || user?.email || 'Usuário';
  const toast = useToast();
  const qc = useQueryClient();

  const { data: vehicles = [], isLoading: loadingVehicles } = useQuery({
    queryKey: ['fleet-vehicles', companyId],
    queryFn: () => fleetService.listVehicles(companyId),
    enabled: Boolean(companyId),
  });
  const { data: records = [], isLoading: loadingRecords } = useQuery({
    queryKey: ['fleet-records', companyId],
    queryFn: () => fleetService.listRecords(companyId),
    enabled: Boolean(companyId),
  });

  const [recordDraft, setRecordDraft] = useState<RecordDraft | null>(null);
  const [editingId, setEditingId] = useState<string | undefined>();
  const [lockVehicle, setLockVehicle] = useState(false);
  const [vehicleModal, setVehicleModal] = useState<Vehicle | null | 'new'>(null);
  const [deleting, setDeleting] = useState<FleetRecord | null>(null);

  const refresh = (msg: string) => {
    void qc.invalidateQueries({ queryKey: ['fleet-vehicles', companyId] });
    void qc.invalidateQueries({ queryKey: ['fleet-records', companyId] });
    toast.success(msg);
  };
  const onError = (err: unknown) => toast.error(err instanceof Error ? err.message : 'Erro ao salvar.');

  const saveRecord = useMutation({
    mutationFn: (d: RecordDraft) => fleetService.saveRecord(companyId, d, userName, editingId),
    onSuccess: () => {
      setRecordDraft(null);
      refresh('Lançamento salvo.');
    },
    onError,
  });
  const removeRecord = useMutation({
    mutationFn: (id: string) => fleetService.deleteRecord(companyId, id),
    onSuccess: () => {
      setDeleting(null);
      refresh('Lançamento excluído.');
    },
    onError,
  });
  const saveVehicle = useMutation({
    mutationFn: (d: Parameters<typeof fleetService.saveVehicle>[1]) =>
      fleetService.saveVehicle(companyId, d, vehicleModal && vehicleModal !== 'new' ? vehicleModal.id : undefined),
    onSuccess: () => {
      setVehicleModal(null);
      refresh('Veículo salvo.');
    },
    onError,
  });

  const open = (draft: RecordDraft, id?: string, lock = false) => {
    setEditingId(id);
    setLockVehicle(lock);
    setRecordDraft(draft);
  };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const draftOf = ({ id, createdAt, createdBy, ...rest }: FleetRecord): RecordDraft => rest;

  return {
    companyId,
    vehicles,
    records,
    isLoading: loadingVehicles || loadingRecords,
    can: {
      create: hasPermission('fleet', 'create'),
      update: hasPermission('fleet', 'update'),
      delete: hasPermission('fleet', 'delete'),
      export: hasPermission('fleet', 'export'),
    },
    newRecord: (vehicleId?: string) => open(blankRecord(vehicleId), undefined, Boolean(vehicleId)),
    editRecord: (r: FleetRecord) => open(draftOf(r), r.id, true),
    /** Concluir manutenção agendada (vira realizada hoje) ou registrar pagamento da multa. */
    completeRecord: (r: FleetRecord) => open({ ...draftOf(r), status: 'done', date: r.kind === 'maintenance' ? localToday() : r.date }, r.id, true),
    deleteRecord: setDeleting,
    newVehicle: () => setVehicleModal('new'),
    editVehicle: (v: Vehicle) => setVehicleModal(v),
    modals: (
      <>
        <RecordModal draft={recordDraft} editingId={editingId} vehicles={vehicles} lockVehicle={lockVehicle} pending={saveRecord.isPending} onClose={() => setRecordDraft(null)} onSave={(d) => saveRecord.mutate(d)} />
        <VehicleModal
          open={vehicleModal !== null}
          editing={vehicleModal === 'new' ? null : vehicleModal}
          pending={saveVehicle.isPending}
          onClose={() => setVehicleModal(null)}
          onSave={(d) => saveVehicle.mutate(d)}
        />
        <ActionModal
          open={deleting !== null}
          title="Excluir lançamento"
          description={deleting ? `${KIND_LABEL[deleting.kind]} · ${deleting.description || ''} · ${formatCurrencyBRL(deleting.amount)} — não dá para desfazer.` : ''}
          confirmLabel="Excluir"
          danger
          pending={removeRecord.isPending}
          onClose={() => setDeleting(null)}
          onConfirm={() => removeRecord.mutate(deleting!.id)}
        />
      </>
    ),
  };
}
