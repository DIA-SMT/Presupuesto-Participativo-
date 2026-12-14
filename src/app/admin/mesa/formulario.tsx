"use client";

/**
 * El formulario de la mesa. Dos pasos: "Buscar" consulta y "Registrar" deja
 * asentado que la persona vota. El boton de registrar solo aparece si el DNI
 * del campo es el mismo que se busco: si lo cambian, hay que buscar de nuevo.
 *
 * El distrito de la mesa se recuerda en este navegador (localStorage): es un
 * numero del 1 al 20, no un dato de nadie.
 */
import { useRef, useState, useSyncExternalStore, useTransition } from "react";
import { controlarDniEnMesa } from "./acciones";
import type { ResultadoMesa } from "./operaciones";

const CLAVE_DISTRITO = "pp-mesa-distrito";

function suscribirAlDistrito(avisar: () => void) {
  window.addEventListener(CLAVE_DISTRITO, avisar);
  return () => window.removeEventListener(CLAVE_DISTRITO, avisar);
}
const DISTRITOS = Array.from({ length: 20 }, (_, i) => i + 1);

const TONOS = {
  bien: "#15803d",
  mal: "#b91c1c",
  ojo: "#b45309",
} as const;

function Cartel({ tono, titulo, children }: { tono: keyof typeof TONOS; titulo: string; children?: React.ReactNode }) {
  return (
    <div
      role="status"
      aria-live="assertive"
      className="mt-5 rounded-2xl px-5 py-4"
      style={{
        background: `color-mix(in srgb, ${TONOS[tono]} 10%, transparent)`,
        border: `2px solid ${TONOS[tono]}`,
      }}
    >
      <p className="text-2xl font-bold" style={{ color: TONOS[tono] }}>
        {titulo}
      </p>
      {children}
    </div>
  );
}

export default function FormularioMesa() {
  const [resultado, setResultado] = useState<ResultadoMesa | null>(null);
  const [pendiente, empezar] = useTransition();
  const distrito = useSyncExternalStore(
    suscribirAlDistrito,
    () => window.localStorage.getItem(CLAVE_DISTRITO) ?? "",
    () => "",
  );
  const [dni, setDni] = useState("");
  /** El DNI con el que se hizo el ultimo pedido, para saber si el campo cambio. */
  const [dniPedido, setDniPedido] = useState("");
  const campoDni = useRef<HTMLInputElement>(null);

  const vigente = resultado !== null && !pendiente && (dni === dniPedido || dni === "");
  const habilitado = vigente && resultado.ok && resultado.estado === "habilitado" && dni === dniPedido;

  return (
    <form
      onSubmit={(evento) => {
        evento.preventDefault();
        const boton = (evento.nativeEvent as SubmitEvent).submitter;
        const datos = new FormData(evento.currentTarget, boton);
        setDniPedido(dni);
        empezar(async () => {
          const nuevo = await controlarDniEnMesa(null, datos);
          setResultado(nuevo);
          // Registrado o ya voto: la persona se va, el campo queda listo para la siguiente.
          if (nuevo.ok && nuevo.estado !== "habilitado") {
            setDni("");
            campoDni.current?.focus();
          }
        });
      }}
      className="mt-6 max-w-xl"
      autoComplete="off"
    >
      <label className="grid gap-1.5 text-sm">
        <span className="font-medium">Distrito de esta mesa</span>
        <select
          name="distrito"
          required
          value={distrito}
          onChange={(e) => {
            window.localStorage.setItem(CLAVE_DISTRITO, e.target.value);
            window.dispatchEvent(new Event(CLAVE_DISTRITO));
          }}
          className="w-full rounded-xl px-3 py-2.5 text-sm"
          style={{ border: "1px solid var(--borde)", background: "var(--fondo)" }}
        >
          <option value="">Elegí el distrito</option>
          {DISTRITOS.map((n) => (
            <option key={n} value={n}>
              Distrito {n}
            </option>
          ))}
        </select>
      </label>

      <label className="mt-4 grid gap-1.5 text-sm">
        <span className="font-medium">DNI de la persona (solo números)</span>
        <input
          ref={campoDni}
          name="dni"
          required
          inputMode="numeric"
          pattern="[0-9. ]{6,11}"
          maxLength={11}
          value={dni}
          onChange={(e) => setDni(e.target.value)}
          autoFocus
          className="w-full rounded-xl px-3 py-3 font-mono text-3xl font-bold tracking-wider"
          style={{ border: "2px solid var(--borde)", background: "var(--fondo)" }}
        />
      </label>

      {!habilitado && (
        <button
          type="submit"
          name="modo"
          value="consultar"
          disabled={pendiente}
          className="mt-4 w-full rounded-xl px-4 py-3 text-base font-bold text-white"
          style={{ background: "var(--color-marca-700)", opacity: pendiente ? 0.6 : 1 }}
        >
          {pendiente ? "Buscando…" : "Buscar"}
        </button>
      )}

      {vigente && !resultado.ok && <Cartel tono="mal" titulo={resultado.error} />}

      {habilitado && resultado.ok && resultado.estado === "habilitado" && (
        <Cartel
          tono={resultado.enPadron ? "bien" : "ojo"}
          titulo={resultado.enPadron ? "Puede votar" : "No figura en el padrón"}
        >
          <p className="mt-1 text-sm">
            DNI terminado en <strong>{resultado.cola}</strong>.{" "}
            {resultado.enPadron
              ? "Figura en el padrón y todavía no votó."
              : "Todavía no votó. Si el documento muestra que vive en el distrito, la mesa puede autorizarlo."}
          </p>
          {!resultado.enPadron && (
            <label className="mt-3 flex items-start gap-2 text-sm">
              <input type="checkbox" name="autoriza" value="si" required className="mt-1" />
              <span>La mesa revisó el documento y autoriza el voto.</span>
            </label>
          )}
          <button
            type="submit"
            name="modo"
            value="registrar"
            className="mt-4 w-full rounded-xl px-4 py-3 text-base font-bold text-white"
            style={{ background: TONOS.bien }}
          >
            Registrar que vota en el Distrito {distrito}
          </button>
        </Cartel>
      )}

      {vigente && resultado.ok && resultado.estado === "registrado" && (
        <Cartel tono="bien" titulo="Registrado: entregá la boleta">
          <p className="mt-1 text-sm">
            DNI terminado en <strong>{resultado.cola}</strong>, Distrito {resultado.distrito}.
          </p>
        </Cartel>
      )}

      {vigente && resultado.ok && resultado.estado === "ya_voto" && (
        <Cartel tono="mal" titulo="Ya votó: no entregues boleta">
          <p className="mt-1 text-sm">
            DNI terminado en <strong>{resultado.cola}</strong>. Votó en el{" "}
            <strong>Distrito {resultado.distrito}</strong> el {resultado.cuando}.
          </p>
        </Cartel>
      )}
    </form>
  );
}
