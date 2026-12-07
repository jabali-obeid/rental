// Carga de las partes de la app que se bajan aparte (menús y ventanas).
// Si falla la descarga (poca señal o la app se actualizó mientras estaba abierta), reintenta,
// y si la causa es una actualización recarga la página una sola vez.

const KEY_RECARGA = 'rentflow_recarga_por_actualizacion';

/** Error típico de "no se pudo bajar una parte de la app". */
export function esErrorDeCarga(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch|ChunkLoadError|Unable to preload CSS/i.test(
    msg,
  );
}

/** Recarga la página para traer la versión nueva, salvo que ya se haya hecho hace poco (evita bucles). */
export function recargarPorActualizacion(): boolean {
  if (!navigator.onLine) return false;
  const ultima = Number(sessionStorage.getItem(KEY_RECARGA) || 0);
  if (Date.now() - ultima < 60_000) return false;
  sessionStorage.setItem(KEY_RECARGA, String(Date.now()));
  window.location.reload();
  return true;
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Envuelve un import() para que reintente y comparta la misma descarga entre usos. */
export function cargador<T>(importar: () => Promise<T>): () => Promise<T> {
  let enCurso: Promise<T> | null = null;
  return () => {
    if (!enCurso) {
      enCurso = (async () => {
        let ultimoError: unknown;
        for (const pausa of [0, 800, 2000]) {
          if (pausa) await espera(pausa);
          try {
            return await importar();
          } catch (err) {
            ultimoError = err;
          }
        }
        throw ultimoError;
      })().catch((err) => {
        enCurso = null; // permite volver a intentar más tarde
        throw err;
      });
    }
    return enCurso;
  };
}

/** Baja en segundo plano todas las partes, para que después abran sin depender de la señal. */
export function precargar(cargadores: Array<() => Promise<unknown>>) {
  const correr = () => {
    cargadores.reduce<Promise<unknown>>((cadena, c) => cadena.then(() => c().catch(() => undefined)), Promise.resolve());
  };
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(correr, { timeout: 4000 });
  else setTimeout(correr, 2000);
}

/** Vite avisa cuando no puede bajar una parte que ya pidió de antemano. */
export function escucharErroresDeCarga() {
  window.addEventListener('vite:preloadError', (event) => {
    if (recargarPorActualizacion()) event.preventDefault();
  });
}
