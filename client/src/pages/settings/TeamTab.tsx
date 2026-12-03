import React, { useState } from 'react';
import { trpc } from '@/lib/trpc';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Users, UserPlus, Trash2, Edit2, Loader2, Lock
} from 'lucide-react';
import { toast } from 'sonner';
import {
  TeamMemberFormModal,
  type TeamMemberRoleOption,
  type TeamMemberSubmitPayload,
} from '@/components/TeamMemberFormModal';
import {
  ALL_MODULE_KEYS,
  MODULE_CATALOG,
  hasDeliveryFeature,
  resolveEffectiveUserModules,
  type TenantModuleKey,
} from '@shared/tenant-modules';

export const AVAILABLE_PERMISSIONS = [
  { key: 'conversations', label: 'Atendimento' },
  { key: 'tickets', label: 'Chamados' },
  { key: 'tracking', label: 'Rastreamento' },
  { key: 'crm', label: 'CRM' },
  { key: 'erp', label: 'ERP' },
  { key: 'ai-assistant', label: 'Assistente IA' },
];

export const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrador',
  manager: 'Gerente',
  agent: 'Atendente',
  viewer: 'Visualizador',
};

export const ROLE_COLORS: Record<string, string> = {
  admin: 'bg-red-100 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900/60',
  manager: 'bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-900/60',
  agent: 'bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-900/60',
  viewer: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

const defaultPermsByRole: Record<string, string[]> = {
  admin: ['conversations', 'active-attendance', 'tickets', 'tracking', 'crm', 'erp', 'ai-assistant'],
  manager: ['conversations', 'active-attendance', 'tickets', 'tracking', 'crm', 'erp', 'ai-assistant'],
  agent: ['conversations', 'active-attendance', 'tickets'],
  viewer: ['tickets'],
};

const isPermChecked = (perms: string[], key: string) => {
  if (key === 'conversations') {
    return perms.includes('conversations') || perms.includes('active-attendance');
  }
  return perms.includes(key);
};

const togglePermission = (currentPerms: string[], key: string, enabled: boolean): string[] => {
  let updated = currentPerms.filter(k => k !== key);
  if (key === 'conversations') {
    updated = updated.filter(k => k !== 'active-attendance');
  }
  if (enabled) {
    updated.push(key);
    if (key === 'conversations') {
      updated.push('active-attendance');
    }
  }
  return updated;
};

interface TeamUser {
  userId: string;
  name: string;
  email: string;
  role: 'admin' | 'manager' | 'agent' | 'viewer';
  status: 'active' | 'blocked';
  permissions: string[];
}

export function TeamTab({ clientId, userRole }: { clientId: string; userRole: string }) {
  const isAdmin = userRole === 'admin';
  const utils = trpc.useUtils();

  // Estados de modais
  const [showAddUser, setShowAddUser] = useState(false);
  const [editingUser, setEditingUser] = useState<TeamUser | null>(null);

  // Queries
  const { data: clientInfo } = trpc.megadeskSettings.getClientInfo.useQuery(
    { clientId, userRole },
    { enabled: isAdmin, retry: false }
  );

  const { data: users = [], isLoading } = trpc.team.listUsers.useQuery(
    { clientId, userRole },
    { enabled: isAdmin, retry: false }
  );

  // Invalidação unificada de queries
  const invalidateTeamQueries = () => {
    utils.team.listUsers.invalidate();
    utils.megadeskSettings.listTeamUsers.invalidate();
  };

  // Mutations
  const addMutation = trpc.team.addUser.useMutation({
    onSuccess: () => {
      toast.success('Usuário adicionado com sucesso!');
      invalidateTeamQueries();
      setShowAddUser(false);
    },
    onError: (err) => toast.error(err.message || 'Erro ao adicionar usuário.'),
  });

  const updateMutation = trpc.team.updateUser.useMutation({
    onSuccess: () => {
      toast.success('Usuário atualizado com sucesso!');
      invalidateTeamQueries();
      setEditingUser(null);
    },
    onError: (err) => toast.error(err.message || 'Erro ao atualizar usuário.'),
  });

  const deleteMutation = trpc.team.deleteUser.useMutation({
    onSuccess: () => {
      toast.success('Usuário excluído com sucesso!');
      invalidateTeamQueries();
      if (editingUser) setEditingUser(null);
    },
    onError: (err) => toast.error(err.message || 'Erro ao excluir usuário.'),
  });

  if (!isAdmin) {
    return (
      <div className="space-y-4">
        <Card className="bg-white dark:bg-[#0B1120] border-slate-200 dark:border-slate-800">
          <CardContent className="pt-6 text-center text-slate-500 dark:text-slate-400 py-12">
            <Lock className="w-12 h-12 mx-auto mb-3 text-slate-300 dark:text-slate-600" />
            <p className="font-medium text-slate-800 dark:text-slate-200">Acesso Restrito</p>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Apenas administradores podem gerenciar a equipe.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const activeUsers = users.filter((u) => u.status === 'active');
  const maxUsers = clientInfo?.maxUsers ?? 5;
  const companyModules: TenantModuleKey[] = (clientInfo?.companyModules as TenantModuleKey[] | undefined) ?? [...ALL_MODULE_KEYS];
  const hasDelivery = hasDeliveryFeature(clientInfo?.nicheProfile, companyModules);

  const handleOpenAddUser = () => {
    setShowAddUser(true);
  };

  const handleCreateSubmit = async (payload: TeamMemberSubmitPayload) => {
    await addMutation.mutateAsync({
      clientId,
      userRole,
      name: payload.name,
      email: payload.email,
      password: payload.password ?? '',
      role: payload.role,
      status: payload.status,
      permissions: payload.permissions,
    });
  };

  const handleEditSubmit = async (payload: TeamMemberSubmitPayload) => {
    if (!editingUser) return;
    await updateMutation.mutateAsync({
      clientId,
      userRole,
      userId: editingUser.userId,
      name: payload.name,
      email: payload.email,
      role: payload.role,
      status: payload.status,
      permissions: payload.permissions,
      password: payload.password || undefined,
    });
  };

  const handleDeleteUser = (user: TeamUser) => {
    if (confirm(`Tem certeza de que deseja EXCLUIR definitivamente o usuário "${user.name}" (${user.email})? Esta ação não pode ser desfeita.`)) {
      deleteMutation.mutate({ clientId, userRole, userId: user.userId });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header com limites da empresa */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 bg-purple-50 dark:bg-purple-950/35 border border-purple-200 dark:border-purple-900/60 rounded-xl">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-purple-900 dark:text-purple-200">Gerenciamento de Equipe</p>
            <p className="text-xs text-purple-700 dark:text-purple-300">
              {activeUsers.length} de {maxUsers} usuários ativos contratados
              {activeUsers.length >= maxUsers && (
                <span className="ml-2 font-semibold text-red-600 dark:text-red-400">— Limite do plano atingido</span>
              )}
            </p>
          </div>
        </div>
        <Button
          onClick={handleOpenAddUser}
          disabled={activeUsers.length >= maxUsers}
          className="bg-purple-600 hover:bg-purple-700 text-white gap-2"
        >
          <UserPlus className="w-4 h-4" /> Adicionar Usuário
        </Button>
      </div>

      {/* Barra de Progresso de Usuários */}
      <div className="space-y-1">
        <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 font-medium">
          <span>Ocupação da equipe</span>
          <span>{activeUsers.length} / {maxUsers} ativos</span>
        </div>
        <div className="w-full bg-slate-200 dark:bg-slate-800 rounded-full h-2">
          <div
            className={`h-2 rounded-full transition-all duration-500 ${
              activeUsers.length >= maxUsers ? 'bg-red-500' : 'bg-purple-600'
            }`}
            style={{ width: `${Math.min((activeUsers.length / maxUsers) * 100, 100)}%` }}
          />
        </div>
      </div>

      {/* Lista de Usuários */}
      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-8 h-8 animate-spin text-purple-600 dark:text-purple-400" />
        </div>
      ) : users.length === 0 ? (
        <Card className="bg-white dark:bg-[#0B1120] border-dashed border-2 border-slate-200 dark:border-slate-800">
          <CardContent className="pt-6 text-center py-12">
            <Users className="w-12 h-12 mx-auto mb-3 text-slate-300 dark:text-slate-600" />
            <p className="font-medium text-slate-700 dark:text-slate-200">Nenhum usuário cadastrado</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Adicione o primeiro membro da sua equipe para começar.</p>
            <Button onClick={handleOpenAddUser} className="mt-4 gap-2 bg-purple-600 hover:bg-purple-700 text-white">
              <UserPlus className="w-4 h-4" /> Adicionar Primeiro Usuário
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {users.map((user) => {
            const isBlocked = user.status === 'blocked';
            return (
              <Card
                key={user.userId}
                className={`border transition-shadow hover:shadow-md ${
                  isBlocked
                    ? 'bg-red-50/40 dark:bg-red-950/20 border-red-200 dark:border-red-900/50 opacity-85'
                    : 'bg-white dark:bg-[#0B1120] border-slate-200 dark:border-slate-800'
                }`}
              >
                <CardContent className="pt-4 pb-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 flex-1 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-xl flex items-center justify-center text-white font-bold text-base flex-shrink-0 shadow-sm ${
                          isBlocked
                            ? 'bg-slate-400 dark:bg-slate-600'
                            : user.role === 'admin'
                            ? 'bg-gradient-to-br from-red-500 to-rose-600'
                            : 'bg-gradient-to-br from-purple-500 to-indigo-600'
                        }`}
                      >
                        {user.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-slate-900 dark:text-slate-100 text-sm truncate">{user.name}</p>
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${ROLE_COLORS[user.role] ?? ROLE_COLORS.viewer}`}>
                            {ROLE_LABELS[user.role] ?? user.role}
                          </span>
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${
                              isBlocked
                                ? 'bg-red-100 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900/60'
                                : 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900/60'
                            }`}
                          >
                            {isBlocked ? 'Inativo / Bloqueado' : 'Ativo'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">{user.email}</p>

                        {/* Badges de permissões efetivas (Empresa ∩ Usuário) */}
                        {(() => {
                          const effective = resolveEffectiveUserModules(companyModules, user.permissions);
                          return (
                            <div className="flex flex-wrap items-center gap-1 mt-2">
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-cyan-50 text-cyan-700 border border-cyan-200 dark:bg-cyan-950/50 dark:text-cyan-300 dark:border-cyan-800">
                                {effective.length} de {companyModules.length} módulos
                              </span>
                              {effective.slice(0, 5).map((modKey) => {
                                const mod = MODULE_CATALOG.find((m) => m.key === modKey);
                                return mod ? (
                                  <span key={modKey} className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                    {mod.label}
                                  </span>
                                ) : null;
                              })}
                              {effective.length > 5 && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                  +{effective.length - 5}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </div>

                    {/* Botões de Ação */}
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1.5 text-xs text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 hover:bg-blue-50 dark:hover:bg-blue-950/60"
                        title="Editar usuário completo"
                        onClick={() => {
                          setEditingUser({ ...user });
                        }}
                      >
                        <Edit2 className="w-3.5 h-3.5" /> Editar
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-red-500 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/60"
                        title="Excluir usuário"
                        onClick={() => handleDeleteUser(user)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* ─── MODAL UNIFICADO: EDITAR USUÁRIO ─────────────────────────────────── */}
      <TeamMemberFormModal
        open={Boolean(editingUser)}
        mode="edit"
        initialData={
          editingUser
            ? {
                userId: editingUser.userId,
                name: editingUser.name,
                email: editingUser.email,
                role: (editingUser.permissions?.some((p) => String(p).toLowerCase() === 'motoboy')
                  ? 'motoboy'
                  : editingUser.role) as TeamMemberRoleOption,
                status: editingUser.status,
                permissions: editingUser.permissions,
              }
            : null
        }
        companyModules={companyModules}
        showMotoboyOption={hasDelivery}
        isSubmitting={updateMutation.isPending}
        isDeleting={deleteMutation.isPending}
        onOpenChange={(open) => {
          if (!open) setEditingUser(null);
        }}
        onSubmit={handleEditSubmit}
        onDelete={editingUser ? () => handleDeleteUser(editingUser) : undefined}
      />

      {/* ─── MODAL UNIFICADO: ADICIONAR USUÁRIO ──────────────────────────────── */}
      <TeamMemberFormModal
        open={showAddUser}
        mode="create"
        initialData={{ name: '', email: '', role: 'agent', status: 'active' }}
        companyModules={companyModules}
        showMotoboyOption={hasDelivery}
        isSubmitting={addMutation.isPending}
        onOpenChange={setShowAddUser}
        onSubmit={handleCreateSubmit}
      />
    </div>
  );
}

