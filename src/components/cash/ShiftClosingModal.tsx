import React, { useId } from 'react';
import { CashShiftSummary } from '../../types';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { Receipt, Copy, Check, Share2, Lock, ArrowRight, AlertTriangle, X } from 'lucide-react';

interface ShiftClosingModalProps {
  isOpen: boolean;
  onClose: () => void;
  closeStep: 'summary' | 'confirm';
  onChangeStep: (step: 'summary' | 'confirm') => void;
  summary: CashShiftSummary;
  countedCash: string;
  onChangeCountedCash: (value: string) => void;
  activeRentals: number;
  overdueRentals: number;
  operatorName: string;
  onChangeOperatorName: (name: string) => void;
  closingNotes: string;
  onChangeClosingNotes: (notes: string) => void;
  isProcessing: boolean;
  onConfirmClose: () => void;
  copied: boolean;
  onCopyReport: (text: string) => void;
  onShareWhatsApp: (text: string) => void;
  reportText: string;
}

const money = (n: number) => `$${n.toLocaleString('es-AR')}`;

export function cashDifferenceLabel(diff: number): string {
  if (diff === 0) return 'Sin diferencia';
  return diff > 0 ? `Sobran ${money(diff)}` : `Faltan ${money(-diff)}`;
}

export const ShiftClosingModal: React.FC<ShiftClosingModalProps> = ({
  isOpen,
  onClose,
  closeStep,
  onChangeStep,
  summary,
  countedCash,
  onChangeCountedCash,
  activeRentals,
  overdueRentals,
  operatorName,
  onChangeOperatorName,
  closingNotes,
  onChangeClosingNotes,
  isProcessing,
  onConfirmClose,
  copied,
  onCopyReport,
  onShareWhatsApp,
  reportText,
}) => {
  const titleId = useId();
  const countId = useId();
  const operatorId = useId();
  const notesId = useId();
  const dialogRef = useDialogA11y(isOpen, onClose);

  if (!isOpen) return null;

  const hasCount = countedCash.trim() !== '';
  const counted = Number(countedCash) || 0;
  const expectedCash = summary.totalEfectivo;
  const diff = counted - expectedCash;
  const canConfirm = operatorName.trim().length > 0 && hasCount && !isProcessing;

  return (
    // El fondo no cierra el diálogo: un toque de más no puede borrar el conteo
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/40 backdrop-blur-sm animate-in fade-in duration-200"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-white border border-black/[0.08] shadow-2xl p-5 space-y-4 text-eco-dark focus:outline-none"
      >
        <div className="flex items-center justify-between pb-3 border-b border-black/[0.06]">
          <div className="flex items-center gap-2">
            <Receipt className="w-5 h-5 text-eco-dark" aria-hidden="true" />
            <h3 id={titleId} className="text-base font-extrabold text-eco-dark">
              {closeStep === 'summary' ? 'Arqueo: contá el efectivo' : 'Cerrar la caja'}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="p-2.5 rounded-full text-eco-creamMuted hover:text-eco-dark hover:bg-eco-surface"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {activeRentals > 0 && (
          <div role="alert" className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FEE2E2] border border-[#FCA5A5] text-sm text-[#991B1B]">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
            <p>
              <strong>
                {activeRentals === 1 ? 'Hay 1 alquiler en pista' : `Hay ${activeRentals} alquileres en pista`}
                {overdueRentals > 0 ? ` (${overdueRentals} en mora)` : ''}.
              </strong>{' '}
              Sus moras se van a cobrar en el turno siguiente.
            </p>
          </div>
        )}

        {closeStep === 'summary' ? (
          <>
            <div className="rounded-2xl bg-eco-surface p-4 border border-black/[0.06] space-y-2 text-sm">
              <div className="flex justify-between text-eco-creamDark">
                <span>Alquileres del turno</span>
                <span className="font-bold text-eco-dark tabular-nums">{summary.countAlquileres}</span>
              </div>
              <div className="flex justify-between text-eco-creamDark">
                <span>Transferencias / MP</span>
                <span className="font-bold text-eco-dark tabular-nums">{money(summary.totalTransferencia)}</span>
              </div>
              <div className="flex justify-between text-eco-creamDark">
                <span>Tarjetas / POS</span>
                <span className="font-bold text-eco-dark tabular-nums">{money(summary.totalTarjeta)}</span>
              </div>
              <div className="flex justify-between text-eco-creamDark">
                <span>Gastos</span>
                <span className={`font-bold tabular-nums ${summary.totalEgresos > 0 ? 'text-[#991B1B]' : 'text-eco-dark'}`}>
                  {summary.totalEgresos > 0 ? `−${money(summary.totalEgresos)}` : '$0'}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-black/[0.08] font-black text-eco-dark">
                <span>Efectivo que debería haber</span>
                <span className="tabular-nums">{money(expectedCash)}</span>
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor={countId} className="block text-sm font-bold text-eco-dark">
                Efectivo contado en la caja
              </label>
              <div className="flex items-center gap-2">
                <span className="text-lg font-black text-eco-dark">$</span>
                <input
                  id={countId}
                  type="number"
                  inputMode="numeric"
                  min="0"
                  step="100"
                  value={countedCash}
                  onChange={(e) => onChangeCountedCash(e.target.value)}
                  placeholder="Contá los billetes"
                  className="w-full bg-white border-2 border-black/[0.12] rounded-xl px-3 py-3 text-xl font-black tabular-nums text-eco-dark placeholder:text-eco-creamMuted placeholder:font-medium placeholder:text-base focus:outline-none focus:border-eco-dark"
                />
              </div>
              {hasCount && (
                <p
                  aria-live="polite"
                  className={`text-sm font-black ${
                    diff === 0 ? 'text-[#166534]' : diff > 0 ? 'text-[#92400E]' : 'text-[#991B1B]'
                  }`}
                >
                  {cashDifferenceLabel(diff)}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onCopyReport(reportText)}
                className="min-h-[44px] py-2.5 px-3 rounded-full bg-eco-surface hover:bg-[#EAE4D3] text-eco-dark text-xs font-bold flex items-center justify-center gap-1.5 border border-black/[0.06]"
              >
                {copied ? <Check className="w-4 h-4 text-eco-leaf" /> : <Copy className="w-4 h-4" />}
                <span>{copied ? 'Copiado' : 'Copiar informe'}</span>
              </button>
              <button
                type="button"
                onClick={() => onShareWhatsApp(reportText)}
                className="min-h-[44px] py-2.5 px-3 rounded-full bg-[#DCFCE7] hover:bg-[#BBF7D0] text-[#166534] border border-[#86EFAC] text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <Share2 className="w-4 h-4" />
                <span>WhatsApp</span>
              </button>
            </div>

            <button
              type="button"
              disabled={!hasCount}
              onClick={() => onChangeStep('confirm')}
              className="w-full min-h-[52px] py-3.5 rounded-full bg-eco-dark hover:bg-eco-forestLight text-white font-black text-sm flex items-center justify-center gap-2 shadow-md active:scale-[0.98] transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <span>{hasCount ? 'Seguir al cierre' : 'Primero contá el efectivo'}</span>
              {hasCount && <ArrowRight className="w-4 h-4 text-eco-accent" aria-hidden="true" />}
            </button>
          </>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl bg-eco-surface p-4 border border-black/[0.06] space-y-2 text-sm">
              <div className="flex justify-between text-eco-creamDark">
                <span>Debería haber</span>
                <span className="font-bold text-eco-dark tabular-nums">{money(expectedCash)}</span>
              </div>
              <div className="flex justify-between text-eco-creamDark">
                <span>Contado</span>
                <span className="font-bold text-eco-dark tabular-nums">{money(counted)}</span>
              </div>
              <div
                className={`flex justify-between pt-2 border-t border-black/[0.08] font-black ${
                  diff === 0 ? 'text-[#166534]' : diff > 0 ? 'text-[#92400E]' : 'text-[#991B1B]'
                }`}
              >
                <span>Diferencia</span>
                <span>{cashDifferenceLabel(diff)}</span>
              </div>
            </div>

            <p className="text-sm text-eco-creamDark">
              El informe y sus movimientos pasan al <strong className="text-eco-dark">Historial de cierres</strong> y la
              caja vuelve a $0 para el próximo turno.
            </p>

            <div className="space-y-3">
              <div>
                <label htmlFor={operatorId} className="block text-sm font-bold text-eco-dark mb-1">
                  ¿Quién cierra?
                </label>
                <input
                  id={operatorId}
                  type="text"
                  required
                  autoComplete="name"
                  value={operatorName}
                  onChange={(e) => onChangeOperatorName(e.target.value)}
                  placeholder="Tu nombre"
                  className="w-full bg-white border border-black/[0.12] rounded-xl px-3 py-3 text-sm text-eco-dark placeholder:text-eco-creamMuted focus:outline-none focus:border-eco-dark"
                />
              </div>
              <div>
                <label htmlFor={notesId} className="block text-sm font-bold text-eco-dark mb-1">
                  Notas del turno <span className="font-normal text-eco-creamDark">(opcional)</span>
                </label>
                <textarea
                  id={notesId}
                  rows={2}
                  value={closingNotes}
                  onChange={(e) => onChangeClosingNotes(e.target.value)}
                  placeholder={diff !== 0 && hasCount ? 'Explicá la diferencia' : ''}
                  className="w-full bg-white border border-black/[0.12] rounded-xl px-3 py-2.5 text-sm text-eco-dark placeholder:text-eco-creamMuted focus:outline-none focus:border-eco-dark"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => onChangeStep('summary')}
                className="min-h-[48px] py-3 rounded-full bg-eco-surface hover:bg-[#EAE4D3] text-eco-dark text-sm font-bold border border-black/[0.06]"
              >
                Volver
              </button>
              <button
                type="button"
                disabled={!canConfirm}
                onClick={onConfirmClose}
                className="min-h-[48px] py-3 rounded-full bg-eco-dark hover:bg-eco-forestLight text-white text-sm font-black flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Lock className="w-4 h-4 text-eco-accent" aria-hidden="true" />
                <span>{isProcessing ? 'Guardando…' : 'Cerrar caja'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
