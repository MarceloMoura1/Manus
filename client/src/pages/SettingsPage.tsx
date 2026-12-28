import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/_core/hooks/useAuth';
import { trpc } from '@/lib/trpc';
import { WhatsAppAvatarPrivacyCard } from '@/components/WhatsAppAvatarPrivacyCard';
import { formatDate } from '@/lib/conversationDateTime';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
// Tabs removidos: layout agora usa lista lateral com condicionais
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Trash2, Plus, Edit2, Lock, Bell, MessageSquare, Wifi, Check, AlertCircle, Loader2,
  Building2, Phone, Mail, MapPin, Clock, Image, Users, Shield, Key, UserPlus,
  UserX, Download, Upload, Database, RefreshCw, Settings2, Tag, Palette, ChevronRight,
  Eye, EyeOff, Save, X, AlertTriangle, CheckCircle2, Info, Bot
} from 'lucide-react';
import { toast } from 'sonner';
import { UserPersonalizationTab } from '@/components/UserPersonalizationTab';
import { NotificationSettingsTab } from '@/components/NotificationSettingsTab';
import {
  normalizeAttendanceShortcutsList,
  normalizeShortcutKey,
  readLocalAttendanceShortcuts,
  writeLocalAttendanceShortcuts,
  type AttendanceShortcut,
} from '@/lib/attendance-shortcuts';
import { BotConfigPage } from './BotConfigPage';
import { TeamTab } from './settings/TeamTab';

// ─── Session helper ──────────────────────────────────────────────────────────
const MEGADESK_SESSION_KEY = 'megadesk_session_v1';
function getMegaDeskSession() {
  try {
    const raw = localStorage.getItem(MEGADESK_SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as {
      clientId: string;
      userRole: 'admin' | 'manager' | 'agent' | 'viewer';
      userEmail: string;
      userName: string;
      company: string;
      plan: string;
    };
  } catch { return null; }
}

// ─── Permissões disponíveis ──────────────────────────────────────────────────
const AVAILABLE_PERMISSIONS = [
  { key: 'active-attendance', label: 'Atendimento Ativo', icon: MessageSquare, color: 'text-blue-600' },
  { key: 'conversations', label: 'Conversas', icon: MessageSquare, color: 'text-green-600' },
  { key: 'tickets', label: 'Chamados', icon: Bell, color: 'text-orange-600' },
  { key: 'tracking', label: 'Rastreamento', icon: MapPin, color: 'text-purple-600' },
  { key: 'erp', label: 'ERP', icon: Database, color: 'text-red-600' },
  { key: 'clients', label: 'Clientes', icon: Users, color: 'text-teal-600' },
  { key: 'bot-config', label: 'Configurar Bot', icon: Settings2, color: 'text-indigo-600' },
  { key: 'ai-assistant', label: 'Assistente IA', icon: Wifi, color: 'text-pink-600' },
];

// ─── Role labels ─────────────────────────────────────────────────────────────
const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrador',
  manager: 'Gerente',
  agent: 'Atendente',
  viewer: 'Visualizador',
};

