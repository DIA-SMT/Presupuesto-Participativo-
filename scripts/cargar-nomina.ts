/**
 * Carga la nomina de proyectos que van a votacion (ver scripts/nomina.ts).
 *
 *   npm run cargar-nomina -- <nomina.json> [--confirmar] [--produccion]
 *
 * El JSON se arma fuera del repositorio con las planillas del programa (trae
 * los nombres de quienes presentaron). Sin --confirmar muestra el plan y no
 * escribe nada.
 */
import "./cargar-env";
import { readFileSync } from "node:fs";
import { aplicarNomina, type Nomina } from "./nomina";
import { exigirPermisoDeEscritura, sinFlagProduccion } from "./produccion";

async function main() {
  const argumentos = sinFlagProduccion(process.argv.slice(2));
  const confirmar = argumentos.includes("--confirmar");
  const archivo = argumentos.find((a) => !a.startsWith("--"));
  if (!archivo) throw new Error("Falta el archivo: npm run cargar-nomina -- <nomina.json> [--confirmar]");
  const nomina = JSON.parse(readFileSync(archivo, "utf8")) as Nomina;

  if (confirmar) await exigirPermisoDeEscritura("cargar-nomina");
  const pasos = await aplicarNomina(nomina, confirmar);

  for (const p of pasos) {
    const que =
      p.accion === "crear" ? "NUEVA   " : p.accion === "tomar" ? "DEL SITIO" : "YA ESTABA";
    console.log(
      `D${String(p.distrito).padStart(2, "0")} P${String(p.numero).padStart(3, "0")} ${que} ${p.titulo}` +
        (p.tituloAnterior ? `\n              antes: ${p.tituloAnterior}` : "") +
        (p.integradas.length ? `\n              se unifican: ${p.integradas.map((n) => "P" + n).join(", ")}` : ""),
    );
  }
  const cuenta = (a: string) => pasos.filter((p) => p.accion === a).length;
  console.log(
    `\n${pasos.length} proyectos: ${cuenta("crear")} nuevos, ${cuenta("tomar")} que ya estaban en el sitio, ` +
      `${cuenta("ya-estaba")} ya cargados antes; ${pasos.reduce((s, p) => s + p.integradas.length, 0)} propuestas unificadas.`,
  );
  console.log(confirmar ? "Cargado." : "Simulacion: no se escribio nada. Para cargar, agregar --confirmar.");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
