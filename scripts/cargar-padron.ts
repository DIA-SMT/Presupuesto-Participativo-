/**
 * Carga el padron de las mesas (tabla `padron`) desde un archivo de texto con
 * una persona por linea: `DNI;CIRCUITO` (el circuito puede faltar).
 *
 *   npm run cargar-padron -- <archivo> [--confirmar] [--produccion]
 *
 * El archivo se arma fuera del repositorio, a partir del Excel que entrego la
 * Direccion de Centros Vecinales, con SOLO esas dos columnas: el nombre, el
 * domicilio y el sexo no viajan al servidor ni entran a la base. En la base
 * queda el hash del DNI (con DNI_PEPPER, por eso se corre en la maquina que
 * tiene esa pimienta) y el circuito. Despues de cargar, el archivo se borra.
 *
 * Sin --confirmar solo cuenta y no escribe. Volver a correrlo no duplica: un
 * DNI que ya esta se deja como esta. Los documentos que no son un DNI (menos
 * de 6 digitos o mas de 8) se saltean y se cuentan.
 */
import "./cargar-env";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { consultar, db } from "../src/db";
import { padron } from "../src/db/schema";
import { dniDeMesa } from "../src/lib/dni-de-mesa";
import { hashearDni } from "../src/lib/empadronamiento";
import { exigirPermisoDeEscritura, sinFlagProduccion } from "./produccion";

const LOTE = 5000;

async function main() {
  const argumentos = sinFlagProduccion(process.argv.slice(2));
  const confirmar = argumentos.includes("--confirmar");
  const archivo = argumentos.find((a) => !a.startsWith("--"));
  if (!archivo) throw new Error("Falta el archivo: npm run cargar-padron -- <archivo> [--confirmar]");

  const filas = new Map<string, string | null>();
  let salteados = 0;
  let repetidos = 0;
  for (const linea of readFileSync(archivo, "utf8").split(/\r?\n/)) {
    if (!linea.trim()) continue;
    const [crudo, circuito] = linea.split(";");
    const dni = dniDeMesa(crudo ?? "");
    if (!dni) {
      salteados++;
      continue;
    }
    const hash = hashearDni(dni);
    if (filas.has(hash)) repetidos++;
    filas.set(hash, circuito?.trim() ? circuito.trim().slice(0, 10) : null);
  }
  console.log(
    `Leidas ${filas.size} personas (${salteados} documentos salteados por no ser un DNI, ${repetidos} repetidos).`,
  );
  if (!confirmar) {
    console.log("Simulacion: no se escribio nada. Para cargar, agregar --confirmar.");
    return;
  }

  await exigirPermisoDeEscritura("cargar-padron");
  const todas = [...filas].map(([dniHash, circuito]) => ({ dniHash, circuito }));
  let nuevas = 0;
  for (let i = 0; i < todas.length; i += LOTE) {
    const insertadas = await db
      .insert(padron)
      .values(todas.slice(i, i + LOTE))
      .onConflictDoNothing()
      .returning({ dniHash: padron.dniHash });
    nuevas += insertadas.length;
    if ((i / LOTE) % 10 === 0) console.log(`  ${Math.min(i + LOTE, todas.length)} / ${todas.length}`);
  }
  await db.execute(sql`ANALYZE padron`);
  const [{ total }] = await consultar<{ total: number }>(
    sql`SELECT count(*)::int AS total FROM padron`,
  );
  console.log(`Listo: ${nuevas} personas nuevas. El padron tiene ${total} en total.`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
