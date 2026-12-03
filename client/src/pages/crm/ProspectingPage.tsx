import React, { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  Phone,
  Search,
  Smartphone,
  Sparkles,
  Star,
  UserPlus,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  ProspectedPlaceView,
  WebsiteFilter,
} from "../../../../server/modules/crm/prospecting/contracts";

interface ProspectingPageProps {
  onNavigate?: (section: any) => void;
}

const BRAZILIAN_STATES = [
  { uf: "", label: "Todos os estados" },
  { uf: "AC", label: "AC - Acre" },
  { uf: "AL", label: "AL - Alagoas" },
  { uf: "AP", label: "AP - Amapá" },
  { uf: "AM", label: "AM - Amazonas" },
  { uf: "BA", label: "BA - Bahia" },
  { uf: "CE", label: "CE - Ceará" },
  { uf: "DF", label: "DF - Distrito Federal" },
  { uf: "ES", label: "ES - Espírito Santo" },
  { uf: "GO", label: "GO - Goiás" },
  { uf: "MA", label: "MA - Maranhão" },
  { uf: "MT", label: "MT - Mato Grosso" },
  { uf: "MS", label: "MS - Mato Grosso do Sul" },
  { uf: "MG", label: "MG - Minas Gerais" },
  { uf: "PA", label: "PA - Pará" },
  { uf: "PB", label: "PB - Paraíba" },
  { uf: "PR", label: "PR - Paraná" },
  { uf: "PE", label: "PE - Pernambuco" },
  { uf: "PI", label: "PI - Piauí" },
  { uf: "RJ", label: "RJ - Rio de Janeiro" },
  { uf: "RN", label: "RN - Rio Grande do Norte" },
  { uf: "RS", label: "RS - Rio Grande do Sul" },
  { uf: "RO", label: "RO - Rondônia" },
  { uf: "RR", label: "RR - Roraima" },
  { uf: "SC", label: "SC - Santa Catarina" },
  { uf: "SP", label: "SP - São Paulo" },
  { uf: "SE", label: "SE - Sergipe" },
  { uf: "TO", label: "TO - Tocantins" },
];

const QUICK_NICHES = [
  "Produtoras de Eventos",
  "Buffets & Espaços",
  "Construtoras",
  "Clínicas",
  "Supermercados",
  "Transportadoras",
];

