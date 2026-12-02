import type { ClientOrganization } from '@/app/dashboard/organization-context';

export const demoOrganization: ClientOrganization = {
  id: '70000000-0000-4000-8000-000000000001', name: 'Barber-On · Demonstração', slug: 'demonstracao-local',
  created_by: '70000000-0000-4000-8000-000000000002', created_at: '2026-12-01T12:00:00Z', updated_at: null,
  membership: { id: '70000000-0000-4000-8000-000000000003', organization_id: '70000000-0000-4000-8000-000000000001', user_id: '70000000-0000-4000-8000-000000000002', role: 'OWNER', status: 'active', created_at: '2026-12-01T12:00:00Z' },
};
export const demoSections: Record<string, { title: string; columns: string[]; rows: string[][] }> = {
  agenda: { title: 'Agendamentos', columns: ['Horário', 'Cliente', 'Serviço', 'Profissional', 'Status'], rows: [['09:00','Cliente Exemplo 01','Corte masculino','Profissional A','Confirmado'],['10:00','Cliente Exemplo 02','Corte + barba','Profissional B','Agendado'],['11:30','Cliente Exemplo 03','Barba','Profissional A','Concluído']] },
  comandas: { title: 'Comandas', columns: ['Comanda','Cliente','Serviço','Total','Status'], rows: [['#DEMO-001','Cliente Exemplo 01','Corte masculino','R$ 35,00','Em aberto'],['#DEMO-002','Cliente Exemplo 02','Corte + barba','R$ 60,00','Em atendimento'],['#DEMO-003','Cliente Exemplo 03','Barba','R$ 25,00','Concluída']] },
  clientes: { title: 'Clientes', columns: ['Nome','Contato','Última visita','Status'], rows: [['Cliente Exemplo 01','cliente01@example.invalid','Hoje','Ativo'],['Cliente Exemplo 02','cliente02@example.invalid','Ontem','Ativo'],['Cliente Exemplo 03','cliente03@example.invalid','Há 7 dias','Ativo']] },
  financeiro: { title: 'Financeiro', columns: ['Descrição','Vencimento','Valor','Situação'], rows: [['Atendimento demonstrativo','Hoje','R$ 60,00','Recebido'],['Plano mensal demonstrativo','Amanhã','R$ 99,00','Em aberto'],['Material de consumo demonstrativo','Em 5 dias','R$ 45,00','A pagar']] },
  caixa: { title: 'Caixa', columns: ['Movimento','Forma','Valor','Tipo'], rows: [['Abertura demonstrativa','Dinheiro','R$ 100,00','Entrada'],['Atendimento demonstrativo','Pix','R$ 60,00','Venda'],['Atendimento demonstrativo','Dinheiro','R$ 35,00','Venda']] },
  profissionais: { title: 'Profissionais', columns: ['Nome','Especialidade','Disponibilidade','Comissão'], rows: [['Profissional A','Cortes e barba','Disponível','40%'],['Profissional B','Cortes e tratamentos','Em atendimento','40%']] },
  servicos: { title: 'Serviços', columns: ['Nome','Duração','Preço','Status'], rows: [['Corte masculino','30 min','R$ 35,00','Ativo'],['Corte + barba','50 min','R$ 60,00','Ativo'],['Barba','20 min','R$ 25,00','Ativo']] },
  produtos: { title: 'Produtos', columns: ['Produto','Categoria','Preço','Estoque'], rows: [['Pomada demonstrativa','Finalizadores','R$ 40,00','12 un.'],['Shampoo demonstrativo','Cuidados','R$ 35,00','8 un.']] },
  assinaturas: { title: 'Assinaturas', columns: ['Cliente','Plano','Mensalidade','Status'], rows: [['Cliente Exemplo 01','Plano demonstrativo','R$ 99,00','Ativa'],['Cliente Exemplo 02','Plano demonstrativo','R$ 99,00','Ativa']] },
  whatsapp: { title: 'WhatsApp', columns: ['Destinatário','Mensagem','Canal','Status'], rows: [['Cliente Exemplo 01','Lembrete de agendamento','WhatsApp','Exemplo — não enviada'],['Cliente Exemplo 02','Confirmação de atendimento','WhatsApp','Exemplo — não enviada']] },
  relatorios: { title: 'Relatórios', columns: ['Indicador','Valor demonstrativo','Período'], rows: [['Atendimentos','18','Semana de exemplo'],['Receita','R$ 840,00','Semana de exemplo'],['Ticket médio','R$ 46,67','Semana de exemplo']] },
};
export const demoLabels: Record<string,string> = { recorrencias:'Recorrências',reativar:'Reativar Clientes',fidelidade:'Fidelidade',expedientes:'Expedientes',bloqueios:'Bloquear Horários','agenda-publica':'Agenda Pública',equipe:'Equipe',configuracoes:'Configurações',integracoes:'Integrações',billing:'Meu plano',perfil:'Meu perfil',notificacoes:'Notificações' };
