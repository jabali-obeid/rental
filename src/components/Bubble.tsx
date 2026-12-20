import React, { useEffect, useRef } from 'react';

interface Props {
  label: string;
  /** De qué lado del botón sale la burbuja */
  placement: 'arriba' | 'abajo';
  /** Con qué borde del botón se alinea */
  align: 'izquierda' | 'derecha';
  className?: string;
  onClose: () => void;
  children: React.ReactNode;
}

/** Burbuja que sale de un botón. Va adentro de un contenedor `relative` junto con ese botón. */
export const Bubble: React.FC<Props> = ({ label, placement, align, className = 'w-48', onClose, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    // Si el botón está al borde de la pantalla, que la burbuja se vea entera
    ref.current?.scrollIntoView({ block: 'nearest' });

    // Tocar afuera la cierra; el propio botón ya la abre y la cierra
    const handlePointerDown = (e: PointerEvent) => {
      const anchor = ref.current?.parentElement;
      if (anchor && !anchor.contains(e.target as Node)) onCloseRef.current();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, []);

  const position = {
    arriba: { izquierda: 'left-0 origin-bottom-left', derecha: 'right-0 origin-bottom-right' },
    abajo: { izquierda: 'left-0 origin-top-left', derecha: 'right-0 origin-top-right' },
  }[placement][align];

  return (
    <div
      ref={ref}
      role="group"
      aria-label={label}
      className={`absolute z-20 scroll-my-4 rounded-[20px] bg-white border border-black/[0.08] shadow-[0_12px_36px_rgb(0,0,0,0.22)] motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 duration-200 ease-out ${position} ${
        placement === 'arriba' ? 'bottom-full mb-3' : 'top-full mt-3'
      } ${className}`}
    >
      {/* Piquito que apunta al botón */}
      <span
        aria-hidden="true"
        className={`absolute w-3.5 h-3.5 rotate-45 bg-white border-black/[0.08] ${
          align === 'izquierda' ? 'left-[18px]' : 'right-8'
        } ${
          placement === 'arriba'
            ? '-bottom-[7px] border-b border-r rounded-br-[3px]'
            : '-top-[7px] border-t border-l rounded-tl-[3px]'
        }`}
      />
      <div className="relative p-1.5">{children}</div>
    </div>
  );
};
