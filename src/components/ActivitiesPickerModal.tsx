import React, { useId } from 'react';
import { Waves, Sailboat, Kayak, X, ChevronRight } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';

export type ActivityId = 'rafting' | 'lancha';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onPick: (activity: ActivityId) => void;
}

const ACTIVITIES: { id: ActivityId; label: string; hint: string; Icon: typeof Waves }[] = [
  { id: 'rafting', label: 'Rafting', hint: 'Río Chimehuin · pre y post-compra', Icon: Waves },
  { id: 'lancha', label: 'Paseo en lancha', hint: 'Recorrido, precio y seña', Icon: Sailboat },
];

/** Elegir qué actividad mandar por WhatsApp */
export const ActivitiesPickerModal: React.FC<Props> = ({ isOpen, onClose, onPick }) => {
  const titleId = useId();
  const dialogRef = useDialogA11y(isOpen, onClose);
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/35 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-sm rounded-t-[28px] sm:rounded-[28px] bg-white border border-black/[0.08] shadow-2xl p-5 pb-[calc(20px+env(safe-area-inset-bottom))] sm:pb-5 space-y-4 text-eco-dark focus:outline-none"
      >
        <div className="flex items-center justify-between">
          <h2 id={titleId} className="text-lg font-black tracking-tight">
            Actividades
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="p-2.5 rounded-full text-eco-creamMuted hover:text-eco-dark hover:bg-eco-surface"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-sm text-eco-creamDark -mt-2">¿De qué actividad le mandás la info?</p>

        <div className="space-y-2.5">
          {ACTIVITIES.map(({ id, label, hint, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onPick(id)}
              className="w-full min-h-[68px] px-4 py-3 rounded-2xl bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.06] flex items-center gap-3.5 text-left active:scale-[0.99] transition-all"
            >
              <span className="w-11 h-11 rounded-full bg-eco-dark text-eco-accent flex items-center justify-center shrink-0">
                <Icon className="w-5 h-5" aria-hidden="true" />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-base font-black leading-tight">{label}</span>
                <span className="block text-xs text-eco-creamDark mt-0.5">{hint}</span>
              </span>
              <ChevronRight className="w-5 h-5 text-eco-creamMuted shrink-0" aria-hidden="true" />
            </button>
          ))}

          {/* Visible pero todavía no disponible */}
          <div
            aria-disabled="true"
            className="w-full min-h-[68px] px-4 py-3 rounded-2xl border-2 border-dashed border-black/[0.12] flex items-center gap-3.5 text-left cursor-not-allowed select-none"
          >
            <span className="w-11 h-11 rounded-full bg-black/[0.06] text-eco-creamDark flex items-center justify-center shrink-0">
              <Kayak className="w-5 h-5" aria-hidden="true" />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-base font-black leading-tight text-eco-creamDark">Kayak guiado</span>
              <span className="block text-xs text-eco-creamDark mt-0.5">Sin info todavía</span>
            </span>
            <span className="px-2.5 py-1 rounded-full bg-eco-accent text-eco-dark text-xs font-black shrink-0">Próximamente</span>
          </div>
        </div>
      </div>
    </div>
  );
};
