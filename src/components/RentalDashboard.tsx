import React, { useState, useMemo } from 'react';
import { Rental, Category, Unit } from '../types';
import { RentalCard } from './RentalCard';
import { RentalGroupCard } from './RentalGroupCard';
import { FinishGroupModal } from './FinishGroupModal';
import { isRentalWaitingStart, isDailyRental } from '../hooks/useRentalTimer';
import { useSharedNow } from '../hooks/useSharedNow';
import { IconSearch, IconPlus, IconMinus } from './EcoIcons';
import { RecentTickets, confirmCancelTicket } from './RecentTickets';
import { DailyBubbles } from './DailyBubbles';
import { dataService, getRentalGroupId, type RecentTicket } from '../services/dataService';
import { pausedAt } from '../services/rentalPause';
import { uiFeedback } from '../services/uiFeedback';
import { AlertTriangle, Pause, Play, Timer, CheckCircle2, type LucideIcon } from 'lucide-react';

type FilterId = 'all' | 'waiting' | 'paused' | 'green' | 'yellow' | 'red';

// En el orden en que hay que mirar: lo urgente primero
const FILTERS: { id: FilterId; label: string; Icon?: LucideIcon; active: string; idle: string }[] = [
  {
    id: 'all',
    label: 'todos',
    active: 'bg-eco-dark text-white border-eco-dark',
    idle: 'bg-eco-surface text-eco-creamDark border-black/[0.06] hover:text-eco-dark',
  },
  {
    id: 'red',
    label: 'en mora',
    Icon: AlertTriangle,
    active: 'bg-[#991B1B] text-white border-[#991B1B]',
    idle: 'bg-eco-surface text-eco-creamDark border-black/[0.06] hover:text-[#991B1B]',
  },
  {
    id: 'waiting',
    label: 'por iniciar',
    Icon: Play,
    active: 'bg-eco-accent text-eco-dark border-black/15',
    idle: 'bg-eco-surface text-eco-creamDark border-black/[0.06] hover:text-eco-dark',
  },
  {
    id: 'paused',
    label: 'en pausa',
    Icon: Pause,
    active: 'bg-eco-creamDark text-white border-eco-creamDark',
    idle: 'bg-eco-surface text-eco-creamDark border-black/[0.06] hover:text-eco-dark',
  },
  {
    id: 'yellow',
    label: 'por vencer',
    Icon: Timer,
    active: 'bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]',
    idle: 'bg-eco-surface text-eco-creamDark border-black/[0.06] hover:text-[#92400E]',
  },
  {
    id: 'green',
    label: 'en tiempo',
    Icon: CheckCircle2,
    active: 'bg-[#DCFCE7] text-[#166534] border-[#86EFAC]',
    idle: 'bg-eco-surface text-eco-creamDark border-black/[0.06] hover:text-[#166534]',
  },
];

type RentalState = Exclude<FilterId, 'all'>;

/** Lo que ocupa un lugar en la lista: un alquiler suelto o un grupo entero */
interface Entry {
  key: string;
  rentals: Rental[];
  state: RentalState;
  /** Vencimiento más próximo, para ordenar */
  end: number;
}

interface Props {
  rentals: Rental[];
  categories: Category[];
  units: Unit[];
  onOpenNewRental: () => void;
  onFinishRental: (rental: Rental) => void;
  onReserveRental?: (rental: Rental) => void;
}

