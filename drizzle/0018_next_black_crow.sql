CREATE TABLE "constancias_de_voto" (
	"id" serial PRIMARY KEY NOT NULL,
	"edicion_id" integer NOT NULL,
	"dni_hash" varchar(64) NOT NULL,
	"dni_cola" varchar(3) NOT NULL,
	"distrito_id" integer NOT NULL,
	"en_padron" boolean NOT NULL,
	"admin_id" integer,
	"admin_nombre" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "constancias_una_persona_un_voto" UNIQUE("edicion_id","dni_hash")
);
--> statement-breakpoint
ALTER TABLE "constancias_de_voto" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "padron" (
	"dni_hash" varchar(64) PRIMARY KEY NOT NULL,
	"circuito" varchar(10)
);
--> statement-breakpoint
ALTER TABLE "padron" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "constancias_de_voto" ADD CONSTRAINT "constancias_de_voto_edicion_id_ediciones_id_fk" FOREIGN KEY ("edicion_id") REFERENCES "public"."ediciones"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "constancias_de_voto" ADD CONSTRAINT "constancias_de_voto_distrito_id_distritos_id_fk" FOREIGN KEY ("distrito_id") REFERENCES "public"."distritos"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "constancias_de_voto" ADD CONSTRAINT "constancias_de_voto_admin_id_admins_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."admins"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "constancias_edicion_distrito_idx" ON "constancias_de_voto" USING btree ("edicion_id","distrito_id");