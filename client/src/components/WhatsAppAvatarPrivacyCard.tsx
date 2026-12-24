import React from "react";
import { Shield } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export interface WhatsAppAvatarPrivacyCardViewProps {
  showContactAvatars: boolean;
  isSaving?: boolean;
  onChange: (nextValue: boolean) => void;
  testIdPrefix?: string;
  adminBadge?: boolean;
}

export function WhatsAppAvatarPrivacyCardView({
  showContactAvatars,
  isSaving = false,
  onChange,
  testIdPrefix = "whatsapp-avatar-privacy",
  adminBadge = false,
}: WhatsAppAvatarPrivacyCardViewProps) {
  return (
    <Card
      data-testid={`${testIdPrefix}-card`}
      className="bg-white dark:bg-[#0B1120] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 shadow-xs"
    >
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Privacidade — Foto de perfil do WhatsApp
          </CardTitle>
          {adminBadge && (
            <span className="rounded-full border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              Somente Admin
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            Exibir foto de perfil dos contatos do WhatsApp nas conversas?
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Configuração global da empresa: vale automaticamente para <strong>todos os usuários</strong> no Atendimento. Quando marcada como <strong>Não</strong>, apenas as iniciais do contato são exibidas por privacidade.
          </p>
        </div>
        <div
          className="inline-flex shrink-0 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-700"
          role="group"
          aria-label="Exibir foto de perfil do WhatsApp dos contatos"
        >
          <button
            type="button"
            data-testid={`${testIdPrefix}-yes`}
            aria-pressed={showContactAvatars}
            disabled={isSaving}
            onClick={() => onChange(true)}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
              showContactAvatars
                ? "bg-emerald-600 text-white shadow-xs"
                : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            Sim
          </button>
          <button
            type="button"
            data-testid={`${testIdPrefix}-no`}
            aria-pressed={!showContactAvatars}
            disabled={isSaving}
            onClick={() => onChange(false)}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
              !showContactAvatars
                ? "bg-slate-800 dark:bg-slate-700 text-white shadow-xs"
                : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            Não
          </button>
        </div>
      </CardContent>
    </Card>
  );
}

export function WhatsAppAvatarPrivacyCard({
  testIdPrefix,
  adminBadge = false,
}: {
  testIdPrefix?: string;
  adminBadge?: boolean;
}) {
  const utils = trpc.useUtils();
  const privacyQuery = trpc.megadeskSettings.getPrivacySettings.useQuery(undefined, {
    staleTime: 30_000,
    retry: false,
  });

  const savePrivacyMutation = trpc.megadeskSettings.savePrivacySettings.useMutation({
    onMutate: async (vars) => {
      await utils.megadeskSettings.getPrivacySettings.cancel();
      const previous = utils.megadeskSettings.getPrivacySettings.getData();
      utils.megadeskSettings.getPrivacySettings.setData(undefined, {
        showContactAvatars: vars.showContactAvatars,
      });
      return { previous };
    },
    onSuccess: (res) => {
      utils.megadeskSettings.getPrivacySettings.setData(undefined, {
        showContactAvatars: res.showContactAvatars,
      });
      void utils.megadeskSettings.getPrivacySettings.invalidate();
      void utils.megadeskSettings.getCompanySettings.invalidate();
      void utils.conversations.list.invalidate();
      toast.success(
        res.showContactAvatars
          ? "Foto de perfil dos contatos habilitada para toda a empresa."
          : "Foto de perfil dos contatos ocultada por privacidade para toda a empresa."
      );
    },
    onError: (err, _vars, context) => {
      if (context?.previous) {
        utils.megadeskSettings.getPrivacySettings.setData(undefined, context.previous);
      }
      toast.error(err.message || "Não foi possível atualizar a configuração de privacidade.");
    },
  });

  const showContactAvatars = privacyQuery.data?.showContactAvatars ?? true;

  return (
    <WhatsAppAvatarPrivacyCardView
      showContactAvatars={showContactAvatars}
      isSaving={savePrivacyMutation.isPending}
      onChange={(nextValue) => {
        if (nextValue === showContactAvatars || savePrivacyMutation.isPending) return;
        savePrivacyMutation.mutate({ showContactAvatars: nextValue });
      }}
      testIdPrefix={testIdPrefix}
      adminBadge={adminBadge}
    />
  );
}

