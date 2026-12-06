import React, { useState, useEffect, useRef } from 'react';
import { MoreHorizontal } from 'lucide-react';
import {
  IconSoundOn,
  IconSoundOff,
  IconPlus,
  IconGear,
  IconCompass,
  IconClock,
  IconFleet,
  IconCash,
  IconMetrics,
  IconSend,
  IconPrice,
} from './EcoIcons';
import { soundService } from '../services/sound';
import { dataService } from '../services/dataService';
import { ActiveTab } from './BottomNavigation';

interface Props {
  activeCount: number;
  onOpenNewRental: () => void;
  onOpenSettings: () => void;
  onOpenActivities: () => void;
  onOpenPrices: () => void;
  activeTab?: ActiveTab;
  onChangeTab?: (tab: ActiveTab) => void;
}

export const Header: React.FC<Props> = ({
  activeCount,
  onOpenNewRental,
  onOpenSettings,
  onOpenActivities,
  onOpenPrices,
  activeTab = 'dashboard',
  onChangeTab,
}) => {
  const [soundEnabled, setSoundEnabled] = useState(soundService.isEnabled());
  const isCloud = dataService.isCloudConnected();

  const handleToggleSound = () => {
    const next = soundService.toggleSound();
    setSoundEnabled(next);
  };

  // Menú "Más" del celular y la tablet: agrupa lo que no se usa a cada rato
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);
  const runAndClose = (fn: () => void) => () => {
    setMenuOpen(false);
    fn();
  };
  const menuItem =
    'w-full min-h-[48px] flex items-center gap-3 px-4 text-sm font-semibold text-eco-dark hover:bg-eco-surface text-left';

  return (
    <header className="sticky top-0 z-30 bg-eco-cream/90 backdrop-blur-md border-b border-black/[0.05] pt-safe px-3 sm:px-6 py-2 sm:py-3.5 w-full max-w-full">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 w-full min-w-0">
        {/* Brand Pill & Status */}
        <div className="flex items-center gap-1.5 min-w-0 shrink">
          <div className="flex items-center gap-2 bg-white/95 border border-black/[0.06] rounded-full pl-1.5 sm:pl-2 pr-2.5 sm:pr-3.5 py-1 sm:py-1.5 shadow-[0_2px_10px_rgb(0,0,0,0.03)] min-w-0">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-eco-dark flex items-center justify-center text-eco-accent shrink-0">
              <IconCompass className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1 sm:gap-1.5">
                <h1 className="text-xs sm:text-sm font-bold tracking-tight text-eco-dark leading-none truncate">
                  Eco Aventura
                </h1>
                <button
                  onClick={onOpenSettings}
                  title={isCloud ? "Enlace en la nube activo (Multi-dispositivo en tiempo real)" : "Modo Local (Haz clic para configurar Supabase y sincronizar otros dispositivos)"}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold border transition-all shrink-0 ${
                    isCloud
                      ? 'bg-[#DCFCE7] text-[#166534] border-[#86EFAC]'
                      : 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${isCloud ? 'bg-eco-leaf' : 'bg-[#D97706]'}`}></span>
                  <span>{isCloud ? 'Nube' : 'Local'}</span>
                </button>
              </div>
              <div className="flex items-center gap-1 sm:gap-1.5 mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-eco-leaf shrink-0"></span>
                <span className="text-xs font-medium text-eco-creamDark truncate">
                  {activeCount} {activeCount === 1 ? 'activo' : 'activos'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Notebook / Desktop / Landscape Tablet Navigation Pill Tabs */}
        {onChangeTab && (
          <nav className="hidden lg:flex items-center gap-1 bg-white/95 p-1.5 rounded-full border border-black/[0.06] shadow-[0_2px_12px_rgb(0,0,0,0.03)]">
            <button
              onClick={() => onChangeTab('dashboard')}
              aria-current={activeTab === 'dashboard' ? 'page' : undefined}
              className={`flex items-center gap-1.5 xl:gap-2 px-3 xl:px-4 py-2 rounded-full text-xs font-semibold transition-all ${
                activeTab === 'dashboard'
                  ? 'bg-eco-dark text-white shadow-sm'
                  : 'text-eco-creamDark hover:text-eco-dark hover:bg-eco-surface'
              }`}
            >
              <IconClock className="w-3.5 h-3.5" />
              <span>Alquileres</span>
              {activeCount > 0 && (
                <span className={`px-1.5 rounded-full text-xs font-black tabular-nums ${
                  activeTab === 'dashboard' ? 'bg-eco-accent text-eco-dark' : 'bg-eco-dark text-white'
                }`}>
                  {activeCount}
                </span>
              )}
            </button>

            <button
              onClick={() => onChangeTab('inventory')}
              aria-current={activeTab === 'inventory' ? 'page' : undefined}
              className={`flex items-center gap-1.5 xl:gap-2 px-3 xl:px-4 py-2 rounded-full text-xs font-semibold transition-all ${
                activeTab === 'inventory'
                  ? 'bg-eco-dark text-white shadow-sm'
                  : 'text-eco-creamDark hover:text-eco-dark hover:bg-eco-surface'
              }`}
            >
              <IconFleet className="w-3.5 h-3.5" />
              <span>Flota</span>
            </button>

            <button
              onClick={() => onChangeTab('cash')}
              aria-current={activeTab === 'cash' ? 'page' : undefined}
              className={`flex items-center gap-1.5 xl:gap-2 px-3 xl:px-4 py-2 rounded-full text-xs font-semibold transition-all ${
                activeTab === 'cash'
                  ? 'bg-eco-dark text-white shadow-sm'
                  : 'text-eco-creamDark hover:text-eco-dark hover:bg-eco-surface'
              }`}
            >
              <IconCash className="w-3.5 h-3.5" />
              <span>Caja</span>
            </button>

            <button
              onClick={() => onChangeTab('stats')}
              aria-current={activeTab === 'stats' ? 'page' : undefined}
              className={`flex items-center gap-1.5 xl:gap-2 px-3 xl:px-4 py-2 rounded-full text-xs font-semibold transition-all ${
                activeTab === 'stats'
                  ? 'bg-eco-dark text-white shadow-sm'
                  : 'text-eco-creamDark hover:text-eco-dark hover:bg-eco-surface'
              }`}
            >
              <IconMetrics className="w-3.5 h-3.5" />
              <span>Métricas</span>
            </button>
          </nav>
        )}

        {/* Acciones */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {/* Escritorio: todo a la vista */}
          <div className="hidden lg:flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenActivities}
              title="Mandar por WhatsApp la info de rafting o del paseo en lancha"
              className="flex items-center gap-1.5 px-3.5 min-h-[44px] rounded-full bg-eco-accent hover:bg-eco-accentHover border border-black/[0.08] text-eco-dark font-extrabold text-xs shadow-sm active:scale-95 transition-all"
            >
              <IconSend className="w-3.5 h-3.5" />
              <span>Actividades</span>
            </button>
            <button
              type="button"
              onClick={onOpenPrices}
              className="px-3.5 min-h-[44px] rounded-full border border-black/[0.08] bg-white text-eco-dark hover:bg-eco-surface flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
            >
              <IconPrice className="w-4 h-4" />
              <span className="text-xs font-extrabold">Precios</span>
            </button>
            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={soundEnabled}
              aria-label="Alertas sonoras"
              title={soundEnabled ? 'Alertas sonoras activas' : 'Alertas silenciadas'}
              className={`w-11 h-11 rounded-full border flex items-center justify-center transition-all shadow-sm ${
                soundEnabled
                  ? 'bg-white border-black/[0.08] text-eco-dark hover:bg-eco-surface'
                  : 'bg-white/60 border-black/[0.05] text-eco-creamDark'
              }`}
            >
              {soundEnabled ? <IconSoundOn className="w-4 h-4" /> : <IconSoundOff className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Configuración y base de datos"
              className="w-11 h-11 rounded-full border border-black/[0.08] bg-white text-eco-dark hover:bg-eco-surface flex items-center justify-center transition-all shadow-sm"
            >
              <IconGear className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onOpenNewRental}
              className="flex items-center gap-1.5 px-4 min-h-[44px] rounded-full bg-eco-dark text-white font-bold text-sm shadow-md active:scale-95 transition-all hover:bg-eco-forestLight"
            >
              <IconPlus className="w-4 h-4 text-eco-accent" />
              <span>Alquilar</span>
            </button>
          </div>

          {/* Celular y tablet: un solo menú (Alquilar vive abajo, en la barra) */}
          <div ref={menuRef} className="relative lg:hidden">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="min-h-[44px] px-3.5 rounded-full border border-black/[0.08] bg-white text-eco-dark hover:bg-eco-surface flex items-center gap-1.5 shadow-sm text-sm font-bold"
            >
              <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
              <span>Más</span>
            </button>
            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-[calc(100%+8px)] w-64 rounded-2xl bg-white border border-black/[0.08] shadow-[0_12px_32px_rgb(0,0,0,0.14)] py-1.5 overflow-hidden"
              >
                <button type="button" role="menuitem" onClick={runAndClose(onOpenActivities)} className={menuItem}>
                  <IconSend className="w-4 h-4" /> Actividades (rafting y lancha)
                </button>
                <button type="button" role="menuitem" onClick={runAndClose(onOpenPrices)} className={menuItem}>
                  <IconPrice className="w-4 h-4" /> Precios
                </button>
                <button type="button" role="menuitemcheckbox" aria-checked={soundEnabled} onClick={handleToggleSound} className={menuItem}>
                  {soundEnabled ? <IconSoundOn className="w-4 h-4" /> : <IconSoundOff className="w-4 h-4" />}
                  {soundEnabled ? 'Alertas sonoras: activadas' : 'Alertas sonoras: silenciadas'}
                </button>
                <button type="button" role="menuitem" onClick={runAndClose(onOpenSettings)} className={menuItem}>
                  <IconGear className="w-4 h-4" /> Configuración
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
