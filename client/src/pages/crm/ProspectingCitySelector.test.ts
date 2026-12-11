import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearCitiesCacheForTests,
  fetchCitiesByUf,
  filterCitiesByQuery,
  getFallbackCitiesByUf,
  resolveCityForStateChange,
} from "../../lib/brazil-cities";

describe("Prospecção B2B — Seletor Dinâmico de Cidades por Estado (UF)", () => {
  beforeEach(() => {
    clearCitiesCacheForTests();
  });

  it("carrega municípios da API do IBGE por UF, ordena e faz cache em memória", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { nome: "Maringá" },
        { nome: "Curitiba" },
        { nome: "Londrina" },
        { nome: "São José dos Pinhais" },
      ],
    });

    const first = await fetchCitiesByUf("PR", mockFetch as unknown as typeof fetch);
    expect(first).toEqual(["Curitiba", "Londrina", "Maringá", "São José dos Pinhais"]);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://servicodados.ibge.gov.br/api/v1/localidades/estados/PR/municipios?orderBy=nome",
      { method: "GET" }
    );

    // Segunda chamada usa cache em memória sem nova requisição HTTP
    const second = await fetchCitiesByUf("pr", mockFetch as unknown as typeof fetch);
    expect(second).toEqual(first);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("usa fallback local seguro quando a API do IBGE falhar", async () => {
    const failingFetch = vi.fn().mockRejectedValue(new Error("Network error"));
    const cities = await fetchCitiesByUf("SP", failingFetch as unknown as typeof fetch);
    expect(cities).toContain("São Paulo");
    expect(cities).toContain("Campinas");
    expect(cities).toEqual(getFallbackCitiesByUf("SP"));
  });

  it("filtra cidades ignorando acentos e priorizando prefixo", () => {
    const prCities = getFallbackCitiesByUf("PR");
    expect(filterCitiesByQuery(prCities, "maringa")[0]).toBe("Maringá");
    expect(filterCitiesByQuery(prCities, "sao jose")[0]).toBe("São José dos Pinhais");
    expect(filterCitiesByQuery(prCities, "curit")[0]).toBe("Curitiba");
  });

  it("limpa cidade incompatível ao trocar de Estado (UF) e preserva quando válida", () => {
    const spCities = getFallbackCitiesByUf("SP");
    const prCities = getFallbackCitiesByUf("PR");

    expect(resolveCityForStateChange("Curitiba", spCities)).toBe("");
    expect(resolveCityForStateChange("curitiba", prCities)).toBe("Curitiba");
    expect(resolveCityForStateChange("sao paulo", spCities)).toBe("São Paulo");
  });

  it("vincula o combobox de Cidade ao seletor de Estado (UF) em ProspectingPage.tsx", () => {
    const src = readFileSync("client/src/pages/crm/ProspectingPage.tsx", "utf8");
    expect(src).toContain("fetchCitiesByUf");
    expect(src).toContain("handleStateUfChange");
    expect(src).toContain('role="combobox"');
    expect(src).toContain('id="prospecting-city-listbox"');
  });
});

