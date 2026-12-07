import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { Rental } from './types';
import { dataService } from './services/dataService';
import { Header } from './components/Header';
import { RentalDashboard } from './components/RentalDashboard';
import { PinAuthLock } from './components/PinAuthLock';
import { BottomNavigation, ActiveTab } from './components/BottomNavigation';
import { FeedbackHost } from './components/FeedbackHost';
import { TicketsDrawer } from './components/TicketsDrawer';
import { SESSION_KEY_MAIN_PIN, SESSION_KEY_ADMIN_PIN } from './services/pinService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { cargador, precargar } from './services/cargaModulos';

const cargadores = {
  inventory: cargador(() => import('./components/InventoryModule')),
  cash: cargador(() => import('./components/CashRegisterModule')),
  stats: cargador(() => import('./components/StatsReportsModule')),
  newRental: cargador(() => import('./components/NewRentalModal')),
  finish: cargador(() => import('./components/FinishRentalModal')),
  reserve: cargador(() => import('./components/ReserveActiveVehicleModal')),
  settings: cargador(() => import('./components/SettingsModal')),
  activities: cargador(() => import('./components/ActivitiesPickerModal')),
  lancha: cargador(() => import('./components/LanchaInfoModal')),
  rafting: cargador(() => import('./components/RaftingWhatsappModal')),
  prices: cargador(() => import('./components/PricesPanelModal')),
};

const InventoryModule = lazy(() => cargadores.inventory().then((m) => ({ default: m.InventoryModule })));
const CashRegisterModule = lazy(() => cargadores.cash().then((m) => ({ default: m.CashRegisterModule })));
const StatsReportsModule = lazy(() => cargadores.stats().then((m) => ({ default: m.StatsReportsModule })));
const NewRentalModal = lazy(() => cargadores.newRental().then((m) => ({ default: m.NewRentalModal })));
const FinishRentalModal = lazy(() => cargadores.finish().then((m) => ({ default: m.FinishRentalModal })));
const ReserveActiveVehicleModal = lazy(() =>
  cargadores.reserve().then((m) => ({ default: m.ReserveActiveVehicleModal }))
);
const SettingsModal = lazy(() => cargadores.settings().then((m) => ({ default: m.SettingsModal })));
const ActivitiesPickerModal = lazy(() => cargadores.activities().then((m) => ({ default: m.ActivitiesPickerModal })));
const LanchaInfoModal = lazy(() => cargadores.lancha().then((m) => ({ default: m.LanchaInfoModal })));
const RaftingWhatsappModal = lazy(() => cargadores.rafting().then((m) => ({ default: m.RaftingWhatsappModal })));
const PricesPanelModal = lazy(() => cargadores.prices().then((m) => ({ default: m.PricesPanelModal })));