export function ProspectingPage({ onNavigate }: ProspectingPageProps) {
  const utils = trpc.useUtils();
  const statusQuery = trpc.crm.prospecting.status.useQuery(undefined, {
    staleTime: 60_000,
    retry: false,
  });

  // Filtros de busca
  const [niche, setNiche] = useState("");
  const [stateUf, setStateUf] = useState("PR");
  const [city, setCity] = useState("Curitiba");
  const [limit, setLimit] = useState<number>(20);
  const [websiteFilter, setWebsiteFilter] = useState<WebsiteFilter>("all");
  const [onlyWithPhone, setOnlyWithPhone] = useState<boolean>(true);

  // Resultados e seleção
  const [results, setResults] = useState<ProspectedPlaceView[]>([]);
  const [lastQuery, setLastQuery] = useState<string>("");
  const [hasSearched, setHasSearched] = useState(false);
  const [configWarning, setConfigWarning] = useState<string | null>(null);
  const [selectedPlaceIds, setSelectedPlaceIds] = useState<string[]>([]);
  const [lastImportedCount, setLastImportedCount] = useState<number>(0);

  const searchMutation = trpc.crm.prospecting.search.useMutation({
    onSuccess: (data) => {
      setHasSearched(true);
      setLastQuery(data.query);
      if (!data.configured) {
        setConfigWarning(
          data.configurationMessage ||
            "Configure GOOGLE_PLACES_API_KEY ou SERPER_API_KEY nas variáveis de ambiente da VPS."
        );
        setResults([]);
        setSelectedPlaceIds([]);
        return;
      }
      setConfigWarning(null);
      setResults(data.items);
      setSelectedPlaceIds([]);
      setLastImportedCount(0);
      if (data.items.length === 0) {
        toast.info("Nenhuma empresa encontrada com os filtros informados.");
      } else {
        toast.success(`${data.items.length} empresa(s) encontrada(s)!`);
      }
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao pesquisar empresas.");
    },
  });

  const importMutation = trpc.crm.prospecting.importLeads.useMutation({
    onSuccess: (data) => {
      const importedSet = new Set(data.importedPlaceIds);
      setResults((prev) =>
        prev.map((item) =>
          importedSet.has(item.placeId) || selectedPlaceIds.includes(item.placeId)
            ? { ...item, alreadyInCrm: true }
            : item
        )
      );
      setSelectedPlaceIds([]);
      setLastImportedCount(data.importedCount);
      utils.crm.leads.list.invalidate();
      utils.crm.leads.summary.invalidate();

      if (data.importedCount > 0 && data.skippedDuplicatesCount > 0) {
        toast.success(
          `${data.importedCount} lead(s) importado(s) e ${data.skippedDuplicatesCount} duplicado(s) ignorado(s).`
        );
      } else if (data.importedCount > 0) {
        toast.success(`${data.importedCount} lead(s) importado(s) para a aba Leads!`);
      } else {
        toast.info("Todos os contatos selecionados já existiam no CRM.");
      }
    },
    onError: (err) => {
      toast.error(err.message || "Falha ao importar empresas para Leads.");
    },
  });

  const selectableItems = useMemo(
    () => results.filter((item) => !item.alreadyInCrm),
    [results]
  );

  const allNewSelected =
    selectableItems.length > 0 &&
    selectableItems.every((item) => selectedPlaceIds.includes(item.placeId));

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!niche.trim() || niche.trim().length < 2) {
      toast.error("Informe o nicho ou tipo de empresa para pesquisar.");
      return;
    }
    searchMutation.mutate({
      niche: niche.trim(),
      state: stateUf,
      city: city.trim(),
      limit,
      websiteFilter,
      onlyWithPhone,
    });
  };

  const handleToggleSelectAllNew = () => {
    if (allNewSelected) {
      setSelectedPlaceIds([]);
    } else {
      setSelectedPlaceIds(selectableItems.map((item) => item.placeId));
    }
  };

  const handleToggleItem = (placeId: string) => {
    setSelectedPlaceIds((prev) =>
      prev.includes(placeId) ? prev.filter((id) => id !== placeId) : [...prev, placeId]
    );
  };

  const handleImportSelected = () => {
    const itemsToImport = results.filter(
      (item) => selectedPlaceIds.includes(item.placeId) && !item.alreadyInCrm
    );
    if (itemsToImport.length === 0) return;

    importMutation.mutate({
      niche: niche.trim() || "Prospecção B2B",
      items: itemsToImport.map((item) => ({
        placeId: item.placeId,
        name: item.name,
        phone: item.phone,
        website: item.website,
        address: item.address,
        category: item.category,
        rating: item.rating,
        userRatingCount: item.userRatingCount,
        googleMapsUri: item.googleMapsUri,
      })),
    });
  };

  const inputClass =
    "w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/90 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-500 focus:outline-none";

  return (
    <div className="space-y-6 pb-20" data-testid="crm-prospecting-page">
      {/* Cabeçalho */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Prospecção B2B
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 px-2.5 py-0.5 text-xs font-semibold text-blue-700 dark:text-blue-300">
              <Sparkles className="h-3 w-3" />
              Buscador de Empresas
            </span>
            {statusQuery.data && (
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  statusQuery.data.configured
                    ? "border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300"
                    : "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300"
                }`}
              >
                {statusQuery.data.configured
                  ? `Provedor: ${statusQuery.data.provider === "google_places" ? "Google Places API" : "Serper.dev"}`
                  : "Chave de API pendente"}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Pesquise empresas reais por nicho e região, filtre por telefone ou site e importe selecionados para Leads com deduplicação automática.
          </p>
        </div>

        {onNavigate && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onNavigate("leads")}
            className="gap-1.5 border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Users className="h-4 w-4" />
            Abrir Aba Leads
          </Button>
        )}
      </header>

      {/* Banner de configuração pendente */}
      {(configWarning || (statusQuery.data && !statusQuery.data.configured)) && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/35 p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <p className="font-semibold text-sm">Provedor de busca B2B não configurado</p>
            <p className="text-amber-800 dark:text-amber-300">
              {configWarning ||
                "Para ativar a pesquisa de empresas reais, configure GOOGLE_PLACES_API_KEY (primário) ou SERPER_API_KEY (alternativo) nas variáveis de ambiente da VPS."}
            </p>
          </div>
        </div>
      )}

      {/* Card de Filtros */}
      <form
        onSubmit={handleSearch}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] p-5 shadow-sm space-y-4"
      >
        {/* Sugestões rápidas de nicho */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Nicho / Tipo de Empresa *
          </label>
          <input
            type="text"
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            placeholder="Ex.: Produtora de eventos, Buffet, Transportadora, Clínica odontológica..."
            className={inputClass}
          />
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Sugestões:</span>
            {QUICK_NICHES.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => setNiche(suggestion)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                  niche === suggestion
                    ? "border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300"
                    : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-300"
                }`}
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>

        {/* Grid de filtros regionais e critérios */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Estado (UF)
            </label>
            <select
              value={stateUf}
              onChange={(e) => setStateUf(e.target.value)}
              className={inputClass}
            >
              {BRAZILIAN_STATES.map((st) => (
                <option key={st.uf || "all"} value={st.uf}>
                  {st.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Cidade
            </label>
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Ex.: Curitiba"
              className={inputClass}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Quantidade
            </label>
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className={inputClass}
            >
              <option value={20}>Até 20 empresas</option>
              <option value={40}>Até 40 empresas</option>
              <option value={60}>Até 60 empresas</option>
              <option value={100}>Até 100 empresas</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Filtro de Site
            </label>
            <select
              value={websiteFilter}
              onChange={(e) => setWebsiteFilter(e.target.value as WebsiteFilter)}
              className={inputClass}
            >
              <option value="all">Todos</option>
              <option value="with_website">Apenas com site</option>
              <option value="without_website">Apenas sem site</option>
            </select>
          </div>
        </div>

        {/* Rodapé do Card de Filtros */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 dark:border-slate-800 pt-4">
          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyWithPhone}
              onChange={(e) => setOnlyWithPhone(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
            />
            Apenas empresas com telefone
          </label>

          <Button
            type="submit"
            disabled={searchMutation.isPending}
            className="bg-blue-600 hover:bg-blue-700 text-white font-semibold gap-2 px-5"
          >
            {searchMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Pesquisando Empresas...
              </>
            ) : (
              <>
                <Search className="h-4 w-4" />
                Pesquisar Empresas
              </>
            )}
          </Button>
        </div>
      </form>

      {/* Banner de confirmação pós-importação */}
      {lastImportedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/35 px-4 py-3">
          <div className="flex items-center gap-2.5 text-sm font-medium text-emerald-800 dark:text-emerald-200">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <span>
              {lastImportedCount} empresa(s) importada(s) para a aba Leads com sucesso!
            </span>
          </div>
          {onNavigate && (
            <Button
              type="button"
              size="sm"
              onClick={() => onNavigate("leads")}
              className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs gap-1.5"
            >
              <Users className="h-3.5 w-3.5" />
              Abrir Aba Leads
            </Button>
          )}
        </div>
      )}

      {/* Resultados */}
      {hasSearched && !configWarning && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-5 py-3.5">
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allNewSelected}
                  disabled={selectableItems.length === 0}
                  onChange={handleToggleSelectAllNew}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-blue-600"
                />
                Selecionar Todos (Novos: {selectableItems.length})
              </label>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                • {results.length} resultado(s) para &quot;{lastQuery}&quot;
              </span>
            </div>

            {selectedPlaceIds.length > 0 && (
              <Button
                type="button"
                size="sm"
                onClick={handleImportSelected}
                disabled={importMutation.isPending}
                className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold gap-1.5"
              >
                {importMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <UserPlus className="h-3.5 w-3.5" />
                )}
                Importar Selecionados para Leads ({selectedPlaceIds.length})
              </Button>
            )}
          </div>

          {results.length === 0 ? (
            <div className="p-12 text-center">
              <Building2 className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-600" />
              <p className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-200">
                Nenhuma empresa encontrada
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Tente ampliar o nicho, remover o filtro de site ou testar outra cidade.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {results.map((item) => {
                const isSelected = selectedPlaceIds.includes(item.placeId);
                return (
                  <div
                    key={item.placeId}
                    className={`flex flex-col gap-3 p-4 transition sm:flex-row sm:items-center sm:justify-between ${
                      item.alreadyInCrm
                        ? "bg-slate-50/70 dark:bg-slate-900/30 opacity-75"
                        : isSelected
                          ? "bg-blue-50/60 dark:bg-blue-950/25"
                          : "hover:bg-slate-50 dark:hover:bg-slate-900/50"
                    }`}
                  >
                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={item.alreadyInCrm || importMutation.isPending}
                        onChange={() => handleToggleItem(item.placeId)}
                        className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 dark:border-slate-600 text-blue-600 disabled:opacity-40 cursor-pointer"
                      />

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {item.name}
                          </h3>
                          {item.category && (
                            <span className="rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              {item.category}
                            </span>
                          )}
                          {item.alreadyInCrm && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" />
                              Já está no CRM
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                          {item.formattedPhone ? (
                            <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                              {item.isProbableMobile ? (
                                <Smartphone className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <Phone className="h-3.5 w-3.5 text-slate-400" />
                              )}
                              {item.formattedPhone}
                              <span
                                className={`rounded px-1.5 py-0.2 text-[10px] font-semibold ${
                                  item.isProbableMobile
                                    ? "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300"
                                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                                }`}
                              >
                                {item.isProbableMobile ? "Celular / WhatsApp" : "Fixo"}
                              </span>
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Sem telefone</span>
                          )}

                          {item.website ? (
                            <a
                              href={item.website.startsWith("http") ? item.website : `https://${item.website}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                            >
                              <Globe className="h-3.5 w-3.5" />
                              Site
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : (
                            <span className="rounded bg-amber-100 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                              Sem site
                            </span>
                          )}

                          {item.rating != null && (
                            <span className="inline-flex items-center gap-1 font-semibold text-amber-600 dark:text-amber-400">
                              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                              {item.rating.toFixed(1)}
                              {item.userRatingCount != null && (
                                <span className="font-normal text-slate-500 dark:text-slate-400">
                                  ({item.userRatingCount})
                                </span>
                              )}
                            </span>
                          )}
                        </div>

                        {item.address && (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                              {item.address}
                            </span>
                            {item.googleMapsUri && (
                              <a
                                href={item.googleMapsUri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                              >
                                Abrir no Maps
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Barra Flutuante Fixa quando houver itens selecionados */}
      {selectedPlaceIds.length > 0 && (
        <div className="fixed bottom-5 left-1/2 z-40 -translate-x-1/2 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-700 bg-slate-900/95 px-5 py-3 text-white shadow-2xl backdrop-blur-md">
          <span className="text-xs font-semibold text-slate-200">
            {selectedPlaceIds.length} empresa(s) selecionada(s)
          </span>
          <Button
            type="button"
            size="sm"
            onClick={handleImportSelected}
            disabled={importMutation.isPending}
            className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold gap-1.5"
          >
            {importMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <UserPlus className="h-3.5 w-3.5" />
            )}
            Importar Selecionados para Leads ({selectedPlaceIds.length})
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setSelectedPlaceIds([])}
            className="text-xs text-slate-300 hover:text-white hover:bg-slate-800"
          >
            Limpar
          </Button>
        </div>
      )}
    </div>
  );
}

