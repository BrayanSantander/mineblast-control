/*
 * Punto de entrada histórico de la base de datos. La implementación está en
 * lib/db.ts (SQLite en local, PostgreSQL/Amazon RDS en la nube).
 */
export { db as default, db, esViolacionUnica } from "@/lib/db";