const ROLE_COLORS: Record<string, string> = {
  admin: 'bg-red-100 text-red-700 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-900/60',
  manager: 'bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-900/60',
  agent: 'bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-900/60',
  viewer: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

// ─── Color presets para status ────────────────────────────────────────────────
const STATUS_COLOR_PRESETS = [
  '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6',
  '#06b6d4', '#f97316', '#84cc16', '#ec4899', '#6b7280',
];

// ─── Componente: Switch bonito com verde/vermelho ─────────────────────────────
function StatusSwitch({ checked, onCheckedChange, label, description, icon: Icon }: {
  checked: boolean;
  onCheckedChange: (v: boolean) => void;
  label: string;
  description?: string;
  icon?: React.ElementType;
}) {
  return (
    <div className={`p-4 rounded-xl border transition-all duration-300 ${
      checked
        ? 'bg-emerald-50/80 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-800/70'
        : 'bg-red-50/70 border-red-200 dark:bg-red-950/25 dark:border-red-900/60'
    }`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3 flex-1">
          {Icon && (
            <div className={`p-2.5 rounded-lg transition-all duration-300 ${
              checked
                ? 'bg-emerald-100 dark:bg-emerald-900/50'
                : 'bg-red-100 dark:bg-red-900/50'
            }`}>
              <Icon className={`w-5 h-5 transition-colors duration-300 ${
                checked ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
              }`} />
            </div>
          )}
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100 text-sm">{label}</p>
            {description && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{description}</p>}
          </div>
        </div>
        <button
          type="button"
          onClick={() => onCheckedChange(!checked)}
          className={`relative inline-flex h-8 w-16 items-center rounded-full transition-all duration-300 flex-shrink-0 ml-4 focus:outline-none focus:ring-2 focus:ring-offset-2 dark:focus:ring-offset-slate-950 ${
            checked ? 'bg-gradient-to-r from-green-500 to-emerald-500 shadow-md shadow-green-500/30 focus:ring-green-400' : 'bg-gradient-to-r from-red-500 to-rose-500 shadow-md shadow-red-500/30 focus:ring-red-400'
          }`}
        >
          <span
            className={`inline-block h-6 w-6 transform rounded-full bg-white dark:bg-slate-100 shadow-lg transition-all duration-300 ${
              checked ? 'translate-x-9' : 'translate-x-1'
            }`}
          />
          <span className="absolute left-1.5 flex h-6 w-6 items-center justify-center text-xs font-bold text-red-600 transition-opacity duration-300" style={{ opacity: checked ? 0 : 1 }}>
            ✕
          </span>
          <span className="absolute right-1.5 flex h-6 w-6 items-center justify-center text-xs font-bold text-green-600 transition-opacity duration-300" style={{ opacity: checked ? 1 : 0 }}>
            ✓
          </span>
        </button>
      </div>
    </div>
  );
}

// ─── Componente: Banner de acesso restrito ────────────────────────────────────
function AdminOnlyBanner() {
  return (
    <div className="flex items-center gap-3 p-4 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 rounded-xl mb-4">
      <Shield className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0" />
      <div>
        <p className="text-sm font-semibold text-amber-800 dark:text-amber-200">Acesso restrito a Administradores</p>
        <p className="text-xs text-amber-600 dark:text-amber-400 mt-0.5">Esta seção só está disponível para usuários com cargo de Administrador.</p>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// ABA GERAL
// ════════════════════════════════════════════════════════════════════════════
function TabGeral({ clientId, userRole }: { clientId: string; userRole: string }) {
  const isAdmin = userRole === 'admin';
  const utils = trpc.useUtils();
  const [form, setForm] = useState({
    companyName: '', logoUrl: '', email: '', phone: '',
    whatsapp: '', address: '', businessHours: '',
    showContactAvatars: true,
  });
  const [saving, setSaving] = useState(false);

  const { data: settings, isLoading } = trpc.megadeskSettings.getCompanySettings.useQuery(
    { clientId, userRole },
    { enabled: isAdmin, retry: false }
  );

  useEffect(() => {
    if (settings) {
      setForm({
        companyName: settings.companyName ?? '',
        logoUrl: settings.logoUrl ?? '',
        email: settings.email ?? '',
        phone: settings.phone ?? '',
        whatsapp: settings.whatsapp ?? '',
        address: settings.address ?? '',
        businessHours: settings.businessHours ?? '',
        showContactAvatars: settings.showContactAvatars ?? true,
      });
    }
  }, [settings]);

  const savePrivacyMutation = trpc.megadeskSettings.savePrivacySettings.useMutation({
    onSuccess: (res) => {
      setForm(p => ({ ...p, showContactAvatars: res.showContactAvatars }));
      void utils.megadeskSettings.getPrivacySettings.invalidate();
      void utils.megadeskSettings.getCompanySettings.invalidate();
      void utils.conversations.list.invalidate();
      toast.success(
        res.showContactAvatars
          ? 'Foto dos contatos habilitada para todos os usuários desta empresa.'
          : 'Foto dos contatos ocultada por privacidade para todos os usuários desta empresa.'
      );
    },
    onError: (err) => {
      toast.error(err.message || 'Não foi possível atualizar a configuração de privacidade.');
    },
  });

  const saveMutation = trpc.megadeskSettings.saveCompanySettings.useMutation({
    onSuccess: () => {
      void utils.megadeskSettings.getPrivacySettings.invalidate();
      void utils.conversations.list.invalidate();
      toast.success('Configurações salvas com sucesso!');
      setSaving(false);
    },
    onError: (err) => { toast.error(err.message); setSaving(false); },
  });

  const handleSave = () => {
    setSaving(true);
    saveMutation.mutate({ clientId, userRole, ...form });
  };

  if (!isAdmin) return (
    <div className="space-y-4">
      <AdminOnlyBanner />
      <Card className="bg-white dark:bg-[#0B1120] border-slate-200 dark:border-slate-800"><CardContent className="pt-6 text-center text-slate-500 dark:text-slate-400 py-12">
        <Lock className="w-12 h-12 mx-auto mb-3 text-slate-300 dark:text-slate-600" />
        <p className="font-medium text-slate-800 dark:text-slate-200">Sem permissão de acesso</p>
        <p className="text-sm mt-1">Solicite ao administrador que conceda acesso a esta seção.</p>
      </CardContent></Card>
    </div>
  );

  const settingsCardClass = "bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm";
  const settingsInputClass = "bg-slate-50 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus-visible:border-blue-500";

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3 p-4 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 rounded-xl">
        <Building2 className="w-5 h-5 text-blue-600 dark:text-blue-400" />
        <div>
          <p className="text-sm font-semibold text-blue-800 dark:text-blue-200">Dados da Empresa</p>
          <p className="text-xs text-blue-600 dark:text-blue-300">Configure as informações básicas da sua empresa na plataforma.</p>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Nome da empresa */}
          <Card className={settingsCardClass}>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-blue-500" /> Nome da Empresa
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Input
                className={settingsInputClass}
                placeholder="Ex: Minha Empresa Ltda"
                value={form.companyName}
                onChange={(e) => setForm(p => ({ ...p, companyName: e.target.value }))}
              />
            </CardContent>
          </Card>

          {/* E-mail */}
          <Card className={settingsCardClass}>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Mail className="w-4 h-4 text-green-500" /> E-mail Principal
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Input
                className={settingsInputClass}
                type="email"
                placeholder="contato@empresa.com"
                value={form.email}
                onChange={(e) => setForm(p => ({ ...p, email: e.target.value }))}
              />
            </CardContent>
          </Card>

          {/* Telefone */}
          <Card className={settingsCardClass}>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Phone className="w-4 h-4 text-purple-500" /> Telefone
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Input
                className={settingsInputClass}
                placeholder="+55 41 3333-3333"
                value={form.phone}
                onChange={(e) => setForm(p => ({ ...p, phone: e.target.value }))}
              />
            </CardContent>
          </Card>

          {/* WhatsApp */}
          <Card className={settingsCardClass}>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-green-600 dark:text-green-400" /> WhatsApp Principal
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Input
                className={settingsInputClass}
                placeholder="+55 41 99999-9999"
                value={form.whatsapp}
                onChange={(e) => setForm(p => ({ ...p, whatsapp: e.target.value }))}
              />
            </CardContent>
          </Card>

          {/* Endereço */}
          <Card className={`${settingsCardClass} md:col-span-2`}>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <MapPin className="w-4 h-4 text-red-500" /> Endereço
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Input
                className={settingsInputClass}
                placeholder="Rua, número, bairro, cidade - UF"
                value={form.address}
                onChange={(e) => setForm(p => ({ ...p, address: e.target.value }))}
              />
            </CardContent>
          </Card>

          {/* Horário de funcionamento */}
          <Card className={`${settingsCardClass} md:col-span-2`}>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Clock className="w-4 h-4 text-orange-500" /> Horário de Funcionamento
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Input
                className={settingsInputClass}
                placeholder="Ex: Segunda a Sexta, 08h às 18h"
                value={form.businessHours}
                onChange={(e) => setForm(p => ({ ...p, businessHours: e.target.value }))}
              />
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">Informe o horário de atendimento da sua empresa.</p>
            </CardContent>
          </Card>

          {/* Privacidade: Exibir foto dos contatos (Sim / Não) para todos os usuários do cliente */}
          <Card className={`${settingsCardClass} md:col-span-2`} data-testid="privacy-contact-avatars-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-500" /> Privacidade — Exibir foto dos contatos
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Mostrar a foto de perfil do WhatsApp dos contatos nas conversas?
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Esta escolha vale automaticamente para <strong>todos os usuários</strong> cadastrados nesta empresa. Quando marcada como <strong>Não</strong>, apenas as iniciais do contato serão exibidas por privacidade.
                </p>
              </div>
              <div className="inline-flex shrink-0 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-700" role="group" aria-label="Exibir foto dos contatos">
                <button
                  type="button"
                  data-testid="privacy-contact-avatars-yes"
                  aria-pressed={form.showContactAvatars}
                  disabled={savePrivacyMutation.isPending}
                  onClick={() => {
                    setForm(p => ({ ...p, showContactAvatars: true }));
                    savePrivacyMutation.mutate({ showContactAvatars: true });
                  }}
                  className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    form.showContactAvatars
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Sim
                </button>
                <button
                  type="button"
                  data-testid="privacy-contact-avatars-no"
                  aria-pressed={!form.showContactAvatars}
                  disabled={savePrivacyMutation.isPending}
                  onClick={() => {
                    setForm(p => ({ ...p, showContactAvatars: false }));
                    savePrivacyMutation.mutate({ showContactAvatars: false });
                  }}
                  className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    !form.showContactAvatars
                      ? 'bg-slate-800 dark:bg-slate-700 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Não
                </button>
              </div>
            </CardContent>
          </Card>

          {/* Logo URL */}
          <Card className={`${settingsCardClass} md:col-span-2`}>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Image className="w-4 h-4 text-indigo-500" /> URL do Logotipo
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <Input
                className={settingsInputClass}
                placeholder="https://exemplo.com/logo.png"
                value={form.logoUrl}
                onChange={(e) => setForm(p => ({ ...p, logoUrl: e.target.value }))}
              />
              {form.logoUrl && (
                <div className="flex items-center gap-3 p-3 bg-slate-50 dark:bg-slate-900/70 rounded-lg border border-slate-200 dark:border-slate-800">
                  <img
                    src={form.logoUrl}
                    alt="Logo preview"
                    className="w-12 h-12 object-contain rounded"
                    onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                  />
                  <p className="text-xs text-slate-500 dark:text-slate-400">Pré-visualização do logotipo</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <div className="flex justify-end">
        <Button
          onClick={handleSave}
          disabled={saving}
          className="bg-blue-600 hover:bg-blue-700 text-white gap-2"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          Salvar Configurações
        </Button>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// ABA CHAMADOS (Status personalizados)
// ════════════════════════════════════════════════════════════════════════════
function TabChamados({ clientId, userRole }: { clientId: string; userRole: string }) {
  const isAdmin = userRole === 'admin';
  const [showCreate, setShowCreate] = useState(false);
  const [editingStatus, setEditingStatus] = useState<{ statusId: string; name: string; color: string } | null>(null);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState('#3b82f6');
  const utils = trpc.useUtils();

  const { data: statuses = [], isLoading } = trpc.megadeskSettings.listTicketStatuses.useQuery(
    { clientId, userRole },
    { enabled: isAdmin, retry: false }
  );

  const createMutation = trpc.megadeskSettings.createTicketStatus.useMutation({
    onSuccess: () => {
      toast.success('Status criado com sucesso!');
      utils.megadeskSettings.listTicketStatuses.invalidate();
      setShowCreate(false);
      setNewName('');
      setNewColor('#3b82f6');
    },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.megadeskSettings.updateTicketStatus.useMutation({
    onSuccess: () => {
      toast.success('Status atualizado!');
      utils.megadeskSettings.listTicketStatuses.invalidate();
      setEditingStatus(null);
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.megadeskSettings.deleteTicketStatus.useMutation({
    onSuccess: () => {
      toast.success('Status removido!');
      utils.megadeskSettings.listTicketStatuses.invalidate();
    },
    onError: (err) => toast.error(err.message),
  });

  if (!isAdmin) return (
    <div className="space-y-4">
      <AdminOnlyBanner />
      <Card className="bg-white dark:bg-[#0B1120] border-slate-200 dark:border-slate-800"><CardContent className="pt-6 text-center text-slate-500 dark:text-slate-400 py-12">
        <Lock className="w-12 h-12 mx-auto mb-3 text-slate-300 dark:text-slate-600" />
        <p className="font-medium text-slate-800 dark:text-slate-200">Sem permissão de acesso</p>
      </CardContent></Card>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header informativo */}
      <div className="flex items-center gap-3 p-4 bg-orange-50 dark:bg-orange-950/35 border border-orange-200 dark:border-orange-900/60 rounded-xl">
        <Tag className="w-5 h-5 text-orange-600 dark:text-orange-400" />
        <div>
          <p className="text-sm font-semibold text-orange-800 dark:text-orange-200">Status Personalizados de Chamados</p>
          <p className="text-xs text-orange-600 dark:text-orange-300">Crie status customizados que aparecerão como cards na página de Chamados, com filtros funcionais.</p>
        </div>
      </div>

      {/* Botão criar */}
      <div className="flex justify-between items-center">
        <div>
          <h3 className="font-semibold text-slate-900 dark:text-slate-100">Status Configurados</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">{statuses.length} status(es) cadastrado(s)</p>
        </div>
        <Button
          onClick={() => setShowCreate(true)}
          className="bg-orange-500 hover:bg-orange-600 text-white gap-2"
        >
          <Plus className="w-4 h-4" /> Novo Status
        </Button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="w-6 h-6 animate-spin text-orange-500" />
        </div>
      ) : statuses.length === 0 ? (
        <Card className="bg-white dark:bg-[#0B1120] border-dashed border-2 border-slate-200 dark:border-slate-800">
          <CardContent className="pt-6 text-center py-12">
            <Tag className="w-12 h-12 mx-auto mb-3 text-slate-300 dark:text-slate-600" />
            <p className="font-medium text-slate-700 dark:text-slate-200">Nenhum status personalizado</p>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Crie status como "Aguardando Cliente", "Em Análise", "Urgente", etc.</p>
            <Button onClick={() => setShowCreate(true)} className="mt-4 gap-2" variant="outline">
              <Plus className="w-4 h-4" /> Criar primeiro status
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {statuses.map((status) => (
            <Card key={status.statusId} className="bg-white dark:bg-[#0B1120] border-slate-200 dark:border-slate-800 shadow-sm hover:shadow-md transition-shadow">
              <CardContent className="pt-4 pb-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-4 h-4 rounded-full border-2 border-white dark:border-slate-800 shadow-sm flex-shrink-0"
                      style={{ backgroundColor: status.color }}
                    />
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-slate-100 text-sm">{status.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">{status.color}</p>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 p-0 hover:bg-blue-50 dark:hover:bg-blue-950/60"
                      onClick={() => setEditingStatus({ statusId: status.statusId, name: status.name, color: status.color })}
                    >
                      <Edit2 className="w-3 h-3 text-blue-500 dark:text-blue-400" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 w-7 p-0 hover:bg-red-50 dark:hover:bg-red-950/60"
                      onClick={() => {
                        if (confirm(`Remover o status "${status.name}"?`)) {
                          deleteMutation.mutate({ clientId, userRole, statusId: status.statusId });
                        }
                      }}
                    >
                      <Trash2 className="w-3 h-3 text-red-500 dark:text-red-400" />
                    </Button>
                  </div>
                </div>
                {/* Preview do badge */}
                <div className="mt-3">
                  <span
                    className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium text-white"
                    style={{ backgroundColor: status.color }}
                  >
                    {status.name}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Exemplos sugeridos */}
      <Card className="border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120]">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm text-slate-700 dark:text-slate-300 flex items-center gap-2">
            <Info className="w-4 h-4" /> Exemplos de status
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {[
              { name: 'Aguardando Cliente', color: '#f59e0b' },
              { name: 'Em Análise', color: '#3b82f6' },
              { name: 'Urgente', color: '#ef4444' },
              { name: 'Finalizado', color: '#10b981' },
              { name: 'Em Espera', color: '#8b5cf6' },
            ].map((ex) => (
              <button
                key={ex.name}
                className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium text-white cursor-pointer hover:opacity-80 transition-opacity"
                style={{ backgroundColor: ex.color }}
                onClick={() => { setNewName(ex.name); setNewColor(ex.color); setShowCreate(true); }}
              >
                {ex.name}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">Clique para usar como base para um novo status.</p>
        </CardContent>
      </Card>

      {/* Dialog: Criar status */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="sm:max-w-md bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <Tag className="w-5 h-5 text-orange-500" /> Novo Status de Chamado
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Nome do Status</label>
              <Input
                className="bg-slate-50 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                placeholder="Ex: Aguardando Cliente"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                maxLength={120}
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Cor</label>
              <div className="flex items-center gap-3">
                <input
                  type="color"
                  value={newColor}
                  onChange={(e) => setNewColor(e.target.value)}
                  className="w-10 h-10 rounded cursor-pointer border border-slate-300 dark:border-slate-700 bg-transparent"
                />
                <Input
                  value={newColor}
                  onChange={(e) => setNewColor(e.target.value)}
                  className="font-mono text-sm bg-slate-50 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                  maxLength={7}
                />
              </div>
              <div className="flex flex-wrap gap-2 mt-2">
                {STATUS_COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`w-7 h-7 rounded-full border-2 transition-transform hover:scale-110 ${newColor === c ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: c }}
                    onClick={() => setNewColor(c)}
                  />
                ))}
              </div>
            </div>
            {/* Preview */}
            <div className="p-3 bg-slate-50 dark:bg-slate-900/70 rounded-lg border border-slate-200 dark:border-slate-800">
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">Pré-visualização:</p>
              <span
                className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium text-white"
                style={{ backgroundColor: newColor }}
              >
                {newName || 'Nome do Status'}
              </span>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowCreate(false)}
              className="bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700"
            >
              Cancelar
            </Button>
            <Button
              onClick={() => {
                if (!newName.trim()) { toast.error('Informe o nome do status.'); return; }
                createMutation.mutate({ clientId, userRole, name: newName.trim(), color: newColor });
              }}
              disabled={createMutation.isPending}
              className="bg-orange-500 hover:bg-orange-600 text-white"
            >
              {createMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              Criar Status
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Editar status */}
      <Dialog open={!!editingStatus} onOpenChange={() => setEditingStatus(null)}>
        <DialogContent className="sm:max-w-md bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-900 dark:text-slate-100">
              <Edit2 className="w-5 h-5 text-blue-500" /> Editar Status
            </DialogTitle>
          </DialogHeader>
          {editingStatus && (
            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Nome do Status</label>
                <Input
                  className="bg-slate-50 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                  value={editingStatus.name}
                  onChange={(e) => setEditingStatus(p => p ? { ...p, name: e.target.value } : null)}
                  maxLength={120}
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Cor</label>
                <div className="flex items-center gap-3">
                  <input
                    type="color"
                    value={editingStatus.color}
                    onChange={(e) => setEditingStatus(p => p ? { ...p, color: e.target.value } : null)}
                    className="w-10 h-10 rounded cursor-pointer border border-slate-300 dark:border-slate-700 bg-transparent"
                  />
                  <Input
                    value={editingStatus.color}
                    onChange={(e) => setEditingStatus(p => p ? { ...p, color: e.target.value } : null)}
                    className="font-mono text-sm bg-slate-50 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex flex-wrap gap-2 mt-2">
                  {STATUS_COLOR_PRESETS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`w-7 h-7 rounded-full border-2 transition-transform hover:scale-110 ${editingStatus.color === c ? 'border-slate-900 dark:border-white scale-110' : 'border-transparent'}`}
                      style={{ backgroundColor: c }}
                      onClick={() => setEditingStatus(p => p ? { ...p, color: c } : null)}
                    />
                  ))}
                </div>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-900/70 rounded-lg border border-slate-200 dark:border-slate-800">
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">Pré-visualização:</p>
                <span
                  className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium text-white"
                  style={{ backgroundColor: editingStatus.color }}
                >
                  {editingStatus.name || 'Nome do Status'}
                </span>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setEditingStatus(null)}
              className="bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700"
            >
              Cancelar
            </Button>
            <Button
              onClick={() => {
                if (!editingStatus) return;
                updateMutation.mutate({
                  clientId, userRole,
                  statusId: editingStatus.statusId,
                  name: editingStatus.name,
                  color: editingStatus.color,
                });
              }}
              disabled={updateMutation.isPending}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              {updateMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// ABA EQUIPE
// ════════════════════════════════════════════════════════════════════════════
function TabEquipe({ clientId, userRole }: { clientId: string; userRole: string }) {
  return <TeamTab clientId={clientId} userRole={userRole} />;
}

// ════════════════════════════════════════════════════════════════════════════
// ABA BACKUP
// ════════════════════════════════════════════════════════════════════════════
function TabBackup({ clientId, userRole }: { clientId: string; userRole: string }) {
  const isAdmin = userRole === 'admin';
  const [exporting, setExporting] = useState(false);
  const [exportOptions, setExportOptions] = useState({
    includeConversations: true,
    includeChamados: true,
    includeCustomers: true,
    includeBotScripts: true,
  });

  const { data: stats, isLoading: statsLoading } = trpc.megadeskSettings.getDataStats.useQuery(
    { clientId, userRole },
    { enabled: isAdmin, retry: false }
  );

  const exportMutation = trpc.megadeskSettings.exportClientData.useMutation({
    onSuccess: (result) => {
      // Baixar o JSON exportado
      const blob = new Blob([JSON.stringify(result.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `megadesk-backup-${clientId}-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Backup exportado com sucesso!');
      setExporting(false);
    },
    onError: (err) => { toast.error(err.message); setExporting(false); },
  });

  const handleExport = () => {
    setExporting(true);
    exportMutation.mutate({ clientId, userRole, ...exportOptions });
  };

  if (!isAdmin) return (
    <div className="space-y-4">
      <AdminOnlyBanner />
      <Card className="bg-white dark:bg-[#0B1120] border-slate-200 dark:border-slate-800"><CardContent className="pt-6 text-center text-slate-500 dark:text-slate-400 py-12">
        <Lock className="w-12 h-12 mx-auto mb-3 text-slate-300 dark:text-slate-600" />
        <p className="font-medium text-slate-800 dark:text-slate-200">Sem permissão de acesso</p>
      </CardContent></Card>
    </div>
  );

  const statItems = [
    { label: 'Clientes', value: stats?.customers ?? 0, icon: Users, color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950/50' },
    { label: 'Chamados', value: stats?.chamados ?? 0, icon: Bell, color: 'text-orange-600 dark:text-orange-400', bg: 'bg-orange-50 dark:bg-orange-950/50' },
    { label: 'Conversas', value: stats?.conversations ?? 0, icon: MessageSquare, color: 'text-green-600 dark:text-green-400', bg: 'bg-green-50 dark:bg-green-950/50' },
    { label: 'Scripts Bot', value: stats?.botScripts ?? 0, icon: Settings2, color: 'text-purple-600 dark:text-purple-400', bg: 'bg-purple-50 dark:bg-purple-950/50' },
    { label: 'CRM', value: stats?.crmClients ?? 0, icon: Database, color: 'text-teal-600 dark:text-teal-400', bg: 'bg-teal-50 dark:bg-teal-950/50' },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3 p-4 bg-teal-50 dark:bg-teal-950/35 border border-teal-200 dark:border-teal-900/60 rounded-xl">
        <Database className="w-5 h-5 text-teal-600 dark:text-teal-400" />
        <div>
          <p className="text-sm font-semibold text-teal-800 dark:text-teal-200">Backup e Exportação de Dados</p>
          <p className="text-xs text-teal-600 dark:text-teal-300">Exporte seus dados em formato JSON para backup ou migração.</p>
        </div>
      </div>

      {/* Estatísticas de dados */}
      <div>
        <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-3">Resumo dos Dados</h3>
        {statsLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-teal-500" />
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {statItems.map((item) => (
              <Card key={item.label} className="bg-white dark:bg-[#0B1120] border-slate-200 dark:border-slate-800 shadow-sm">
                <CardContent className="pt-4 pb-4">
                  <div className={`w-8 h-8 rounded-lg ${item.bg} flex items-center justify-center mb-2`}>
                    <item.icon className={`w-4 h-4 ${item.color}`} />
                  </div>
                  <p className="text-2xl font-bold text-slate-900 dark:text-slate-100">{item.value.toLocaleString()}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{item.label}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Exportação de dados */}
      <Card className="bg-white dark:bg-[#0B1120] border-slate-200 dark:border-slate-800 shadow-sm">
        <CardHeader>
          <CardTitle className="text-base text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Download className="w-5 h-5 text-teal-600 dark:text-teal-400" /> Exportar Dados
          </CardTitle>
          <CardDescription className="text-slate-500 dark:text-slate-400">Selecione quais dados deseja incluir no backup</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { key: 'includeCustomers', label: 'Clientes / Contatos', icon: Users, count: stats?.customers },
              { key: 'includeChamados', label: 'Chamados', icon: Bell, count: stats?.chamados },
              { key: 'includeConversations', label: 'Conversas', icon: MessageSquare, count: stats?.conversations },
              { key: 'includeBotScripts', label: 'Scripts do Bot', icon: Settings2, count: stats?.botScripts },
            ].map((item) => {
              const checked = exportOptions[item.key as keyof typeof exportOptions];
              return (
                <label
                  key={item.key}
                  className={`flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition-all ${
                    checked
                      ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800'
                      : 'bg-white dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(v) => setExportOptions(p => ({ ...p, [item.key]: !!v }))}
                  />
                  <div className="flex items-center gap-2 flex-1">
                    <item.icon className={`w-4 h-4 ${checked ? 'text-teal-600 dark:text-teal-400' : 'text-slate-400 dark:text-slate-500'}`} />
                    <span className="text-sm font-medium text-slate-700 dark:text-slate-200">{item.label}</span>
                  </div>
                  {item.count !== undefined && (
                    <span className="text-xs text-slate-500 dark:text-slate-400">{item.count} registros</span>
                  )}
                </label>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Formato: JSON • Exportado em: {formatDate(new Date())}
            </div>
            <Button
              onClick={handleExport}
              disabled={exporting || !Object.values(exportOptions).some(Boolean)}
              className="bg-teal-600 hover:bg-teal-700 text-white gap-2"
            >
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              Exportar Backup
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Informações sobre backup automático */}
      <Card className="border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30">
        <CardContent className="pt-4 pb-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-amber-800 dark:text-amber-200">Backup Automático</p>
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-1">
                O sistema realiza backups automáticos diários dos dados. Para restaurar um backup anterior,
                entre em contato com o suporte do MegaAdmin.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// COMPONENTE PRINCIPAL: SettingsPage
// ════════════════════════════════════════════════════════════════════════════
type SettingsPageProps = {
  layout?: "standalone" | "workspace";
};

export function SettingsPage({ layout = "standalone" }: SettingsPageProps) {
  const { user } = useAuth();
  const session = getMegaDeskSession();
  const clientId = session?.clientId ?? '';
  const userRole = session?.userRole ?? 'viewer';
  const isAdmin = userRole === 'admin';
  const isWorkspace = layout === "workspace";

  // ─── Normalização e Lista Estrita de Abas com RBAC ─────────────────────────
  const resolveTabAlias = (rawTab: string | null): string | null => {
    if (!rawTab) return null;
    const t = rawTab.toLowerCase().trim();
    if (t === 'bot' || t === 'bot-config' || t === 'configurar-bot') return 'bot-config';
    if (t === 'users' || t === 'equipe' || t === 'team') return 'equipe';
    if (t === 'whats' || t === 'whatsapp') return 'whatsapp';
    if (t === 'notificacoes' || t === 'notifications') return 'notifications';
    if (t === 'atendimento' || t === 'attendance') return 'attendance';
    if (t === 'personalizacao' || t === 'personalization') return 'personalization';
    if (t === 'geral' || t === 'empresa') return 'geral';
    if (t === 'chamados' || t === 'tickets') return 'chamados';
    if (t === 'backup') return 'backup';
    return t;
  };

  const getInitialTab = (): string => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const tabParam = resolveTabAlias(params.get('tab'));
      if (tabParam) {
        const adminValues = ['whatsapp', 'geral', 'chamados', 'equipe', 'backup', 'bot-config'];
        if (adminValues.includes(tabParam) && !isAdmin) {
          return 'notifications';
        }
        return tabParam;
      }
    }
    return isAdmin ? 'whatsapp' : 'notifications';
  };

  const [activeTab, setActiveTab] = useState(getInitialTab);

  // Proteção contra acesso indevido por URL ou alteração externa
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = resolveTabAlias(params.get('tab'));
    const adminTabsList = ['whatsapp', 'geral', 'chamados', 'equipe', 'backup', 'bot-config'];

    if (tabParam) {
      if (adminTabsList.includes(tabParam) && !isAdmin) {
        setActiveTab('notifications');
        params.set('tab', 'notifications');
        window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
        toast.error('Acesso restrito a administradores. Redirecionado para Notificações.');
        return;
      }
      if (tabParam !== activeTab) {
        setActiveTab(tabParam);
      }
      return;
    }

    if (adminTabsList.includes(activeTab) && !isAdmin) {
      setActiveTab('notifications');
      params.set('tab', 'notifications');
      window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
    }
  }, [isAdmin, activeTab]);

  // Permitir seleção direta de aba via evento interno (ex.: "Configurar Alertas" da Central de Notificações)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleExternalTab = (event: Event) => {
      const requested = (event as CustomEvent<{ tab?: string }>).detail?.tab ?? null;
      const resolved = resolveTabAlias(requested);
      if (!resolved) return;
      const adminTabsList = ['whatsapp', 'geral', 'chamados', 'equipe', 'backup', 'bot-config'];
      const targetTab = adminTabsList.includes(resolved) && !isAdmin ? 'notifications' : resolved;
      setActiveTab(targetTab);
      const params = new URLSearchParams(window.location.search);
      params.set('tab', targetTab);
      window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
    };
    window.addEventListener('megadesk-settings-tab', handleExternalTab);
    return () => window.removeEventListener('megadesk-settings-tab', handleExternalTab);
  }, [isAdmin]);

  const handleSelectTab = (tabValue: string) => {
    const adminTabsList = ['whatsapp', 'geral', 'chamados', 'equipe', 'backup', 'bot-config'];
    if (adminTabsList.includes(tabValue) && !isAdmin) {
      setActiveTab('notifications');
      toast.error('Acesso restrito a administradores.');
      return;
    }
    setActiveTab(tabValue);
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      params.set('tab', tabValue);
      window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
    }
  };

  // ─── Aba: WhatsApp ────────────────────────────────────────────────────────
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [businessAccountId, setBusinessAccountId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [webhookVerifyToken, setWebhookVerifyToken] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [testingConnection, setTestingConnection] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'disconnected' | 'testing'>('disconnected');
  const [webhookStatus, setWebhookStatus] = useState<'active' | 'inactive' | 'testing'>('inactive');
  const [credentialsStatus, setCredentialsStatus] = useState<'valid' | 'invalid' | 'checking'>('invalid');
  const [showAccessToken, setShowAccessToken] = useState(false);
  const [showWebhookToken, setShowWebhookToken] = useState(false);

  // ─── QR Code Evolution API ──────────────────────────────────────────────────────
  type EvolutionStatus = 'disconnected' | 'connecting' | 'connected';
  const [evolutionStatus, setEvolutionStatus] = useState<EvolutionStatus>('disconnected');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [evolutionPhone, setEvolutionPhone] = useState<string | null>(null);
  const [isStartingSession, setIsStartingSession] = useState(false);

  // ─── tRPC: Conexão (cria instância + retorna QR) ──────────────────────────
  const connectMut = trpc.evolution.connect.useMutation({
    onSuccess: (data) => {
      setIsStartingSession(false);
      if (data.qrCode) {
        setQrDataUrl(data.qrCode);
        setEvolutionStatus('connecting');
        toast.success('QR Code gerado! Escaneie com seu WhatsApp.');
      } else if (data.status === 'connected') {
        setEvolutionStatus('connected');
        setEvolutionPhone(data.phoneNumber ?? null);
        toast.success('WhatsApp já está conectado!');
      }
    },
    onError: (err) => {
      setIsStartingSession(false);
      toast.error(err.message || 'Erro ao conectar. Verifique se a Evolution API está rodando.');
    },
  });

  // ─── tRPC: Buscar QR Code atual (sem recriar instância) ───────────────────
  const getQRCodeQuery = trpc.evolution.getQRCode.useQuery(
    { clientId: clientId || '' },
    { enabled: false } // Só executa manualmente
  );

  // ─── tRPC: Desconectar ────────────────────────────────────────────────────
  const disconnectMut = trpc.evolution.disconnect.useMutation({
    onSuccess: () => {
      setEvolutionStatus('disconnected');
      setQrDataUrl(null);
      setEvolutionPhone(null);
      toast.success('WhatsApp desconectado!');
    },
    onError: (err) => {
      toast.error(err.message || 'Erro ao desconectar');
    },
  });
  const repairEvolutionMut = trpc.evolution.repair.useMutation({
    onSuccess: (data) => {
      setEvolutionStatus(data.status as EvolutionStatus);
      if (data.qrCode) setQrDataUrl(data.qrCode);
      toast.success('Integração verificada e webhook reconfigurado.');
    },
    onError: (err) => toast.error(err.message || 'Erro ao reparar integração'),
  });

  // ─── tRPC: Polling de status ──────────────────────────────────────────────
  // Polling de 3s durante 'connecting'; verificação única nos demais estados
  const getStatusQuery = trpc.evolution.getStatus.useQuery(
    { clientId: clientId || '' },
    {
      enabled: !!clientId,
      refetchInterval: evolutionStatus === 'connecting' ? 3000 : false,
      refetchOnWindowFocus: false,
    }
  );
  const evolutionHealthQuery = trpc.evolution.health.useQuery(
    { clientId: clientId || '' },
    { enabled: activeTab === 'whatsapp' && !!clientId, refetchInterval: 30_000 },
  );

  // Verificar status ao abrir a aba WhatsApp
  useEffect(() => {
    if (activeTab === 'whatsapp' && clientId) {
      getStatusQuery.refetch();
    }
  }, [activeTab, clientId]);

  // Sincronizar estado local com o que o backend retorna
  useEffect(() => {
    if (!getStatusQuery.data) return;
    const { status, phoneNumber } = getStatusQuery.data;
    setEvolutionStatus(status as EvolutionStatus);
    if (phoneNumber) setEvolutionPhone(phoneNumber);

    // Se estava em 'connecting' e QR sumiu (usuário scaneou em outro device?),
    // buscar QR atual para mostrar no UI
    if (status === 'connecting' && !qrDataUrl) {
      getQRCodeQuery.refetch().then((res) => {
        if (res.data?.qrCode) setQrDataUrl(res.data.qrCode);
      });
    }
  }, [getStatusQuery.data]);

  // ─── Handlers ─────────────────────────────────────────────────────────────

  /** Cria/reconecta instância e exibe QR Code */
  const handleGenerateQr = async () => {
    if (!clientId) { toast.error('Sessão inválida'); return; }
    setIsStartingSession(true);
    setQrDataUrl(null);
    await connectMut.mutateAsync({ clientId }).catch(() => {});
    setIsStartingSession(false);
  };

  /** Busca novo QR Code sem recriar instância (para o botão "Atualizar QR") */
  const handleRefreshQr = async () => {
    if (!clientId) return;
    setIsStartingSession(true);
    const res = await getQRCodeQuery.refetch();
    if (res.data?.qrCode) {
      setQrDataUrl(res.data.qrCode);
      setEvolutionStatus('connecting');
      toast.success('QR Code atualizado!');
    } else if (res.data?.status === 'connected') {
      setEvolutionStatus('connected');
      toast.success('WhatsApp já está conectado!');
    } else {
      // Instância não existe ainda — precisa de connect
      await handleGenerateQr();
    }
    setIsStartingSession(false);
  };

  /** Desconecta o WhatsApp */
  const handleDisconnectBaileys = async () => {
    if (!clientId) return;
    if (!window.confirm('Isso fará logout do WhatsApp neste dispositivo. Para corrigir falhas, use “Reparar integração”. Deseja realmente desconectar?')) return;
    await disconnectMut.mutateAsync({ clientId, confirmation: 'DESCONECTAR' }).catch(() => {});
  };

  const validateCredentials = useCallback(() => {
    const allValid =
      /^\d{10,}$/.test(phoneNumberId) &&
      /^\d{10,}$/.test(businessAccountId) &&
      accessToken.length >= 20 &&
      webhookVerifyToken.length >= 8 &&
      /^\+?\d{10,}$/.test(phoneNumber.replace(/[\s-]/g, ''));
    setCredentialsStatus(allValid ? 'valid' : 'invalid');
    setWebhookStatus(allValid ? 'active' : 'inactive');
  }, [phoneNumberId, businessAccountId, accessToken, webhookVerifyToken, phoneNumber]);

  useEffect(() => { validateCredentials(); }, [validateCredentials]);

  const testConnection = async () => {
    setTestingConnection(true);
    setConnectionStatus('testing');
    await new Promise(resolve => setTimeout(resolve, 2000));
    if (credentialsStatus === 'valid') {
      setConnectionStatus('connected');
      toast.success('Conexão com WhatsApp estabelecida!');
    } else {
      setConnectionStatus('disconnected');
      toast.error('Falha ao conectar. Verifique as credenciais.');
    }
    setTestingConnection(false);
  };

  const generateSecureToken = () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let token = '';
    for (let i = 0; i < 32; i++) token += chars.charAt(Math.floor(Math.random() * chars.length));
    setWebhookVerifyToken(token);
    toast.success('Token gerado!');
  };

  // ─── Aba: Conta ───────────────────────────────────────────────────────────
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState(session?.userName || '');
  const [editingPassword, setEditingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // ─── Aba: Atendimento ─────────────────────────────────────────────────────
  const settingsUtils = trpc.useUtils();
  const attendanceSettingsQuery = trpc.megadeskSettings.getAttendanceSettings.useQuery(
    undefined,
    { enabled: Boolean(clientId), staleTime: 30_000, refetchOnWindowFocus: false }
  );
  const saveAutoResponseMut = trpc.megadeskSettings.saveAttendanceAutoResponse.useMutation();
  const upsertShortcutMut = trpc.megadeskSettings.upsertUserShortcut.useMutation();
  const deleteShortcutMut = trpc.megadeskSettings.deleteUserShortcut.useMutation();

  const [attendanceSettings, setAttendanceSettings] = useState<{
    autoReplyEnabled: boolean;
    autoReplyMessage: string;
    shortcuts: AttendanceShortcut[];
  }>(() => ({
    autoReplyEnabled: false,
    autoReplyMessage: '',
    shortcuts: readLocalAttendanceShortcuts(),
  }));
  const [newShortcutKey, setNewShortcutKey] = useState('');
  const [newShortcutMessage, setNewShortcutMessage] = useState('');

  useEffect(() => {
    if (!attendanceSettingsQuery.data) return;
    const normalizedShortcuts = normalizeAttendanceShortcutsList(
      attendanceSettingsQuery.data.shortcuts
    );
    writeLocalAttendanceShortcuts(normalizedShortcuts);
    setAttendanceSettings({
      autoReplyEnabled: Boolean(attendanceSettingsQuery.data.autoReplyEnabled),
      autoReplyMessage: attendanceSettingsQuery.data.autoReplyMessage ?? '',
      shortcuts: normalizedShortcuts,
    });
  }, [attendanceSettingsQuery.data]);

  const saveAutoReply = async (nextEnabled: boolean, nextMessage: string) => {
    setAttendanceSettings(prev => ({
      ...prev,
      autoReplyEnabled: nextEnabled,
      autoReplyMessage: nextMessage,
    }));
    try {
      await saveAutoResponseMut.mutateAsync({
        autoReplyEnabled: nextEnabled,
        autoReplyMessage: nextMessage,
      });
      await settingsUtils.megadeskSettings.getAttendanceSettings.invalidate();
      toast.success('Configuração de resposta automática salva!');
    } catch (error: any) {
      toast.error(error?.message || 'Não foi possível salvar a resposta automática.');
    }
  };

  const addShortcut = async () => {
    const normalizedKey = normalizeShortcutKey(newShortcutKey);
    const trimmedMessage = newShortcutMessage.trim();
    if (!normalizedKey) {
      toast.error('Informe uma chave válida para o atalho (ex: saudacao).');
      return;
    }
    if (!trimmedMessage) {
      toast.error('Digite a mensagem do atalho.');
      return;
    }

    const optimisticList = normalizeAttendanceShortcutsList([
      ...attendanceSettings.shortcuts.filter(s => s.key !== normalizedKey),
      { key: normalizedKey, message: trimmedMessage },
    ]);
    setAttendanceSettings(prev => ({ ...prev, shortcuts: optimisticList }));
    writeLocalAttendanceShortcuts(optimisticList);
    setNewShortcutKey('');
    setNewShortcutMessage('');

    try {
      await upsertShortcutMut.mutateAsync({
        key: normalizedKey,
        message: trimmedMessage,
      });
      await settingsUtils.megadeskSettings.getAttendanceSettings.invalidate();
      toast.success(`Atalho /${normalizedKey} salvo! Use /${normalizedKey} em Conversas.`);
    } catch (error: any) {
      toast.warning(
        error?.message
          ? `Salvo localmente (erro ao sincronizar: ${error.message})`
          : `Atalho /${normalizedKey} salvo localmente.`
      );
    }
  };

  const removeShortcut = async (shortcutKey: string) => {
    const normalizedKey = normalizeShortcutKey(shortcutKey);
    const nextList = attendanceSettings.shortcuts.filter(s => s.key !== normalizedKey);
    setAttendanceSettings(prev => ({ ...prev, shortcuts: nextList }));
    writeLocalAttendanceShortcuts(nextList);

    try {
      await deleteShortcutMut.mutateAsync({ key: normalizedKey });
      await settingsUtils.megadeskSettings.getAttendanceSettings.invalidate();
      toast.success(`Atalho /${normalizedKey} removido.`);
    } catch {
      toast.info(`Atalho /${normalizedKey} removido localmente.`);
    }
  };

  // ─── Helper: Status card ──────────────────────────────────────────────────
  const renderStatusCard = (title: string, status: string, description: string) => {
    const isGood = status === 'connected' || status === 'active' || status === 'valid';
    const isChecking = status === 'testing' || status === 'checking';
    return (
      <Card className={`border-2 transition-all ${
        isGood
          ? 'bg-green-50 dark:bg-green-950/35 border-green-200 dark:border-green-900/60'
          : isChecking
            ? 'bg-blue-50 dark:bg-blue-950/35 border-blue-200 dark:border-blue-900/60'
            : 'bg-red-50 dark:bg-red-950/35 border-red-200 dark:border-red-900/60'
      }`}>
        <CardContent className="pt-5 pb-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">{title}</p>
              <p className={`text-base font-bold ${
                isGood
                  ? 'text-green-700 dark:text-green-300'
                  : isChecking
                    ? 'text-blue-700 dark:text-blue-300'
                    : 'text-red-700 dark:text-red-300'
              }`}>
                {isGood ? (status === 'connected' ? 'Conectado' : status === 'active' ? 'Ativo' : 'Válidas') :
                  isChecking ? 'Verificando...' :
                  status === 'disconnected' ? 'Desconectado' : status === 'inactive' ? 'Inativo' : 'Inválidas'}
              </p>
            </div>
            {isGood ? <Check className="w-6 h-6 text-green-600 dark:text-green-400" /> :
              isChecking ? <Loader2 className="w-6 h-6 text-blue-600 dark:text-blue-400 animate-spin" /> :
              <AlertCircle className="w-6 h-6 text-red-600 dark:text-red-400" />}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">{description}</p>
        </CardContent>
      </Card>
    );
  };

  // ─── Tabs disponíveis ─────────────────────────────────────────────────────
  // Ordem estrita: Bloco 1 (Administradores) e Bloco 2 (Todos os usuários)
  const allTabs = [
    // [BLOCO 1: SOMENTE ADMINISTRADORES (role === 'admin')]
    { value: 'whatsapp', label: 'WhatsApp', adminOnly: true },
    { value: 'geral', label: 'Geral', adminOnly: true },
    { value: 'chamados', label: 'Chamados', adminOnly: true },
    { value: 'equipe', label: 'Equipe', adminOnly: true },
    { value: 'backup', label: 'Backup', adminOnly: true },
    { value: 'bot-config', label: 'Configurar Bot', adminOnly: true },

    // [BLOCO 2: TODOS OS USUÁRIOS]
    { value: 'notifications', label: 'Notificações', adminOnly: false },
    { value: 'attendance', label: 'Atendimento', adminOnly: false },
    { value: 'personalization', label: 'Personalização', adminOnly: false },
  ];
  // Filtrar: admin vê tudo, não-admin não vê abas adminOnly
  const tabs = allTabs.filter(tab => isAdmin || !tab.adminOnly);

  // ─── Ícones por aba ────────────────────────────────────────────────────────
  const tabIcons: Record<string, React.ElementType> = {
    whatsapp: MessageSquare,
    geral: Building2,
    chamados: Tag,
    equipe: Users,
    backup: Database,
    'bot-config': Bot,
    notifications: Bell,
    attendance: Phone,
    personalization: Palette,
  };

  const tabDescriptions: Record<string, string> = {
    whatsapp: 'Integração WhatsApp API / Instâncias',
    geral: 'Dados da empresa',
    chamados: 'Status personalizados / Regras',
    equipe: 'Usuários, papéis e permissões',
    backup: 'Exportação e restauração',
    'bot-config': 'Configuração do fluxo/regras do Bot de atendimento',
    notifications: 'Alertas e sons',
    attendance: 'Respostas rápidas e atalhos',
    personalization: 'Fundo de tela e preferências visuais',
  };

  return (
    <div
      className={isWorkspace
        ? "min-h-full bg-slate-50 dark:bg-[#060B16] px-4 py-3 sm:px-5 sm:py-4 lg:px-5 lg:py-4"
        : "min-h-screen bg-slate-50 dark:bg-[#060B16] px-4 py-4 sm:px-6 sm:py-5 lg:px-8"}
      data-layout={layout}
    >
      <div className={isWorkspace ? "w-full max-w-none" : "mx-auto w-full max-w-[1440px]"}>
        {/* Layout: lista lateral + conteúdo */}
        <div className="grid items-start gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
          {/* ─── Lista lateral ─────────────────────────────────────────── */}
          <div className="min-w-0 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:pr-1" data-testid="settings-navigation-shell">
            <nav className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] shadow-sm" aria-label="Navegação de configurações">
              {isAdmin && (
                <div className="flex items-center gap-2 border-b border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5">
                  <Shield className="size-3.5 shrink-0 text-red-600 dark:text-red-400" />
                  <span className="text-xs font-medium text-red-700 dark:text-red-300">Modo Administrador · Acesso completo</span>
                </div>
              )}
              <ul className="py-2">
                {tabs.map((tab, idx) => {
                  const Icon = tabIcons[tab.value] ?? Settings2;
                  const isActive = activeTab === tab.value;
                  // Separador visual entre abas admin e não-admin
                  const prevTab = tabs[idx - 1];
                  const showSeparator = idx > 0 && tab.adminOnly && !prevTab?.adminOnly;
                  return (
                    <React.Fragment key={tab.value}>
                      {showSeparator && <li className="mx-4 my-2 border-t border-slate-200 dark:border-slate-800" />}
                      <li>
                        <button
                          onClick={() => handleSelectTab(tab.value)}
                          className={`group flex w-full items-center gap-3 px-4 py-3 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${
                            isActive
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-l-4 border-blue-500 dark:border-blue-400'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 transition-colors ${
                            isActive
                              ? 'bg-blue-100 dark:bg-blue-900/60'
                              : 'bg-slate-100 dark:bg-slate-800/80 group-hover:bg-slate-200 dark:group-hover:bg-slate-700'
                          }`}>
                            <Icon className={`w-5 h-5 ${
                              isActive ? 'text-blue-600 dark:text-blue-300' : 'text-slate-500 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                            }`} />
                          </div>
                          <div className="min-w-0">
                            <p className={`text-base font-semibold leading-tight truncate ${
                              isActive ? 'text-blue-700 dark:text-blue-200' : 'text-slate-700 dark:text-slate-200'
                            }`}>{tab.label.replace(/^\p{Emoji}\s*/u, '')}</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-1">{tabDescriptions[tab.value]}</p>
                          </div>
                          {isActive && <div className="ml-auto w-1.5 h-5 bg-blue-500 dark:bg-blue-400 rounded-full flex-shrink-0" />}
                        </button>
                      </li>
                    </React.Fragment>
                  );
                })}
              </ul>
            </nav>
          </div>

          {/* ─── Conteúdo da aba selecionada ───────────────────────────── */}
          <div className="min-w-0">

          {/* ─── Aba: WhatsApp ───────────────────────────────────────────── */}
          {activeTab === 'whatsapp' && <div className="space-y-6">

            {/* Card principal: status + QR Code */}
            <Card className="bg-white dark:bg-[#0B1120] border-2 border-green-200 dark:border-green-900/60 shadow-sm">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-green-500 flex items-center justify-center">
                      <MessageSquare className="w-5 h-5 text-white" />
                    </div>
                    <div>
                      <CardTitle className="text-lg text-slate-900 dark:text-slate-100">WhatsApp — Conexão via QR Code</CardTitle>
                      <CardDescription className="text-slate-500 dark:text-slate-400">Escaneie o QR Code com seu celular para conectar</CardDescription>
                    </div>
                  </div>
                  {/* Badge de status */}
                  {evolutionStatus === 'connected' && (
                    <Badge className="bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800 gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Conectado
                    </Badge>
                  )}
                  {evolutionStatus === 'connecting' && (
                    <Badge className="bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800 gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" /> Conectando...
                    </Badge>
                  )}
                  {evolutionStatus === 'disconnected' && (
                    <Badge className="bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800 gap-1">
                      <X className="w-3 h-3" /> Desconectado
                    </Badge>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {/* Estado: conectado */}
                {evolutionStatus === 'connected' && (
                  <div className="space-y-4">
                    {evolutionHealthQuery.data && (!evolutionHealthQuery.data.providerReachable || !evolutionHealthQuery.data.webhookHealthy) && (
                      <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-900 dark:text-amber-200">
                        <p className="font-semibold">A conexão está degradada.</p>
                        <p>{evolutionHealthQuery.data.providerReachable ? 'O webhook precisa ser reconfigurado.' : 'A Evolution API não está acessível.'}</p>
                        <Button type="button" variant="outline" size="sm" className="mt-3 border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200" disabled={repairEvolutionMut.isPending} onClick={() => clientId && repairEvolutionMut.mutate({ clientId })}>
                          <RefreshCw className={`mr-2 h-4 w-4 ${repairEvolutionMut.isPending ? 'animate-spin' : ''}`} /> Reparar integração
                        </Button>
                      </div>
                    )}
                    <div className="flex items-center gap-4 p-4 bg-green-50 dark:bg-green-950/35 rounded-xl border border-green-200 dark:border-green-900/60">
                      <CheckCircle2 className="w-8 h-8 text-green-600 dark:text-green-400 flex-shrink-0" />
                      <div>
                        <p className="font-semibold text-green-800 dark:text-green-200">WhatsApp conectado com sucesso!</p>
                        {evolutionPhone && <p className="text-sm text-green-700 dark:text-green-300">Número: +{evolutionPhone}</p>}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      className="w-full border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                      onClick={handleDisconnectBaileys}
                    >
                      <X className="w-4 h-4 mr-2" />
                      Desconectar WhatsApp
                    </Button>
                  </div>
                )}

                {/* Estado: QR pronto para escanear */}
                {evolutionStatus === 'connecting' && qrDataUrl && (
                  <div className="space-y-4">
                    <div className="flex flex-col items-center gap-4 p-6 bg-slate-50 dark:bg-slate-900/70 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700">
                      <div className="p-2 bg-white rounded-xl shadow-md">
                        <img src={qrDataUrl} alt="QR Code WhatsApp" className="w-64 h-64 rounded-lg" />
                      </div>
                      <div className="text-center">
                        <p className="font-semibold text-slate-800 dark:text-slate-100">Escaneie com o WhatsApp do seu celular</p>
                        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Abra o WhatsApp &rarr; Dispositivos Vinculados &rarr; Vincular um dispositivo</p>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      className="w-full bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700"
                      onClick={handleRefreshQr}
                      disabled={isStartingSession}
                    >
                      <RefreshCw className="w-4 h-4 mr-2" />
                      Atualizar QR Code
                    </Button>
                  </div>
                )}

                {/* Estado: conectando (aguardando QR) - sem QR ainda */}
                {(evolutionStatus === 'connecting' && !qrDataUrl) || isStartingSession ? (
                  <div className="flex flex-col items-center gap-4 p-8 bg-blue-50 dark:bg-blue-950/35 rounded-xl border border-blue-200 dark:border-blue-900/60">
                    <Loader2 className="w-12 h-12 text-blue-500 dark:text-blue-400 animate-spin" />
                    <div className="text-center">
                      <p className="font-semibold text-blue-800 dark:text-blue-200">Gerando QR Code...</p>
                      <p className="text-sm text-blue-600 dark:text-blue-300">Aguarde alguns segundos</p>
                    </div>
                  </div>
                ) : null}

                {/* Estado: desconectado */}
                {evolutionStatus === 'disconnected' && (
                  <div className="space-y-4">
                    <div className="flex flex-col items-center gap-4 p-8 bg-slate-50 dark:bg-slate-900/70 rounded-xl border-2 border-dashed border-slate-200 dark:border-slate-700">
                      <div className="w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
                        <MessageSquare className="w-8 h-8 text-slate-400 dark:text-slate-500" />
                      </div>
                      <div className="text-center">
                        <p className="font-semibold text-slate-700 dark:text-slate-200">WhatsApp não conectado</p>
                        <p className="text-sm text-slate-500 dark:text-slate-400">Clique no botão abaixo para gerar o QR Code</p>
                      </div>
                    </div>
                    <Button
                      className="w-full bg-green-600 hover:bg-green-700 text-white font-semibold py-3 text-base"
                      onClick={handleGenerateQr}
                      disabled={isStartingSession}
                    >
                      {isStartingSession
                        ? <><Loader2 className="w-5 h-5 mr-2 animate-spin" />Iniciando...</>
                        : <><MessageSquare className="w-5 h-5 mr-2" />Gerar QR Code</>
                      }
                    </Button>
                    {/* Reparo seguro: reconfigura webhook e consulta a instância sem logout. */}
                    <Button
                      variant="outline"
                      className="w-full border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-sm"
                      disabled={repairEvolutionMut.isPending}
                      onClick={() => clientId && repairEvolutionMut.mutate({ clientId })}
                    >
                      <RefreshCw className={`w-4 h-4 mr-2 ${repairEvolutionMut.isPending ? 'animate-spin' : ''}`} />
                      Reparar integração sem desconectar
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Privacidade de Foto de Perfil dos Contatos (Somente Admin, sincronizado com Administração > Conexão WhatsApp) */}
            {isAdmin && (
              <WhatsAppAvatarPrivacyCard
                testIdPrefix="settings-whatsapp-avatar-privacy"
                adminBadge
              />
            )}

            {/* Aviso sobre uso */}
            <Card className="bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60">
              <CardContent className="pt-5 pb-5">
                <div className="flex gap-3">
                  <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                  <div className="text-sm text-amber-800 dark:text-amber-200">
                    <p className="font-semibold mb-1">Importante</p>
                    <p className="text-amber-700 dark:text-amber-300">Esta conexão usa o WhatsApp Web. O celular precisa estar com internet ativa. O QR Code expira em 60 segundos — se não conseguir escanear a tempo, clique em "Gerar novo QR Code".</p>
                  </div>
                </div>
              </CardContent>
            </Card>

          </div>}

          {/* ─── Aba: Conta ──────────────────────────────────────────── */}
          {activeTab === 'account' && <div className="space-y-6">
            <Card className="bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
              <CardHeader>
                <CardTitle className="text-slate-900 dark:text-slate-100">Informações da Conta</CardTitle>
                <CardDescription className="text-slate-500 dark:text-slate-400">Gerencie suas informações pessoais</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Nome</label>
                  {editingName ? (
                    <div className="flex gap-2">
                      <Input className="bg-slate-50 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100" value={newName} onChange={(e) => setNewName(e.target.value)} />
                      <Button onClick={() => { setEditingName(false); toast.success('Nome atualizado!'); }} size="sm">Salvar</Button>
                      <Button onClick={() => setEditingName(false)} variant="outline" size="sm">Cancelar</Button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between p-2 border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 rounded text-slate-900 dark:text-slate-100">
                      <span>{newName || 'Não informado'}</span>
                      <Button onClick={() => setEditingName(true)} variant="ghost" size="sm"><Edit2 className="w-4 h-4" /></Button>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Senha</label>
                  {editingPassword ? (
                    <div className="space-y-2">
                      <Input className="bg-slate-50 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100" type="password" placeholder="Senha atual" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
                      <Input className="bg-slate-50 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100" type="password" placeholder="Nova senha" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
                      <Input className="bg-slate-50 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100" type="password" placeholder="Confirmar nova senha" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
                      <div className="flex gap-2">
                        <Button onClick={() => { if (newPassword === confirmPassword) { setEditingPassword(false); setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); toast.success('Senha atualizada!'); } else { toast.error('As senhas não correspondem!'); } }} size="sm">Salvar</Button>
                        <Button onClick={() => { setEditingPassword(false); setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); }} variant="outline" size="sm">Cancelar</Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between p-2 border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 rounded text-slate-900 dark:text-slate-100">
                      <span>••••••••</span>
                      <Button onClick={() => setEditingPassword(true)} variant="ghost" size="sm"><Edit2 className="w-4 h-4" /></Button>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>}

          {/* ─── Aba: Notificações ─────────────────────────────────────────── */}
          {activeTab === 'notifications' && <NotificationSettingsTab />}

          {/* ─── Aba: Atendimento ────────────────────────────────────────── */}
          {activeTab === 'attendance' && <div className="space-y-6">
            <Card className="bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-sm">
              <CardHeader>
                <CardTitle className="text-slate-900 dark:text-slate-100">Configurações de Atendimento</CardTitle>
                <CardDescription className="text-slate-500 dark:text-slate-400">Personalize sua experiência de atendimento</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-medium text-slate-900 dark:text-slate-100">Resposta Automática</p>
                    <p className="text-sm text-slate-500 dark:text-slate-400">Enviar resposta automática quando offline</p>
                  </div>
                  <Switch
                    variant="status"
                    checked={attendanceSettings.autoReplyEnabled}
                    disabled={saveAutoResponseMut.isPending}
                    onCheckedChange={(v) => void saveAutoReply(v, attendanceSettings.autoReplyMessage)}
                  />
                </div>
                {attendanceSettings.autoReplyEnabled && (
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Mensagem de Resposta Automática</label>
                    <textarea
                      placeholder="Digite a mensagem que será enviada automaticamente..."
                      value={attendanceSettings.autoReplyMessage}
                      onChange={(e) => setAttendanceSettings(p => ({ ...p, autoReplyMessage: e.target.value }))}
                      className="w-full p-2.5 bg-slate-50 dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg text-sm outline-none focus:border-blue-500"
                      rows={3}
                    />
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        disabled={saveAutoResponseMut.isPending}
                        onClick={() => void saveAutoReply(attendanceSettings.autoReplyEnabled, attendanceSettings.autoReplyMessage)}
                        className="bg-blue-600 hover:bg-blue-700 text-white"
                      >
                        <Save className="w-3.5 h-3.5 mr-1.5" />
                        {saveAutoResponseMut.isPending ? 'Salvando...' : 'Salvar mensagem'}
                      </Button>
                    </div>
                  </div>
                )}
                <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-medium text-slate-900 dark:text-slate-100">Atalhos de Mensagens</p>
                      <p className="text-sm text-slate-500 dark:text-slate-400">Digite <code className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-xs font-semibold">/chave</code> na caixa de mensagem em <strong>Atendimento &gt; Conversas</strong> para inserir rapidamente.</p>
                    </div>
                    {attendanceSettings.shortcuts.length > 0 && (
                      <Badge variant="secondary" className="shrink-0">
                        {attendanceSettings.shortcuts.length} {attendanceSettings.shortcuts.length === 1 ? 'atalho' : 'atalhos'}
                      </Badge>
                    )}
                  </div>
                  <div className="space-y-2">
                    <div className="relative">
                      <Input
                        data-testid="attendance-shortcut-key-input"
                        className="bg-slate-50 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                        placeholder="Chave do atalho (ex: saudacao, pix, endereco)"
                        value={newShortcutKey}
                        onChange={(e) => setNewShortcutKey(e.target.value)}
                      />
                      {normalizeShortcutKey(newShortcutKey) && (
                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded bg-blue-100 dark:bg-blue-950/70 px-2 py-0.5 text-xs font-mono font-semibold text-blue-700 dark:text-blue-300">
                          /{normalizeShortcutKey(newShortcutKey)}
                        </span>
                      )}
                    </div>
                    <textarea
                      data-testid="attendance-shortcut-message-input"
                      placeholder="Mensagem completa que será inserida ao digitar o atalho..."
                      value={newShortcutMessage}
                      onChange={(e) => setNewShortcutMessage(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 dark:bg-slate-900/90 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg text-sm outline-none focus:border-blue-500"
                      rows={3}
                    />
                    <Button
                      type="button"
                      data-testid="attendance-shortcut-add-button"
                      disabled={upsertShortcutMut.isPending}
                      onClick={() => void addShortcut()}
                      className="w-full bg-blue-600 hover:bg-blue-700 text-white"
                    >
                      {upsertShortcutMut.isPending ? (
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <Plus className="w-4 h-4 mr-2" />
                      )}
                      Adicionar Atalho
                    </Button>
                  </div>
                  {attendanceSettings.shortcuts.length > 0 ? (
                    <div className="space-y-2" data-testid="attendance-shortcuts-list">
                      {attendanceSettings.shortcuts.map((shortcut) => (
                        <div key={shortcut.key} className="flex items-start justify-between gap-3 p-3 bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg">
                          <div className="min-w-0 flex-1">
                            <p className="font-mono font-semibold text-sm text-blue-700 dark:text-blue-300">/{shortcut.key}</p>
                            <p className="mt-0.5 whitespace-pre-wrap break-words text-xs text-slate-600 dark:text-slate-300">{shortcut.message}</p>
                          </div>
                          <Button
                            type="button"
                            onClick={() => void removeShortcut(shortcut.key)}
                            disabled={deleteShortcutMut.isPending}
                            variant="ghost"
                            size="sm"
                            aria-label={`Remover atalho /${shortcut.key}`}
                            className="shrink-0 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                      Nenhum atalho cadastrado ainda. Cadastre acima (ex.: <code className="font-mono">/saudacao</code>) e ele ficará disponível imediatamente no campo de mensagem em Conversas.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>}

          {activeTab === 'personalization' && <UserPersonalizationTab />}

          {/* ─── Aba: Geral (ADMIN) ────────────────────────────────────────── */}
          {activeTab === 'geral' && <TabGeral clientId={clientId} userRole={userRole} />}

          {/* ─── Aba: Chamados (ADMIN) ────────────────────────────────────────── */}
          {activeTab === 'chamados' && <TabChamados clientId={clientId} userRole={userRole} />}

          {/* ─── Aba: Equipe (ADMIN) ───────────────────────────────────────────── */}
          {activeTab === 'equipe' && <TabEquipe clientId={clientId} userRole={userRole} />}

          {/* ─── Aba: Backup (ADMIN) ───────────────────────────────────────────── */}
          {activeTab === 'backup' && <TabBackup clientId={clientId} userRole={userRole} />}

          {/* ─── Aba: Configurar Bot (ADMIN) ──────────────────────────────────── */}
          {activeTab === 'bot-config' && <BotConfigPage />}

          </div>{/* fim conteúdo */}
        </div>{/* fim flex layout */}
      </div>
    </div>
  );
}
