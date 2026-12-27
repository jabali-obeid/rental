import { useEffect, useRef } from 'react';
import { Rental, Category } from '../types';
import { pausedAt, rentalClock } from '../services/rentalPause';
import { soundService } from '../services/sound';
import { useSharedNow } from './useSharedNow';

export type TrafficLight = 'WAITING' | 'GREEN' | 'YELLOW' | 'RED' | 'PAUSED';

export function isRentalWaitingStart(rental: Rental): boolean {
  return Boolean(rental.notes && rental.notes.includes('[ESPERANDO_INICIO]'));
}

export function isDailyRental(rental: Rental, category?: Category): boolean {
  return Boolean(
    rental.notes?.includes('[ALQUILER_DIA]') ||
      category?.pricingMode === 'daily' ||
      rental.categoryId === 'c-sombrilla' ||
      rental.categoryId === 'c-reposera' ||
      rental.categoryId === 'c-remo' ||
      rental.categoryId === 'c-chaleco'
  );
}

/**
 * Redondea el monto a la nómina de billetes argentinos en circulación (múltiplos de $1.000)
 */
export function roundToArgentineBills(amount: number): number {
  if (amount <= 0) return 0;
  return Math.max(1000, Math.round(amount / 1000) * 1000);
}

/**
 * Mora de Eco Aventura, igual para todos los alquileres con reloj:
 * - Primeros 10 minutos (0 a 9 min de demora): sin cargo.
 * - Después, un bloque por cada 10 minutos cumplidos. Cada bloque vale la parte proporcional
 *   de lo que pagó: 1/3 en un turno de 30 min, 1/6 en uno de 60. Se redondea a billetes de $1.000.
 */
export function calculateRentalPenalty(
  rental: Rental,
  delayMinutes: number,
  category?: Category
): { suggestedPenalty: number; penaltyLabel: string; delayBlocks: number } {
  if (isDailyRental(rental, category)) {
    return {
      suggestedPenalty: 0,
      penaltyLabel: 'Alquiler por día completo',
      delayBlocks: 0,
    };
  }

  const baseServicePrice =
    rental.basePrice ||
    category?.cashRate30m ||
    category?.defaultRate30m ||
    18000;

  // Primeros 10 minutos de flexibilidad sin cargo (0 a 9 min)
  if (delayMinutes < 10) {
    return {
      suggestedPenalty: 0,
      penaltyLabel: 'En margen de flexibilidad (10m sin cargo)',
      delayBlocks: 0,
    };
  }

  const blocks = Math.floor(delayMinutes / 10);
  // Los turnos de menos de 30 min (palestra) cobran por bloque lo mismo que uno de 30: 1/3
  const penalty = (baseServicePrice * blocks * 10) / Math.max(30, rental.durationMinutes);

  return {
    suggestedPenalty: roundToArgentineBills(penalty),
    penaltyLabel: `${blocks} ${blocks === 1 ? 'bloque' : 'bloques'} de 10 min`,
    delayBlocks: blocks,
  };
}

export interface TimerStatus {
  trafficLight: TrafficLight;
  isWaitingStart: boolean;
  isPaused: boolean;
  isDaily: boolean;
  isExpired: boolean;
  formattedTime: string;
  minutesRemaining: number;
  secondsRemaining: number;
  delayMinutes: number;
  delaySeconds: number;
  delayBlocks10m: number;
  ratePer10m: number;
  progressPercent: number;
  suggestedPenalty: number;
  penaltyLabel: string;
}

