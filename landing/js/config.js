/**
 * MegaDesk — configuração do site (edite apenas este arquivo para ajustar contatos e valores).
 */
window.MEGADESK_SITE = {
  // Link do botão "Entrar" / "Acessar a plataforma"
  appUrl: "https://app.megadesk.online",

  // Canais comerciais. Preencha para ativar o formulário de contato:
  //  - whatsappNumber: somente números, com DDI+DDD. Ex.: "5511999999999"
  //  - email: ex.: "comercial@seudominio.com.br"
  whatsappNumber: "554137972180",
  email: "marceelo01br@gmail.com",

  // (Opcional) endpoint que recebe o formulário via POST JSON (ex.: Formspree, Make, Zapier, API própria).
  formEndpoint: "",

  // Valores exibidos nos cards de planos. Deixe "Sob consulta" ou troque por algo como "A partir de R$ 000/mês".
  plans: {
    essencial: "Sob consulta",
    profissional: "Sob consulta",
    personalizado: "Sob consulta"
  }
};
