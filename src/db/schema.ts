/**
 * Esquema de la base de datos del Presupuesto Participativo de SMT.
 *
 * Decisiones de diseno que corrigen los problemas del sitio anterior:
 *  - `lat`/`lon` son numericos y no texto libre; `distritoId` se deriva por
 *    point-in-polygon contra la geometria oficial (ver src/lib/geo.ts).
 *  - el presupuesto tiene monto total y monto por etapa, con historial propio
 *    en la tabla `avances`, para que el seguimiento de obra sea publicable.
 *  - `problema`, `solucion` y `beneficios` son campos separados y validados.
 *  - el DNI del padron se guarda hasheado; nunca en claro.
 *
 * TODAS las tablas llevan `.enableRLS()` y ninguna tiene politicas. Supabase
 * publica el esquema `public` por su Data API (PostgREST) con los roles `anon`
 * y `authenticated`, que reciben permisos sobre cada tabla nueva; sin RLS,
 * cualquiera con la anon key (que es publica por diseno) leeria y escribiria
 * `admins.password_hash`, el padron y los votos sin pasar por este sitio. Con
 * RLS encendido y sin politicas, esos roles no ven ni una fila.
 *
 * A la aplicacion no la afecta: entra con el rol DUENO de las tablas, y el
 * dueno se saltea RLS salvo que la tabla tenga FORCE ROW LEVEL SECURITY, que
 * aca no se usa. Lo prueba scripts/tests/base-segura.test.ts, que ademas falla
 * si aparece una tabla en `public` sin RLS: una tabla nueva sin
 * `.enableRLS()` no pasa la prueba.
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  serial,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

// La lista de temas del chat vive en el clasificador, que es codigo puro y con
// pruebas. El enum de la base la importa de ahi para que no haya dos listas que
// se puedan desfasar. Import relativo a proposito: este archivo lo lee tambien
// drizzle-kit, fuera del resolutor de alias de Next.
import { TEMAS } from "../lib/chat-temas";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const etapaEdicion = pgEnum("etapa_edicion", [
  "ideas",
  "evaluacion",
  "votacion",
  "seguimiento",
  "cerrada",
]);

export const estadoIdea = pgEnum("estado_idea", [
  "borrador",
  "pendiente",
  "factible",
  "no_factible",
  "integrado",
  "ganador",
  /**
   * Prueba, spam o carga repetida por error: no es una propuesta y no se
   * evalua. Queda despublicada y fuera de las cuentas, pero no se borra: el
   * descarte tiene motivo y deja fila en `revisiones`. Valor agregado en 0012.
   */
  "descartado",
]);

/**
 * La etapa de la obra de un ganador. Las que se cargan desde 2026 son
 * licitacion, adjudicada, ejecucion ("En obra") y finalizado: las que usa el
 * municipio (migracion 0017). preparacion y contratacion quedan en el tipo
 * porque Postgres no saca valores de un enum; ya no se ofrecen.
 */
export const estadoPresupuesto = pgEnum("estado_presupuesto", [
  "sin_asignar",
  "preparacion",
  "contratacion",
  "ejecucion",
  "finalizado",
  "licitacion",
  "adjudicada",
]);

export const canalCarga = pgEnum("canal_carga", [
  "web",
  "asamblea",
  "municipio",
  "migracion",
]);

export const rolAdmin = pgEnum("rol_admin", ["admin", "moderador", "lector", "mesa"]);

/**
 * Tema de una consulta al chat (tabla `chat_consultas`). Los valores salen de
 * `TEMAS` en src/lib/chat-temas.ts, que es el clasificador: la base y el codigo
 * que la escribe no pueden discrepar.
 *
 * Es un enum y no texto libre por lo mismo que `entidad_sistema`: el panel
 * reparte el total entre estos valores y ninguno puede aparecer de la nada.
 * Sumar un tema pide una migracion, que es la friccion que se busca.
 */
export const temaConsulta = pgEnum("tema_consulta", TEMAS);

/**
 * Que funcion del sitio consumio el modelo de lenguaje. Las tres escriben en
 * la misma tabla `chat_consultas` para tener el costo en un solo lugar.
 */
export const origenConsulta = pgEnum("origen_consulta", [
  "chat",
  "asistente",
  "informe",
]);

/**
 * Que se hizo sobre una idea en la bandeja de revision (tabla `revisiones`).
 *
 * `presupuesto` audita el monto asignado al proyecto (`ideas.presupuesto_total`):
 * es plata publica, asi que el cambio deja fila con el monto anterior y el
 * nuevo, igual que un cambio de estado. Valor agregado en la migracion 0003.
 */
export const accionRevision = pgEnum("accion_revision", [
  "evaluacion",
  "publicacion",
  "despublicacion",
  "proclamacion",
  "reapertura",
  "presupuesto",
  // Se pidio un informe de impacto (ver `informes_impacto`). Queda en el
  // historial de la idea aunque no cambie nada: es plata publica y conviene
  // saber que hubo un analisis automatico de por medio. Valor agregado en 0006.
  "informe",
  // Valores agregados en 0012, con la carga y la correccion desde el panel:
  // `alta` es una idea que cargo el equipo (asamblea, oficina, mail);
  // `correccion` un cambio de texto, categoria, ubicacion o integracion, con el
  // antes y el despues; `descarte` el paso a "descartado", con su motivo.
  "alta",
  "correccion",
  "descarte",
]);