export function useRentalTimer(rental: Rental, category?: Category): TimerStatus {
  const alerted5mRef = useRef<boolean>(false);
  const alertedExpiredRef = useRef<boolean>(false);
  const waitingStart = isRentalWaitingStart(rental);
  const daily = isDailyRental(rental, category);

  const paused = !waitingStart && !daily && pausedAt(rental) !== null;

  const now = rentalClock(rental, useSharedNow(rental.status === 'activo' && !waitingStart && !daily));
  const startTime = new Date(rental.startTime).getTime();
  const expectedEnd = new Date(rental.expectedEndTime).getTime();
  const totalDurationMs = Math.max(1, expectedEnd - startTime);
  const diffMs = expectedEnd - now;

  const isExpired = !waitingStart && !daily && diffMs <= 0;
  let trafficLight: TrafficLight = 'GREEN';

  if (daily) {
    trafficLight = 'GREEN';
  } else if (waitingStart) {
    trafficLight = 'WAITING';
  } else if (paused) {
    trafficLight = 'PAUSED';
  } else if (isExpired) {
    trafficLight = 'RED';
  } else if (diffMs <= 5 * 60 * 1000) {
    trafficLight = 'YELLOW';
  } else {
    trafficLight = 'GREEN';
  }

  // Audio Alerts on state transitions
  useEffect(() => {
    if (rental.status !== 'activo' || waitingStart || daily || paused) return;

    // Trigger yellow warning once when entering last 5 mins
    if (diffMs <= 5 * 60 * 1000 && diffMs > 0 && !alerted5mRef.current) {
      alerted5mRef.current = true;
      soundService.playWarningBeep();
    }

    // Trigger red alarm once when reaching 0
    if (diffMs <= 0 && !alertedExpiredRef.current) {
      alertedExpiredRef.current = true;
      soundService.playTimeAlert();
    }
  }, [diffMs, rental.status, waitingStart, daily, paused]);

  if (daily) {
    return {
      trafficLight: 'GREEN',
      isWaitingStart: false,
      isPaused: false,
      isDaily: true,
      isExpired: false,
      formattedTime: 'POR DÍA',
      minutesRemaining: rental.durationMinutes,
      secondsRemaining: 0,
      delayMinutes: 0,
      delaySeconds: 0,
      delayBlocks10m: 0,
      ratePer10m: 0,
      progressPercent: 100,
      suggestedPenalty: 0,
      penaltyLabel: '',
    };
  }

  if (waitingStart) {
    const mStr = String(rental.durationMinutes).padStart(2, '0');
    const ratePer10m = category?.penaltyRate10Min || (category?.defaultRate30m ? Math.round(category.defaultRate30m / 3) : 6000);
    return {
      trafficLight: 'WAITING',
      isWaitingStart: true,
      isPaused: false,
      isDaily: false,
      isExpired: false,
      formattedTime: `${mStr}:00`,
      minutesRemaining: rental.durationMinutes,
      secondsRemaining: 0,
      delayMinutes: 0,
      delaySeconds: 0,
      delayBlocks10m: 0,
      ratePer10m,
      progressPercent: 0,
      suggestedPenalty: 0,
      penaltyLabel: '',
    };
  }

  let minutesRemaining = 0;
  let secondsRemaining = 0;
  let delayMinutes = 0;
  let delaySeconds = 0;
  let formattedTime = '00:00';

  if (!isExpired) {
    minutesRemaining = Math.floor(diffMs / 60000);
    secondsRemaining = Math.floor((diffMs % 60000) / 1000);
    const mStr = String(minutesRemaining).padStart(2, '0');
    const sStr = String(secondsRemaining).padStart(2, '0');
    formattedTime = `${mStr}:${sStr}`;
  } else {
    const overdueMs = Math.abs(diffMs);
    delayMinutes = Math.floor(overdueMs / 60000);
    delaySeconds = Math.floor((overdueMs % 60000) / 1000);
    const mStr = String(delayMinutes).padStart(2, '0');
    const sStr = String(delaySeconds).padStart(2, '0');
    formattedTime = `+${mStr}:${sStr}`;
  }

  // Progress percentage
  const elapsedMs = now - startTime;
  const progressPercent = Math.min(100, Math.max(0, (elapsedMs / totalDurationMs) * 100));

  const { suggestedPenalty, penaltyLabel, delayBlocks } = isExpired
    ? calculateRentalPenalty(rental, delayMinutes, category)
    : { suggestedPenalty: 0, penaltyLabel: '', delayBlocks: 0 };
  const ratePer10m = roundToArgentineBills((rental.basePrice || category?.defaultRate30m || 18000) * 0.3);

  return {
    trafficLight,
    isWaitingStart: false,
    isPaused: paused,
    isDaily: false,
    isExpired,
    formattedTime,
    minutesRemaining,
    secondsRemaining,
    delayMinutes,
    delaySeconds,
    delayBlocks10m: delayBlocks,
    ratePer10m,
    progressPercent,
    suggestedPenalty,
    penaltyLabel,
  };
}
