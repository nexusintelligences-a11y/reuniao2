import { sql } from "drizzle-orm";
import { pgTable, text, varchar, uuid, timestamp, integer, jsonb, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
});

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  nome: text("nome").notNull(),
  slug: text("slug").unique().notNull(),
  email: text("email"),
  telefone: text("telefone"),
  logoUrl: text("logo_url"),
  configuracoes: jsonb("configuracoes").default({
    horario_comercial: { inicio: "09:00", fim: "18:00" },
    duracao_padrao: 30,
    cores: { primaria: "#3B82F6", secundaria: "#1E40AF" }
  }),
  token100ms: text("token_100ms"),
  appAccessKey: text("app_access_key"),
  appSecret: text("app_secret"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at"),
}, (table) => [
  index("tenants_slug_idx").on(table.slug),
]);

export const usuariosTenant = pgTable("usuarios_tenant", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid("tenant_id").references(() => tenants.id).notNull(),
  userId: varchar("user_id").references(() => users.id),
  nome: text("nome").notNull(),
  email: text("email").notNull(),
  telefone: text("telefone"),
  role: text("role").default("user"),
  avatarUrl: text("avatar_url"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("usuarios_tenant_tenant_idx").on(table.tenantId),
  index("usuarios_tenant_user_idx").on(table.userId),
  index("usuarios_tenant_email_idx").on(table.email),
]);

export const reunioes = pgTable("reunioes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  tenantId: uuid("tenant_id").references(() => tenants.id).notNull(),
  usuarioId: uuid("usuario_id").references(() => usuariosTenant.id),
  nome: text("nome"),
  email: text("email"),
  telefone: text("telefone"),
  titulo: text("titulo"),
  descricao: text("descricao"),
  dataInicio: timestamp("data_inicio").notNull(),
  dataFim: timestamp("data_fim").notNull(),
  duracao: integer("duracao"),
  roomId100ms: text("room_id_100ms").unique(),
  roomCode100ms: text("room_code_100ms"),
  linkReuniao: text("link_reuniao"),
  status: text("status").default("agendada"),
  participantes: jsonb("participantes").default([]),
  gravacaoUrl: text("gravacao_url"),
  metadata: jsonb("metadata").default({}),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at"),
}, (table) => [
  index("reunioes_tenant_idx").on(table.tenantId),
  index("reunioes_usuario_idx").on(table.usuarioId),
  index("reunioes_data_inicio_idx").on(table.dataInicio),
  index("reunioes_status_idx").on(table.status),
  index("reunioes_room_id_idx").on(table.roomId100ms),
]);

export const transcricoes = pgTable("transcricoes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  reuniaoId: uuid("reuniao_id").references(() => reunioes.id).notNull(),
  tenantId: uuid("tenant_id").references(() => tenants.id).notNull(),
  transcricaoCompleta: text("transcricao_completa"),
  resumo: text("resumo"),
  topicos: jsonb("topicos"),
  acoes: jsonb("acoes"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("transcricoes_reuniao_idx").on(table.reuniaoId),
  index("transcricoes_tenant_idx").on(table.tenantId),
]);

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
});

export const insertTenantSchema = createInsertSchema(tenants).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertUsuarioTenantSchema = createInsertSchema(usuariosTenant).omit({
  id: true,
  createdAt: true,
});

export const insertReuniaoSchema = createInsertSchema(reunioes).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertTranscricaoSchema = createInsertSchema(transcricoes).omit({
  id: true,
  createdAt: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

export type InsertTenant = z.infer<typeof insertTenantSchema>;
export type Tenant = typeof tenants.$inferSelect;

export type InsertUsuarioTenant = z.infer<typeof insertUsuarioTenantSchema>;
export type UsuarioTenant = typeof usuariosTenant.$inferSelect;

export type InsertReuniao = z.infer<typeof insertReuniaoSchema>;
export type Reuniao = typeof reunioes.$inferSelect;

export type InsertTranscricao = z.infer<typeof insertTranscricaoSchema>;
export type Transcricao = typeof transcricoes.$inferSelect;
