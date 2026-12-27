import type { Rental } from '../types';

// La pausa viaja en las notas, que ya se sincronizan entre aparatos: [PAUSA:<milisegundos en que se pausó>]
const PAUSE_TAG = /\s*\[PAUSA:(\d+)\]/;

/** Momento en que se pausó el reloj, o null si está corriendo */
export function pausedAt(rental: Rental): number | null {
  const match = rental.notes?.match(PAUSE_TAG);
  return match ? Number(match[1]) : null;
}

/** La hora que cuenta para este alquiler: en pausa, queda clavada en el momento de la pausa */
export function rentalClock(rental: Rental, now: number): number {
  const paused = pausedAt(rental);
  return paused === null ? now : Math.min(now, paused);
}

export function withPause(rental: Rental, now: number): Rental {
  if (pausedAt(rental) !== null) return rental;
  return { ...rental, notes: `${rental.notes ?? ''} [PAUSA:${now}]`.trim() };
}

/** Saca la pausa y corre el vencimiento el tiempo que estuvo parado */
export function withoutPause(rental: Rental, now: number): Rental {
  const paused = pausedAt(rental);
  if (paused === null) return rental;
  const stopped = Math.max(0, now - paused);
  return {
    ...rental,
    expectedEndTime: new Date(new Date(rental.expectedEndTime).getTime() + stopped).toISOString(),
    notes: rental.notes?.replace(PAUSE_TAG, '').trim() || undefined,
  };
}