/**
 * Cambios sobre las cuentas del backoffice (tabla `bitacora_equipo`).
 * `eliminacion` es el borrado de una cuenta que ya estaba desactivada: la fila
 * de la bitacora conserva el correo, y las FK que apuntaban a la cuenta pasan a
 * null (todas son `onDelete: "set null"` y guardan el nombre aparte).
 */
export const accionEquipo = pgEnum("accion_equipo", [
  "alta",
  "cambio_rol",
  "desactivacion",
  "reactivacion",
  "cambio_password",
  "eliminacion",
]);

/**
 * Cambios que afectan al sistema o al contenido publico (tabla
 * `bitacora_sistema`). Un valor por cada accion del panel que los produce, para
 * que el listado se pueda filtrar por lo que la persona fue a hacer.
 */
export const accionSistema = pgEnum("accion_sistema", [
  "cambio_etapa",
  "edicion_creada",
  "edicion_editada",
  "edicion_activada",
  "hito_guardado",
  "hito_borrado",
  "texto_guardado",
  "novedad_creada",
  "avance_creado",
  "avance_borrado",
  // Valores agregados en 0012, con la pantalla de contenido.
  "novedad_editada",
  "faq_guardada",
  "faq_borrada",
]);

/**
 * Sobre que se actuo. Es un enum y no texto libre para que el filtro del
 * listado no pueda pedir una entidad que no existe; sumar una entidad nueva
 * pide una migracion, que es exactamente la friccion que se busca.
 */
export const entidadSistema = pgEnum("entidad_sistema", [
  "edicion",
  "hito",
  "texto",
  "novedad",
  "avance",
  // Agregado en 0012: las preguntas frecuentes se editan desde el panel.
  "faq",
]);

// ---------------------------------------------------------------------------
// Geografia y taxonomia
// ---------------------------------------------------------------------------

export const distritos = pgTable("distritos", {
  id: integer("id").primaryKey(),
  numero: smallint("numero").notNull().unique(),
  nombre: text("nombre").notNull(),
  /**
   * Geometria oficial del distrito como GeoJSON (MultiPolygon, EPSG:4326).
   * El point-in-polygon se resuelve en la aplicacion (src/lib/geo.ts); la
   * misma geometria se sirve estatica en /geo/distritos.geojson.
   */
  geojson: jsonb("geojson").notNull(),
  centroideLat: numeric("centroide_lat", { precision: 10, scale: 7 }).notNull(),
  centroideLon: numeric("centroide_lon", { precision: 10, scale: 7 }).notNull(),
  /** Barrios de referencia, para que el vecino se ubique sin mirar el mapa. */
  referencia: text("referencia"),
}).enableRLS();

export const categorias = pgTable("categorias", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 60 }).notNull().unique(),
  nombre: text("nombre").notNull(),
  descripcion: text("descripcion").notNull(),
  /** Color de la categoria en mapas y tarjetas (hex). */
  color: varchar("color", { length: 7 }).notNull(),
  orden: smallint("orden").notNull().default(0),
}).enableRLS();

export const ediciones = pgTable(
  "ediciones",
  {
    id: serial("id").primaryKey(),
    anio: smallint("anio").notNull().unique(),
    etapa: etapaEdicion("etapa").notNull().default("ideas"),
    /** Monto total del programa para esa edicion, en pesos. */
    presupuestoTotal: numeric("presupuesto_total", { precision: 14, scale: 2 }),
    ideasDesde: date("ideas_desde"),
    ideasHasta: date("ideas_hasta"),
    votacionDesde: date("votacion_desde"),
    votacionHasta: date("votacion_hasta"),
    activa: boolean("activa").notNull().default(false),
  },
  // Invariante del sitio: hay como maximo una edicion activa. El indice
  // parcial lo garantiza en la base y no solo en el codigo que la activa.
  (t) => [uniqueIndex("ediciones_una_activa_idx").on(t.activa).where(sql`${t.activa}`)],
).enableRLS();

// ---------------------------------------------------------------------------
// Ideas y proyectos
// ---------------------------------------------------------------------------

