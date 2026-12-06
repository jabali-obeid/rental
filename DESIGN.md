# Design System — Eco Aventura (RentFlow PWA)

## Product Context
- **Surface Mode:** `Operate` (gestión en tiempo real de alquiler de rodados y bienes náuticos en pista, caja diaria y flota).
- **Platform:** Web PWA Mobile-First (`index.html`, React 19, Tailwind CSS v3).
- **Language:** Español (Argentina).

## Visual Palette & Tokens (`tailwind.config.js`)
| Token | Hex | Uso |
|-------|-----|-----|
| `eco.cream` | `#FAF6E8` / `#FAF5E4` | Fondo cálido principal de la aplicación y headers de modales |
| `eco.card` | `#FFFFFF` | Superficie principal de tarjetas y modales |
| `eco.surface` | `#F6F3EA` | Superficies secundarias, inputs, chips inactivos y bloques de resumen |
| `eco.dark` | `#1C1C1C` | Texto principal, botones primarios, pills activos, badges de unidad |
| `eco.creamMuted` | `#63625D` | Texto secundario, etiquetas y placeholders |
| `eco.creamDark` | `#52514E` | Texto de apoyo con mayor contraste |
| `eco.accent` | `#FF3DBB` | Acento principal de marca (fucsia). Va de fondo con texto `#1C1C1C` (5.4:1) o como texto/ícono sobre fondo oscuro. Nunca como texto sobre fondo claro. Hover `eco.accentHover` `#FF5CC8`, fondo suave `eco.accentSoft` `#FFC2EA` |
| `eco.leaf` | `#16A34A` | Estado activo / disponible / en tiempo |

### Semáforo Operativo (`RentalCard`)
- **WAITING (`LISTO PARA INICIAR`):** Borde y badge `#FF3DBB`, caja de tiempo `eco.accentSoft`.
- **GREEN (`EN TIEMPO`):** Badge `#DCFCE7` / `#166534`, caja de tiempo `#1C1C1C` texto blanco.
- **YELLOW (`POR VENCER`, ≤ 5 min):** Borde `#F59E0B`, caja de tiempo `#FDE68A`, badge `#FEF3C7` / `#92400E` (ámbar de advertencia, no es color de marca).
- **RED (`EN MORA`):** Borde y anillo `rose-500`, badge `#FEE2E2` / `#991B1B`, botón "Finalizar y cobrar mora" `rose-700` a todo el ancho; "Reservar" pasa a botón de texto secundario.
- Cada estado lleva además un ícono en el badge (pausa, check, temporizador, alerta): el color nunca es la única señal.
- **Orden de la lista:** en mora, por iniciar, por vencer, en tiempo; dentro de cada grupo, el que vence antes va primero.

## Typography
- **Texto:** `Hanken Grotesk` (`font-sans`). **Títulos h1–h3:** `Fraunces` (`font-display`).
- **Tamaño mínimo:** 12 px (`text-xs`). Nada de `text-[9px]`, `text-[10px]` ni `text-[11px]`: la app se usa al sol, en celular.
- **Placeholders:** color `eco.creamMuted`, peso normal, para que no parezcan datos cargados.
- **Tabular Data:** Usar `font-mono` o `tabular-nums` en cronómetros, montos y porcentajes para evitar saltos de layout al actualizar cada segundo.

## Layout & Surfaces
- **Cards & Modals:** `rounded-[28px]`, borde `border-black/[0.06]` o `border-black/[0.08]`, sombra suave `shadow-[0_8px_30px_rgb(0,0,0,0.04)]`.
- **Pills & Buttons:** `rounded-full`, feedback táctil `active:scale-95` o `active:scale-[0.98]`.
- **Modals & Feedback:** Todos los diálogos implementan `role="dialog"` / `role="alertdialog"`, `aria-modal="true"`, cierre con `Escape` (`useEscapeKey`) y notificaciones no bloqueantes vía `uiFeedback` (`FeedbackHost`).

## Motion & Accessibility
- Los diálogos donde se carga plata (finalizar alquiler, cierre de caja) no se cierran al tocar el fondo: solo con la X o `Escape`.
- Foco visible global: contorno `#1C1C1C` con halo `#FF3DBB` (`:focus-visible` en `src/index.css`).
- Respetar `@media (prefers-reduced-motion: reduce)` en `src/index.css`.
- Evitar `animate-bounce` y animaciones simultáneas en un mismo elemento.
- Permitir zoom en móviles (`viewport` sin `user-scalable=no`).
