# MeetFlow - Online Meeting Management Platform

## Overview

MeetFlow is a multi-tenant SaaS platform for scheduling and conducting online meetings. It provides a complete solution with video conferencing integration via 100ms, calendar-based scheduling, meeting management, and automation workflows through n8n/WhatsApp integration.

The platform is designed for businesses that need to manage client meetings with features like room creation, participant tokens, recording, and post-meeting transcription capabilities.

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Frontend Architecture
- **Framework**: React 18 with TypeScript
- **Build Tool**: Vite with custom plugins for Replit integration
- **Styling**: TailwindCSS v4 with CSS variables for theming
- **UI Components**: shadcn/ui component library (New York style variant)
- **State Management**: Zustand for local state, TanStack Query for server state
- **Routing**: Wouter (lightweight React router)
- **Forms**: React Hook Form with Zod validation

The frontend follows a page-based structure with protected routes requiring authentication. Components are organized into UI primitives, feature components, and page components.

### Backend Architecture
- **Runtime**: Node.js with Express.js
- **Language**: TypeScript compiled with tsx
- **API Style**: RESTful JSON API at `/api/*` endpoints
- **Authentication**: JWT tokens with bearer header authentication
- **Session Management**: Express sessions with optional PostgreSQL session store

The server serves both the API and static frontend assets in production, with Vite dev server integration for development.

### Data Layer
- **Database**: PostgreSQL via Drizzle ORM
- **Schema Location**: `shared/schema.ts` (shared between frontend and backend)
- **Migrations**: Drizzle Kit with `db:push` command

Key entities:
- `users`: Authentication credentials
- `tenants`: Multi-tenant organization data with 100ms credentials
- `usuariosTenant`: User-tenant associations with roles
- `reunioes`: Meeting records with scheduling and status
- `transcricoes`: Meeting transcription storage

### Multi-tenancy
Each tenant has isolated data with their own 100ms credentials (app access key, app secret, management token). Tenant context is extracted from authenticated user sessions and enforced via middleware.

### Authentication Flow
1. User submits email/password to `/api/auth/login`
2. Server validates credentials with bcrypt
3. JWT token generated and returned
4. Client stores token in localStorage
5. Subsequent requests include `Authorization: Bearer <token>` header
6. Middleware validates token and attaches user context to requests

### Build System
- Development: Vite dev server with HMR
- Production: Vite builds frontend to `dist/public`, esbuild bundles server to `dist/index.cjs`
- Custom build script handles both frontend and backend compilation

## External Dependencies

### Video Conferencing - 100ms
- **Purpose**: Real-time video/audio meetings
- **Integration**: Server-side room creation, JWT token generation for participants
- **Credentials Required**: `HMS_APP_ACCESS_KEY`, `HMS_APP_SECRET`, `HMS_TEMPLATE_ID`
- **API Base**: `https://api.100ms.live/v2`

### Database - PostgreSQL
- **Connection**: Via `DATABASE_URL` environment variable
- **ORM**: Drizzle with node-postgres driver
- **Session Store**: Optional connect-pg-simple for session persistence

### Automation - n8n
- **Purpose**: Webhook-based automation for meeting events
- **Events**: `reuniao.agendada`, `reuniao.iniciada`, `reuniao.finalizada`
- **Configuration**: `N8N_WEBHOOK_URL` environment variable
- **Integration**: Server sends POST requests with meeting data

### Required Environment Variables
```
DATABASE_URL          # PostgreSQL connection string
JWT_SECRET           # Secret for JWT token signing
HMS_APP_ACCESS_KEY   # 100ms app access key
HMS_APP_SECRET       # 100ms app secret
HMS_TEMPLATE_ID      # 100ms room template ID
N8N_WEBHOOK_URL      # Optional: n8n webhook endpoint
```