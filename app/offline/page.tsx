import Link from "next/link";

/* Pantalla que muestra el service worker cuando no hay red y la pantalla pedida no está guardada. */
export default function OfflinePage() {
  return (
    <main className="grid min-h-screen place-items-center bg-canvas p-6">
      <div className="panel max-w-md p-6 text-center">
        <h1 className="text-lg font-semibold text-ink">Sin conexión</h1>
        <p className="mt-2 text-sm leading-6 text-ink-2">
          Esta pantalla aún no está disponible sin señal. Puedes registrar vales: abre «Nuevo vale» (si ya lo usaste en esta
          tablet) y se guardarán aquí hasta que vuelva la conexión.
        </p>
        <Link href="/vales" className="btn btn-primary mt-5 inline-flex">
          Ir a Nuevo vale
        </Link>
      </div>
    </main>
  );
}
