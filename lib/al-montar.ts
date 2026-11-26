"use client";

import { useEffect } from "react";

/*
 * Ejecuta una carga inicial una sola vez, después de que la pantalla se monta.
 *
 * Se corre en una microtarea (no dentro del cuerpo del efecto) para que las
 * actualizaciones de estado de la carga no se encadenen con el primer render
 * (regla react-hooks/set-state-in-effect) y, si React desmonta y vuelve a
 * montar el componente en desarrollo (StrictMode), la primera ejecución se
 * cancela y la consulta no se hace dos veces.
 */
export function useAlMontar(cargaInicial: () => unknown) {
  useEffect(() => {
    let vigente = true;
    void Promise.resolve().then(() => {
      if (vigente) return cargaInicial();
    });
    return () => {
      vigente = false;
    };
    // Solo al montar: la carga recibe en cada llamada el estado que necesita.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
