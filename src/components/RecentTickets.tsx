import React from 'react';
import { XCircle } from 'lucide-react';
import type { RecentTicket } from '../services/dataService';
import { uiFeedback } from '../services/uiFeedback';
import { Bubble } from './Bubble';
import { PAYMENT_OPTIONS } from './PaymentChoice';

interface Props {
  itemLabel: string;
  tickets: RecentTicket[];
  placement: 'arriba' | 'abajo';
  align?: 'izquierda' | 'derecha';
  onChoose: (ticket: RecentTicket) => void;
  onClose: () => void;
}

const STATUS_LABELS: Record<NonNullable<RecentTicket['estado']>, string> = {
  espera: 'En espera',
  curso: 'En curso',
  terminado: 'Terminado',
};

/** Pide confirmación para anular, diciendo cuánta plata hay que devolver */
export async function confirmCancelTicket(name: string, ticket: RecentTicket): Promise<boolean> {
  const method = PAYMENT_OPTIONS.find((o) => o.value === ticket.paymentMethod)?.label ?? ticket.paymentMethod;
  return uiFeedback.confirm({
    title: `Anular ${name}`,
    message:
      ticket.amount > 0
        ? `Se sacan $${ticket.amount.toLocaleString('es-AR')} (${method.toLowerCase()}) de la caja y se borra del Excel. Acordate de devolverle la plata.`
        : 'No tiene un cobro en la caja de hoy. Se borra del Excel.',
    confirmLabel: 'Sí, anular',
    destructive: true,
  });
}

/** Burbuja del botón −1: los últimos tickets, para anular justo el que se arrepintió */
export const RecentTickets: React.FC<Props> = ({ itemLabel, tickets, placement, align = 'izquierda', onChoose, onClose }) => (
  <Bubble
    label={`¿Cuál anulás? ${itemLabel}`}
    placement={placement}
    align={align}
    className="w-64"
    onClose={onClose}
  >
    <p className="px-3 pt-1.5 pb-1 text-xs font-bold text-eco-creamDark">¿Cuál anulás?</p>
    {tickets.map((ticket) => {
      const time = new Date(ticket.createdAt).toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const method = PAYMENT_OPTIONS.find((o) => o.value === ticket.paymentMethod)?.label ?? ticket.paymentMethod;
      return (
        <button
          key={ticket.id}
          type="button"
          onClick={() => onChoose(ticket)}
          className="w-full min-h-[48px] px-3 py-1.5 rounded-[14px] flex items-center justify-between gap-3 text-left text-eco-dark hover:bg-eco-surface active:bg-[#FEE2E2] transition-colors"
        >
          <span className="min-w-0">
            <span className="block text-sm font-black leading-tight">
              {ticket.numero}
              {ticket.estado && (
                <span className="ml-1.5 text-xs font-bold text-eco-creamDark">{STATUS_LABELS[ticket.estado]}</span>
              )}
            </span>
            <span className="block text-xs text-eco-creamDark">
              {time} · {method} · ${ticket.amount.toLocaleString('es-AR')}
            </span>
          </span>
          <XCircle className="w-4 h-4 shrink-0 text-[#991B1B]" aria-hidden="true" />
        </button>
      );
    })}
  </Bubble>
);
