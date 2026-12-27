import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Clock, Play, Ungroup, Users } from 'lucide-react';
import type { Category, Rental, Unit } from '../types';
import { isDailyRental, isRentalWaitingStart, useRentalTimer, type TrafficLight } from '../hooks/useRentalTimer';
import { dataService } from '../services/dataService';
import { soundService } from '../services/sound';
import { uiFeedback } from '../services/uiFeedback';
import { CategoryIcon } from './CategoryIcon';
import { RentalCard } from './RentalCard';

interface Props {
  rentals: Rental[];
  categories: Category[];
  units: Unit[];
  onFinishRental: (rental: Rental) => void;
  onReserveRental?: (rental: Rental) => void;
  onFinishGroup: (rentals: Rental[]) => void;
}

/** "Marcelo" o "Marcelo, Ana": los nombres del grupo sin repetir */
export function groupName(rentals: Rental[]): string {
  return [...new Set(rentals.map((r) => r.customerName.trim()))].join(', ');
}

const TIME_STYLES: Record<TrafficLight, string> = {
  WAITING: 'bg-eco-accentSoft text-eco-dark border-[#FF3DBB]',
  GREEN: 'bg-eco-dark text-white border-eco-dark',
  YELLOW: 'bg-[#FDE68A] text-eco-dark border-[#F59E0B]',
  RED: 'bg-[#991B1B] text-white border-[#991B1B]',
};

const TIME_LABELS: Record<TrafficLight, string> = {
  WAITING: 'Por iniciar',
  GREEN: 'En tiempo',
  YELLOW: 'Por vencer',
  RED: 'En mora',
};

/** Renglón de una unidad del grupo. El reloj (y su alarma) sigue corriendo acá. */
const GroupRow: React.FC<{ rental: Rental; category?: Category; unit?: Unit; onOpen: () => void }> = ({
  rental,
  category,
  unit,
  onOpen,
}) => {
  const { trafficLight, isDaily, formattedTime } = useRentalTimer(rental, category);
  const code = unit?.codeNumber ?? (rental.categoryId === 'c-palestra' ? 'PAL' : 'U-00');
  return (
    <button
      type="button"
      aria-expanded={false}
      onClick={onOpen}
      className="w-full min-h-[56px] px-3 py-2 rounded-2xl bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.05] flex items-center gap-2.5 text-left transition-colors"
    >
      <span className="px-2.5 py-1 rounded-full bg-eco-dark text-white font-mono font-black text-xs shrink-0">{code}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-xs font-bold text-eco-dark">
          <CategoryIcon name={category?.icon ?? 'Bike'} className="w-3.5 h-3.5 shrink-0" />
          <span className="leading-tight">{category?.name ?? 'Unidad'}</span>
        </span>
        <span className="block text-xs text-eco-creamDark truncate">
          {isDaily ? 'Por el día' : TIME_LABELS[trafficLight]}
        </span>
      </span>
      <span
        className={`px-2.5 py-1 rounded-xl border font-mono font-black text-sm tabular-nums shrink-0 ${TIME_STYLES[trafficLight]}`}
      >
        {isDaily ? 'DÍA' : formattedTime}
      </span>
      <ChevronDown className="w-4 h-4 text-eco-creamDark shrink-0" aria-hidden="true" />
    </button>
  );
};

