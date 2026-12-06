import React from 'react';
import { IconClock, IconFleet, IconCash, IconMetrics, IconPlus } from './EcoIcons';

export type ActiveTab = 'dashboard' | 'inventory' | 'cash' | 'stats';

interface Props {
  activeTab: ActiveTab;
  onChangeTab: (tab: ActiveTab) => void;
  activeRentalsCount: number;
  onOpenNewRental?: () => void;
}

const TABS: { id: ActiveTab; label: string; Icon: typeof IconClock }[] = [
  { id: 'dashboard', label: 'Alquileres', Icon: IconClock },
  { id: 'inventory', label: 'Flota', Icon: IconFleet },
  { id: 'cash', label: 'Caja', Icon: IconCash },
  { id: 'stats', label: 'Métricas', Icon: IconMetrics },
];

export const BottomNavigation: React.FC<Props> = ({
  activeTab,
  onChangeTab,
  activeRentalsCount,
  onOpenNewRental,
}) => {
  const renderTab = ({ id, label, Icon }: (typeof TABS)[number]) => {
    const isActive = activeTab === id;
    return (
      <button
        key={id}
        type="button"
        aria-current={isActive ? 'page' : undefined}
        onClick={() => onChangeTab(id)}
        className={`relative flex flex-col items-center justify-center min-h-[52px] py-1.5 rounded-2xl transition-colors ${
          isActive ? 'bg-eco-dark text-white font-extrabold shadow-sm' : 'text-eco-creamDark hover:text-eco-dark'
        }`}
      >
        <span className="relative">
          <Icon className="w-5 h-5 mb-0.5" />
          {id === 'dashboard' && activeRentalsCount > 0 && (
            <span className="absolute -top-1.5 -right-3 min-w-[18px] px-1 rounded-full text-xs leading-[18px] font-black bg-eco-accent text-eco-dark border border-black/10 tabular-nums">
              {activeRentalsCount}
            </span>
          )}
        </span>
        <span className="text-xs tracking-tight">{label}</span>
      </button>
    );
  };

  return (
    <nav
      aria-label="Secciones"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-lg border-t border-black/[0.08] pb-safe shadow-[0_-4px_20px_rgb(0,0,0,0.05)]"
    >
      <div className={`max-w-lg mx-auto grid ${onOpenNewRental ? 'grid-cols-5' : 'grid-cols-4'} h-[68px] px-2 items-center gap-1`}>
        {TABS.slice(0, 2).map(renderTab)}
        {onOpenNewRental && (
          // La acción principal, al alcance del pulgar
          <button
            type="button"
            onClick={onOpenNewRental}
            className="flex flex-col items-center justify-center min-h-[56px] -mt-3 rounded-2xl bg-eco-accent text-eco-dark font-black shadow-md border border-black/10 active:scale-95 transition-transform"
          >
            <IconPlus className="w-6 h-6" />
            <span className="text-xs">Alquilar</span>
          </button>
        )}
        {TABS.slice(2).map(renderTab)}
      </div>
    </nav>
  );
};
