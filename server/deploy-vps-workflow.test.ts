import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOW_PATH = path.resolve(
  process.cwd(),
  ".github/workflows/deploy-vps-oracle.yml"
);

describe("GitHub Actions workflow — Deploy VPS Oracle", () => {
  const workflow = fs.readFileSync(WORKFLOW_PATH, "utf-8");

  it("dispara em push na branch release/updater-v2-bootstrap e suporta workflow_dispatch sem cancelar deploy em andamento", () => {
    expect(workflow).toContain("release/updater-v2-bootstrap");
    expect(workflow).toContain("push:");
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow).toContain("contents: read");
  });

  it("usa secrets de SSH com fallback padrão da VPS Oracle (150.230.230.64 / ubuntu) e executa sudo /opt/megadesk/deploy.sh", () => {
    expect(workflow).toContain("secrets.VPS_SSH_KEY");
    expect(workflow).toContain("secrets.VPS_HOST || '150.230.230.64'");
    expect(workflow).toContain("secrets.VPS_USER || 'ubuntu'");
    expect(workflow).toContain("sudo /opt/megadesk/deploy.sh");
    expect(workflow).toContain("if: always()");
    expect(workflow).toContain('rm -rf "${RUNNER_TEMP}/vps-ssh"');
  });

  it("executa todas as validações pós-deploy obrigatórias (megadesk-app, /healthz, domínios e handshake Instagram)", () => {
    expect(workflow).toContain(
      "docker inspect megadesk-app --format 'STATUS={{.State.Status}} STARTED_AT={{.State.StartedAt}} RESTARTS={{.RestartCount}}'"
    );
    expect(workflow).toContain("http://127.0.0.1:3000/healthz");
    expect(workflow).toContain("https://app.megadesk.online");
    expect(workflow).toContain("https://megadesk.online/");
    expect(workflow).toContain("https://jcboxtruss.online");
    expect(workflow).toContain(
      "/api/webhooks/integrations/instagram/cliente-246d3cb2-2454-40fc-8037-68e7f3ead1f3"
    );
    expect(workflow).toContain("hub.challenge=teste123");
  });

  it("não vaza segredos em logs nem toca em tabelas protegidas ou force push", () => {
    expect(workflow).not.toMatch(/echo\s+["']?\$\{?VPS_SSH_KEY/);
    expect(workflow).not.toMatch(/echo\s+["']?\$\{?INSTAGRAM_WEBHOOK_VERIFY_TOKEN/);
    expect(workflow).not.toMatch(/--force/);
    expect(workflow).not.toMatch(/\bwa_/i);
    expect(workflow).not.toMatch(/megadesk_crm_prospecting_queue/i);
    expect(workflow).toContain("set +x");
  });
});
