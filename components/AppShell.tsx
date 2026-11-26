"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import {
  BarChart3,
  ChevronRight,
  ClipboardList,
  FilePlus2,
  FileText,
  History,
  Menu,
  PackageSearch,
  Scale,
  ShieldCheck,
  UsersRound,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";

import UsuarioSesionPanel from "@/components/UsuarioSesion";
import { Logo } from "@/components/Logo";
import BuscadorModulos from "@/components/BuscadorModulos";
import AvisoPendientes from "@/components/AvisoPendientes";
import ColaSinConexion from "@/components/ColaSinConexion";
import { SesionContext } from "@/components/SesionContext";
import { obtenerSesionCliente, olvidarSesionLocal, recordarSesionLocal, sesionLocalVigente, UsuarioSesion } from "@/lib/sesion";
import { inicioPorRol, type RolUsuario } from "@/lib/usuarios";

type ItemMenu = {
  href: string;
  etiqueta: string;
  icono: typeof BarChart3;
  permisos: string[]; // basta con uno
};

const GRUPOS: { titulo: string; items: ItemMenu[] }[] = [
  {
    titulo: "Análisis",
    items: [
      { href: "/", etiqueta: "Panel ejecutivo", icono: BarChart3, permisos: ["VER_DASHBOARD"] },
      { href: "/reportes", etiqueta: "Reportes", icono: FileText, permisos: ["VER_REPORTES"] },
    ],
  },
  {
    titulo: "Operación",
    items: [
      { href: "/vales", etiqueta: "Nuevo vale", icono: FilePlus2, permisos: ["CREAR_VALE"] },
      { href: "/vales/lista", etiqueta: "Vales", icono: ClipboardList, permisos: ["VER_VALES"] },
      { href: "/inventario", etiqueta: "Inventario", icono: PackageSearch, permisos: ["VER_INVENTARIO"] },
      { href: "/conciliacion", etiqueta: "Conciliación", icono: Scale, permisos: ["REGISTRAR_CONCILIACION", "GENERAR_AJUSTE"] },
    ],
  },
  {
    titulo: "Control",
    items: [
      { href: "/auditoria", etiqueta: "Auditoría", icono: History, permisos: ["VER_AUDITORIA"] },
      { href: "/administracion/usuarios", etiqueta: "Usuarios y roles", icono: UsersRound, permisos: ["ADMINISTRAR_USUARIOS"] },
    ],
  },
];

/* Rutas que no requieren un permiso específico (solo sesión). */
const RUTAS_LIBRES = ["/cuenta/contrasena", "/cuenta/seguridad", "/inicio"];
const RUTAS_PUBLICAS = ["/login", "/offline"];

function itemDeRuta(pathname: string) {
  for (const grupo of GRUPOS) {
    for (const item of grupo.items) {
      if (item.href === pathname) return { grupo: grupo.titulo, item };
    }
  }
  return null;
}