export function App() {
  const [, setVersion] = useState<number>(0);
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [isLocked, setIsLocked] = useState<boolean>(() => {
    return sessionStorage.getItem(SESSION_KEY_MAIN_PIN) !== 'true';
  });
  const [isAdminUnlocked, setIsAdminUnlocked] = useState<boolean>(() => {
    return sessionStorage.getItem(SESSION_KEY_ADMIN_PIN) === 'true';
  });
  const [pendingAdminTab, setPendingAdminTab] = useState<'cash' | 'stats' | null>(null);

  const handleTabChange = useCallback(
    (tab: ActiveTab) => {
      if ((tab === 'cash' || tab === 'stats') && !isAdminUnlocked) {
        setPendingAdminTab(tab);
        return;
      }
      setActiveTab(tab);
    },
    [isAdminUnlocked]
  );

  const handleLockAdmin = useCallback(() => {
    sessionStorage.removeItem(SESSION_KEY_ADMIN_PIN);
    setIsAdminUnlocked(false);
    if (activeTab === 'cash' || activeTab === 'stats') {
      setActiveTab('dashboard');
    }
  }, [activeTab]);

  // Modals state
  const [isNewRentalOpen, setIsNewRentalOpen] = useState<boolean>(false);
  const [finishRentalTarget, setFinishRentalTarget] = useState<Rental | null>(null);
  const [reserveRentalTarget, setReserveRentalTarget] = useState<Rental | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isRaftingOpen, setIsRaftingOpen] = useState<boolean>(false);
  const [isActivitiesOpen, setIsActivitiesOpen] = useState<boolean>(false);
  const [isLanchaOpen, setIsLanchaOpen] = useState<boolean>(false);
  const [isPricesOpen, setIsPricesOpen] = useState<boolean>(false);
  const [raftingInitialTab, setRaftingInitialTab] = useState<'send' | 'steps' | 'qr' | 'history'>('send');

  const cerrarVentanas = useCallback(() => {
    setIsNewRentalOpen(false);
    setFinishRentalTarget(null);
    setReserveRentalTarget(null);
    setIsSettingsOpen(false);
    setIsRaftingOpen(false);
    setIsActivitiesOpen(false);
    setIsLanchaOpen(false);
    setIsPricesOpen(false);
  }, []);

  // Bajar en segundo plano todos los menús y ventanas: después abren sin depender de la señal
  // ni de que la app se haya actualizado mientras estaba abierta.
  useEffect(() => {
    precargar(Object.values(cargadores));
  }, []);

  // Subscribe to real-time data mutations
  useEffect(() => {
    const unsubscribe = dataService.subscribe(() => {
      setVersion((v) => v + 1);
    });
    return unsubscribe;
  }, []);

  const categories = dataService.getCategories();
  const units = dataService.getUnits();
  const allRentals = dataService.getRentals();
  const activeRentals = dataService.getActiveRentals();
  const cashMovements = dataService.getCashMovements();
  const ticketCounters = dataService.getTicketCounters();
  const ticketPrices = dataService.getTicketPrices();

  const handleOpenNewRental = useCallback(() => {
    setIsNewRentalOpen(true);
  }, []);

  const handleFinishRentalClick = useCallback((rental: Rental) => {
    setFinishRentalTarget(rental);
  }, []);

  const handleReserveRentalClick = useCallback((rental: Rental) => {
    setReserveRentalTarget(rental);
  }, []);

  const finishCategory = finishRentalTarget
    ? categories.find((c) => c.id === finishRentalTarget.categoryId)
    : undefined;

  const finishUnit = finishRentalTarget
    ? units.find((u) => u.id === finishRentalTarget.unitId)
    : undefined;

  return (
    <div className="min-h-full w-full max-w-full overflow-x-hidden bg-gradient-to-br from-[#FCFBF7] via-[#FAF5E4] to-[#F4E6BA] text-eco-dark flex flex-col font-sans">
      {/* Header with responsive desktop nav */}
      <Header
        activeCount={activeRentals.length}
        onOpenNewRental={() => setIsNewRentalOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenPrices={() => setIsPricesOpen(true)}
        onOpenActivities={() => setIsActivitiesOpen(true)}
        activeTab={activeTab}
        onChangeTab={handleTabChange}
      />

      {/* Main Content Area (Expands comfortably on notebooks and widescreen displays) */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-3 sm:p-6 min-w-0 overflow-x-hidden">
        {activeTab === 'dashboard' && (
          <RentalDashboard
            rentals={activeRentals}
            categories={categories}
            units={units}
            onOpenNewRental={handleOpenNewRental}
            onFinishRental={handleFinishRentalClick}
            onReserveRental={handleReserveRentalClick}
          />
        )}

        <ErrorBoundary key={activeTab} variante="seccion" salida={{ texto: 'Volver al inicio', accion: () => setActiveTab('dashboard') }}>
        <Suspense
          fallback={
            <div className="py-12 text-center text-xs font-semibold text-eco-creamMuted">
              Cargando módulo...
            </div>
          }
        >
          {activeTab === 'inventory' && (
            <InventoryModule units={units} categories={categories} />
          )}

          {activeTab === 'cash' && isAdminUnlocked && (
            <CashRegisterModule movements={cashMovements} onLockAdmin={handleLockAdmin} />
          )}

          {activeTab === 'stats' && isAdminUnlocked && (
            <StatsReportsModule
              rentals={allRentals}
              categories={categories}
              units={units}
              onLockAdmin={handleLockAdmin}
            />
          )}
        </Suspense>
        </ErrorBoundary>
      </main>

      {/* Bottom Sticky Navigation */}
      <BottomNavigation
        activeTab={activeTab}
        onChangeTab={handleTabChange}
        activeRentalsCount={activeRentals.length}
        onOpenNewRental={() => setIsNewRentalOpen(true)}
      />

      {/* Lazy-loaded Modals (chunks fetched only when opened) */}
      <ErrorBoundary variante="ventana" salida={{ texto: 'Cerrar', accion: cerrarVentanas }}>
      <Suspense fallback={null}>
        {isNewRentalOpen && (
          <NewRentalModal
            isOpen={isNewRentalOpen}
            onClose={() => setIsNewRentalOpen(false)}
          />
        )}

        {finishRentalTarget && (
          <FinishRentalModal
            isOpen={Boolean(finishRentalTarget)}
            rental={finishRentalTarget}
            category={finishCategory}
            unit={finishUnit}
            onClose={() => setFinishRentalTarget(null)}
          />
        )}

        {reserveRentalTarget && (
          <ReserveActiveVehicleModal
            rental={reserveRentalTarget}
            category={categories.find((c) => c.id === reserveRentalTarget.categoryId)}
            unit={units.find((u) => u.id === reserveRentalTarget.unitId)}
            onClose={() => setReserveRentalTarget(null)}
          />
        )}

        {isSettingsOpen && (
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            onOpenRaftingConfig={() => {
              setRaftingInitialTab('steps');
              setIsRaftingOpen(true);
            }}
          />
        )}

        {isActivitiesOpen && (
          <ActivitiesPickerModal
            isOpen={isActivitiesOpen}
            onClose={() => setIsActivitiesOpen(false)}
            onPick={(activity) => {
              setIsActivitiesOpen(false);
              if (activity === 'rafting') {
                setRaftingInitialTab('send');
                setIsRaftingOpen(true);
              } else {
                setIsLanchaOpen(true);
              }
            }}
          />
        )}

        {isLanchaOpen && (
          <LanchaInfoModal
            isOpen={isLanchaOpen}
            onClose={() => setIsLanchaOpen(false)}
            onBack={() => {
              setIsLanchaOpen(false);
              setIsActivitiesOpen(true);
            }}
          />
        )}

        {isRaftingOpen && (
          <RaftingWhatsappModal
            isOpen={isRaftingOpen}
            onClose={() => setIsRaftingOpen(false)}
            initialTab={raftingInitialTab}
          />
        )}

        {isPricesOpen && (
          <PricesPanelModal
            isOpen={isPricesOpen}
            onClose={() => setIsPricesOpen(false)}
            categories={categories}
            ticketPrices={ticketPrices}
          />
        )}
      </Suspense>
      </ErrorBoundary>

      {/* Right-to-Left Slide-Over Drawer for Bungee & Palestra Tickets (hidden while PIN locked) */}
      {!isLocked && (
        <TicketsDrawer
          counters={ticketCounters}
          prices={ticketPrices}
          onOpenPrices={() => setIsPricesOpen(true)}
        />
      )}

      {/* Screen Blur PIN Security Lock (Main App) */}
      {isLocked && (
        <PinAuthLock mode="app" onUnlock={() => setIsLocked(false)} />
      )}

      {/* Secondary PIN Lock for Cash Register & Metrics */}
      {!isLocked && pendingAdminTab && (
        <PinAuthLock
          mode="admin"
          title={pendingAdminTab === 'cash' ? 'Acceso a Caja Diaria' : 'Acceso a Métricas'}
          subtitle="Ingresá el PIN exclusivo de Caja y Métricas"
          onUnlock={() => {
            setIsAdminUnlocked(true);
            setActiveTab(pendingAdminTab);
            setPendingAdminTab(null);
          }}
          onCancel={() => setPendingAdminTab(null)}
        />
      )}

      {/* Global Toast & Confirm/Prompt Host */}
      <FeedbackHost />
    </div>
  );
}

export default App;
