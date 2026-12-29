/**
 * Carga el escrutinio de la votacion presencial (ver scripts/escrutinio.ts).
 *
 *   npm run cargar-escrutinio -- <escrutinio.json> [--confirmar] [--produccion]
 *
 * Sin --confirmar muestra los resultados y no escribe nada.
 */
import "./cargar-env";
import { readFileSync } from "node:fs";
import { aplicarEscrutinio, type Escrutinio } from "./escrutinio";
import { exigirPermisoDeEscritura, sinFlagProduccion } from "./produccion";

async function main() {
  const argumentos = sinFlagProduccion(process.argv.slice(2));
  const confirmar = argumentos.includes("--confirmar");
  const archivo = argumentos.find((a) => !a.startsWith("--"));
  if (!archivo) throw new Error("Falta el archivo: npm run cargar-escrutinio -- <escrutinio.json> [--confirmar]");
  const escrutinio = JSON.parse(readFileSync(archivo, "utf8")) as Escrutinio;

  if (confirmar) await exigirPermisoDeEscritura("cargar-escrutinio");
  const resultados = await aplicarEscrutinio(escrutinio, confirmar);

  for (const r of resultados) {
    const quien = r.ganador
      ? `P${r.ganador.numero} ${r.ganador.votos} votos (segundo ${r.segundo ?? "-"}) ${r.ganador.titulo}`
      : r.empate
        ? "EMPATE: sin proclamar"
        : "sin votos: sin proclamar";
    console.log(`D${String(r.distrito).padStart(2, "0")} validos ${String(r.validos).padStart(4)}  ${quien}`);
  }
  const proclamados = resultados.filter((r) => r.ganador).length;
  console.log(`\n${resultados.length} distritos, ${proclamados} ganadores.`);
  console.log(confirmar ? "Cargado." : "Simulacion: no se escribio nada. Para cargar, agregar --confirmar.");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