export const RentalDashboard: React.FC<Props> = ({
  rentals,
  categories,
  units,
  onOpenNewRental,
  onFinishRental,
  onReserveRental,
}) => {
  const [search, setSearch] = useState<string>('');
  const [filterState, setFilterState] = useState<FilterId>('all');
  const [isChoosingCancel, setIsChoosingCancel] = useState(false);
  const recentVehicles = dataService.getRecentVehicleRentals();

  const handleCancelVehicle = async (ticket: RecentTicket) => {
    setIsChoosingCancel(false);
    if (!(await confirmCancelTicket(ticket.numero, ticket))) return;
    dataService.cancelRental(ticket.id);
    uiFeedback.toast(`${ticket.numero} anulado.`, 'info');
  };

  const now = useSharedNow(rentals.length > 0);

  const [finishingIds, setFinishingIds] = useState<string[] | null>(null);
  const finishingRentals = rentals.filter((r) => finishingIds?.includes(r.id));

  // Los alquileres por día van como burbujas, no como tarjetas
  const dailyRentals = useMemo(
    () => rentals.filter((r) => isDailyRental(r, categories.find((c) => c.id === r.categoryId))),
    [rentals, categories]
  );

  // Grupos con al menos dos cosas todavía afuera; si queda una sola, vuelve a su tarjeta o burbuja
  const groups = useMemo(() => {
    const map = new Map<string, Rental[]>();
    rentals.forEach((r) => {
      const id = getRentalGroupId(r);
      if (id) map.set(id, [...(map.get(id) ?? []), r]);
    });
    return new Map([...map].filter(([, members]) => members.length > 1));
  }, [rentals]);
  const isGrouped = (r: Rental) => groups.has(getRentalGroupId(r) ?? '');
  const looseDaily = dailyRentals.filter((r) => !isGrouped(r));

  // Classify rentals for filtering
  const classifiedRentals = useMemo(() => {
    return rentals.filter((r) => !dailyRentals.includes(r)).map((r) => {
      if (isRentalWaitingStart(r)) {
        return { rental: r, state: 'waiting' as const };
      }
      if (pausedAt(r) !== null) {
        return { rental: r, state: 'paused' as const };
      }
      const diffMs = new Date(r.expectedEndTime).getTime() - now;
      let state: 'waiting' | 'green' | 'yellow' | 'red' = 'green';
      if (diffMs <= 0) {
        state = 'red';
      } else if (diffMs <= 5 * 60 * 1000) {
        state = 'yellow';
      } else {
        state = 'green';
      }
      return { rental: r, state };
    });
  }, [rentals, dailyRentals, now]);

  const counts = useMemo(() => {
    return {
      all: classifiedRentals.length,
      waiting: classifiedRentals.filter((i) => i.state === 'waiting').length,
      paused: classifiedRentals.filter((i) => i.state === 'paused').length,
      green: classifiedRentals.filter((i) => i.state === 'green').length,
      yellow: classifiedRentals.filter((i) => i.state === 'yellow').length,
      red: classifiedRentals.filter((i) => i.state === 'red').length,
    };
  }, [classifiedRentals]);

  const fleetStats = useMemo(() => {
    const totalUnits = units.length;
    const availableUnits = units.filter((u) => u.status === 'disponible').length;
    const maintenanceUnits = units.filter((u) => u.status === 'mantenimiento' || u.status === 'baja').length;
    const activeOnTime = counts.green;
    const activeAttention = counts.waiting + counts.yellow;
    const activeOverdue = counts.red;

    if (totalUnits === 0) {
      return {
        availableUnits: 0,
        maintenanceUnits: 0,
        totalUnits: 0,
        pActive: 25,
        pAttention: 25,
        pAvail: 25,
        pOverdue: 25,
      };
    }

    const pActive = Math.round((activeOnTime / totalUnits) * 100);
    const pAttention = Math.round((activeAttention / totalUnits) * 100);
    const pAvail = Math.round((availableUnits / totalUnits) * 100);
    const pOverdue = Math.round((activeOverdue / totalUnits) * 100);

    return {
      availableUnits,
      maintenanceUnits,
      totalUnits,
      pActive,
      pAttention,
      pAvail,
      pOverdue,
    };
  }, [units, counts]);

  const filteredEntries = useMemo(() => {
    const query = search.trim().toLowerCase();
    const stateOf = new Map(classifiedRentals.map(({ rental, state }) => [rental.id, state]));
    const matches = (rental: Rental) => {
      if (filterState !== 'all' && stateOf.get(rental.id) !== filterState) return false;
      if (!query) return true;
      const unit = units.find((u) => u.id === rental.unitId);
      const virtualCode = rental.categoryId === 'c-palestra' ? 'pal palestra' : '';
      return (
        rental.customerName.toLowerCase().includes(query) ||
        Boolean(unit?.codeNumber.toLowerCase().includes(query)) ||
        Boolean(unit?.name.toLowerCase().includes(query)) ||
        virtualCode.includes(query) ||
        rental.docLocker.toLowerCase().includes(query)
      );
    };

    // Lo que necesita una mano primero: en mora, por iniciar, en pausa, por vencer, en tiempo.
    // Dentro de cada estado, el que vence (o venció) antes va arriba.
    const rank = { red: 0, waiting: 1, paused: 2, yellow: 3, green: 4 } as const;
    const endOf = (r: Rental) => new Date(r.expectedEndTime).getTime();

    // Un grupo se ordena por lo más urgente que tenga y aparece entero si alguno coincide
    const entries: Entry[] = [...groups].map(([id, members]) => {
      const states = members.map((r) => stateOf.get(r.id) ?? 'green').sort((a, b) => rank[a] - rank[b]);
      return { key: id, rentals: members, state: states[0], end: Math.min(...members.map(endOf)) };
    });
    classifiedRentals.forEach(({ rental, state }) => {
      if (!groups.has(getRentalGroupId(rental) ?? '')) {
        entries.push({ key: rental.id, rentals: [rental], state, end: endOf(rental) });
      }
    });

    return entries
      .filter((entry) => entry.rentals.some(matches))
      .sort((a, b) => rank[a.state] - rank[b.state] || a.end - b.end);
  }, [classifiedRentals, groups, filterState, search, units]);

  return (
    <div className="space-y-5 pb-36 lg:pb-24">
      {/* Estado de la pista: cada número filtra la lista */}
      <div className="bg-white/95 rounded-[28px] p-3.5 sm:p-4 border border-black/[0.05] shadow-[0_8px_30px_rgb(0,0,0,0.04)] space-y-3">
        <div className="flex items-center justify-between gap-3 px-1">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-eco-dark">
              {counts.all === 0
                ? 'Nadie en pista'
                : `${counts.all} ${counts.all === 1 ? 'alquiler en pista' : 'alquileres en pista'}`}
            </h2>
            <p className="text-xs sm:text-sm font-medium text-eco-creamDark">
              {fleetStats.availableUnits} libres de {fleetStats.totalUnits}
            </p>
          </div>
          {recentVehicles.length > 0 && (
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setIsChoosingCancel((open) => !open)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setIsChoosingCancel(false);
                }}
                aria-expanded={isChoosingCancel}
                aria-label="Anular un alquiler"
                className="min-h-[44px] px-4 rounded-2xl bg-eco-surface hover:bg-[#EAE4D3] border border-black/[0.08] text-eco-dark text-sm font-black active:scale-95 transition-all flex items-center gap-1.5"
              >
                <IconMinus className="w-4 h-4" />
                <span>Anular</span>
              </button>
              {isChoosingCancel && (
                <RecentTickets
                  itemLabel="Alquileres"
                  tickets={recentVehicles}
                  placement="abajo"
                  align="derecha"
                  onChoose={(ticket) => void handleCancelVehicle(ticket)}
                  onClose={() => setIsChoosingCancel(false)}
                />
              )}
            </div>
          )}
        </div>

        {looseDaily.length > 0 && (
          <DailyBubbles rentals={looseDaily} categories={categories} units={units} />
        )}

        <div role="group" aria-label="Filtrar por estado" className="flex flex-wrap items-center gap-1.5">
          {/* «En pausa» aparece solo cuando hay alguno */}
          {FILTERS.filter(({ id }) => id !== 'paused' || counts.paused > 0 || filterState === 'paused').map(({ id, label, Icon, active, idle }) => {
            const n = id === 'all' ? counts.all : counts[id];
            const isActive = filterState === id;
            const urgent = id === 'red' && n > 0;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setFilterState(id)}
                className={`min-h-[40px] px-3.5 py-2 rounded-full text-xs sm:text-sm font-bold shrink-0 transition-colors flex items-center gap-1.5 border ${
                  isActive ? active : urgent ? 'bg-[#FEE2E2] text-[#991B1B] border-[#FCA5A5]' : idle
                }`}
              >
                {Icon && <Icon className="w-4 h-4" aria-hidden="true" />}
                <span className="tabular-nums">{n}</span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <div className="relative">
          <IconSearch className="w-4 h-4 text-eco-creamDark absolute left-4 top-3.5" />
          <input
            type="search"
            aria-label="Buscar alquiler"
            placeholder="Buscar cliente, unidad (K-01) o garantía"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-eco-surface border border-black/[0.08] rounded-full pl-10 pr-20 py-3 text-sm text-eco-dark placeholder:text-eco-creamMuted focus:outline-none focus:border-eco-dark transition-colors"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-1.5 min-h-[36px] px-3 rounded-full text-xs font-semibold text-eco-creamDark hover:text-eco-dark hover:bg-white"
            >
              Limpiar
            </button>
          )}
        </div>
      </div>

      {/* RENTALS GRID */}
      {filteredEntries.length === 0 ? (
        <div className="py-14 text-center rounded-[28px] bg-white/95 border border-black/[0.05] p-6 flex flex-col items-center justify-center shadow-[0_8px_30px_rgb(0,0,0,0.04)]">
          <h3 className="text-base font-bold text-eco-dark mb-1">
            {classifiedRentals.length === 0 ? 'No hay alquileres activos' : 'No hay resultados'}
          </h3>
          <p className="text-sm text-eco-creamDark max-w-xs mb-5">
            {classifiedRentals.length === 0
              ? 'Todas las unidades están en base, listas para salir.'
              : 'Probá con otro filtro o búsqueda.'}
          </p>
          {classifiedRentals.length === 0 && (
            <button
              onClick={onOpenNewRental}
              className="px-6 py-3 rounded-full bg-eco-dark text-white font-bold text-xs tracking-wide shadow-md active:scale-95 transition-all flex items-center gap-2 hover:bg-eco-forestLight"
            >
              <IconPlus className="w-4 h-4 text-eco-accent" />
              <span>NUEVO ALQUILER</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredEntries.map(({ key, rentals: members }) => {
            if (members.length > 1) {
              return (
                <RentalGroupCard
                  key={key}
                  rentals={members}
                  categories={categories}
                  units={units}
                  onFinishRental={onFinishRental}
                  onReserveRental={onReserveRental}
                  onFinishGroup={(list) => setFinishingIds(list.map((r) => r.id))}
                />
              );
            }
            const rental = members[0];
            return (
              <RentalCard
                key={key}
                rental={rental}
                category={categories.find((c) => c.id === rental.categoryId)}
                unit={units.find((u) => u.id === rental.unitId)}
                onFinishClick={onFinishRental}
                onReserveClick={onReserveRental}
              />
            );
          })}
        </div>
      )}

      {finishingRentals.length > 0 && (
        <FinishGroupModal
          rentals={finishingRentals}
          categories={categories}
          units={units}
          onClose={() => setFinishingIds(null)}
        />
      )}
    </div>
  );
};
