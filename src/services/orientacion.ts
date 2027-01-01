/** `lock` todavía no figura en los tipos de TypeScript */
type OrientacionConBloqueo = ScreenOrientation & { lock?: (orientacion: 'any') => Promise<void> };

/**
 * En las tablets pide girar libremente. Las instalaciones viejas quedaron fijas en vertical (Android
 * guarda esa orden al instalar) y esto la reemplaza cada vez que se abre la app. En los celulares no
 * se toca, para respetar el giro automático apagado. Si el aparato no lo permite, queda como estaba.
 */
export function permitirGirarEnTablet(): void {
  const esTablet = Math.min(window.screen.width, window.screen.height) >= 600;
  const instalada = window.matchMedia('(display-mode: standalone)').matches;
  const orientacion = window.screen.orientation as OrientacionConBloqueo | undefined;
  if (!esTablet || !instalada || !orientacion?.lock) return;

  const pedir = () => {
    try {
      orientacion.lock?.('any').catch(() => {});
    } catch {
      // el navegador no lo permite
    }
  };
  pedir();
  // Al volver de otra app, Android puede aplicar de nuevo la orden guardada
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pedir();
  });
}
