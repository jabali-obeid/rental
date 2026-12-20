import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Category, Rental, Unit } from '../types';
import { dataService } from '../services/dataService';
import { soundService } from '../services/sound';
import { uiFeedback } from '../services/uiFeedback';

interface Props {
  /** Alquileres por día que están afuera */
  rentals: Rental[];
  categories: Category[];
  units: Unit[];
}

interface BubbleGroup {
  key: string;
  rentals: Rental[];
  category?: Category;
  emoji: React.ReactNode;
  label: string;
}

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  dragging: boolean;
  popping: boolean;
  /** Revoleada: rebota por toda la pantalla como el logo del DVD, sin frenarse */
  free: boolean;
}

const HEIGHT = 148;
/** Velocidad a la que queda viajando una burbuja revoleada (px por cuadro) */
const CRUISE_SPEED = 2.6;
const RADIUS = 34;

/** No hay emoji de reposera: se dibuja una de playa, con tela a rayas y patas de madera */
const DeckChair: React.FC = () => (
  <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
    <defs>
      <clipPath id="reposera-tela">
        <path d="M9 5 L19 5 L23 21 L13 21 Z" />
      </clipPath>
    </defs>
    {/* Patas de atrás */}
    <path d="M8 4 L20 28" stroke="#A0682E" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M24 16 L12 28" stroke="#8A5524" strokeWidth="2.2" strokeLinecap="round" />
    {/* Tela a rayas */}
    <g clipPath="url(#reposera-tela)">
      <rect x="0" y="0" width="32" height="32" fill="#FFFFFF" />
      <rect x="8" y="0" width="4" height="32" fill="#FF3DBB" transform="rotate(-14 16 16)" />
      <rect x="16" y="0" width="4" height="32" fill="#FF3DBB" transform="rotate(-14 16 16)" />
      <rect x="24" y="0" width="4" height="32" fill="#FF3DBB" transform="rotate(-14 16 16)" />
    </g>
    <path d="M9 5 L19 5 L23 21 L13 21 Z" fill="none" stroke="#A0682E" strokeWidth="1.4" strokeLinejoin="round" />
    {/* Apoyabrazos y pata de adelante */}
    <path d="M6 18 L26 18" stroke="#A0682E" strokeWidth="2" strokeLinecap="round" />
    <path d="M24 18 L27 28" stroke="#A0682E" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

const EMOJIS: { match: string; emoji: React.ReactNode }[] = [
  { match: 'sombrilla', emoji: '⛱️' },
  { match: 'reposera', emoji: <DeckChair /> },
  { match: 'remo', emoji: '🛶' },
  { match: 'chaleco', emoji: '🛟' },
];

function emojiFor(category?: Category): React.ReactNode {
  const key = `${category?.id} ${category?.slug} ${category?.name}`.toLowerCase();
  return EMOJIS.find((e) => key.includes(e.match))?.emoji ?? '🏖️';
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Alquileres por día (sombrillas, reposeras, remos, chalecos) como burbujas que flotan.
 * Se pueden agarrar y tirar; un toque rompe la burbuja y el alquiler queda devuelto.
 */
export const DailyBubbles: React.FC<Props> = ({ rentals, categories, units }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const bodies = useRef(new Map<string, Body>());
  const elements = useRef(new Map<string, HTMLButtonElement>());
  const size = useRef({ width: 0, height: HEIGHT });
  const drag = useRef<{ key: string; pointerId: number; startX: number; startY: number; moved: boolean; lastX: number; lastY: number; lastT: number; vx: number; vy: number } | null>(null);
  const suppressClick = useRef(false);
  const [popping, setPopping] = useState<Set<string>>(new Set());

  // Los vehículos que salieron juntos son una sola burbuja
  const groups = useMemo<BubbleGroup[]>(() => {
    const seen = new Set<string>();
    const result: BubbleGroup[] = [];
    rentals.forEach((rental) => {
      if (seen.has(rental.id)) return;
      const members = dataService
        .getBatchRentals(rental)
        .filter((r) => r.status === 'activo' && rentals.some((x) => x.id === r.id));
      const group = members.length > 0 ? members : [rental];
      group.forEach((r) => seen.add(r.id));
      const category = categories.find((c) => c.id === rental.categoryId);
      result.push({
        key: group.map((r) => r.id).sort()[0],
        rentals: group,
        category,
        emoji: emojiFor(category),
        label: rental.customerName,
      });
    });
    return result;
  }, [rentals, categories]);

  // Altas y bajas de cuerpos: las nuevas suben desde abajo como una burbuja
  useEffect(() => {
    const keys = new Set(groups.map((g) => g.key));
    const width = size.current.width || 320;
    groups.forEach((g, i) => {
      if (bodies.current.has(g.key)) return;
      const still = prefersReducedMotion();
      bodies.current.set(g.key, {
        x: still ? RADIUS + ((i * RADIUS * 2.3) % Math.max(width - RADIUS * 2, 1)) : RADIUS + Math.random() * Math.max(width - RADIUS * 2, 1),
        y: still ? HEIGHT / 2 : HEIGHT + RADIUS,
        vx: still ? 0 : (Math.random() - 0.5) * 2,
        vy: still ? 0 : -4 - Math.random() * 2,
        r: RADIUS,
        dragging: false,
        popping: false,
        free: false,
      });
    });
    bodies.current.forEach((_, key) => {
      if (!keys.has(key)) bodies.current.delete(key);
    });
  }, [groups]);

  // Tamaño del área
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      size.current = { width: el.clientWidth, height: el.clientHeight };
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Física: deriva suave, rebote en los bordes y choques entre burbujas
  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const still = prefersReducedMotion();

    const step = (now: number) => {
      const dt = Math.min(now - last, 40) / 16.67;
      last = now;
      const { width, height } = size.current;
      const list = [...bodies.current.values()];
      // Bordes de la pantalla, medidos desde la franja (las burbujas usan esas coordenadas)
      const rect = containerRef.current?.getBoundingClientRect();
      const screen = rect
        ? { left: -rect.left, top: -rect.top, right: window.innerWidth - rect.left, bottom: window.innerHeight - rect.top }
        : { left: 0, top: 0, right: width, bottom: height };

      list.forEach((b) => {
        if (b.dragging || b.popping) return;

        if (b.free) {
          // Sale con la fuerza del revoleo y de a poco queda a velocidad de crucero, sin frenarse nunca
          let speed = Math.hypot(b.vx, b.vy);
          if (speed < 0.01) {
            const angle = Math.random() * Math.PI * 2;
            b.vx = Math.cos(angle);
            b.vy = Math.sin(angle);
            speed = 1;
          }
          const target = speed + (CRUISE_SPEED - speed) * (1 - Math.pow(0.97, dt));
          b.vx *= target / speed;
          b.vy *= target / speed;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          // Rebote perfecto en los bordes de la pantalla
          if (b.x < screen.left + b.r) { b.x = screen.left + b.r; b.vx = Math.abs(b.vx); }
          if (b.x > screen.right - b.r) { b.x = screen.right - b.r; b.vx = -Math.abs(b.vx); }
          if (b.y < screen.top + b.r) { b.y = screen.top + b.r; b.vy = Math.abs(b.vy); }
          if (b.y > screen.bottom - b.r) { b.y = screen.bottom - b.r; b.vy = -Math.abs(b.vy); }
          return;
        }

        if (!still) {
          // Como en el agua: empujoncitos al azar y una leve tendencia a subir
          b.vx += (Math.random() - 0.5) * 0.12 * dt;
          b.vy += ((Math.random() - 0.5) * 0.12 - 0.01) * dt;
        }
        const damping = Math.pow(0.985, dt);
        b.vx *= damping;
        b.vy *= damping;
        b.x += b.vx * dt;
        b.y += b.vy * dt;

        if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.75; }
        if (b.x > width - b.r) { b.x = width - b.r; b.vx = -Math.abs(b.vx) * 0.75; }
        if (b.y < b.r) { b.y = b.r; b.vy = Math.abs(b.vy) * 0.75; }
        if (b.y > height - b.r) { b.y = height - b.r; b.vy = -Math.abs(b.vy) * 0.75; }
      });

      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const c = list[j];
          if (a.popping || c.popping) continue;
          // Las que viajan por la pantalla no chocan con las que están en la franja
          if (a.free !== c.free && !a.dragging && !c.dragging) continue;
          const dx = c.x - a.x;
          const dy = c.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.01;
          const overlap = a.r + c.r - dist;
          if (overlap <= 0) continue;
          const nx = dx / dist;
          const ny = dy / dist;
          // La que está agarrada empuja a las otras sin moverse
          const shareA = a.dragging ? 0 : c.dragging ? 1 : 0.5;
          const shareC = 1 - shareA;
          a.x -= nx * overlap * shareA;
          a.y -= ny * overlap * shareA;
          c.x += nx * overlap * shareC;
          c.y += ny * overlap * shareC;
          const approaching = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
          if (approaching < 0) {
            const impulse = approaching * (a.free && c.free ? 1 : 0.9);
            if (!a.dragging) { a.vx += impulse * nx; a.vy += impulse * ny; }
            if (!c.dragging) { c.vx -= impulse * nx; c.vy -= impulse * ny; }
          }
        }
      }

      bodies.current.forEach((b, key) => {
        const el = elements.current.get(key);
        if (el) el.style.transform = `translate(${b.x - b.r}px, ${b.y - b.r}px)`;
      });
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, []);

  const pointFor = (e: React.PointerEvent) => {
    const rect = containerRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handlePointerDown = (key: string) => (e: React.PointerEvent<HTMLButtonElement>) => {
    const body = bodies.current.get(key);
    if (!body || body.popping) return;
    // Un toque nuevo siempre cuenta, aunque el arrastre anterior no haya terminado en click
    suppressClick.current = false;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // sin captura igual se puede arrastrar mientras el dedo esté encima
    }
    const p = pointFor(e);
    drag.current = { key, pointerId: e.pointerId, startX: p.x, startY: p.y, moved: false, lastX: p.x, lastY: p.y, lastT: performance.now(), vx: 0, vy: 0 };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const body = bodies.current.get(d.key);
    if (!body) return;
    const p = pointFor(e);
    if (!d.moved && Math.hypot(p.x - d.startX, p.y - d.startY) < 8) return;
    d.moved = true;
    body.dragging = true;
    const now = performance.now();
    const frames = Math.max((now - d.lastT) / 16.67, 0.5);
    // Velocidad suavizada para que al soltar salga despedida en esa dirección
    d.vx = d.vx * 0.4 + ((p.x - d.lastX) / frames) * 0.6;
    d.vy = d.vy * 0.4 + ((p.y - d.lastY) / frames) * 0.6;
    d.lastX = p.x;
    d.lastY = p.y;
    d.lastT = now;
    // Se puede llevar a cualquier parte de la pantalla
    const rect = containerRef.current!.getBoundingClientRect();
    body.x = Math.min(Math.max(p.x, body.r - rect.left), window.innerWidth - rect.left - body.r);
    body.y = Math.min(Math.max(p.y, body.r - rect.top), window.innerHeight - rect.top - body.r);
    body.vx = 0;
    body.vy = 0;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    const body = bodies.current.get(d.key);
    if (!body || !d.moved) return;
    suppressClick.current = true;
    body.dragging = false;
    const cap = 40;
    body.vx = Math.max(-cap, Math.min(cap, d.vx));
    body.vy = Math.max(-cap, Math.min(cap, d.vy));
    // Revoleada fuerte o soltada fuera de la franja: queda rebotando por la pantalla.
    // Soltada despacio adentro de la franja: vuelve a flotar en su lugar.
    const { width, height } = size.current;
    const outside = body.x < body.r || body.x > width - body.r || body.y < body.r || body.y > height - body.r;
    body.free = outside || Math.hypot(body.vx, body.vy) > 8;
  };

  const pop = (group: BubbleGroup) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const body = bodies.current.get(group.key);
    const el = elements.current.get(group.key);
    if (!body || body.popping) return;
    body.popping = true;
    setPopping((cur) => new Set(cur).add(group.key));
    soundService.playSuccess();

    const finish = () => {
      group.rentals.forEach((r) => dataService.finishRental(r.id, { penaltyPrice: 0, discount: 0 }));
      const name = group.category?.name ?? 'Alquiler';
      const count = group.rentals.length > 1 ? ` x${group.rentals.length}` : '';
      uiFeedback.toast(`${name}${count} de ${group.label}: devuelto.`, 'success');
    };

    const inner = el?.firstElementChild as HTMLElement | null;
    if (!inner || prefersReducedMotion() || !inner.animate) {
      finish();
      return;
    }
    // Pop: se infla y desaparece, y salen gotitas para los costados
    inner.animate(
      [
        { transform: 'scale(1)', opacity: 1 },
        { transform: 'scale(1.25)', opacity: 0.9, offset: 0.4 },
        { transform: 'scale(1.6)', opacity: 0 },
      ],
      { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' }
    );
    el?.querySelectorAll<HTMLElement>('[data-drop]').forEach((drop, i, all) => {
      const angle = (i / all.length) * Math.PI * 2;
      drop.animate(
        [
          { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
          { transform: `translate(calc(-50% + ${Math.cos(angle) * 46}px), calc(-50% + ${Math.sin(angle) * 46}px)) scale(0.3)`, opacity: 0 },
        ],
        { duration: 340, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'forwards' }
      );
    });
    window.setTimeout(finish, 280);
  };

  return (
    <div
      ref={containerRef}
      className="relative z-30 rounded-[22px] bg-eco-surface border border-black/[0.06] select-none"
      style={{ height: HEIGHT }}
    >
      <p className="pointer-events-none absolute left-3.5 top-2.5 text-xs font-bold text-eco-creamDark">
        Por el día · {rentals.length}
      </p>
      <p className="pointer-events-none absolute left-3.5 bottom-2.5 text-xs text-eco-creamMuted">
        Tocá para devolver · Revoleala si querés
      </p>

      {groups.map((group) => {
        const codes = group.rentals
          .map((r) => units.find((u) => u.id === r.unitId)?.codeNumber)
          .filter(Boolean)
          .join(', ');
        const name = group.category?.name ?? 'Alquiler';
        return (
          <button
            key={group.key}
            ref={(el) => {
              if (el) elements.current.set(group.key, el);
              else elements.current.delete(group.key);
            }}
            type="button"
            aria-label={`${name}${group.rentals.length > 1 ? ` x${group.rentals.length}` : ''} de ${group.label}${codes ? ` (${codes})` : ''}. Tocá para marcar como devuelto`}
            title={`${group.label}${codes ? ` · ${codes}` : ''}`}
            disabled={popping.has(group.key)}
            onPointerDown={handlePointerDown(group.key)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onClick={() => pop(group)}
            className="absolute left-0 top-0 rounded-full touch-none will-change-transform cursor-grab active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eco-dark"
            style={{ width: RADIUS * 2, height: RADIUS * 2, transform: 'translate(-200px, -200px)' }}
          >
            <span className="block w-full h-full">
              <span
                className="soap-bubble relative w-full h-full rounded-full flex flex-col items-center justify-center gap-1"
                style={{ animationDelay: `${-(group.key.charCodeAt(group.key.length - 1) % 9) * 0.35}s` }}
              >
                <span className="text-[28px] leading-none drop-shadow-[0_1px_1px_rgba(0,0,0,0.15)]" aria-hidden="true">
                  {group.emoji}
                </span>
                <span className="max-w-[58px] truncate px-1.5 py-0.5 rounded-full bg-white/85 text-[10px] font-black leading-none text-eco-dark">
                  {group.label}
                </span>
              </span>
            </span>
            {group.rentals.length > 1 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[22px] h-[22px] px-1 rounded-full bg-eco-dark text-white text-xs font-black flex items-center justify-center">
                ×{group.rentals.length}
              </span>
            )}
            {Array.from({ length: 8 }, (_, i) => (
              <span
                key={i}
                data-drop
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 w-2 h-2 rounded-full opacity-0"
                style={{ backgroundColor: group.category?.color ?? '#FF3DBB' }}
              />
            ))}
          </button>
        );
      })}
    </div>
  );
};
