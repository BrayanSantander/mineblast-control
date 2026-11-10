/*
 * Marca de MineBlast Control: el frente de una galería visto de cara,
 * con su diagrama de perforación (tiros de contorno, de ayuda y el
 * arranque al centro). Se dibuja con geometría, sin imágenes.
 */

type Punto = [number, number];

// Puntos repartidos a lo largo del contorno de una galería en forma de "D":
// paredes rectas de alto `h` y bóveda semicircular de radio `r`.
function contorno(
  cx: number,
  piso: number,
  r: number,
  h: number,
  pasoPared: number,
  pasoBoveda: number
): Punto[] {
  const puntos: Punto[] = [];
  const arranqueBoveda = piso - h;

  for (let i = 0; i <= pasoPared; i++) {
    puntos.push([cx - r, piso - (h * i) / pasoPared]);
  }
  for (let i = 1; i < pasoBoveda; i++) {
    const a = Math.PI - (Math.PI * i) / pasoBoveda;
    puntos.push([cx + r * Math.cos(a), arranqueBoveda - r * Math.sin(a)]);
  }
  for (let i = pasoPared; i >= 0; i--) {
    puntos.push([cx + r, piso - (h * i) / pasoPared]);
  }
  return puntos;
}

function perfil(cx: number, piso: number, r: number, h: number) {
  const top = piso - h;
  return `M${cx - r} ${piso} V${top} A${r} ${r} 0 0 1 ${cx + r} ${top} V${piso} Z`;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function MarcaFrente({
  size = 32,
  className,
}: {
  size?: number;
  className?: string;
}) {
  const tiros = contorno(16, 26, 10, 8, 2, 6).map(([x, y]) => [
    r2(x),
    r2(y),
  ]);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d={perfil(16, 28, 12.5, 10)}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      {tiros.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="1.05" fill="currentColor" />
      ))}
      <circle cx="16" cy="19.5" r="2.1" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="13.2" cy="19.5" r="0.95" fill="currentColor" />
      <circle cx="18.8" cy="19.5" r="0.95" fill="currentColor" />
      <circle cx="16" cy="16.7" r="0.95" fill="currentColor" />
      <circle cx="16" cy="22.3" r="0.95" fill="currentColor" />
    </svg>
  );
}

/*
 * Versión de gran formato para la pantalla de acceso: el mismo frente
 * con el diagrama completo (contorno, dos coronas de ayuda y arranque).
 */
export function DiagramaFrente({ className }: { className?: string }) {
  const cx = 300;
  const piso = 520;
  const corona = contorno(cx, piso - 14, 222, 200, 6, 18);
  const ayuda1 = contorno(cx, piso - 70, 160, 150, 4, 13);
  const ayuda2 = contorno(cx, piso - 120, 98, 110, 3, 9);
  const zapatera = Array.from({ length: 9 }, (_, i): Punto => [
    cx - 196 + i * 49,
    piso - 22,
  ]);
  const arranque: Punto[] = [
    [cx - 26, 330],
    [cx + 26, 330],
    [cx, 304],
    [cx, 356],
    [cx - 48, 308],
    [cx + 48, 308],
    [cx - 48, 352],
    [cx + 48, 352],
  ];

  const tiro = ([x, y]: Punto, i: number, r = 4.2) => (
    <circle key={`${x}-${y}-${i}`} cx={r2(x)} cy={r2(y)} r={r} />
  );

  return (
    <svg
      viewBox="0 0 600 560"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <g stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.5">
        <path d={perfil(cx, piso, 250, 210)} />
      </g>
      <g stroke="currentColor" strokeOpacity="0.12" strokeDasharray="2 7">
        <path d={perfil(cx, piso - 14, 222, 200)} />
        <path d={perfil(cx, piso - 70, 160, 150)} />
        <path d={perfil(cx, piso - 120, 98, 110)} />
      </g>
      <g fill="currentColor" fillOpacity="0.9">
        {corona.map((p, i) => tiro(p, i))}
        {zapatera.map((p, i) => tiro(p, i))}
      </g>
      <g fill="currentColor" fillOpacity="0.6">
        {ayuda1.map((p, i) => tiro(p, i, 3.8))}
        {ayuda2.map((p, i) => tiro(p, i, 3.6))}
      </g>
      <g fill="currentColor">
        {arranque.map((p, i) => tiro(p, i, 3.4))}
      </g>
      <circle
        cx={cx}
        cy={330}
        r="11"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
