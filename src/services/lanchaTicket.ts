import { imprimirTicket58 } from './printerService';

export interface LanchaTicket {
  /** Id del cobro en la caja */
  id: string;
  nombre: string;
  adultos: number;
  ninos: number;
  total: number;
  sena: number;
  paymentMethod: string;
  createdAt: string;
}

/** Último ticket de lancha, por si se trabó el papel */
const STORAGE_KEY_LAST = 'rentflow_last_lancha_ticket_v1';
/** Se recuerda en cada aparato si imprime solo (hay aparatos sin impresora) */
const STORAGE_KEY_AUTOPRINT = 'rentflow_print_lancha_v1';

export function loadLastLanchaTicket(): LanchaTicket | null {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY_LAST) || 'null');
  } catch {
    return null;
  }
}

export function saveLastLanchaTicket(ticket: LanchaTicket): void {
  localStorage.setItem(STORAGE_KEY_LAST, JSON.stringify(ticket));
}

export function isLanchaAutoPrint(): boolean {
  return localStorage.getItem(STORAGE_KEY_AUTOPRINT) !== '0';
}

export function setLanchaAutoPrint(on: boolean): void {
  localStorage.setItem(STORAGE_KEY_AUTOPRINT, on ? '1' : '0');
}

/** Ticket de la seña del paseo en lancha: el cliente se lo da al de la lancha, que le cobra lo que resta */
export function printLanchaTicket(ticket: LanchaTicket): void {
  imprimirTicket58(lanchaTicketHtml(ticket));
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const plata = (n: number) => `$${n.toLocaleString('es-AR')}`;

export function lanchaTicketHtml(t: LanchaTicket): string {
  const resta = Math.max(0, t.total - t.sena);
  const fecha = new Date(t.createdAt);
  const dia = fecha.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const hora = fecha.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });
  const numero = t.id.replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase();
  const fila = (label: string, value: string) => `<div class="fila"><span>${label}</span><b>${value}</b></div>`;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Paseo en lancha ${numero}</title>
  <style>
    @page { margin: 0; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 13px; line-height: 1.3; color: #000; background: #fff; width: 48mm; margin: 0 auto; padding: 2mm 0 6mm; box-sizing: border-box; overflow-wrap: anywhere; }
    .c { text-align: center; }
    .marca { font-size: 17px; font-weight: 900; }
    .que { font-size: 16px; font-weight: 900; border-top: 2px solid #000; border-bottom: 2px solid #000; padding: 4px 0; margin: 6px 0; }
    .fila { display: flex; justify-content: space-between; gap: 6px; margin: 3px 0; }
    .fila span { flex-shrink: 0; }
    .fila b { text-align: right; }
    .linea { border-top: 1px dashed #000; margin: 6px 0; }
    .resta { border: 3px solid #000; padding: 6px 2px; margin: 8px 0; text-align: center; }
    .resta .t { font-size: 14px; font-weight: 900; }
    .resta .m { font-size: 30px; font-weight: 900; line-height: 1.15; }
    .chico { font-size: 11px; }
  </style>
</head>
<body>
  <div class="c marca">ECO AVENTURA</div>
  <div class="c chico">${dia} ${hora} · N° ${numero}</div>
  <div class="c que">PASEO EN LANCHA</div>
  ${fila('Nombre', escapeHtml(t.nombre))}
  ${fila('Adultos', String(t.adultos))}
  ${t.ninos > 0 ? fila('Chiquitos', String(t.ninos)) : ''}
  ${fila('Horario', '____________')}
  <div class="linea"></div>
  ${fila('Total', plata(t.total))}
  ${fila('Seña pagada', plata(t.sena))}
  ${fila('Pagó con', escapeHtml(t.paymentMethod))}
  <div class="resta">
    ${
      resta > 0
        ? `<div class="t">RESTA PAGAR</div><div class="m">${plata(resta)}</div><div class="chico">Se paga al de la lancha</div>`
        : '<div class="m">PAGADO</div><div class="chico">No resta nada por pagar</div>'
    }
  </div>
  <div class="c"><b>Entregá este ticket al de la lancha.</b></div>
</body>
</html>`;
}
