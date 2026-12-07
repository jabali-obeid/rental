import React, { useEffect, useId, useState } from 'react';
import QRCode from 'qrcode';
import { FileText, X, Printer, Share2, KeyRound, Loader2, AlertTriangle } from 'lucide-react';
import type { CashMovement } from '../types';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { soundService } from '../services/sound';
import {
  invoiceService,
  descripcionCobro,
  numeroFactura,
  fechaLegible,
  FacturaError,
  type Factura,
  type TipoFactura,
  type CondicionReceptorA,
  type EstadoArca,
} from '../services/invoiceService';

interface Props {
  movement: CashMovement | null;
  onClose: () => void;
}

const peso = (n: number) => n.toLocaleString('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
const COD_TIPO: Record<TipoFactura, string> = { A: '001', B: '006' };
const CONDICION: Record<number, string> = { 1: 'IVA Responsable Inscripto', 4: 'IVA Exento', 5: 'Consumidor Final', 6: 'Responsable Monotributo' };
const DOC: Record<number, string> = { 80: 'CUIT', 96: 'DNI' };

function receptorTexto(f: Factura): string {
  if (f.docTipo === 99) return f.receptorNombre || 'Sin identificar';
  return `${f.receptorNombre ? `${f.receptorNombre} · ` : ''}${DOC[f.docTipo] || 'Doc.'} ${f.docNro}`;
}

const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Factura en formato ticket de 80 mm, para imprimir o guardar como PDF. */
function facturaHtml(f: Factura, qrDataUrl: string): string {
  const n = f.negocio;
  const prueba = f.ambiente !== 'produccion';
  const filas =
    f.tipo === 'A'
      ? `<tr><td>Neto gravado</td><td class="r">${peso(f.neto)}</td></tr>
         <tr><td>IVA ${f.alicuota}%</td><td class="r">${peso(f.iva)}</td></tr>`
      : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Factura ${f.tipo} ${numeroFactura(f)}</title>
<style>
  @page { size: 80mm auto; margin: 4mm; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #000; width: 72mm; margin: 0 auto; }
  h1 { font-size: 13px; margin: 0; } .c { text-align: center; } .r { text-align: right; }
  .box { border: 1px solid #000; padding: 4px; margin: 6px 0; }
  .tipo { font-size: 22px; font-weight: 900; border: 2px solid #000; width: 34px; margin: 4px auto 0; }
  table { width: 100%; border-collapse: collapse; } td { padding: 2px 0; vertical-align: top; }
  .tot td { font-size: 14px; font-weight: 900; border-top: 1px solid #000; padding-top: 4px; }
  .prueba { border: 2px dashed #000; padding: 4px; font-weight: 900; text-align: center; margin-bottom: 6px; }
  img { width: 38mm; height: 38mm; display: block; margin: 6px auto 0; }
  small { font-size: 9px; }
</style></head><body>
${prueba ? '<div class="prueba">COMPROBANTE DE PRUEBA — SIN VALIDEZ FISCAL</div>' : ''}
<div class="c"><h1>${escHtml(n.razonSocial || '')}</h1>${n.nombreFantasia ? `<div>${escHtml(n.nombreFantasia)}</div>` : ''}
<div>${escHtml(n.domicilio || '')}</div><div>${escHtml(n.condicionIva || '')}</div>
<div>CUIT ${escHtml(n.cuit || '')} · IIBB ${escHtml(n.ingresosBrutos || '')}</div>
<div>Inicio de actividades ${escHtml(n.inicioActividades || '')}</div>
<div class="tipo">${f.tipo}</div><small>Cód. ${COD_TIPO[f.tipo]}</small>
<div><b>FACTURA ${f.tipo}</b> N° ${numeroFactura(f)}</div><div>Fecha ${fechaLegible(f.fecha)}</div></div>
<div class="box">${escHtml(receptorTexto(f))}<br>${escHtml(CONDICION[f.condicionReceptor] || '')}</div>
<table><tr><td>${escHtml(f.descripcion)}</td><td class="r">${peso(f.total)}</td></tr>
${filas}<tr class="tot"><td>TOTAL</td><td class="r">${peso(f.total)}</td></tr></table>
${f.tipo === 'B' ? `<p><small>Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)<br>IVA contenido: ${peso(f.iva)}</small></p>` : ''}
<div class="box">CAE ${f.cae}<br>Vto. CAE ${fechaLegible(f.caeVto)}</div>
<img src="${qrDataUrl}" alt="QR ARCA"><div class="c"><small>Comprobante autorizado por ARCA</small></div>
</body></html>`;
}

function imprimir(html: string) {
  const iframe = document.createElement('iframe');
  Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => iframe.remove(), 2000);
  }, 300);
}

export const FacturaModal: React.FC<Props> = ({ movement, onClose }) => {
  const isOpen = !!movement;
  const titleId = useId();
  const claveId = useId();
  const docId = useId();
  const nombreId = useId();
  const dialogRef = useDialogA11y(isOpen, onClose);

  const [paso, setPaso] = useState<'cargando' | 'clave' | 'form' | 'factura'>('cargando');
  const [estado, setEstado] = useState<EstadoArca | null>(null);
  const [clave, setClave] = useState('');
  const [tipo, setTipo] = useState<TipoFactura>('B');
  const [docNro, setDocNro] = useState('');
  const [nombre, setNombre] = useState('');
  const [condicion, setCondicion] = useState<CondicionReceptorA>('responsable_inscripto');
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [factura, setFactura] = useState<Factura | null>(null);
  const [qr, setQr] = useState('');

  useEffect(() => {
    if (!movement) return;
    setError(null);
    setTipo('B');
    setDocNro('');
    setNombre('');
    setCondicion('responsable_inscripto');
    const ya = invoiceService.getFactura(movement.id);
    if (ya) {
      setFactura(ya);
      setPaso('factura');
      return;
    }
    setFactura(null);
    if (!invoiceService.getClave()) {
      setPaso('clave');
      return;
    }
    setPaso('cargando');
    invoiceService
      .estado()
      .then((e) => {
        setEstado(e);
        setPaso('form');
        if (!e.ok && e.error) setError(e.error);
      })
      .catch((err: unknown) => {
        if (err instanceof FacturaError && err.status === 401) {
          invoiceService.olvidarClave();
          setPaso('clave');
          setError('La clave de facturación cambió. Cargala de nuevo.');
        } else {
          setPaso('form');
          setError(err instanceof Error ? err.message : 'No se pudo conectar con la facturación.');
        }
      });
  }, [movement]);

  useEffect(() => {
    if (!factura) return;
    QRCode.toDataURL(factura.qr, { margin: 1, width: 320 }).then(setQr, () => setQr(''));
  }, [factura]);

  if (!movement) return null;

  const handleClave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clave.trim()) return;
    setEnviando(true);
    setError(null);
    try {
      const e2 = await invoiceService.probarClave(clave);
      setEstado(e2);
      setClave('');
      setPaso('form');
      if (!e2.ok && e2.error) setError(e2.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo verificar la clave.');
    } finally {
      setEnviando(false);
    }
  };

  const handleEmitir = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const limpio = docNro.replace(/\D/g, '');
    if (tipo === 'A' && limpio.length !== 11) {
      setError('Para Factura A escribí el CUIT del cliente (11 números).');
      return;
    }
    if (tipo === 'B' && limpio && !(limpio.length === 11 || (limpio.length >= 7 && limpio.length <= 8))) {
      setError('El DNI tiene 7 u 8 números y el CUIT 11. Si no lo tenés, dejalo vacío.');
      return;
    }
    setEnviando(true);
    try {
      const f = await invoiceService.emitir(movement, {
        tipo,
        docNro: limpio,
        condicionReceptor: tipo === 'A' ? condicion : undefined,
        receptorNombre: nombre,
      });
      soundService.playSuccess();
      setFactura(f);
      setPaso('factura');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo emitir la factura.');
    } finally {
      setEnviando(false);
    }
  };

  const handleCompartir = async () => {
    if (!factura) return;
    const texto =
      `${factura.negocio.nombreFantasia || factura.negocio.razonSocial}\n` +
      `Factura ${factura.tipo} N° ${numeroFactura(factura)} · ${fechaLegible(factura.fecha)}\n` +
      `${factura.descripcion}\nTotal: ${peso(factura.total)}\nCAE ${factura.cae}\n` +
      `Verificá en ARCA: ${factura.qr}`;
    try {
      if (navigator.share) await navigator.share({ title: `Factura ${factura.tipo} ${numeroFactura(factura)}`, text: texto });
      else {
        await navigator.clipboard.writeText(texto);
        setError(null);
      }
    } catch {
      /* compartir cancelado */
    }
  };

  const prueba = (factura?.ambiente || estado?.ambiente) !== 'produccion';
  const ambienteTexto =
    (factura?.ambiente || estado?.ambiente) === 'simulado'
      ? 'Simulación: no se conecta con ARCA'
      : 'Ambiente de prueba de ARCA: la factura no tiene validez fiscal';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/35 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-white border border-black/[0.08] shadow-2xl p-5 pb-[calc(20px+env(safe-area-inset-bottom))] sm:pb-5 space-y-4 text-eco-dark focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg font-black tracking-tight flex items-center gap-2">
            <FileText className="w-5 h-5" aria-hidden="true" />
            {paso === 'factura' && factura ? `Factura ${factura.tipo} ${numeroFactura(factura)}` : 'Facturar cobro'}
          </h2>
          <button type="button" aria-label="Cerrar" onClick={onClose} className="p-2.5 rounded-full text-eco-creamMuted hover:text-eco-dark hover:bg-eco-surface">
            <X className="w-5 h-5" />
          </button>
        </div>

        {paso !== 'clave' && prueba && (paso !== 'cargando' || factura) && (
          <p className="px-3 py-2 rounded-xl bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] text-xs font-bold">{ambienteTexto}</p>
        )}

        {paso !== 'factura' && (
          <div className="p-3.5 rounded-2xl bg-eco-surface border border-black/[0.06] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-bold leading-tight break-words">{descripcionCobro(movement)}</p>
              <p className="text-xs text-eco-creamDark mt-0.5 capitalize">{movement.paymentMethod}</p>
            </div>
            <p className="text-lg font-black font-mono shrink-0">{peso(movement.amount)}</p>
          </div>
        )}

        {paso === 'cargando' && (
          <p className="flex items-center gap-2 text-sm text-eco-creamDark py-4 justify-center">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Conectando con la facturación…
          </p>
        )}

        {paso === 'clave' && (
          <form onSubmit={handleClave} className="space-y-3">
            <p className="text-sm text-eco-creamDark">
              Este celular todavía no tiene la clave de facturación. Es la que cargaste en Vercel como <b>ARCA_CLAVE_APP</b>; se pide una sola vez.
            </p>
            <label htmlFor={claveId} className="block text-xs font-bold text-eco-dark">
              Clave de facturación
            </label>
            <input
              id={claveId}
              type="password"
              autoComplete="off"
              value={clave}
              onChange={(e) => setClave(e.target.value)}
              className="w-full min-h-[48px] px-4 rounded-2xl bg-eco-surface border border-black/[0.08] text-base focus:border-eco-dark focus:outline-none"
            />
            <button
              type="submit"
              disabled={enviando || !clave.trim()}
              className="w-full min-h-[50px] rounded-2xl bg-eco-dark text-white font-black text-sm flex items-center justify-center gap-2 disabled:opacity-40"
            >
              {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4 text-eco-accent" />}
              Guardar clave
            </button>
          </form>
        )}

        {paso === 'form' && (
          <form onSubmit={handleEmitir} className="space-y-3.5">
            {estado && estado.faltan.length > 0 && (
              <div className="px-3 py-2.5 rounded-xl bg-[#FEE2E2] border border-[#FCA5A5] text-[#991B1B] text-xs">
                <p className="font-bold">Falta configurar antes de facturar:</p>
                <ul className="list-disc pl-4 mt-1 space-y-0.5">
                  {estado.faltan.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </div>
            )}

            <div role="radiogroup" aria-label="Tipo de factura" className="grid grid-cols-2 gap-2">
              {(['B', 'A'] as TipoFactura[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={tipo === t}
                  onClick={() => setTipo(t)}
                  className={`min-h-[56px] px-3 rounded-2xl border text-left ${
                    tipo === t ? 'bg-eco-dark border-eco-dark text-white' : 'bg-white border-black/[0.1] text-eco-dark hover:bg-eco-surface'
                  }`}
                >
                  <span className="block text-sm font-black">Factura {t}</span>
                  <span className={`block text-xs ${tipo === t ? 'text-white/75' : 'text-eco-creamDark'}`}>
                    {t === 'B' ? 'Consumidor final' : 'Empresa o inscripto, con CUIT'}
                  </span>
                </button>
              ))}
            </div>

            <div className="space-y-1.5">
              <label htmlFor={docId} className="block text-xs font-bold text-eco-dark">
                {tipo === 'A' ? 'CUIT del cliente' : 'DNI o CUIT del cliente (opcional)'}
              </label>
              <input
                id={docId}
                inputMode="numeric"
                autoComplete="off"
                value={docNro}
                onChange={(e) => setDocNro(e.target.value)}
                placeholder={tipo === 'A' ? 'Ej: 30-71234567-1' : 'Dejalo vacío si no lo pidió'}
                className="w-full min-h-[48px] px-4 rounded-2xl bg-eco-surface border border-black/[0.08] text-base font-mono focus:border-eco-dark focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={nombreId} className="block text-xs font-bold text-eco-dark">
                {tipo === 'A' ? 'Razón social del cliente' : 'Nombre del cliente (opcional)'}
              </label>
              <input
                id={nombreId}
                autoComplete="off"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                className="w-full min-h-[48px] px-4 rounded-2xl bg-eco-surface border border-black/[0.08] text-base focus:border-eco-dark focus:outline-none"
              />
            </div>

            {tipo === 'A' && (
              <div role="radiogroup" aria-label="Condición frente al IVA del cliente" className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['responsable_inscripto', 'Resp. Inscripto'],
                    ['monotributo', 'Monotributista'],
                  ] as [CondicionReceptorA, string][]
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={condicion === v}
                    onClick={() => setCondicion(v)}
                    className={`min-h-[44px] rounded-2xl border text-xs font-bold ${
                      condicion === v ? 'bg-eco-dark border-eco-dark text-white' : 'bg-white border-black/[0.1] hover:bg-eco-surface'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {error && (
              <p role="alert" className="flex gap-2 px-3 py-2.5 rounded-xl bg-[#FEE2E2] border border-[#FCA5A5] text-[#991B1B] text-xs font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={enviando || (estado?.faltan.length ?? 0) > 0}
              className="w-full min-h-[54px] rounded-2xl bg-eco-accent hover:bg-eco-accentHover border border-black/[0.1] text-eco-dark font-black text-sm flex items-center justify-center gap-2 disabled:opacity-40"
            >
              {enviando ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
              {enviando ? 'Pidiendo CAE a ARCA…' : `Emitir Factura ${tipo} por ${peso(movement.amount)}`}
            </button>
          </form>
        )}

        {paso === 'clave' && error && (
          <p role="alert" className="px-3 py-2.5 rounded-xl bg-[#FEE2E2] border border-[#FCA5A5] text-[#991B1B] text-xs font-semibold">
            {error}
          </p>
        )}

        {paso === 'factura' && factura && (
          <div className="space-y-3.5">
            <div className="p-4 rounded-2xl border border-black/[0.1] space-y-2.5 text-sm">
              <div className="text-center">
                <p className="font-black">{factura.negocio.razonSocial}</p>
                <p className="text-xs text-eco-creamDark">CUIT {factura.negocio.cuit} · {factura.negocio.condicionIva}</p>
                <p className="mt-1.5 text-xs font-bold">
                  FACTURA {factura.tipo} (Cód. {COD_TIPO[factura.tipo]}) · {fechaLegible(factura.fecha)}
                </p>
              </div>
              <p className="text-xs px-3 py-2 rounded-xl bg-eco-surface">
                {receptorTexto(factura)} · {CONDICION[factura.condicionReceptor]}
              </p>
              <div className="flex justify-between gap-3">
                <span className="break-words">{factura.descripcion}</span>
                <span className="font-mono font-bold shrink-0">{peso(factura.total)}</span>
              </div>
              {factura.tipo === 'A' ? (
                <div className="text-xs text-eco-creamDark space-y-0.5">
                  <div className="flex justify-between"><span>Neto gravado</span><span className="font-mono">{peso(factura.neto)}</span></div>
                  <div className="flex justify-between"><span>IVA {factura.alicuota}%</span><span className="font-mono">{peso(factura.iva)}</span></div>
                </div>
              ) : (
                <p className="text-xs text-eco-creamDark">IVA contenido (Ley 27.743): {peso(factura.iva)}</p>
              )}
              <div className="flex justify-between border-t border-black/[0.1] pt-2 font-black text-base">
                <span>Total</span>
                <span className="font-mono">{peso(factura.total)}</span>
              </div>
              <div className="flex items-center gap-3 pt-1">
                {qr && <img src={qr} alt="Código QR de ARCA para verificar la factura" className="w-24 h-24 shrink-0" />}
                <div className="text-xs font-mono space-y-0.5">
                  <p>CAE {factura.cae}</p>
                  <p>Vto. {fechaLegible(factura.caeVto)}</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => imprimir(facturaHtml(factura, qr))}
                disabled={!qr}
                className="min-h-[50px] rounded-2xl bg-eco-dark text-white font-black text-sm flex items-center justify-center gap-2 disabled:opacity-40"
              >
                <Printer className="w-4 h-4 text-eco-accent" aria-hidden="true" /> Imprimir / PDF
              </button>
              <button
                type="button"
                onClick={handleCompartir}
                className="min-h-[50px] rounded-2xl bg-eco-accent hover:bg-eco-accentHover border border-black/[0.1] text-eco-dark font-black text-sm flex items-center justify-center gap-2"
              >
                <Share2 className="w-4 h-4" aria-hidden="true" /> Compartir
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
