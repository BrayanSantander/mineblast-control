import { NextResponse } from "next/server";

import db from "@/lib/database";

/*
 * Chequeo de salud del balanceador (ALB) de Amazon ECS y del monitoreo externo.
 * Público y sin datos sensibles: solo indica si la aplicación responde
 * y si la base de datos operacional está disponible.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const inicio = Date.now();
  try {
    await db.ping();
    return NextResponse.json(
      { estado: "ok", base: "ok", motor: db.dialecto, ms: Date.now() - inicio },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[salud] base de datos no disponible:", error);
    return NextResponse.json(
      { estado: "degradado", base: "sin conexión", motor: db.dialecto },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
