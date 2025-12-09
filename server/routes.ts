import type { Express, Request, Response } from "express";
import { createServer, type Server } from "http";
import { db } from "./db";
import { users, tenants, usuariosTenant, reunioes, transcricoes } from "@shared/schema";
import { eq, and, gte, lte } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { requireAuth, generateToken, autoAuth } from "./middlewares/auth";
import { requireTenant } from "./middlewares/tenant";
import { criarSala, gerarTokenParticipante, desativarSala } from "./services/hms100ms";
import { notificarReuniaoAgendada, notificarReuniaoIniciada, notificarReuniaoFinalizada } from "./services/n8n";
import { initializeDefaultTenantAndUser } from "./services/init";

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  // Initialize default tenant and user on startup
  await initializeDefaultTenantAndUser();

  // ==================== AUTO LOGIN (No auth required) ====================

  // GET /api/auth/auto-login - Auto login with default user
  app.get("/api/auth/auto-login", async (req: Request, res: Response) => {
    try {
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.username, 'admin@meetflow.local'))
        .limit(1);

      if (!user) {
        return res.status(404).json({ message: "Usuário padrão não encontrado" });
      }

      const [usuarioTenant] = await db
        .select()
        .from(usuariosTenant)
        .where(eq(usuariosTenant.userId, user.id))
        .limit(1);

      let tenant = null;
      if (usuarioTenant) {
        const [tenantData] = await db
          .select()
          .from(tenants)
          .where(eq(tenants.id, usuarioTenant.tenantId))
          .limit(1);
        tenant = tenantData;
      }

      const token = generateToken({
        id: user.id,
        username: user.username,
        tenantId: usuarioTenant?.tenantId,
        usuarioTenantId: usuarioTenant?.id,
        role: usuarioTenant?.role || 'admin',
      });

      if (req.session) {
        (req.session as any).token = token;
      }

      return res.json({
        token,
        user: {
          id: user.id,
          username: user.username,
          nome: usuarioTenant?.nome || 'Administrador',
          email: usuarioTenant?.email,
          role: usuarioTenant?.role,
        },
        tenant: tenant ? {
          id: tenant.id,
          nome: tenant.nome,
          slug: tenant.slug,
        } : null,
      });
    } catch (error) {
      console.error("[Auth] Auto login error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // ==================== AUTH ROUTES ====================

  // POST /api/auth/login
  app.post("/api/auth/login", async (req: Request, res: Response) => {
    try {
      const { email, password } = req.body;

      if (!email || !password) {
        return res.status(400).json({ message: "Email e senha são obrigatórios" });
      }

      // Find user by username (email)
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.username, email))
        .limit(1);

      if (!user) {
        return res.status(401).json({ message: "Credenciais inválidas" });
      }

      // Verify password
      const validPassword = await bcrypt.compare(password, user.password);
      if (!validPassword) {
        return res.status(401).json({ message: "Credenciais inválidas" });
      }

      // Find user's tenant association
      const [usuarioTenant] = await db
        .select()
        .from(usuariosTenant)
        .where(eq(usuariosTenant.userId, user.id))
        .limit(1);

      let tenant = null;
      if (usuarioTenant) {
        const [tenantData] = await db
          .select()
          .from(tenants)
          .where(eq(tenants.id, usuarioTenant.tenantId))
          .limit(1);
        tenant = tenantData;
      }

      // Generate token
      const token = generateToken({
        id: user.id,
        username: user.username,
        tenantId: usuarioTenant?.tenantId,
        usuarioTenantId: usuarioTenant?.id,
        role: usuarioTenant?.role || 'user',
      });

      // Store token in session
      if (req.session) {
        (req.session as any).token = token;
      }

      return res.json({
        token,
        user: {
          id: user.id,
          username: user.username,
          nome: usuarioTenant?.nome,
          email: usuarioTenant?.email,
          role: usuarioTenant?.role,
        },
        tenant: tenant ? {
          id: tenant.id,
          nome: tenant.nome,
          slug: tenant.slug,
        } : null,
      });
    } catch (error) {
      console.error("[Auth] Login error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // POST /api/auth/register
  app.post("/api/auth/register", async (req: Request, res: Response) => {
    try {
      const { nome, email, password, nomeEmpresa, slug } = req.body;

      if (!nome || !email || !password || !nomeEmpresa || !slug) {
        return res.status(400).json({ message: "Todos os campos são obrigatórios" });
      }

      // Check if user already exists
      const [existingUser] = await db
        .select()
        .from(users)
        .where(eq(users.username, email))
        .limit(1);

      if (existingUser) {
        return res.status(409).json({ message: "Email já cadastrado" });
      }

      // Check if slug already exists
      const [existingTenant] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.slug, slug))
        .limit(1);

      if (existingTenant) {
        return res.status(409).json({ message: "Slug já está em uso" });
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10);

      // Create user
      const [newUser] = await db
        .insert(users)
        .values({
          username: email,
          password: hashedPassword,
        })
        .returning();

      // Create tenant
      const [newTenant] = await db
        .insert(tenants)
        .values({
          nome: nomeEmpresa,
          slug,
          email,
        })
        .returning();

      // Create usuario_tenant association (admin)
      const [newUsuarioTenant] = await db
        .insert(usuariosTenant)
        .values({
          tenantId: newTenant.id,
          userId: newUser.id,
          nome,
          email,
          role: 'admin',
        })
        .returning();

      // Generate token
      const token = generateToken({
        id: newUser.id,
        username: newUser.username,
        tenantId: newTenant.id,
        usuarioTenantId: newUsuarioTenant.id,
        role: 'admin',
      });

      return res.status(201).json({
        token,
        user: {
          id: newUser.id,
          username: newUser.username,
          nome,
          email,
          role: 'admin',
        },
        tenant: {
          id: newTenant.id,
          nome: newTenant.nome,
          slug: newTenant.slug,
        },
      });
    } catch (error) {
      console.error("[Auth] Register error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // POST /api/auth/logout
  app.post("/api/auth/logout", (req: Request, res: Response) => {
    if (req.session) {
      req.session.destroy((err) => {
        if (err) {
          return res.status(500).json({ message: "Erro ao fazer logout" });
        }
        res.clearCookie('connect.sid');
        return res.json({ message: "Logout realizado com sucesso" });
      });
    } else {
      return res.json({ message: "Logout realizado com sucesso" });
    }
  });

  // GET /api/auth/me
  app.get("/api/auth/me", requireAuth, async (req: Request, res: Response) => {
    try {
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.id, req.user!.id))
        .limit(1);

      if (!user) {
        return res.status(404).json({ message: "Usuário não encontrado" });
      }

      let usuarioTenant = null;
      let tenant = null;

      if (req.user!.usuarioTenantId) {
        const [ut] = await db
          .select()
          .from(usuariosTenant)
          .where(eq(usuariosTenant.id, req.user!.usuarioTenantId))
          .limit(1);
        usuarioTenant = ut;

        if (usuarioTenant) {
          const [t] = await db
            .select()
            .from(tenants)
            .where(eq(tenants.id, usuarioTenant.tenantId))
            .limit(1);
          tenant = t;
        }
      }

      return res.json({
        user: {
          id: user.id,
          username: user.username,
          nome: usuarioTenant?.nome,
          email: usuarioTenant?.email,
          role: usuarioTenant?.role,
        },
        tenant: tenant ? {
          id: tenant.id,
          nome: tenant.nome,
          slug: tenant.slug,
        } : null,
      });
    } catch (error) {
      console.error("[Auth] Get me error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // ==================== TENANT ROUTES ====================

  // GET /api/tenants/me
  app.get("/api/tenants/me", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      return res.json(req.tenant);
    } catch (error) {
      console.error("[Tenant] Get tenant error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // PATCH /api/tenants/me
  app.patch("/api/tenants/me", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const { configuracoes, token100ms, appAccessKey, appSecret, nome, email, telefone, logoUrl } = req.body;

      const updateData: any = { updatedAt: new Date() };
      
      if (configuracoes !== undefined) updateData.configuracoes = configuracoes;
      if (token100ms !== undefined) updateData.token100ms = token100ms;
      if (appAccessKey !== undefined) updateData.appAccessKey = appAccessKey;
      if (appSecret !== undefined) updateData.appSecret = appSecret;
      if (nome !== undefined) updateData.nome = nome;
      if (email !== undefined) updateData.email = email;
      if (telefone !== undefined) updateData.telefone = telefone;
      if (logoUrl !== undefined) updateData.logoUrl = logoUrl;

      const [updatedTenant] = await db
        .update(tenants)
        .set(updateData)
        .where(eq(tenants.id, req.tenant!.id))
        .returning();

      return res.json(updatedTenant);
    } catch (error) {
      console.error("[Tenant] Update tenant error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // GET /api/tenants/usuarios
  app.get("/api/tenants/usuarios", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const usuarios = await db
        .select()
        .from(usuariosTenant)
        .where(eq(usuariosTenant.tenantId, req.tenant!.id));

      return res.json(usuarios);
    } catch (error) {
      console.error("[Tenant] List users error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // POST /api/tenants/usuarios
  app.post("/api/tenants/usuarios", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const { nome, email, telefone, role, password } = req.body;

      if (!nome || !email) {
        return res.status(400).json({ message: "Nome e email são obrigatórios" });
      }

      // Check if email already exists in tenant
      const [existingUsuario] = await db
        .select()
        .from(usuariosTenant)
        .where(and(
          eq(usuariosTenant.tenantId, req.tenant!.id),
          eq(usuariosTenant.email, email)
        ))
        .limit(1);

      if (existingUsuario) {
        return res.status(409).json({ message: "Email já cadastrado neste tenant" });
      }

      let userId = null;

      // If password provided, create a user account
      if (password) {
        const [existingUser] = await db
          .select()
          .from(users)
          .where(eq(users.username, email))
          .limit(1);

        if (existingUser) {
          userId = existingUser.id;
        } else {
          const hashedPassword = await bcrypt.hash(password, 10);
          const [newUser] = await db
            .insert(users)
            .values({
              username: email,
              password: hashedPassword,
            })
            .returning();
          userId = newUser.id;
        }
      }

      const [newUsuario] = await db
        .insert(usuariosTenant)
        .values({
          tenantId: req.tenant!.id,
          userId,
          nome,
          email,
          telefone,
          role: role || 'user',
        })
        .returning();

      return res.status(201).json(newUsuario);
    } catch (error) {
      console.error("[Tenant] Add user error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // ==================== REUNIOES ROUTES ====================

  // GET /api/reunioes
  app.get("/api/reunioes", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const { status, data_inicio, data_fim } = req.query;

      let conditions = [eq(reunioes.tenantId, req.tenant!.id)];

      if (status) {
        conditions.push(eq(reunioes.status, status as string));
      }

      if (data_inicio) {
        conditions.push(gte(reunioes.dataInicio, new Date(data_inicio as string)));
      }

      if (data_fim) {
        conditions.push(lte(reunioes.dataInicio, new Date(data_fim as string)));
      }

      const reunioesList = await db
        .select()
        .from(reunioes)
        .where(and(...conditions))
        .orderBy(reunioes.dataInicio);

      return res.json(reunioesList);
    } catch (error) {
      console.error("[Reunioes] List error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // POST /api/reunioes
  app.post("/api/reunioes", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const { titulo, descricao, dataInicio, dataFim, duracao, nome, email, telefone, participantes } = req.body;

      if (!dataInicio || !dataFim) {
        return res.status(400).json({ message: "Data de início e fim são obrigatórias" });
      }

      const inicio = new Date(dataInicio);
      const fim = new Date(dataFim);

      // Check availability
      const conflitos = await db
        .select()
        .from(reunioes)
        .where(and(
          eq(reunioes.tenantId, req.tenant!.id),
          eq(reunioes.status, 'agendada'),
          lte(reunioes.dataInicio, fim),
          gte(reunioes.dataFim, inicio)
        ));

      if (conflitos.length > 0) {
        return res.status(409).json({ message: "Já existe uma reunião agendada para este horário" });
      }

      let roomId100ms = null;
      let linkReuniao = null;

      // Create 100ms room if credentials are configured
      if (req.tenant!.appAccessKey && req.tenant!.appSecret) {
        try {
          const templateId = (req.tenant!.configuracoes as any)?.templateId100ms || 'default';
          const sala = await criarSala(
            `reuniao-${Date.now()}`,
            templateId,
            req.tenant!.appAccessKey,
            req.tenant!.appSecret
          );
          roomId100ms = sala.id;
          linkReuniao = `${process.env.REPLIT_DEV_DOMAIN || ''}/reuniao/${sala.id}`;
        } catch (err) {
          console.error("[Reunioes] Error creating 100ms room:", err);
        }
      }

      const [novaReuniao] = await db
        .insert(reunioes)
        .values({
          tenantId: req.tenant!.id,
          usuarioId: req.user!.usuarioTenantId,
          titulo,
          descricao,
          dataInicio: inicio,
          dataFim: fim,
          duracao: duracao || Math.round((fim.getTime() - inicio.getTime()) / 60000),
          nome,
          email,
          telefone,
          participantes: participantes || [],
          roomId100ms,
          linkReuniao,
          status: 'agendada',
        })
        .returning();

      // Notify n8n
      await notificarReuniaoAgendada(novaReuniao);

      return res.status(201).json(novaReuniao);
    } catch (error) {
      console.error("[Reunioes] Create error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // POST /api/reunioes/verificar-disponibilidade
  app.post("/api/reunioes/verificar-disponibilidade", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const { dataInicio, dataFim } = req.body;

      if (!dataInicio || !dataFim) {
        return res.status(400).json({ message: "Data de início e fim são obrigatórias" });
      }

      const inicio = new Date(dataInicio);
      const fim = new Date(dataFim);

      const conflitos = await db
        .select()
        .from(reunioes)
        .where(and(
          eq(reunioes.tenantId, req.tenant!.id),
          eq(reunioes.status, 'agendada'),
          lte(reunioes.dataInicio, fim),
          gte(reunioes.dataFim, inicio)
        ));

      return res.json({
        disponivel: conflitos.length === 0,
        conflitos: conflitos.map(r => ({
          id: r.id,
          titulo: r.titulo,
          dataInicio: r.dataInicio,
          dataFim: r.dataFim,
        })),
      });
    } catch (error) {
      console.error("[Reunioes] Check availability error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // GET /api/reunioes/:id
  app.get("/api/reunioes/:id", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;

      const [reuniao] = await db
        .select()
        .from(reunioes)
        .where(and(
          eq(reunioes.id, id),
          eq(reunioes.tenantId, req.tenant!.id)
        ))
        .limit(1);

      if (!reuniao) {
        return res.status(404).json({ message: "Reunião não encontrada" });
      }

      return res.json(reuniao);
    } catch (error) {
      console.error("[Reunioes] Get error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // PATCH /api/reunioes/:id
  app.patch("/api/reunioes/:id", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { titulo, descricao, dataInicio, dataFim, duracao, nome, email, telefone, participantes, status } = req.body;

      const [existingReuniao] = await db
        .select()
        .from(reunioes)
        .where(and(
          eq(reunioes.id, id),
          eq(reunioes.tenantId, req.tenant!.id)
        ))
        .limit(1);

      if (!existingReuniao) {
        return res.status(404).json({ message: "Reunião não encontrada" });
      }

      const updateData: any = { updatedAt: new Date() };

      if (titulo !== undefined) updateData.titulo = titulo;
      if (descricao !== undefined) updateData.descricao = descricao;
      if (dataInicio !== undefined) updateData.dataInicio = new Date(dataInicio);
      if (dataFim !== undefined) updateData.dataFim = new Date(dataFim);
      if (duracao !== undefined) updateData.duracao = duracao;
      if (nome !== undefined) updateData.nome = nome;
      if (email !== undefined) updateData.email = email;
      if (telefone !== undefined) updateData.telefone = telefone;
      if (participantes !== undefined) updateData.participantes = participantes;
      if (status !== undefined) updateData.status = status;

      const [updatedReuniao] = await db
        .update(reunioes)
        .set(updateData)
        .where(eq(reunioes.id, id))
        .returning();

      return res.json(updatedReuniao);
    } catch (error) {
      console.error("[Reunioes] Update error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // DELETE /api/reunioes/:id
  app.delete("/api/reunioes/:id", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;

      const [reuniao] = await db
        .select()
        .from(reunioes)
        .where(and(
          eq(reunioes.id, id),
          eq(reunioes.tenantId, req.tenant!.id)
        ))
        .limit(1);

      if (!reuniao) {
        return res.status(404).json({ message: "Reunião não encontrada" });
      }

      // Disable 100ms room if exists
      if (reuniao.roomId100ms && req.tenant!.appAccessKey && req.tenant!.appSecret) {
        try {
          await desativarSala(reuniao.roomId100ms, req.tenant!.appAccessKey, req.tenant!.appSecret);
        } catch (err) {
          console.error("[Reunioes] Error disabling 100ms room:", err);
        }
      }

      // Update status to cancelled
      const [cancelledReuniao] = await db
        .update(reunioes)
        .set({ status: 'cancelada', updatedAt: new Date() })
        .where(eq(reunioes.id, id))
        .returning();

      // Notify n8n
      await notificarReuniaoFinalizada(cancelledReuniao);

      return res.json({ message: "Reunião cancelada com sucesso", reuniao: cancelledReuniao });
    } catch (error) {
      console.error("[Reunioes] Delete error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // GET /api/reunioes/:id/token-100ms
  app.get("/api/reunioes/:id/token-100ms", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { role } = req.query;

      const [reuniao] = await db
        .select()
        .from(reunioes)
        .where(and(
          eq(reunioes.id, id),
          eq(reunioes.tenantId, req.tenant!.id)
        ))
        .limit(1);

      if (!reuniao) {
        return res.status(404).json({ message: "Reunião não encontrada" });
      }

      if (!reuniao.roomId100ms) {
        return res.status(400).json({ message: "Reunião não possui sala 100ms configurada" });
      }

      if (!req.tenant!.appAccessKey || !req.tenant!.appSecret) {
        return res.status(400).json({ message: "Credenciais 100ms não configuradas" });
      }

      const token = gerarTokenParticipante(
        reuniao.roomId100ms,
        req.user!.id,
        (role as string) || 'guest',
        req.tenant!.appAccessKey,
        req.tenant!.appSecret
      );

      return res.json({ token, roomId: reuniao.roomId100ms });
    } catch (error) {
      console.error("[Reunioes] Generate token error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // ==================== INSTANT MEETING ====================

  // POST /api/reunioes/instantanea - Create instant meeting (like Google Meet)
  app.post("/api/reunioes/instantanea", requireAuth, requireTenant, async (req: Request, res: Response) => {
    try {
      const { titulo, duracao } = req.body;
      
      const now = new Date();
      const endTime = new Date(now.getTime() + (duracao || 60) * 60000);

      let roomId100ms = null;
      let linkReuniao = null;

      if (req.tenant!.appAccessKey && req.tenant!.appSecret) {
        try {
          const templateId = (req.tenant!.configuracoes as any)?.templateId100ms || 'default';
          const sala = await criarSala(
            `instantanea-${Date.now()}`,
            templateId,
            req.tenant!.appAccessKey,
            req.tenant!.appSecret
          );
          roomId100ms = sala.id;
          const domain = process.env.REPLIT_DEV_DOMAIN || process.env.REPLIT_DOMAINS?.split(',')[0] || '';
          linkReuniao = domain ? `https://${domain}/reuniao/${sala.id}` : `/reuniao/${sala.id}`;
        } catch (err) {
          console.error("[Reunioes] Error creating 100ms room:", err);
        }
      }

      const [novaReuniao] = await db
        .insert(reunioes)
        .values({
          tenantId: req.tenant!.id,
          usuarioId: req.user!.usuarioTenantId,
          titulo: titulo || 'Reunião Instantânea',
          dataInicio: now,
          dataFim: endTime,
          duracao: duracao || 60,
          roomId100ms,
          linkReuniao,
          status: 'em_andamento',
        })
        .returning();

      await notificarReuniaoIniciada(novaReuniao);

      return res.status(201).json(novaReuniao);
    } catch (error) {
      console.error("[Reunioes] Instant meeting error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // ==================== PUBLIC API ROUTES (for n8n/webhooks) ====================

  // POST /api/public/reunioes - Create meeting via public API (for n8n)
  app.post("/api/public/reunioes", async (req: Request, res: Response) => {
    try {
      const { titulo, descricao, dataInicio, dataFim, duracao, nome, email, telefone, participantes, tenantSlug } = req.body;

      if (!dataInicio || !dataFim) {
        return res.status(400).json({ message: "Data de início e fim são obrigatórias" });
      }

      const slug = tenantSlug || 'meetflow';
      const [tenant] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.slug, slug))
        .limit(1);

      if (!tenant) {
        return res.status(404).json({ message: "Tenant não encontrado" });
      }

      const inicio = new Date(dataInicio);
      const fim = new Date(dataFim);

      let roomId100ms = null;
      let linkReuniao = null;

      if (tenant.appAccessKey && tenant.appSecret) {
        try {
          const templateId = (tenant.configuracoes as any)?.templateId100ms || 'default';
          const sala = await criarSala(
            `reuniao-${Date.now()}`,
            templateId,
            tenant.appAccessKey,
            tenant.appSecret
          );
          roomId100ms = sala.id;
          const domain = process.env.REPLIT_DEV_DOMAIN || process.env.REPLIT_DOMAINS?.split(',')[0] || '';
          linkReuniao = domain ? `https://${domain}/reuniao/${sala.id}` : `/reuniao/${sala.id}`;
        } catch (err) {
          console.error("[Public API] Error creating 100ms room:", err);
        }
      }

      const [novaReuniao] = await db
        .insert(reunioes)
        .values({
          tenantId: tenant.id,
          titulo: titulo || 'Reunião via API',
          descricao,
          dataInicio: inicio,
          dataFim: fim,
          duracao: duracao || Math.round((fim.getTime() - inicio.getTime()) / 60000),
          nome,
          email,
          telefone,
          participantes: participantes || [],
          roomId100ms,
          linkReuniao,
          status: 'agendada',
        })
        .returning();

      await notificarReuniaoAgendada(novaReuniao);

      return res.status(201).json({
        success: true,
        reuniao: novaReuniao,
        message: "Reunião criada com sucesso via API"
      });
    } catch (error) {
      console.error("[Public API] Create meeting error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // GET /api/public/reunioes - List meetings via public API
  app.get("/api/public/reunioes", async (req: Request, res: Response) => {
    try {
      const { tenantSlug, status, data_inicio, data_fim } = req.query;

      const slug = (tenantSlug as string) || 'meetflow';
      const [tenant] = await db
        .select()
        .from(tenants)
        .where(eq(tenants.slug, slug))
        .limit(1);

      if (!tenant) {
        return res.status(404).json({ message: "Tenant não encontrado" });
      }

      let conditions = [eq(reunioes.tenantId, tenant.id)];

      if (status) {
        conditions.push(eq(reunioes.status, status as string));
      }

      if (data_inicio) {
        conditions.push(gte(reunioes.dataInicio, new Date(data_inicio as string)));
      }

      if (data_fim) {
        conditions.push(lte(reunioes.dataInicio, new Date(data_fim as string)));
      }

      const reunioesList = await db
        .select()
        .from(reunioes)
        .where(and(...conditions))
        .orderBy(reunioes.dataInicio);

      return res.json(reunioesList);
    } catch (error) {
      console.error("[Public API] List meetings error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // ==================== WEBHOOKS ROUTES ====================

  // POST /api/webhooks/reuniao-iniciada
  app.post("/api/webhooks/reuniao-iniciada", async (req: Request, res: Response) => {
    try {
      const { reuniaoId, roomId } = req.body;

      if (!reuniaoId && !roomId) {
        return res.status(400).json({ message: "reuniaoId ou roomId é obrigatório" });
      }

      let reuniao;
      if (reuniaoId) {
        [reuniao] = await db
          .select()
          .from(reunioes)
          .where(eq(reunioes.id, reuniaoId))
          .limit(1);
      } else {
        [reuniao] = await db
          .select()
          .from(reunioes)
          .where(eq(reunioes.roomId100ms, roomId))
          .limit(1);
      }

      if (!reuniao) {
        return res.status(404).json({ message: "Reunião não encontrada" });
      }

      const [updatedReuniao] = await db
        .update(reunioes)
        .set({ status: 'em_andamento', updatedAt: new Date() })
        .where(eq(reunioes.id, reuniao.id))
        .returning();

      await notificarReuniaoIniciada(updatedReuniao);

      return res.json({ message: "Status atualizado com sucesso", reuniao: updatedReuniao });
    } catch (error) {
      console.error("[Webhooks] Reuniao iniciada error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // POST /api/webhooks/reuniao-finalizada
  app.post("/api/webhooks/reuniao-finalizada", async (req: Request, res: Response) => {
    try {
      const { reuniaoId, roomId, gravacaoUrl, duracao } = req.body;

      if (!reuniaoId && !roomId) {
        return res.status(400).json({ message: "reuniaoId ou roomId é obrigatório" });
      }

      let reuniao;
      if (reuniaoId) {
        [reuniao] = await db
          .select()
          .from(reunioes)
          .where(eq(reunioes.id, reuniaoId))
          .limit(1);
      } else {
        [reuniao] = await db
          .select()
          .from(reunioes)
          .where(eq(reunioes.roomId100ms, roomId))
          .limit(1);
      }

      if (!reuniao) {
        return res.status(404).json({ message: "Reunião não encontrada" });
      }

      const updateData: any = {
        status: 'finalizada',
        updatedAt: new Date(),
      };

      if (gravacaoUrl) updateData.gravacaoUrl = gravacaoUrl;
      if (duracao) updateData.duracao = duracao;

      const [updatedReuniao] = await db
        .update(reunioes)
        .set(updateData)
        .where(eq(reunioes.id, reuniao.id))
        .returning();

      await notificarReuniaoFinalizada(updatedReuniao, gravacaoUrl);

      return res.json({ message: "Reunião finalizada com sucesso", reuniao: updatedReuniao });
    } catch (error) {
      console.error("[Webhooks] Reuniao finalizada error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  // POST /api/webhooks/transcricao-completa
  app.post("/api/webhooks/transcricao-completa", async (req: Request, res: Response) => {
    try {
      const { reuniaoId, roomId, transcricaoCompleta, resumo, topicos, acoes } = req.body;

      if (!reuniaoId && !roomId) {
        return res.status(400).json({ message: "reuniaoId ou roomId é obrigatório" });
      }

      let reuniao;
      if (reuniaoId) {
        [reuniao] = await db
          .select()
          .from(reunioes)
          .where(eq(reunioes.id, reuniaoId))
          .limit(1);
      } else {
        [reuniao] = await db
          .select()
          .from(reunioes)
          .where(eq(reunioes.roomId100ms, roomId))
          .limit(1);
      }

      if (!reuniao) {
        return res.status(404).json({ message: "Reunião não encontrada" });
      }

      const [novaTranscricao] = await db
        .insert(transcricoes)
        .values({
          reuniaoId: reuniao.id,
          tenantId: reuniao.tenantId,
          transcricaoCompleta,
          resumo,
          topicos,
          acoes,
        })
        .returning();

      return res.status(201).json({ message: "Transcrição salva com sucesso", transcricao: novaTranscricao });
    } catch (error) {
      console.error("[Webhooks] Transcricao completa error:", error);
      return res.status(500).json({ message: "Erro interno do servidor" });
    }
  });

  return httpServer;
}