export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const publica = RUTAS_PUBLICAS.includes(pathname);

  const [usuario, setUsuario] = useState<UsuarioSesion | null>(null);
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [enLinea, setEnLinea] = useState(true);
  const [ahora, setAhora] = useState<Date | null>(null);

  /* Sesión: se valida al entrar y al cambiar de pantalla. */
  useEffect(() => {
    if (publica) return;
    let activo = true;

    obtenerSesionCliente().then((sesion) => {
      if (!activo) return;

      /*
       * Sin respuesta del servidor (sin red): se conserva la sesión actual o,
       * si la app se abrió sin señal, la última confirmada en este equipo y aún
       * vigente. Así el Jefe de turno puede registrar vales en la cola local.
       */
      if (sesion.sinRespuesta) {
        const local = sesionLocalVigente();
        if (!local) return;
        const destinoLocal = itemDeRuta(pathname);
        if (destinoLocal && !destinoLocal.item.permisos.some((p) => local.permisos.includes(p))) return;
        setUsuario((actual) => actual ?? local);
        return;
      }

      if (!sesion.autenticado || !sesion.usuario) {
        olvidarSesionLocal();
        if ((window as unknown as { __mineblastCerrando?: boolean }).__mineblastCerrando) return;
        // Navegación completa a propósito: descarta el estado en memoria de la sesión que terminó.
        window.location.assign(new URL("/login?motivo=expirada", window.location.origin));
        return;
      }

      const u = sesion.usuario;

      if (u.debeCambiarPassword && pathname !== "/cuenta/contrasena") {
        router.replace("/cuenta/contrasena");
        return;
      }

      if (!u.debeCambiarPassword && u.debeActivarMfa && pathname !== "/cuenta/seguridad") {
        router.replace("/cuenta/seguridad");
        return;
      }

      const destino = itemDeRuta(pathname);
      if (destino && !destino.item.permisos.some((p) => u.permisos.includes(p))) {
        router.replace(inicioPorRol(u.rol as RolUsuario));
        return;
      }
      if (!destino && !RUTAS_LIBRES.includes(pathname)) {
        router.replace(inicioPorRol(u.rol as RolUsuario));
        return;
      }

      recordarSesionLocal(u);
      setUsuario(u);
    });

    return () => {
      activo = false;
    };
  }, [publica, pathname, router]);

  /* Cierre automático cuando vence la sesión (turno de 8 horas). */
  useEffect(() => {
    if (!usuario?.expira) return;
    const restante = usuario.expira * 1000 - Date.now();
    const t = window.setTimeout(
      () => window.location.assign(new URL("/login?motivo=expirada", window.location.origin)),
      Math.max(restante, 0)
    );
    return () => window.clearTimeout(t);
  }, [usuario?.expira]);

  /* Estado de conexión y reloj de la barra superior. */
  useEffect(() => {
    if (publica) return;
    const actualizar = () => setEnLinea(navigator.onLine);
    const tic = () => setAhora(new Date());
    // Primera lectura fuera del cuerpo del efecto: el reloj y la red son sistemas externos.
    const inicio = window.setTimeout(() => {
      actualizar();
      tic();
    }, 0);
    const reloj = window.setInterval(tic, 30_000);
    window.addEventListener("online", actualizar);
    window.addEventListener("offline", actualizar);
    return () => {
      window.clearTimeout(inicio);
      window.clearInterval(reloj);
      window.removeEventListener("online", actualizar);
      window.removeEventListener("offline", actualizar);
    };
  }, [publica]);

  if (publica) {
    return <>{children}</>;
  }

  const permisos = usuario?.permisos ?? [];
  const grupos = GRUPOS.map((grupo) => ({
    ...grupo,
    // Con contraseña temporal no se muestran módulos hasta cambiarla.
    items: grupo.items.filter(
      (item) => usuario && !usuario.debeCambiarPassword && !usuario.debeActivarMfa && item.permisos.some((p) => permisos.includes(p))
    ),
  })).filter((grupo) => grupo.items.length > 0);

  const actual = itemDeRuta(pathname);
  const esActivo = (href: string) => (href === "/" ? pathname === "/" : pathname === href);

  const navegacion = (
    <nav aria-label="Secciones" className="flex-1 overflow-y-auto px-3 py-5">
      {!usuario &&
        [0, 1, 2].map((i) => (
          <div key={i} className="mb-3 h-10 animate-pulse rounded-lg bg-nav-hover/60" />
        ))}
      {grupos.map((grupo) => (
        <div key={grupo.titulo} className="mb-6 last:mb-0">
          <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-nav-muted">{grupo.titulo}</p>
          <ul className="space-y-0.5">
            {grupo.items.map((item) => {
              const activo = esActivo(item.href);
              const Icono = item.icono;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={activo ? "page" : undefined}
                    onClick={() => setMenuAbierto(false)}
                    className={`relative flex h-11 items-center gap-3 rounded-lg px-3.5 text-[14px] transition-colors ${
                      activo
                        ? "bg-gradient-to-r from-[rgba(242,107,18,0.22)] to-[rgba(242,107,18,0.04)] font-medium text-white"
                        : "text-nav-text hover:bg-nav-hover hover:text-white"
                    }`}
                  >
                    {activo && <span aria-hidden="true" className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-brass" />}
                    <Icono size={18} strokeWidth={1.8} className={activo ? "text-brass" : "text-nav-muted"} />
                    {item.etiqueta}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  const marca = (
    <Link href="/inicio" className="flex items-center" aria-label="MineBlast Control · inicio">
      <Logo alto={44} />
    </Link>
  );

  const marcaMovil = (
    <Link href="/inicio" className="flex items-center" aria-label="MineBlast Control · inicio">
      <Logo alto={30} />
    </Link>
  );

  const pie = (
    <div className="border-t border-nav-line p-3">
      <UsuarioSesionPanel usuario={usuario} />
    </div>
  );

  const fechaTexto = ahora
    ? new Intl.DateTimeFormat("es-CL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(ahora)
    : "";
  const fecha = fechaTexto.charAt(0).toUpperCase() + fechaTexto.slice(1);

  return (
    <SesionContext.Provider value={usuario}>
      <div className="min-h-screen bg-canvas lg:pl-64">
        {/* Barra lateral (escritorio) */}
        <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-nav-line bg-nav lg:flex">
          <div className="flex h-[104px] flex-col items-center justify-center gap-1.5 border-b border-nav-line px-5">
            {marca}
            <span className="text-[11px] tracking-wide text-nav-muted">Holesteck Ltda. · Mina Tránsito</span>
          </div>
          {navegacion}
          {pie}
        </aside>

        {/* Barra superior (móvil) */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-nav-line bg-nav px-4 lg:hidden">
          {marcaMovil}
          <button
            type="button"
            onClick={() => setMenuAbierto(true)}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-nav-text hover:bg-nav-hover"
            aria-label="Abrir menú"
            aria-expanded={menuAbierto}
          >
            <Menu size={20} />
          </button>
        </header>

        {/* Barra superior (escritorio): ubicación, conexión y fecha */}
        <div className="topbar hidden h-16 lg:flex">
          <div className="flex min-w-0 flex-1 items-center gap-5">
            <BuscadorModulos grupos={grupos} />
            <nav aria-label="Ubicación" className="hidden min-w-0 items-center gap-1.5 text-sm 2xl:flex">
              <span className="text-muted">{actual?.grupo ?? (pathname.startsWith("/cuenta") ? "Cuenta" : "Inicio")}</span>
              <ChevronRight size={14} className="text-faint" />
              <span className="truncate font-medium text-ink">
                {actual?.item.etiqueta ?? (pathname.startsWith("/cuenta") ? "Cambiar contraseña" : "")}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <span className="chip" title="Versión de prueba: las cifras económicas son de ejemplo">
              <ShieldCheck size={13} className="text-brass" />
              Versión de prueba
            </span>
            <span className={`chip ${enLinea ? "" : "border-warn/30 text-warn"}`}>
              {enLinea ? <Wifi size={13} className="text-ok" /> : <WifiOff size={13} />}
              {enLinea ? "En línea" : "Sin conexión · registro local"}
            </span>
            {usuario && <ColaSinConexion usuario={usuario.usuario} />}
            {fecha && <span className="hidden pl-2 text-xs text-muted xl:inline">{fecha}</span>}
            {usuario?.permisos.includes("SINCRONIZAR") && !usuario.debeCambiarPassword && <AvisoPendientes />}
          </div>
        </div>

        {/* Menú móvil */}
        {menuAbierto && (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menú">
            <button type="button" aria-label="Cerrar menú" onClick={() => setMenuAbierto(false)} className="absolute inset-0 bg-black/60" />
            <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col bg-nav">
              <div className="flex h-14 items-center justify-between border-b border-nav-line px-4">
                {marcaMovil}
                <button
                  type="button"
                  onClick={() => setMenuAbierto(false)}
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-nav-text hover:bg-nav-hover"
                  aria-label="Cerrar menú"
                >
                  <X size={20} />
                </button>
              </div>
              {navegacion}
              {pie}
            </aside>
          </div>
        )}

        <div className="min-w-0">{usuario ? children : <CargandoSesion />}</div>
      </div>
    </SesionContext.Provider>
  );
}

function CargandoSesion() {
  return (
    <div className="page" aria-busy="true">
      <div className="h-8 w-64 animate-pulse rounded-md bg-line" />
      <div className="mt-3 h-4 w-96 max-w-full animate-pulse rounded bg-line/70" />
      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl bg-surface" />
        ))}
      </div>
    </div>
  );
}
