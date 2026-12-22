import React, { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  AlertTriangle,
  Bot,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  FlaskConical,
  Globe,
  HelpCircle,
  Instagram,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  Upload,
  UserCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  ProspectingAiProfileInput,
  ProspectingConversationStyle,
  ProspectingResponseLength,
  ProspectingUserIdentityInput,
  SimulateB2bReplyResult,
} from "../../../../server/modules/crm/prospecting/contracts";

interface ProspectingAiStudioProps {
  activeClientId: string | null;
}

interface SimulatorTurn {
  id: string;
  role: "prospect" | "bot";
  text: string;
  sentPortfolioPdf?: boolean;
  portfolioFileName?: string | null;
  meta?: Pick<
    SimulateB2bReplyResult,
    | "actionTaken"
    | "actionSummary"
    | "detectedAutoReply"
    | "blockedDuplicatePdf"
    | "brasiliaGreeting"
    | "charCount"
    | "usedFallbackReason"
    | "resolvedSpeakerName"
    | "resolvedSpeakerRole"
  >;
}

const DEFAULT_TRIGGERS =
  "portfolio, portfólio, catálogo, catalogo, apresentação, apresentacao, pdf, materiais";

const DEFAULT_OUTREACH =
  "Boa tarde! Tudo bem? Vi sua empresa em Curitiba e gostaria de apresentar uma solução para ajudar na sua operação. Podemos conversar rapidamente?";

const QUICK_TEST_SCENARIOS: Array<{
  id: string;
  label: string;
  badge: string;
  prospectName?: string;
  prospectCityState?: string;
  message: string;
  hour?: number;
}> = [
  {
    id: "accept_talk",
    label: "1. Aceitou falar",
    badge: "Pitch inicial",
    prospectName: "Grupo Samba Trio",
    prospectCityState: "Curitiba/PR",
    message: "Boa tarde, bem e vc? Podemos sim",
    hour: 14,
  },
  {
    id: "auto_reply",
    label: "2. Auto-resposta WhatsApp",
    badge: "Anti-inversão",
    prospectName: "Top Line Eventos",
    prospectCityState: "Curitiba/PR",
    message:
      "Seja bem-vindo(a) a *Top Line Eventos*! Agradecemos por sua mensagem.\nPara facilitar o orçamento, informe:\n• Tipo de evento\n• Data\n• Local\nHorário de atendimento: Terça a Sexta 10h às 20h.",
    hour: 15,
  },
  {
    id: "ask_name",
    label: "3. Perguntou seu nome",
    badge: "Identidade",
    prospectName: "Produtora Alpha",
    prospectCityState: "Curitiba/PR",
    message: "Qual é seu nome por gentileza?",
    hour: 15,
  },
  {
    id: "ask_portfolio",
    label: "4. Pediu proposta/PDF",
    badge: "Portfólio 1x",
    prospectName: "Cerimonial Luz",
    prospectCityState: "Curitiba/PR",
    message:
      "Bom dia, tudo bem? Fique à vontade para enviar sua proposta/portfólio por aqui, podemos analisar e indicar para nossos clientes.",
    hour: 10,
  },
  {
    id: "thanks_after_pdf",
    label: "5. Disse 'Obrigada!'",
    badge: "Não duplicar PDF",
    message: "Obrigada!",
    hour: 10,
  },
  {
    id: "out_of_region",
    label: "6. Outro Estado (ES)",
    badge: "Fora da região",
    prospectName: "Espaço Festas Cariacica",
    prospectCityState: "Cariacica/ES",
    message:
      "Olá! É um prazer receber seu contato. Para prepararmos seu orçamento informe tipo de evento, data e convidados. 📍 Cariacica - ES",
    hour: 11,
  },
];

const ACTION_BADGE_MAP: Record<
  SimulateB2bReplyResult["actionTaken"],
  { label: string; className: string }
> = {
  continue_conversation: {
    label: "Continuar conversa",
    className:
      "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
  },
  record_progress: {
    label: "Avanço registrado no CRM",
    className:
      "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
  },
  send_portfolio_pdf: {
    label: "Enviar PDF Portfólio",
    className:
      "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
  },
  qualify_to_pipeline: {
    label: "Qualificar no Funil + Humano",
    className:
      "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
  },
  dismiss_prospect: {
    label: "Encerrar / Descartar",
    className:
      "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
  },
};

const inputCls =
  "w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500 transition";

const labelCls =
  "block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1";

export function shouldHydratePlaybookFromQuery(params: {
  activeClientId: string | null;
  profile: { clientId?: string; updatedAt?: string | null; configured?: boolean } | undefined;
  isFetching: boolean;
  hydratedSignature: string | null;
  dirty: boolean;
}): { hydrate: boolean; signature: string | null } {
  if (!params.activeClientId || !params.profile) {
    return { hydrate: false, signature: null };
  }
  if (params.profile.clientId && params.profile.clientId !== params.activeClientId) {
    return { hydrate: false, signature: null };
  }
  // Evita travar o formulário com cache antigo/vazio enquanto a primeira busca real está em curso
  if (params.isFetching && !params.hydratedSignature && !params.profile.configured) {
    return { hydrate: false, signature: null };
  }
  const signature = `${params.activeClientId}:${params.profile.updatedAt ?? "none"}:${params.profile.configured ? "1" : "0"}`;
  if (params.hydratedSignature === signature) {
    return { hydrate: false, signature };
  }
  if (params.dirty && params.hydratedSignature !== null) {
    return { hydrate: false, signature };
  }
  return { hydrate: true, signature };
}

