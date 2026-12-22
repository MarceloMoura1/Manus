# Site institucional MegaDesk

Site estático (HTML + CSS + JS puro, sem build) para apresentar e vender a plataforma.
Fica isolado em `landing/` e **não interfere** no app (`client/`, `server/`).

## Como visualizar

Abra `landing/index.html` no navegador ou sirva a pasta com qualquer servidor estático:

```powershell
npx serve landing
```

## Onde editar

| O quê | Arquivo |
|-------|---------|
| WhatsApp, e-mail, endpoint do formulário, valores dos planos, link "Entrar" | `js/config.js` |
| Textos e seções | `index.html` |
| Cores, animações, layout | `css/styles.css` (variáveis em `:root`) |
| Interações (scroll, tabs, IA demo, formulário) | `js/main.js` |

## Artes

As artes originais ficam em `assets/originais/`. Para regenerar os arquivos otimizados
(logo com fundo transparente, WebP, favicon, imagem de compartilhamento):

```powershell
node landing/tools/process-assets.mjs
```

## Publicação

Basta enviar o conteúdo de `landing/` (exceto `tools/`) para qualquer hospedagem estática
(Cloudflare Pages, Netlify, Vercel, Nginx...).