/** Varias cosas que alquiló el mismo grupo, en una sola tarjeta */
export const RentalGroupCard: React.FC<Props> = ({
  rentals,
  categories,
  units,
  onFinishRental,
  onReserveRental,
  onFinishGroup,
}) => {
  const [openId, setOpenId] = useState<string | null>(null);
  const categoryOf = (r: Rental) => categories.find((c) => c.id === r.categoryId);
  const waiting = rentals.filter((r) => !isDailyRental(r, categoryOf(r)) && isRentalWaitingStart(r));
  const out = rentals.filter((r) => !waiting.includes(r));
  const name = groupName(rentals);
  const guarantees = [...new Set(rentals.map((r) => r.docLocker).filter(Boolean))].join(' · ');

  const handleLaunchAll = () => {
    waiting.forEach((r) => dataService.launchRentalTimer(r.id));
    soundService.playSuccess();
  };

  const handleUngroup = () => {
    dataService.ungroupRentals(rentals.map((r) => r.id));
    uiFeedback.toast(`Grupo de ${name} separado. Los alquileres siguen igual.`, 'info');
  };

  return (
    <div className="rounded-[24px] sm:rounded-[28px] border-2 border-eco-dark bg-white p-3.5 sm:p-5 shadow-[0_8px_30px_rgb(0,0,0,0.05)] flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-eco-accent text-eco-dark text-xs font-black">
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            Grupo de {rentals.length}
          </span>
          <h3 className="mt-1.5 text-base font-black text-eco-dark truncate">{name}</h3>
          <p className="text-xs text-eco-creamDark truncate">
            Garantía: <strong className="text-eco-dark">{guarantees || 'Sin especificar'}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={handleUngroup}
          className="min-h-[44px] px-3 rounded-full text-xs font-bold text-eco-creamDark hover:text-eco-dark hover:bg-eco-surface flex items-center gap-1.5 shrink-0"
        >
          <Ungroup className="w-4 h-4" aria-hidden="true" />
          Separar
        </button>
      </div>

      <div className="space-y-2">
        {rentals.map((r) => {
          const category = categoryOf(r);
          const unit = units.find((u) => u.id === r.unitId);
          if (openId !== r.id) {
            return <GroupRow key={r.id} rental={r} category={category} unit={unit} onOpen={() => setOpenId(r.id)} />;
          }
          return (
            <div key={r.id} className="space-y-1">
              <RentalCard
                rental={r}
                category={category}
                unit={unit}
                onFinishClick={onFinishRental}
                onReserveClick={onReserveRental}
              />
              <button
                type="button"
                onClick={() => setOpenId(null)}
                className="w-full min-h-[40px] rounded-full text-xs font-bold text-eco-creamDark hover:text-eco-dark flex items-center justify-center gap-1"
              >
                <ChevronUp className="w-4 h-4" aria-hidden="true" />
                Achicar
              </button>
            </div>
          );
        })}
      </div>

      <div className="pt-2.5 border-t border-black/[0.06] flex flex-col gap-2">
        {waiting.length > 0 && (
          <button
            type="button"
            onClick={handleLaunchAll}
            className="min-h-[48px] px-4 rounded-full bg-eco-dark hover:bg-eco-forestLight text-white font-black text-sm active:scale-[0.98] transition-all flex items-center justify-center gap-2"
          >
            <Play className="w-4 h-4 fill-current text-eco-accent" aria-hidden="true" />
            {waiting.length === 1 ? 'Iniciar el que falta' : `Iniciar los ${waiting.length} juntos`}
          </button>
        )}
        {out.length > 0 && (
          <button
            type="button"
            onClick={() => onFinishGroup(out)}
            className={`min-h-[48px] px-4 rounded-full font-black text-sm active:scale-[0.98] transition-all flex items-center justify-center gap-2 ${
              waiting.length > 0
                ? 'bg-eco-surface hover:bg-[#EAE4D3] text-eco-dark border border-black/[0.08]'
                : 'bg-eco-dark hover:bg-eco-forestLight text-white'
            }`}
          >
            <Clock className={`w-4 h-4 ${waiting.length > 0 ? '' : 'text-eco-accent'}`} aria-hidden="true" />
            {out.length === rentals.length
              ? 'Finalizar todo el grupo'
              : out.length === 1
              ? 'Finalizar el que salió'
              : `Finalizar los ${out.length} que salieron`}
          </button>
        )}
      </div>
    </div>
  );
};
