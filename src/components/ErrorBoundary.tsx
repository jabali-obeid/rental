import { Component, type ErrorInfo, type ReactNode } from 'react';
import { esErrorDeCarga, recargarPorActualizacion } from '../services/cargaModulos';

interface Props {
  /** pantalla: ocupa todo; seccion: en lugar del menú; ventana: tarjeta flotante. */
  variante: 'pantalla' | 'seccion' | 'ventana';
  /** Botón secundario (ej. "Volver al inicio" o "Cerrar"); al tocarlo se limpia el error. */
  salida?: { texto: string; accion: () => void };
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** En vez de dejar la pantalla en blanco cuando algo falla, muestra un aviso con "Recargar". */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[app] Falló una parte de la pantalla:', error, info.componentStack);
    if (esErrorDeCarga(error)) recargarPorActualizacion();
  }

  private salir = () => {
    this.props.salida?.accion();
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const { variante, salida } = this.props;
    const sinSenal = esErrorDeCarga(error) && !navigator.onLine;
    const titulo = sinSenal ? 'Sin conexión' : 'No se pudo abrir esta parte';
    const texto = sinSenal
      ? 'Hace falta señal para abrirla la primera vez. Los datos cargados no se pierden.'
      : 'Tocá Recargar. Los datos cargados no se pierden.';

    const tarjeta = (
      <div role="alert" className="w-full max-w-sm rounded-3xl bg-white border border-black/[0.08] shadow-xl p-5 text-center space-y-3">
        <h2 className="text-base font-black text-eco-dark">{titulo}</h2>
        <p className="text-sm text-eco-creamDark">{texto}</p>
        <div className="flex gap-2">
          {salida && (
            <button
              type="button"
              onClick={this.salir}
              className="flex-1 min-h-[48px] rounded-2xl border border-black/[0.12] bg-white text-eco-dark font-bold text-sm"
            >
              {salida.texto}
            </button>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="flex-1 min-h-[48px] rounded-2xl bg-eco-dark text-white font-black text-sm"
          >
            Recargar
          </button>
        </div>
      </div>
    );

    if (variante === 'seccion') return <div className="py-10 flex justify-center px-4">{tarjeta}</div>;
    return (
      <div
        className={`fixed inset-0 z-[200] flex items-center justify-center p-4 ${
          variante === 'pantalla' ? 'bg-[#FAF5E4]' : 'bg-black/40'
        }`}
      >
        {tarjeta}
      </div>
    );
  }
}