export function ProspectingAiStudio({ activeClientId }: ProspectingAiStudioProps) {
  const utils = trpc.useUtils();
  const portfolioFileInputRef = useRef<HTMLInputElement | null>(null);
  const simEndRef = useRef<HTMLDivElement | null>(null);
  const simUserTouchedRef = useRef<boolean>(false);

  const meQuery = trpc.auth.me.useQuery(undefined, { staleTime: 60_000, retry: false });

  const aiProfileQuery = trpc.crm.prospecting.getAiProfile.useQuery(undefined, {
    enabled: Boolean(activeClientId),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
  });

  // Resolve o usuário autenticado a partir da sessão operacional (getAiProfile.currentUserId),
  // com fallback para auth.me caso esteja preenchido.
  const currentUserId = useMemo(() => {
    const fromProfile = String(aiProfileQuery.data?.currentUserId ?? "").trim();
    if (fromProfile) return fromProfile;
    const me = meQuery.data as
      | { userId?: string | null; user?: { id?: string | null; userId?: string | null; email?: string | null } | null }
      | null
      | undefined;
    return String(me?.userId ?? me?.user?.userId ?? me?.user?.id ?? me?.user?.email ?? "").trim();
  }, [aiProfileQuery.data?.currentUserId, meQuery.data]);

  // ─── Estado do formulário estruturado ─────────────────────────────────────
  const [hydratedSignature, setHydratedSignature] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  const [attendantName, setAttendantName] = useState("");
  const [attendantRole, setAttendantRole] = useState("");
  const [userIdentities, setUserIdentities] = useState<ProspectingUserIdentityInput[]>([]);
  const [elevatorPitch, setElevatorPitch] = useState("");
  const [companyPresentation, setCompanyPresentation] = useState("");
  const [productsAndServices, setProductsAndServices] = useState("");
  const [whatWeDoNotDo, setWhatWeDoNotDo] = useState("");
  const [serviceRegion, setServiceRegion] = useState("");
  const [faqAndObjections, setFaqAndObjections] = useState("");
  const [outreachObjective, setOutreachObjective] = useState("");
  const [toneAndRules, setToneAndRules] = useState("");
  const [qualificationCriteria, setQualificationCriteria] = useState("");
  const [handoffMessage, setHandoffMessage] = useState("");
  const [conversationStyle, setConversationStyle] =
    useState<ProspectingConversationStyle>("natural_consultivo");
  const [responseLength, setResponseLength] =
    useState<ProspectingResponseLength>("curto");
  const [autoGreeting, setAutoGreeting] = useState(true);
  const [companyPhone, setCompanyPhone] = useState("");
  const [companyEmail, setCompanyEmail] = useState("");
  const [companyWebsite, setCompanyWebsite] = useState("");
  const [instagramOrSocial, setInstagramOrSocial] = useState("");
  const [companySummary, setCompanySummary] = useState("");
  const [portfolioTriggers, setPortfolioTriggers] = useState(DEFAULT_TRIGGERS);

  // ─── Estado do Simulador Prático ao Vivo ──────────────────────────────────
  const [simProspectName, setSimProspectName] = useState("Empresa Prospectada");
  const [simCityState, setSimCityState] = useState("Curitiba/PR");
  const [simHour, setSimHour] = useState<number>(14);
  const [simUserId, setSimUserId] = useState<string>("");
  const [simInput, setSimInput] = useState("");
  const [simTurns, setSimTurns] = useState<SimulatorTurn[]>([]);

  // Reset estrito ao trocar de tenant
  useEffect(() => {
    setHydratedSignature(null);
    setDirty(false);
    setAttendantName("");
    setAttendantRole("");
    setUserIdentities([]);
    setElevatorPitch("");
    setCompanyPresentation("");
    setProductsAndServices("");
    setWhatWeDoNotDo("");
    setServiceRegion("");
    setFaqAndObjections("");
    setOutreachObjective("");
    setToneAndRules("");
    setQualificationCriteria("");
    setHandoffMessage("");
    setConversationStyle("natural_consultivo");
    setResponseLength("curto");
    setAutoGreeting(true);
    setCompanyPhone("");
    setCompanyEmail("");
    setCompanyWebsite("");
    setInstagramOrSocial("");
    setCompanySummary("");
    setPortfolioTriggers(DEFAULT_TRIGGERS);
    simUserTouchedRef.current = false;
    setSimUserId("");
    setSimTurns([]);
    setSimInput("");
  }, [activeClientId]);

  useEffect(() => {
    const p = aiProfileQuery.data;
    const decision = shouldHydratePlaybookFromQuery({
      activeClientId,
      profile: p,
      isFetching: aiProfileQuery.isFetching,
      hydratedSignature,
      dirty,
    });
    if (decision.hydrate && p && decision.signature) {
      setAttendantName(p.attendantName || "");
      setAttendantRole(p.attendantRole || "");
      setUserIdentities(
        (p.userIdentities ?? []).map((item) => ({
          userId: item.userId,
          displayName: item.displayName || "",
          roleTitle: item.roleTitle || "",
        }))
      );
      setElevatorPitch(p.elevatorPitch || "");
      setCompanyPresentation(p.companyPresentation || "");
      setProductsAndServices(p.productsAndServices || "");
      setWhatWeDoNotDo(p.whatWeDoNotDo || "");
      setServiceRegion(p.serviceRegion || "");
      setFaqAndObjections(p.faqAndObjections || "");
      setOutreachObjective(p.outreachObjective || "");
      setToneAndRules(p.toneAndRules || "");
      setQualificationCriteria(p.qualificationCriteria || "");
      setHandoffMessage(p.handoffMessage || "");
      setConversationStyle(p.conversationStyle || "natural_consultivo");
      setResponseLength(p.responseLength || "curto");
      setAutoGreeting(p.autoGreeting !== false);
      setCompanyPhone(p.companyPhone || "");
      setCompanyEmail(p.companyEmail || "");
      setCompanyWebsite(p.companyWebsite || "");
      setInstagramOrSocial(p.instagramOrSocial || "");
      setCompanySummary(p.companySummary || "");
      setPortfolioTriggers(p.portfolioTriggers || DEFAULT_TRIGGERS);
      setHydratedSignature(decision.signature);
      setDirty(false);
      // Reinicia o simulador ao hidratar perfil novo/diferente para nunca exibir conversa fantasma
      setSimTurns([]);
      setSimInput("");
    }
  }, [
    aiProfileQuery.data,
    aiProfileQuery.isFetching,
    activeClientId,
    hydratedSignature,
    dirty,
  ]);

  // Seleciona automaticamente o usuário logado no Simulador assim que a equipe hidratar,
  // sem sobrescrever escolha manual posterior do operador (incluindo "Padrão Geral da Empresa").
  useEffect(() => {
    if (simUserTouchedRef.current) return;
    const team = aiProfileQuery.data?.teamMembers ?? [];
    if (team.length === 0 || !currentUserId) return;
    const matchedMe = team.find(
      (m) =>
        m.userId === currentUserId ||
        (m.email && m.email.toLowerCase() === currentUserId.toLowerCase())
    );
    if (matchedMe && simUserId !== matchedMe.userId) {
      setSimUserId(matchedMe.userId);
    }
  }, [aiProfileQuery.data?.teamMembers, currentUserId, simUserId]);

  useEffect(() => {
    simEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [simTurns.length]);

  const currentDraft: ProspectingAiProfileInput = useMemo(
    () => ({
      companyPresentation,
      outreachObjective,
      toneAndRules,
      qualificationCriteria,
      handoffMessage,
      conversationStyle,
      responseLength,
      autoGreeting,
      companyPhone,
      companyEmail,
      companyWebsite,
      companySummary,
      attendantName,
      attendantRole,
      elevatorPitch,
      productsAndServices,
      whatWeDoNotDo,
      serviceRegion,
      faqAndObjections,
      instagramOrSocial,
      portfolioTriggers,
      userIdentities,
    }),
    [
      companyPresentation,
      outreachObjective,
      toneAndRules,
      qualificationCriteria,
      handoffMessage,
      conversationStyle,
      responseLength,
      autoGreeting,
      companyPhone,
      companyEmail,
      companyWebsite,
      companySummary,
      attendantName,
      attendantRole,
      elevatorPitch,
      productsAndServices,
      whatWeDoNotDo,
      serviceRegion,
      faqAndObjections,
      instagramOrSocial,
      portfolioTriggers,
      userIdentities,
    ]
  );

  const updateUserIdentityField = (
    userId: string,
    field: "displayName" | "roleTitle",
    value: string
  ) => {
    setDirty(true);
    setUserIdentities((prev) => {
      const idx = prev.findIndex((item) => item.userId === userId);
      if (idx === -1) {
        return [
          ...prev,
          {
            userId,
            displayName: field === "displayName" ? value : "",
            roleTitle: field === "roleTitle" ? value : "",
          },
        ];
      }
      const next = [...prev];
      next[idx] = { ...next[idx], [field]: value };
      return next;
    });
  };

  const portfolioFiles = aiProfileQuery.data?.portfolioFiles ?? [];
  const teamMembers = aiProfileQuery.data?.teamMembers ?? [];

  // Score de prontidão do playbook comercial (0 a 100%)
  const readiness = useMemo(() => {
    const hasIdentityConfigured =
      attendantName.trim().length >= 2 ||
      teamMembers.some((m) => m.name.trim().length >= 2) ||
      userIdentities.some((u) => (u.displayName || "").trim().length >= 2);
    const checks = [
      { key: "consultor", label: "Identidade da equipe", ok: hasIdentityConfigured },
      {
        key: "pitch",
        label: "Pitch rápido",
        ok: elevatorPitch.trim().length >= 15 || companyPresentation.trim().length >= 30,
      },
      {
        key: "produtos",
        label: "O que oferecemos",
        ok: productsAndServices.trim().length >= 15 || companyPresentation.trim().length >= 40,
      },
      { key: "regiao", label: "Região de atuação", ok: serviceRegion.trim().length >= 3 },
      {
        key: "contatos",
        label: "Contatos oficiais",
        ok: Boolean(companyPhone.trim() || companyEmail.trim() || companyWebsite.trim()),
      },
      {
        key: "portfolio",
        label: "Portfólio PDF",
        ok: portfolioFiles.length > 0,
      },
    ];
    const done = checks.filter((c) => c.ok).length;
    return {
      percent: Math.round((done / checks.length) * 100),
      checks,
    };
  }, [
    attendantName,
    teamMembers,
    userIdentities,
    elevatorPitch,
    companyPresentation,
    productsAndServices,
    serviceRegion,
    companyPhone,
    companyEmail,
    companyWebsite,
    portfolioFiles.length,
  ]);

  const saveMutation = trpc.crm.prospecting.saveAiProfile.useMutation({
    onSuccess: () => {
      setDirty(false);
      void utils.crm.prospecting.getAiProfile.invalidate();
      toast.success("Playbook da IA Comercial salvo! Já está ativo para as próximas respostas.");
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao salvar configurações da IA Comercial.");
    },
  });

  const uploadPdfMutation = trpc.crm.prospecting.uploadPortfolioPdf.useMutation({
    onSuccess: () => {
      void utils.crm.prospecting.getAiProfile.invalidate();
      toast.success("PDF do portfólio anexado com sucesso!");
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao anexar PDF do portfólio.");
    },
  });

  const deletePdfMutation = trpc.crm.prospecting.deletePortfolioPdf.useMutation({
    onSuccess: () => {
      void utils.crm.prospecting.getAiProfile.invalidate();
      toast.success("PDF removido do portfólio.");
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao remover PDF.");
    },
  });

  const simulateMutation = trpc.crm.prospecting.simulateReply.useMutation({
    onError: (err) => {
      toast.error(err.message || "Erro ao simular resposta do bot.");
    },
  });

  const markDirty =
    <T,>(setter: React.Dispatch<React.SetStateAction<T>>) =>
    (value: T) => {
      setDirty(true);
      setter(value);
    };

  const handleSave = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    saveMutation.mutate(currentDraft);
  };

  const handlePortfolioUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      toast.error("Envie apenas arquivos PDF (.pdf).");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("O PDF excede o limite de 10 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64Data = result.includes(",") ? result.split(",")[1] : result;
      if (!base64Data) {
        toast.error("Não foi possível ler o PDF.");
        return;
      }
      uploadPdfMutation.mutate({
        fileName: file.name,
        mimeType: file.type || "application/pdf",
        base64Data,
      });
    };
    reader.readAsDataURL(file);
  };

  const runSimulation = async (
    messageText: string,
    overrides?: { prospectName?: string; prospectCityState?: string; hour?: number; resetFirst?: boolean }
  ) => {
    const trimmed = messageText.trim();
    if (!trimmed || simulateMutation.isPending) return;

    const nextName = overrides?.prospectName ?? simProspectName;
    const nextCity = overrides?.prospectCityState ?? simCityState;
    const nextHour = overrides?.hour ?? simHour;

    if (overrides?.prospectName) setSimProspectName(overrides.prospectName);
    if (overrides?.prospectCityState) setSimCityState(overrides.prospectCityState);
    if (overrides?.hour !== undefined) setSimHour(overrides.hour);

    const baseTurns = overrides?.resetFirst ? [] : simTurns;
    const userTurn: SimulatorTurn = {
      id: `sim-u-${Date.now()}`,
      role: "prospect",
      text: trimmed,
    };
    setSimTurns([...baseTurns, userTurn]);
    setSimInput("");

    try {
      const res = await simulateMutation.mutateAsync({
        profileDraft: currentDraft,
        prospectName: nextName,
        prospectCityState: nextCity,
        initialOutreachMessage: DEFAULT_OUTREACH,
        history: baseTurns.map((t) => ({
          role: t.role,
          text: t.text,
          sentPortfolioPdf: t.sentPortfolioPdf,
        })),
        prospectMessage: trimmed,
        simulatedHourBrasilia: nextHour,
        simulatedUserId: simUserId || null,
      });

      const botTurn: SimulatorTurn = {
        id: `sim-b-${Date.now()}`,
        role: "bot",
        text: res.replyText,
        sentPortfolioPdf: res.wouldSendPortfolioPdf,
        portfolioFileName: res.portfolioFileName,
        meta: {
          actionTaken: res.actionTaken,
          actionSummary: res.actionSummary,
          detectedAutoReply: res.detectedAutoReply,
          blockedDuplicatePdf: res.blockedDuplicatePdf,
          brasiliaGreeting: res.brasiliaGreeting,
          charCount: res.charCount,
          usedFallbackReason: res.usedFallbackReason,
          resolvedSpeakerName: res.resolvedSpeakerName,
          resolvedSpeakerRole: res.resolvedSpeakerRole,
        },
      };
      setSimTurns((prev) => [...prev, botTurn]);
    } catch {
      // Erro já exibido no toast do mutation
    }
  };

  const effectiveSimIdentity = useMemo(() => {
    const cleanDefaultName = attendantName.trim();
    const cleanDefaultRole = attendantRole.trim();
    if (simUserId) {
      const member = teamMembers.find((m) => m.userId === simUserId);
      const override = userIdentities.find((u) => u.userId === simUserId);
      const overrideName = (override?.displayName || "").trim();
      const overrideRole = (override?.roleTitle || "").trim();
      const resolvedName = overrideName || (member?.name || "").trim() || cleanDefaultName;
      const resolvedRole = overrideRole || cleanDefaultRole;
      if (resolvedName) {
        return {
          name: resolvedName,
          role: resolvedRole,
          originLabel: overrideName
            ? "Usuário da equipe (nome personalizado)"
            : member?.name
              ? "Usuário da equipe (cadastro)"
              : "Fallback geral da empresa",
        };
      }
      return {
        name: "",
        role: resolvedRole,
        originLabel: "Equipe comercial da empresa (neutro — sem nome próprio)",
      };
    }
    if (cleanDefaultName) {
      return {
        name: cleanDefaultName,
        role: cleanDefaultRole,
        originLabel: "Fallback geral da empresa (sem usuário vinculado)",
      };
    }
    return {
      name: "",
      role: cleanDefaultRole,
      originLabel: "Equipe comercial da empresa (neutro — sem nome próprio)",
    };
  }, [simUserId, teamMembers, userIdentities, attendantName, attendantRole]);
  const isWaitingInitialHydration =
    !activeClientId ||
    aiProfileQuery.isLoading ||
    (aiProfileQuery.isFetching && !hydratedSignature) ||
    (Boolean(aiProfileQuery.data?.clientId) &&
      aiProfileQuery.data?.clientId !== activeClientId);

  if (isWaitingInitialHydration) {
    return (
      <div
        data-testid="prospecting-ai-studio-loading"
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-10 text-center shadow-sm space-y-3"
      >
        <Loader2 className="mx-auto h-7 w-7 animate-spin text-indigo-500" />
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          Carregando Playbook da IA Comercial...
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Sincronizando configurações exclusivas desta conta e preparando o Simulador.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* ─── Header Executivo + Barra de Prontidão ──────────────────────────── */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                <Bot className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Playbook &amp; Personalidade da IA Comercial (Prospecção B2B)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Estruture quem fala, o que a empresa oferece, onde atende e teste respostas reais no Simulador antes de disparar.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {dirty && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                Alterações não salvas
              </span>
            )}
            <Button
              type="button"
              onClick={() => handleSave()}
              disabled={saveMutation.isPending}
              className="gap-2 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold shadow-sm"
            >
              {saveMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              {saveMutation.isPending ? "Salvando..." : "Salvar Playbook"}
            </Button>
          </div>
        </div>

        {/* Readiness Progress */}
        <div className="mt-4 pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">
              Nível de clareza para a IA responder sem alucinar
            </span>
            <span
              className={`font-bold ${
                readiness.percent >= 80
                  ? "text-emerald-600 dark:text-emerald-400"
                  : readiness.percent >= 50
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {readiness.percent}% pronto
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                readiness.percent >= 80
                  ? "bg-emerald-500"
                  : readiness.percent >= 50
                    ? "bg-amber-500"
                    : "bg-rose-500"
              }`}
              style={{ width: `${readiness.percent}%` }}
            />
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            {readiness.checks.map((c) => (
              <span
                key={c.key}
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  c.ok
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
                }`}
              >
                {c.ok ? (
                  <CheckCircle2 className="h-3 w-3" />
                ) : (
                  <AlertTriangle className="h-3 w-3 text-amber-500" />
                )}
                {c.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* ─── Grid 2 Colunas: Playbook Estruturado + Simulador ao Vivo ───────── */}
      <div className="grid gap-5 xl:grid-cols-[1.25fr_0.95fr] items-start">
        {/* COLUNA ESQUERDA: Formulário Estruturado */}
        <form onSubmit={handleSave} className="space-y-5">
          {/* CARD 1: Identidade & Proposta da Empresa */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <UserCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  1. Identidade Humana &amp; Proposta da Empresa
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Define quem assina a conversa (nunca responde &quot;Meu nome é assistente virtual&quot;) e o que dizer logo que o lead aceita conversar.
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {teamMembers.length > 0 && (
                <div className="sm:col-span-2 rounded-xl border border-indigo-200/70 dark:border-indigo-900/50 bg-indigo-50/40 dark:bg-indigo-950/20 p-3.5 space-y-3">
                  <div>
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      Identidade por Usuário da Equipe (quem enviou / prospectou / assumiu)
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      O playbook é único para toda a empresa, mas cada conversa é assinada automaticamente com o nome e o cargo do usuário que disparou a prospecção ou enviou a última mensagem.
                    </p>
                  </div>
                  <div className="space-y-2">
                    {teamMembers.map((member) => {
                      const override = userIdentities.find((u) => u.userId === member.userId);
                      const isCurrentUser =
                        Boolean(currentUserId) &&
                        (member.userId === currentUserId ||
                          (member.email &&
                            member.email.toLowerCase() === currentUserId.toLowerCase()));
                      return (
                        <div
                          key={member.userId}
                          className="grid gap-2 sm:grid-cols-[1.1fr_1fr_1fr] items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/80 px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                {member.name}
                              </p>
                              {isCurrentUser && (
                                <span className="shrink-0 rounded-full bg-indigo-100 dark:bg-indigo-900/60 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                                  Você
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {member.email}
                            </p>
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
                              Nome na conversa
                            </label>
                            <input
                              type="text"
                              value={override?.displayName ?? ""}
                              onChange={(e) =>
                                updateUserIdentityField(member.userId, "displayName", e.target.value)
                              }
                              placeholder={member.name}
                              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-0.5">
                              Cargo / Função
                            </label>
                            <input
                              type="text"
                              value={override?.roleTitle ?? ""}
                              onChange={(e) =>
                                updateUserIdentityField(member.userId, "roleTitle", e.target.value)
                              }
                              placeholder={attendantRole || "Cargo padrão"}
                              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="sm:col-span-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 space-y-3">
                <div>
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    Padrão Geral da Empresa (fallback opcional — sem usuário vinculado)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Usado somente quando uma conversa não tiver nenhum usuário da equipe vinculado. Deixe em branco para responder de forma neutra pela equipe comercial da empresa, sem inventar nomes.
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className={labelCls}>Nome geral da empresa (opcional)</label>
                    <input
                      type="text"
                      value={attendantName}
                      onChange={(e) => markDirty(setAttendantName)(e.target.value)}
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Cargo / Função padrão (opcional)</label>
                    <input
                      type="text"
                      value={attendantRole}
                      onChange={(e) => markDirty(setAttendantRole)(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className={labelCls}>
                  Pitch Rápido (1 a 2 frases — o que responder quando o lead diz &quot;Podemos sim&quot;) *
                </label>
                <textarea
                  rows={2}
                  value={elevatorPitch}
                  onChange={(e) => markDirty(setElevatorPitch)(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelCls}>Produtos / Serviços que Oferecemos</label>
                <textarea
                  rows={3}
                  value={productsAndServices}
                  onChange={(e) => markDirty(setProductsAndServices)(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>O que NÃO fazemos (Limites)</label>
                <textarea
                  rows={3}
                  value={whatWeDoNotDo}
                  onChange={(e) => markDirty(setWhatWeDoNotDo)(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-rose-500" />
                    Região de Atuação / Cobertura
                  </span>
                </label>
                <textarea
                  rows={3}
                  value={serviceRegion}
                  onChange={(e) => markDirty(setServiceRegion)(e.target.value)}
                  className={inputCls}
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Evita o bot insistir com leads de fora da sua área atendida.
                </p>
              </div>

              <div className="sm:col-span-2">
                <label className={labelCls}>Apresentação Institucional Complementar</label>
                <textarea
                  rows={2}
                  value={companyPresentation}
                  onChange={(e) => markDirty(setCompanyPresentation)(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>
          </section>

          {/* CARD 2: Comportamento, Anti-Textão & FAQ */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <Sparkles className="h-4 w-4 text-amber-500" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  2. Estilo de Conversa, Anti-Textão &amp; Respostas Prontas (FAQ)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Controla a naturalidade no WhatsApp e ensina o bot a responder dúvidas frequentes sem inventar informações.
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className={labelCls}>Estilo de Conversa</label>
                <select
                  value={conversationStyle}
                  onChange={(e) =>
                    markDirty(setConversationStyle)(e.target.value as ProspectingConversationStyle)
                  }
                  className={inputCls}
                >
                  <option value="natural_consultivo">Natural e Consultivo</option>
                  <option value="direto_objetivo">Direto e Objetivo</option>
                  <option value="cordial_proximo">Cordial e Próximo</option>
                </select>
              </div>

              <div>
                <label className={labelCls}>Tamanho (Anti-Textão)</label>
                <select
                  value={responseLength}
                  onChange={(e) =>
                    markDirty(setResponseLength)(e.target.value as ProspectingResponseLength)
                  }
                  className={inputCls}
                >
                  <option value="curto">Curto (1–3 frases, recomendado)</option>
                  <option value="equilibrado">Equilibrado (2–4 frases)</option>
                  <option value="detalhado">Detalhado controlado</option>
                </select>
              </div>

              <div>
                <label className={labelCls}>Saudação Brasília</label>
                <label className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoGreeting}
                    onChange={(e) => markDirty(setAutoGreeting)(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                  />
                  <span>Bom dia / Boa tarde / Boa noite real</span>
                </label>
              </div>
            </div>

            <div>
              <label className={labelCls}>Objetivo da Prospecção (e setor em URAs)</label>
              <textarea
                rows={2}
                value={outreachObjective}
                onChange={(e) => markDirty(setOutreachObjective)(e.target.value)}
                className={inputCls}
              />
            </div>

            <div>
              <label className={labelCls}>
                <span className="inline-flex items-center gap-1">
                  <HelpCircle className="h-3.5 w-3.5 text-sky-500" />
                  Perguntas Frequentes &amp; Objeções (FAQ)
                </span>
              </label>
              <textarea
                rows={4}
                value={faqAndObjections}
                onChange={(e) => markDirty(setFaqAndObjections)(e.target.value)}
                className={inputCls}
              />
            </div>

            <div>
              <label className={labelCls}>Regras Extras de Comportamento</label>
              <textarea
                rows={2}
                value={toneAndRules}
                onChange={(e) => markDirty(setToneAndRules)(e.target.value)}
                className={inputCls}
              />
            </div>
          </section>

          {/* CARD 3: Qualificação no Funil & Encaminhamento */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <Target className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  3. Quando Qualificar no Funil de Vendas &amp; Transbordo
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  O bot só cria o card em Qualificação e chama o vendedor humano quando estes critérios forem atingidos.
                </p>
              </div>
            </div>

            <div>
              <label className={labelCls}>Critérios de Qualificação</label>
              <textarea
                rows={3}
                value={qualificationCriteria}
                onChange={(e) => markDirty(setQualificationCriteria)(e.target.value)}
                className={inputCls}
              />
            </div>

            <div>
              <label className={labelCls}>Mensagem de Encaminhamento (Opcional)</label>
              <textarea
                rows={2}
                value={handoffMessage}
                onChange={(e) => markDirty(setHandoffMessage)(e.target.value)}
                className={inputCls}
              />
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Se ficar vazio, a IA finaliza de forma natural conforme a conversa. Suporta {"{empresa}"} e {"{contato}"}.
              </p>
            </div>
          </section>

          {/* CARD 4: Contatos Oficiais */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <Building2 className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  4. Contatos Oficiais da Empresa (Anti-Alucinação)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Fonte única verdadeira: o bot nunca inventa telefones, e-mails ou links fora desta lista.
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3.5 w-3.5 text-emerald-500" />
                    Telefone / WhatsApp Oficial
                  </span>
                </label>
                <input
                  type="text"
                  value={companyPhone}
                  onChange={(e) => markDirty(setCompanyPhone)(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>
                  <span className="inline-flex items-center gap-1">
                    <Mail className="h-3.5 w-3.5 text-indigo-500" />
                    E-mail Comercial
                  </span>
                </label>
                <input
                  type="email"
                  value={companyEmail}
                  onChange={(e) => markDirty(setCompanyEmail)(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>
                  <span className="inline-flex items-center gap-1">
                    <Globe className="h-3.5 w-3.5 text-sky-500" />
                    Site Oficial
                  </span>
                </label>
                <input
                  type="text"
                  value={companyWebsite}
                  onChange={(e) => markDirty(setCompanyWebsite)(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>
                  <span className="inline-flex items-center gap-1">
                    <Instagram className="h-3.5 w-3.5 text-pink-500" />
                    Instagram / Redes Sociais
                  </span>
                </label>
                <input
                  type="text"
                  value={instagramOrSocial}
                  onChange={(e) => markDirty(setInstagramOrSocial)(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelCls}>Condições Gerais &amp; Diferenciais</label>
                <textarea
                  rows={2}
                  value={companySummary}
                  onChange={(e) => markDirty(setCompanySummary)(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>
          </section>

          {/* CARD 5: Portfólio PDF & Gatilhos */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-rose-500" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    5. Portfólio em PDF &amp; Gatilhos Automáticos
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Enviado apenas 1 vez por conversa (trava anti-reenvio em respostas como &quot;Obrigada!&quot;).
                  </p>
                </div>
              </div>
              <div>
                <input
                  ref={portfolioFileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={handlePortfolioUpload}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={uploadPdfMutation.isPending}
                  onClick={() => portfolioFileInputRef.current?.click()}
                  className="gap-1.5 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300"
                >
                  {uploadPdfMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {uploadPdfMutation.isPending ? "Enviando..." : "Anexar PDF"}
                </Button>
              </div>
            </div>

            <div>
              <label className={labelCls}>Palavras / Gatilhos para Envio (separados por vírgula)</label>
              <input
                type="text"
                value={portfolioTriggers}
                onChange={(e) => markDirty(setPortfolioTriggers)(e.target.value)}
                placeholder={DEFAULT_TRIGGERS}
                className={inputCls}
              />
            </div>

            {portfolioFiles.length > 0 ? (
              <div className="space-y-2">
                {portfolioFiles.map((file) => (
                  <div
                    key={file.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900 px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="h-4 w-4 text-rose-500 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          {file.fileName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          PDF • {(file.byteSize / 1024).toFixed(file.byteSize >= 1024 * 1024 ? 0 : 1)} KB
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <a
                        href={file.downloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Eye className="h-3 w-3" />
                        Abrir
                      </a>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={deletePdfMutation.isPending}
                        onClick={() => deletePdfMutation.mutate({ fileId: file.id })}
                        className="h-7 px-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 px-4 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhum PDF anexado ainda (máx. 10 MB, até 5 arquivos por empresa).
              </p>
            )}

            <div className="flex items-center justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
              <Button
                type="submit"
                disabled={saveMutation.isPending}
                className="gap-2 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold"
              >
                {saveMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                {saveMutation.isPending ? "Salvando..." : "Salvar Playbook da IA"}
              </Button>
            </div>
          </section>
        </form>

        {/* COLUNA DIREITA (STICKY): Laboratório / Simulador Prático ao Vivo */}
        <aside className="xl:sticky xl:top-4 rounded-2xl border border-indigo-200/80 dark:border-indigo-900/60 bg-white dark:bg-[#0B1120] shadow-sm overflow-hidden flex flex-col">
          <div className="bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-3.5 text-white">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4" />
                <h3 className="text-sm font-bold">Simulador Prático do Bot (Ao Vivo)</h3>
              </div>
              <button
                type="button"
                onClick={() => setSimTurns([])}
                className="inline-flex items-center gap-1 rounded-lg bg-white/15 hover:bg-white/25 px-2.5 py-1 text-[11px] font-medium transition"
                title="Reiniciar conversa simulada"
              >
                <RotateCcw className="h-3 w-3" />
                Reiniciar
              </button>
            </div>
            <p className="mt-1 text-[11px] text-indigo-100">
              Testa exatamente o rascunho atual com a IA real — sem enviar WhatsApp nem alterar o CRM.
            </p>
          </div>

          {/* Parâmetros rápidos do lead simulado */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3">
            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                Assinando como
              </label>
              <select
                value={simUserId}
                onChange={(e) => {
                  simUserTouchedRef.current = true;
                  setSimUserId(e.target.value);
                  setSimTurns([]);
                }}
                className="mt-0.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-800 dark:text-slate-100"
              >
                {teamMembers.map((member) => {
                  const isMe =
                    Boolean(currentUserId) &&
                    (member.userId === currentUserId ||
                      (member.email &&
                        member.email.toLowerCase() === currentUserId.toLowerCase()));
                  return (
                    <option key={member.userId} value={member.userId}>
                      {member.name}
                      {isMe ? " (Você)" : ""}
                    </option>
                  );
                })}
                <option value="">Padrão Geral da Empresa (sem usuário)</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                Lead simulado
              </label>
              <input
                type="text"
                value={simProspectName}
                onChange={(e) => setSimProspectName(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-800 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                Cidade/UF
              </label>
              <input
                type="text"
                value={simCityState}
                onChange={(e) => setSimCityState(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-800 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                Hora Brasília
              </label>
              <select
                value={simHour}
                onChange={(e) => setSimHour(Number(e.target.value))}
                className="mt-0.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-800 dark:text-slate-100"
              >
                <option value={10}>10:15 (Bom dia)</option>
                <option value={14}>14:15 (Boa tarde)</option>
                <option value={20}>20:15 (Boa noite)</option>
              </select>
            </div>
            <div className="col-span-2 sm:col-span-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200/70 dark:border-indigo-900/50 bg-indigo-50/50 dark:bg-indigo-950/30 px-2.5 py-1.5 text-[11px]">
              <span className="text-slate-700 dark:text-slate-200">
                <strong>Identidade ativa neste teste:</strong>{" "}
                {effectiveSimIdentity.name
                  ? `${effectiveSimIdentity.name}${effectiveSimIdentity.role ? ` (${effectiveSimIdentity.role})` : ""}`
                  : `Equipe comercial da empresa${effectiveSimIdentity.role ? ` (${effectiveSimIdentity.role})` : ""} — sem nome próprio`}
              </span>
              <span className="text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                {effectiveSimIdentity.originLabel}
              </span>
            </div>
          </div>

          {/* Cenários práticos de 1 clique */}
          <div className="border-b border-slate-200 dark:border-slate-800 p-3 space-y-2">
            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Testar cenários reais com 1 clique:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_TEST_SCENARIOS.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  disabled={simulateMutation.isPending}
                  onClick={() =>
                    void runSimulation(sc.message, {
                      prospectName: sc.prospectName,
                      prospectCityState: sc.prospectCityState,
                      hour: sc.hour,
                      // O cenário 5 ("Obrigada!") continua a conversa atual (ex.: logo após o cenário 4!)
                      resetFirst: sc.id !== "thanks_after_pdf",
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-indigo-400 dark:hover:border-indigo-500 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition disabled:opacity-50"
                >
                  <span>{sc.label}</span>
                  <span className="text-[10px] text-indigo-600 dark:text-indigo-400">
                    · {sc.badge}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Área de chat simulado */}
          <div className="min-h-[340px] max-h-[460px] overflow-y-auto bg-slate-100/80 dark:bg-slate-950/90 p-3.5 space-y-3">
            {/* Abordagem inicial fixa de contexto */}
            <div className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-indigo-600/90 px-3.5 py-2 text-xs text-white shadow-sm">
                <p className="text-[10px] font-semibold text-indigo-200 mb-0.5">
                  Abordagem Inicial (Fila B2B)
                </p>
                <p className="whitespace-pre-wrap">{DEFAULT_OUTREACH}</p>
              </div>
            </div>

            {simTurns.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                <MessageSquare className="mx-auto mb-1.5 h-5 w-5 text-indigo-500/70" />
                Clique em um dos <strong>6 cenários reais</strong> acima ou digite abaixo como se fosse um cliente respondendo no WhatsApp.
              </div>
            )}

            {simTurns.map((turn) =>
              turn.role === "prospect" ? (
                <div key={turn.id} className="flex justify-start">
                  <div className="max-w-[85%] rounded-2xl rounded-tl-sm border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs text-slate-800 dark:text-slate-100 shadow-sm">
                    <p className="text-[10px] font-semibold text-slate-400 mb-0.5">
                      {simProspectName} ({simCityState})
                    </p>
                    <p className="whitespace-pre-wrap">{turn.text}</p>
                  </div>
                </div>
              ) : (
                <div key={turn.id} className="flex flex-col items-end space-y-1.5">
                  <div className="max-w-[88%] rounded-2xl rounded-tr-sm bg-gradient-to-br from-indigo-600 to-violet-600 px-3.5 py-2.5 text-xs text-white shadow-sm space-y-2">
                    <p className="text-[10px] font-semibold text-indigo-200">
                      Resposta do Bot B2B
                      {turn.meta?.resolvedSpeakerName
                        ? ` · ${turn.meta.resolvedSpeakerName}${turn.meta.resolvedSpeakerRole ? ` (${turn.meta.resolvedSpeakerRole})` : ""}`
                        : ""}
                    </p>
                    {turn.sentPortfolioPdf && (
                      <div className="flex items-center gap-2 rounded-lg bg-black/20 px-2.5 py-1.5 text-[11px] font-medium">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-rose-200" />
                        <span className="truncate">
                          {turn.portfolioFileName || "Portfólio.pdf"}
                        </span>
                      </div>
                    )}
                    <p className="whitespace-pre-wrap leading-relaxed">{turn.text}</p>
                  </div>

                  {turn.meta && (
                    <div className="flex flex-wrap justify-end gap-1.5 max-w-[92%]">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          ACTION_BADGE_MAP[turn.meta.actionTaken].className
                        }`}
                      >
                        {ACTION_BADGE_MAP[turn.meta.actionTaken].label}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 text-[10px] text-slate-600 dark:text-slate-300">
                        <Clock className="h-2.5 w-2.5" />
                        {turn.meta.brasiliaGreeting} · {turn.meta.charCount} chars
                      </span>
                      {turn.meta.detectedAutoReply && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          <ShieldAlert className="h-2.5 w-2.5" />
                          Auto-resposta detectada
                        </span>
                      )}
                      {turn.meta.blockedDuplicatePdf && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                          <ShieldCheck className="h-2.5 w-2.5" />
                          PDF duplicado bloqueado
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )
            )}

            {simulateMutation.isPending && (
              <div className="flex justify-end">
                <div className="inline-flex items-center gap-2 rounded-2xl bg-indigo-600/80 px-3.5 py-2 text-xs text-white">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Simulando resposta real do bot...
                </div>
              </div>
            )}
            <div ref={simEndRef} />
          </div>

          {/* Input livre para continuar a conversa simulada */}
          <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-3">
            <div className="flex gap-2">
              <input
                type="text"
                value={simInput}
                onChange={(e) => setSimInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void runSimulation(simInput);
                  }
                }}
                placeholder="Digite uma mensagem do lead para testar..."
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
              <Button
                type="button"
                size="sm"
                disabled={simulateMutation.isPending || !simInput.trim()}
                onClick={() => void runSimulation(simInput)}
                className="gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white"
              >
                <Send className="h-3.5 w-3.5" />
                Testar
              </Button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

