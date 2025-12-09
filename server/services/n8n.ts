import axios from 'axios';
import type { Reuniao } from '@shared/schema';

const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL;

async function enviarWebhook(evento: string, dados: any): Promise<void> {
  if (!N8N_WEBHOOK_URL) {
    console.log(`[N8N] Webhook URL não configurada. Evento: ${evento}`);
    return;
  }

  try {
    await axios.post(N8N_WEBHOOK_URL, {
      evento,
      timestamp: new Date().toISOString(),
      dados,
    }, {
      headers: {
        'Content-Type': 'application/json',
      },
      timeout: 10000,
    });
    console.log(`[N8N] Webhook enviado com sucesso: ${evento}`);
  } catch (error) {
    console.error(`[N8N] Erro ao enviar webhook: ${evento}`, error);
  }
}

export async function notificarReuniaoAgendada(reuniao: Reuniao): Promise<void> {
  await enviarWebhook('reuniao.agendada', {
    reuniaoId: reuniao.id,
    tenantId: reuniao.tenantId,
    titulo: reuniao.titulo,
    dataInicio: reuniao.dataInicio,
    dataFim: reuniao.dataFim,
    participantes: reuniao.participantes,
    linkReuniao: reuniao.linkReuniao,
    nome: reuniao.nome,
    email: reuniao.email,
    telefone: reuniao.telefone,
  });
}

export async function notificarReuniaoIniciada(reuniao: Reuniao): Promise<void> {
  await enviarWebhook('reuniao.iniciada', {
    reuniaoId: reuniao.id,
    tenantId: reuniao.tenantId,
    titulo: reuniao.titulo,
    dataInicio: reuniao.dataInicio,
    roomId100ms: reuniao.roomId100ms,
    participantes: reuniao.participantes,
    nome: reuniao.nome,
    email: reuniao.email,
  });
}

export async function notificarReuniaoFinalizada(
  reuniao: Reuniao,
  gravacaoUrl?: string
): Promise<void> {
  await enviarWebhook('reuniao.finalizada', {
    reuniaoId: reuniao.id,
    tenantId: reuniao.tenantId,
    titulo: reuniao.titulo,
    dataInicio: reuniao.dataInicio,
    dataFim: reuniao.dataFim,
    duracao: reuniao.duracao,
    roomId100ms: reuniao.roomId100ms,
    gravacaoUrl: gravacaoUrl || reuniao.gravacaoUrl,
    participantes: reuniao.participantes,
    nome: reuniao.nome,
    email: reuniao.email,
  });
}
