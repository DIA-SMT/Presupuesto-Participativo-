/**
 * Control de las mesas en la votacion presencial: se escribe el DNI y la
 * pantalla dice si la persona puede votar o si ya voto. Ver operaciones.ts.
 */
import { redirect } from "next/navigation";
import { getEdicionActiva, getResumenDeMesas } from "@/db/queries";
import { puedeControlarMesa } from "@/lib/etapas";
import { getSesionAdmin } from "@/lib/sesion";
import FormularioMesa from "./formulario";

export const metadata = { title: "Mesa de votación" };
export const dynamic = "force-dynamic";

export default async function Mesa() {
  const sesion = await getSesionAdmin({ permitirMesa: true });
  if (!sesion) redirect("/admin/ingresar");

  const edicion = await getEdicionActiva();
  const encabezado = (
    <header>
      <h1 className="text-2xl font-bold">Mesa de votación</h1>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed" style={{ color: "var(--texto-suave)" }}>
        Antes de entregar la boleta, escribí el DNI de la persona. La pantalla te dice si puede
        votar o si ya votó en otra mesa. Que viva en el distrito lo mirás vos en el documento.
        El voto es en papel: acá solo queda registrado que la persona votó, no a quién.
      </p>
    </header>
  );

  const aviso = (texto: string) => (
    <div>
      {encabezado}
      <p className="mt-6 max-w-3xl rounded-xl px-4 py-3 text-sm" style={{ border: "1px solid var(--borde)" }}>
        {texto}
      </p>
    </div>
  );

  if (!edicion) return aviso("No hay una votación en curso.");
  if (sesion.rol === "lector") {
    return aviso("Tu rol es de lectura: no podés registrar votantes. Pedile a un administrador que te cambie el rol.");
  }
  const porEtapa = puedeControlarMesa(edicion.etapa);
  if (!porEtapa.permitido) return aviso(porEtapa.motivo);

  const resumen = await getResumenDeMesas(edicion.id);
  const total = resumen.porDistrito.reduce((suma, d) => suma + d.votantes, 0);
  const fuera = resumen.porDistrito.reduce((suma, d) => suma + d.fueraDePadron, 0);

  return (
    <div>
      {encabezado}
      {resumen.padron === 0 && (
        <p
          className="mt-4 max-w-3xl rounded-xl px-4 py-3 text-sm font-medium"
          style={{
            background: "color-mix(in srgb, var(--color-acento-600) 8%, transparent)",
            border: "1px solid color-mix(in srgb, var(--color-acento-600) 35%, transparent)",
          }}
        >
          El padrón todavía no está cargado: todos los DNI van a salir como “no figura en el
          padrón”. Avisá a la Dirección de IA antes de empezar.
        </p>
      )}
      <FormularioMesa />
      <section className="mt-10 max-w-3xl">
        <h2 className="text-lg font-bold">Personas registradas</h2>
        <p className="mt-1 text-sm" style={{ color: "var(--texto-suave)" }}>
          {total === 0
            ? "Todavía no se registró a nadie."
            : `${total} en total${fuera > 0 ? `, ${fuera} que no figuraban en el padrón` : ""}. Se actualiza al recargar la página.`}
        </p>
        {total > 0 && (
          <ul className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            {resumen.porDistrito.map((d) => (
              <li key={d.distrito} className="rounded-xl px-3 py-2" style={{ border: "1px solid var(--borde)" }}>
                Distrito {d.distrito}: <strong>{d.votantes}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