export const ideas = pgTable(
  "ideas",
  {
    id: serial("id").primaryKey(),
    edicionId: integer("edicion_id")
      .notNull()
      .references(() => ediciones.id, { onDelete: "restrict" }),
    distritoId: integer("distrito_id").references(() => distritos.id, {
      onDelete: "restrict",
    }),
    categoriaId: integer("categoria_id").references(() => categorias.id, {
      onDelete: "restrict",
    }),

    /** Numero identificador municipal de la idea dentro de la edicion. */
    numero: integer("numero"),
    titulo: text("titulo").notNull(),
    slug: varchar("slug", { length: 180 }).notNull(),
    barrio: text("barrio"),
    /** Barrio en minusculas y sin tildes, para buscar sin extension unaccent. */
    barrioNormalizado: text("barrio_normalizado"),

    problema: text("problema"),
    solucion: text("solucion"),
    beneficios: text("beneficios"),
    /**
     * "¿Dónde ocurre?" del formulario 2026: calles, esquina, altura o un punto
     * cercano, escrito por la persona. Complementa el punto del mapa (que es el
     * que decide el distrito) y es publico como el barrio: describe el lugar de
     * la obra, no a nadie. Agregada en 0016.
     */
    referenciasUbicacion: text("referencias_ubicacion"),
    /**
     * La organizacion en cuyo nombre se presenta, o null si la presenta una
     * persona a titulo propio ("¿Presenta esta propuesta en nombre de una
     * organizacion?"). Solo el nombre: el domicilio de la organizacion queda en
     * el papel. No es publico. Agregada en 0016.
     */
    organizacion: text("organizacion"),
    /**
     * Presupuesto que estima el equipo al evaluar la idea, en pesos. No es el
     * monto de la obra (`presupuesto_total`, que se carga cuando gana y se
     * ejecuta): es el numero con el que se ordena y se compara en el panel.
     * Null hasta que alguien lo estima. No es publico. Agregada en 0016.
     */
    presupuestoEstimado: numeric("presupuesto_estimado", { precision: 14, scale: 2 }),

    lat: numeric("lat", { precision: 10, scale: 7 }),
    lon: numeric("lon", { precision: 10, scale: 7 }),
    /** true cuando el punto es el centroide del distrito y no la ubicacion real. */
    ubicacionAproximada: boolean("ubicacion_aproximada")
      .notNull()
      .default(false),

    estado: estadoIdea("estado").notNull().default("pendiente"),
    /** Devolucion tecnica publica: por que es factible o no. */
    motivoEstado: text("motivo_estado"),
    /** Cuando la idea se fusiono con otra, apunta a la idea final. */
    integradaEnId: integer("integrada_en_id").references((): AnyPgColumn => ideas.id, {
      onDelete: "set null",
    }),
    /** Cuando cambio el estado por ultima vez, y quien lo cambio. */
    estadoActualizadoEn: timestamp("estado_actualizado_en", { withTimezone: true }),
    revisadoPorId: integer("revisado_por_id").references(() => admins.id, {
      onDelete: "set null",
    }),

    votos: integer("votos").notNull().default(0),
    ganador: boolean("ganador").notNull().default(false),

    presupuestoTotal: numeric("presupuesto_total", {
      precision: 14,
      scale: 2,
    }),
    estadoPresupuesto: estadoPresupuesto("estado_presupuesto")
      .notNull()
      .default("sin_asignar"),
    montoPreparacion: numeric("monto_preparacion", { precision: 14, scale: 2 }),
    montoContratacion: numeric("monto_contratacion", {
      precision: 14,
      scale: 2,
    }),
    montoEjecucion: numeric("monto_ejecucion", { precision: 14, scale: 2 }),
    montoFinalizado: numeric("monto_finalizado", { precision: 14, scale: 2 }),

    canal: canalCarga("canal").notNull().default("web"),
    /**
     * De donde vino, cuando no fue el formulario web: "Asamblea del distrito 7,
     * 12/10/2026", "Mesa de entradas", "Mail al programa". Lo escribe el equipo
     * al cargarla desde el panel; no es publico. Agregado en 0012.
     */
    canalDetalle: text("canal_detalle"),
    autorNombre: text("autor_nombre"),
    /**
     * La persona del padron que presento la idea desde el sitio, ingresando con
     * CIDITUC (src/app/api/ideas/route.ts). Desde entonces el nombre del autor
     * sale de su cuenta y no se escribe a mano. Es el vinculo con `votantes`, que
     * guarda el DNI solo hasheado: de aca no se llega a ningun dato en claro.
     * Sirve para saber que ideas presento cada persona (un "Mis ideas", un
     * tope por persona). Null en lo cargado por el equipo, en lo migrado, en lo
     * presentado antes de 0014 y en lo del modo prueba; queda en null si la
     * fila del padron se borra.
     */
    votanteId: integer("votante_id").references((): AnyPgColumn => votantes.id, {
      onDelete: "set null",
    }),
    /**
     * Contacto del autor. Se guarda SOLO si la persona marco la casilla de
     * avisos, con la finalidad declarada de contarle como sigue su idea. No es
     * un dato publico: ninguna consulta del sitio ni del chatbot lo devuelve.
     * (El telefono va aparte, en `autorTelefono`.)
     */
    autorEmail: text("autor_email"),
    /**
     * Un telefono de contacto, opcional, para que el equipo pueda consultar
     * algo de la propuesta. Volvio en 0016 con el formulario 2026 (0002 lo
     * habia sacado porque no lo leia nadie): ahora lo lee el equipo desde la
     * ficha del panel y ninguna consulta publica ni el chat lo devuelven. Se
     * borra con el resto del contacto al cerrar la edicion
     * (`npm run purgar-contactos`).
     */
    autorTelefono: varchar("autor_telefono", { length: 30 }),
    /**
     * DNI de quien presento la idea en PAPEL, solo hasheado con `hashearDni`
     * (src/lib/empadronamiento.ts, la misma pimienta que `votantes.dni_hash`).
     * Sirve para atar la idea al padron: si la persona ya estaba empadronada se
     * completa `votante_id`, y si entra despues con CIDITUC el hash coincide.
     * El DNI en claro no se guarda nunca. Null en lo presentado por el sitio
     * (ahi el vinculo es `votante_id`). Agregada en 0016.
     */
    autorDniHash: varchar("autor_dni_hash", { length: 64 }),
    /** Consentimiento explicito para recibir avisos, y cuando se dio. */
    autorAvisos: boolean("autor_avisos").notNull().default(false),
    autorAvisosEn: timestamp("autor_avisos_en", { withTimezone: true }),
    /** Version del texto de consentimiento que la persona acepto. */
    autorAvisosVersion: varchar("autor_avisos_version", { length: 20 }),
    /** Cuando se borro el contacto (al cerrar la edicion). */
    contactoPurgadoEn: timestamp("contacto_purgado_en", { withTimezone: true }),
    /** Usuario del sistema anterior o del backoffice que cargo la idea. */
    cargadoPor: text("cargado_por"),

    /** Titulo tal como vino del sitio anterior, para auditar la limpieza. */
    tituloOriginal: text("titulo_original"),
    /** Coordenada tal como estaba cargada en el sitio anterior. */
    coordenadasOriginales: text("coordenadas_originales"),
    /** Notas de la migracion: duplicados, campos corridos, datos faltantes. */
    notasMigracion: jsonb("notas_migracion").$type<string[]>(),

    publicada: boolean("publicada").notNull().default(true),
    fecha: date("fecha"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("ideas_edicion_slug_idx").on(t.edicionId, t.slug),
    index("ideas_distrito_idx").on(t.distritoId),
    index("ideas_estado_idx").on(t.estado),
    index("ideas_edicion_idx").on(t.edicionId),
    // Orden de la bandeja de revision: por edicion, estado y antiguedad.
    index("ideas_bandeja_idx").on(t.edicionId, t.estado, t.createdAt),
    // Las ideas de una persona, y el borrado de una fila del padron sin
    // recorrer la tabla entera para poner el null.
    index("ideas_votante_idx").on(t.votanteId),
    // El numero es el identificador que el vecino ve: no puede repetirse
    // dentro de una edicion. Verificado: las 100 ideas de 2025 ya lo cumplen.
    uniqueIndex("ideas_edicion_numero_idx").on(t.edicionId, t.numero),
    /**
     * Un distrito, un ganador. Es la regla central del programa: cada distrito
     * elige un proyecto y ese proyecto entra al presupuesto del ano siguiente.
     *
     * Hasta ahora vivia solo en el codigo de `proclamarGanador`. Ahora la
     * garantiza la base, que es lo unico que no se puede saltear con un bug, un
     * script o una carga a mano. Se pudo agregar recien cuando el checkbox
     * "Ganadora" salio del formulario viejo y `proclamarGanador` quedo como
     * unico escritor de la columna.
     *
     * Verificado antes de aplicarlo: los 19 ganadores de 2025 son uno por
     * distrito, ninguno sin distrito asignado.
     */
    uniqueIndex("ideas_un_ganador_por_distrito_idx")
      .on(t.edicionId, t.distritoId)
      .where(sql`${t.ganador}`),
  ],
).enableRLS();

/**
 * Historial de la revision de cada idea. Es append-only: no se edita ni se
 * borra. Existe para poder responder quien cambio un estado, cuando y con que
 * devolucion, que es lo que hace defendible el proceso frente al vecino.
 */
export const revisiones = pgTable(
  "revisiones",
  {
    id: serial("id").primaryKey(),
    ideaId: integer("idea_id")
      .notNull()
      .references(() => ideas.id, { onDelete: "cascade" }),
    /** Queda en null si despues se borra la cuenta: el registro no se pierde. */
    adminId: integer("admin_id").references(() => admins.id, { onDelete: "set null" }),
    /** Copia del nombre de quien reviso, para que el historial se lea solo. */
    adminNombre: text("admin_nombre").notNull(),
    accion: accionRevision("accion").notNull(),
    estadoAnterior: estadoIdea("estado_anterior"),
    estadoNuevo: estadoIdea("estado_nuevo"),
    /** La devolucion tal como quedo, o el motivo de publicar/despublicar. */
    nota: text("nota"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("revisiones_idea_idx").on(t.ideaId, t.createdAt)],
).enableRLS();

/**
 * Informe de impacto de una idea, generado por el modelo a pedido del equipo.
 *
 * Es un INSUMO INTERNO, no una decision y no una devolucion. Reglas que el
 * codigo sostiene y conviene no aflojar:
 *
 *  - No toca `ideas.estado`: la IA no aprueba ni rechaza nada.
 *  - No toca `ideas.motivo_estado`. Esa columna es la devolucion que lee el
 *    vecino y su unico camino de escritura auditado es `evaluarIdea`. El
 *    informe puede PROPONER un texto (`borradorDevolucion`), pero para que se
 *    publique una persona tiene que copiarlo, editarlo y guardarlo con la
 *    accion de siempre, que deja su fila en `revisiones` con su nombre.
 *  - Guarda con que modelo y a que costo se genero: es plata publica.
 *
 * Se guarda un informe por idea (el ultimo). Regenerar reemplaza, y la fila de
 * `revisiones` deja el rastro de cada pedido.
 */
export const informesImpacto = pgTable("informes_impacto", {
  id: serial("id").primaryKey(),
  ideaId: integer("idea_id")
    .notNull()
    .unique()
    .references(() => ideas.id, { onDelete: "cascade" }),

  /** Que propone la idea, en una linea, segun el texto que cargo el vecino. */
  resumen: text("resumen").notNull(),
  impactoPositivo: jsonb("impacto_positivo").$type<string[]>().notNull(),
  riesgos: jsonb("riesgos").$type<string[]>().notNull(),
  /** Las preguntas que el equipo deberia responder antes de decidir. */
  preguntas: jsonb("preguntas").$type<string[]>().notNull(),
  /** Si entra en la categoria elegida y si parece competencia municipal. */
  encuadre: text("encuadre"),
  /** Texto sugerido para la devolucion. Nadie lo publica sin editarlo. */
  borradorDevolucion: text("borrador_devolucion"),

  modelo: varchar("modelo", { length: 80 }).notNull(),
  tokensEntrada: integer("tokens_entrada"),
  tokensSalida: integer("tokens_salida"),
  ms: integer("ms"),

  /** Queda en null si se borra la cuenta: el informe no se pierde. */
  pedidoPorId: integer("pedido_por_id").references(() => admins.id, {
    onDelete: "set null",
  }),
  pedidoPorNombre: text("pedido_por_nombre").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/** Historial publico de ejecucion de un proyecto ganador. */
export const avances = pgTable(
  "avances",
  {
    id: serial("id").primaryKey(),
    ideaId: integer("idea_id")
      .notNull()
      .references(() => ideas.id, { onDelete: "cascade" }),
    fecha: date("fecha").notNull(),
    etapa: estadoPresupuesto("etapa").notNull(),
    titulo: text("titulo").notNull(),
    descripcion: text("descripcion"),
    monto: numeric("monto", { precision: 14, scale: 2 }),
    porcentaje: smallint("porcentaje"),
    fotoUrl: text("foto_url"),
    /**
     * Un link publico que respalda el avance: el boletin oficial, el pliego de
     * la licitacion, una nota. Solo https (lo valida `crearAvance`).
     */
    enlace: text("enlace"),
    publicado: boolean("publicado").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("avances_idea_idx").on(t.ideaId)],
).enableRLS();

// ---------------------------------------------------------------------------
// Padron y votacion
// ---------------------------------------------------------------------------

export const votantes = pgTable(
  "votantes",
  {
    id: serial("id").primaryKey(),
    /**
     * sha256(dni + DNI_PEPPER), ver `hashearDni` en src/lib/empadronamiento.ts.
     * El DNI en claro no se guarda nunca.
     */
    dniHash: varchar("dni_hash", { length: 64 }).notNull().unique(),
    /** Ultimos 3 digitos, solo para que la mesa de ayuda pueda identificar. */
    dniCola: varchar("dni_cola", { length: 3 }),
    nombre: text("nombre"),
    distritoId: integer("distrito_id").references(() => distritos.id),
    /** "cidituc" o "dev". */
    proveedor: varchar("proveedor", { length: 30 }).notNull(),
    /** Id de la persona en el proveedor (CIDITUC: `persona.id`). Null en "dev". */
    proveedorSub: text("proveedor_sub"),
    verificado: boolean("verificado").notNull().default(false),
    /**
     * Cuando la persona DECLARO su distrito en /votar, tildando "Declaro que
     * vivo en el distrito N". Null si el distrito vino de otro lado (el login
     * de prueba, un padron precargado) o si todavia no lo eligio. Es lo que
     * permite contar, en el informe de la votacion, cuantos votos salieron de
     * un distrito declarado por la persona. Si lo cambia antes de votar, vale
     * la ultima declaracion. Del domicilio no se guarda nada: ni la direccion
     * ni el punto del mapa salen del navegador. Agregada en 0013.
     */
    distritoDeclaradoEn: timestamp("distrito_declarado_en", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("votantes_distrito_idx").on(t.distritoId),
    /**
     * Una cuenta del proveedor, un votante. El unique de `dni_hash` no alcanza
     * solo: si el hash del mismo DNI cambia (se cambio DNI_PEPPER, o CIDITUC
     * corrigio el documento de la cuenta), la misma persona entraria como
     * votante NUEVO y podria votar otra vez en la misma edicion. Con este
     * indice ese alta rebota y `empadronar` lo informa, en lugar de abrir un
     * segundo lugar en el padron.
     *
     * Parcial sobre `proveedor_sub IS NOT NULL` porque el login "dev" no tiene
     * sub: sus filas no identifican a nadie y no entran en la regla.
     */
    uniqueIndex("votantes_proveedor_sub_idx")
      .on(t.proveedor, t.proveedorSub)
      .where(sql`${t.proveedorSub} IS NOT NULL`),
  ],
).enableRLS();

export const votos = pgTable(
  "votos",
  {
    id: serial("id").primaryKey(),
    edicionId: integer("edicion_id")
      .notNull()
      .references(() => ediciones.id, { onDelete: "restrict" }),
    votanteId: integer("votante_id")
      .notNull()
      .references(() => votantes.id, { onDelete: "restrict" }),
    ideaId: integer("idea_id")
      .notNull()
      .references(() => ideas.id, { onDelete: "restrict" }),
    distritoId: integer("distrito_id")
      .notNull()
      .references(() => distritos.id, { onDelete: "restrict" }),
    ipHash: varchar("ip_hash", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Regla del reglamento: 1 voto por persona por edicion.
    unique("votos_una_persona_un_voto").on(t.edicionId, t.votanteId),
    index("votos_idea_idx").on(t.ideaId),
    // Series y participacion del tablero: por fecha y por distrito.
    index("votos_edicion_fecha_idx").on(t.edicionId, t.createdAt),
    index("votos_edicion_distrito_idx").on(t.edicionId, t.distritoId),
  ],
).enableRLS();

/**
 * Padron con el que las mesas controlan la votacion presencial. Lo entrego la
 * Direccion de Centros Vecinales en diciembre de 2026: es el padron electoral
 * de la ciudad. De cada persona se guarda SOLO el hash del DNI (el mismo de
 * `votantes`, con DNI_PEPPER) y el circuito electoral: ni el nombre, ni el
 * domicilio, ni el sexo entran a la base. La mesa tiene el DNI fisico en la
 * mano para ver quien es y donde vive.
 *
 * El circuito NO es el distrito del programa (son 47 circuitos y 20
 * distritos): queda guardado por si el programa entrega la equivalencia.
 * Se carga con `scripts/cargar-padron.ts`. Agregada en 0018.
 */
export const padron = pgTable("padron", {
  dniHash: varchar("dni_hash", { length: 64 }).primaryKey(),
  circuito: varchar("circuito", { length: 10 }),
}).enableRLS();

/**
 * Quien ya voto en la votacion presencial: una fila por persona y edicion, que
 * la mesa escribe ANTES de entregar la boleta. Es lo que impide votar dos veces
 * o en dos distritos: el segundo intento, en cualquier mesa, rebota contra el
 * unique y la pantalla dice en que distrito y a que hora fue el primero.
 *
 * No dice a quien voto (el voto es en papel y secreto) ni guarda el DNI en
 * claro: el hash y los ultimos 3 digitos, para que la mesa confirme que tipeo
 * bien. `enPadron = false` es alguien que no figura en el padron y la mesa
 * dejo votar igual (extranjeros con residencia, mudanzas): queda contado
 * aparte. No se edita ni se borra desde el panel. Agregada en 0018.
 */
export const constanciasDeVoto = pgTable(
  "constancias_de_voto",
  {
    id: serial("id").primaryKey(),
    edicionId: integer("edicion_id")
      .notNull()
      .references(() => ediciones.id, { onDelete: "restrict" }),
    dniHash: varchar("dni_hash", { length: 64 }).notNull(),
    dniCola: varchar("dni_cola", { length: 3 }).notNull(),
    distritoId: integer("distrito_id")
      .notNull()
      .references(() => distritos.id, { onDelete: "restrict" }),
    enPadron: boolean("en_padron").notNull(),
    /** Quien lo registro en la mesa. El nombre queda aunque la cuenta se borre. */
    adminId: integer("admin_id").references(() => admins.id, { onDelete: "set null" }),
    adminNombre: text("admin_nombre").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("constancias_una_persona_un_voto").on(t.edicionId, t.dniHash),
    index("constancias_edicion_distrito_idx").on(t.edicionId, t.distritoId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// Backoffice y contenido editable
// ---------------------------------------------------------------------------

export const admins = pgTable("admins", {
  id: serial("id").primaryKey(),
  email: varchar("email", { length: 200 }).notNull().unique(),
  nombre: text("nombre").notNull(),
  /** scrypt: sal:hash en hexadecimal (ver src/lib/password.ts). */
  passwordHash: text("password_hash").notNull(),
  rol: rolAdmin("rol").notNull().default("moderador"),
  activo: boolean("activo").notNull().default(true),
  /**
   * true cuando la contrasena la eligio otra persona al crear la cuenta: el
   * panel obliga a cambiarla antes de dejar hacer cualquier otra cosa.
   */
  debeCambiarPassword: boolean("debe_cambiar_password").notNull().default(false),
  /**
   * Version de las sesiones de la cuenta. Va dentro del JWT y cada pedido del
   * panel la compara con la de la base: subirla corta TODAS las sesiones
   * abiertas de esa persona. Se sube al desactivar la cuenta, al cambiarle el
   * rol y al cambiar la contrasena (la propia o una provisoria). Sin esto, una
   * cuenta dada de baja seguia leyendo el panel hasta que vencia la cookie
   * (12 h). Agregada en 0012.
   */
  versionSesion: integer("version_sesion").notNull().default(0),
  ultimoIngreso: timestamp("ultimo_ingreso", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}).enableRLS();

/**
 * Bitacora de las cuentas del backoffice: quien dio de alta, cambio de rol o
 * desactivo a quien. Separada de `revisiones` porque audita otra cosa y tiene
 * otra retencion. Tambien append-only.
 */
export const bitacoraEquipo = pgTable(
  "bitacora_equipo",
  {
    id: serial("id").primaryKey(),
    /** Quien hizo el cambio. */
    adminId: integer("admin_id").references(() => admins.id, { onDelete: "set null" }),
    adminNombre: text("admin_nombre").notNull(),
    /** Sobre que cuenta. Se guarda el mail para que el registro sobreviva. */
    objetivoId: integer("objetivo_id").references(() => admins.id, { onDelete: "set null" }),
    objetivoEmail: varchar("objetivo_email", { length: 200 }).notNull(),
    accion: accionEquipo("accion").notNull(),
    rolAnterior: rolAdmin("rol_anterior"),
    rolNuevo: rolAdmin("rol_nuevo"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("bitacora_equipo_fecha_idx").on(t.createdAt)],
).enableRLS();

/**
 * Tercera bitacora del backoffice: lo que se le hace al SISTEMA y al contenido
 * publico. `revisiones` audita una idea y `bitacora_equipo` una cuenta; nada
 * cubria los cambios mas consecuentes del panel, que no son ni una cosa ni la
 * otra: la etapa de la edicion activa (define lo que ve todo el sitio y abre o
 * cierra la votacion publica), las fechas y el presupuesto de una edicion, el
 * cronograma, los textos, las novedades y los avances de obra. Todo eso se
 * podia cambiar sin que quedara quien, cuando ni desde que valor.
 *
 * Append-only, igual que las otras dos: una bitacora que se puede editar o
 * borrar no prueba nada. Nada del codigo hace UPDATE ni DELETE sobre esta tabla,
 * y por eso no tiene `updated_at`.
 *
 * `admin_id` queda en null si despues se borra la cuenta (`set null`), pero
 * `admin_nombre` es una copia de texto: el registro sobrevive al borrado y se
 * sigue leyendo sin cruzar tablas. Con el mismo criterio se guardan la entidad,
 * su id y una etiqueta legible ("Edicion 2026", la clave del texto): el id
 * apunta a una fila que puede no existir mas — un hito borrado, por ejemplo —
 * asi que la etiqueta es lo que hace legible el registro para siempre.
 *
 * `valor_anterior` y `valor_nuevo` son texto ya armado para leer, no JSON: el
 * valor de una bitacora es poder decir "paso de X a Y" de un vistazo. Van
 * recortados en el origen (ver `recortarValor` en src/app/admin/acciones.ts):
 * esto audita QUE cambio, no guarda versiones del contenido.
 */
export const bitacoraSistema = pgTable(
  "bitacora_sistema",
  {
    id: serial("id").primaryKey(),
    /** Quien hizo el cambio. */
    adminId: integer("admin_id").references(() => admins.id, { onDelete: "set null" }),
    adminNombre: text("admin_nombre").notNull(),
    accion: accionSistema("accion").notNull(),
    /** Sobre que tipo de cosa se actuo. */
    entidad: entidadSistema("entidad").notNull(),
    /**
     * Id de la fila afectada, cuando existe. Sin clave foranea a proposito: la
     * fila se puede borrar (un hito, un avance) y el registro tiene que quedar
     * igual. `null` cuando la entidad no se identifica por id, como un texto,
     * que se identifica por su clave y va en la etiqueta.
     */
    entidadId: integer("entidad_id"),
    /** Como nombrar lo que se toco sin cruzar tablas. */
    entidadEtiqueta: text("entidad_etiqueta").notNull(),
    /** Como estaba antes. `null` cuando la fila no existia (un alta). */
    valorAnterior: text("valor_anterior"),
    /** Como quedo. `null` cuando la fila se borro. */
    valorNuevo: text("valor_nuevo"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // El listado del panel siempre sale ordenado por fecha descendente y los
  // filtros por accion y entidad se aplican sobre esa lectura: el volumen es de
  // unos cientos de filas por edicion, asi que no necesitan indice propio.
  (t) => [index("bitacora_sistema_fecha_idx").on(t.createdAt)],
).enableRLS();

/** Textos editables del sitio, equivalente al /api/text del sitio anterior. */
export const textos = pgTable("textos", {
  clave: varchar("clave", { length: 100 }).primaryKey(),
  valor: text("valor").notNull(),
  descripcion: text("descripcion"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}).enableRLS();

export const faq = pgTable("faq", {
  id: serial("id").primaryKey(),
  orden: smallint("orden").notNull().default(0),
  pregunta: text("pregunta").notNull(),
  respuesta: text("respuesta").notNull(),
  publicada: boolean("publicada").notNull().default(true),
}).enableRLS();

export const novedades = pgTable("novedades", {
  id: serial("id").primaryKey(),
  titulo: text("titulo").notNull(),
  slug: varchar("slug", { length: 180 }).notNull().unique(),
  copete: text("copete"),
  cuerpo: text("cuerpo").notNull(),
  fecha: date("fecha").notNull(),
  distritoId: integer("distrito_id").references(() => distritos.id),
  imagenUrl: text("imagen_url"),
  publicada: boolean("publicada").notNull().default(true),
}).enableRLS();

/** Cronograma de la edicion, para la home y el chatbot. */
export const hitos = pgTable("hitos", {
  id: serial("id").primaryKey(),
  edicionId: integer("edicion_id")
    .notNull()
    .references(() => ediciones.id, { onDelete: "cascade" }),
  orden: smallint("orden").notNull().default(0),
  titulo: text("titulo").notNull(),
  detalle: text("detalle"),
  desde: date("desde"),
  hasta: date("hasta"),
  etapa: etapaEdicion("etapa"),
}).enableRLS();

/**
 * Registro de consultas al chatbot. Sirve para dos cosas: medir que pregunta
 * la gente (insumo real para el municipio) y auditar el costo en tokens.
 * No guarda datos personales ni la IP en claro.
 */
export const chatConsultas = pgTable(
  "chat_consultas",
  {
    id: serial("id").primaryKey(),
    /**
     * Que funcion del sitio hizo la consulta: el chat publico, el asistente que
     * ayuda al vecino a escribir su idea o el informe de impacto del panel. Son
     * usos y costos muy distintos y sin esta columna quedan indistinguibles.
     *
     * El panel ya no tiene pantalla que muestre esta tabla (/admin/consultas se
     * borro), asi que hoy la unica forma de leerla es consultando la base.
     */
    origen: origenConsulta("origen").notNull().default("chat"),
    pregunta: text("pregunta").notNull(),
    /**
     * La pregunta en minusculas, sin tildes y sin signos, para poder AGRUPAR.
     * "¿Cómo voto?" y "como voto" son la misma pregunta y tienen que contar como
     * una sola; sin esta columna cada forma de escribirla es una fila distinta y
     * no se ve que es lo que la gente pregunta de verdad.
     *
     * Se guarda calculada al registrar la consulta (`claveDePregunta` en
     * src/lib/texto.ts) y no se calcula al leer, porque la base no tiene la
     * extension unaccent y no se va a agregar (ver CLAUDE.md).
     *
     * Se llena SOLO cuando `origen = 'chat'`. En las otras dos funciones el campo
     * `pregunta` no es la pregunta de una persona: el asistente de carga guarda el
     * texto de la propuesta y el informe de impacto guarda el pedido del panel.
     * Agruparlos no significa nada y ensuciaria el recuento. NULL aca quiere decir
     * "esto no es una pregunta, no lo agrupes".
     */
    preguntaNormalizada: text("pregunta_normalizada"),
    respuesta: text("respuesta"),
    herramientas: jsonb("herramientas").$type<string[]>(),
    /** Tema en el que la clasifico src/lib/chat-temas.ts. */
    tema: temaConsulta("tema").notNull().default("otro"),
    /**
     * Si la persona se fue con lo que vino a buscar. Es el dato mas valioso del
     * panel: una consulta sin resolver es contenido que le falta al sitio. Lo
     * decide `consultaResuelta` en src/lib/chat-temas.ts, que mira si alguna
     * herramienta trajo datos y, cuando no hubo herramientas, si la respuesta
     * admite que el dato no esta.
     */
    resuelta: boolean("resuelta").notNull().default(false),
    modelo: varchar("modelo", { length: 60 }),
    tokensEntrada: integer("tokens_entrada"),
    tokensSalida: integer("tokens_salida"),
    cacheLectura: integer("cache_lectura"),
    ms: integer("ms"),
    ipHash: varchar("ip_hash", { length: 64 }),
    ok: boolean("ok").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Las tres lecturas del panel: el listado y la serie por dia salen por
    // fecha, el reparto por tema agrupa por tema dentro de una ventana, y las
    // preguntas sin resolver son pocas sobre muchas (indice parcial).
    index("chat_consultas_fecha_idx").on(t.createdAt),
    index("chat_consultas_tema_fecha_idx").on(t.tema, t.createdAt),
    index("chat_consultas_sin_resolver_idx")
      .on(t.createdAt)
      .where(sql`NOT ${t.resuelta}`),
  ],
).enableRLS();

/** Contador simple para limitar abuso por IP sin depender de Redis. */
export const rateLimit = pgTable("rate_limit", {
  clave: varchar("clave", { length: 120 }).primaryKey(),
  contador: integer("contador").notNull().default(0),
  ventanaDesde: timestamp("ventana_desde", { withTimezone: true })
    .notNull()
    .default(sql`now()`),
}).enableRLS();
