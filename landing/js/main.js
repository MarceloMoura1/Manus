/* MegaDesk — interações e animações do site */
(() => {
  "use strict";

  const cfg = Object.assign(
    { appUrl: "https://app.megadesk.online", whatsappNumber: "", email: "", formEndpoint: "", plans: {} },
    window.MEGADESK_SITE || {}
  );
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const raf = window.requestAnimationFrame.bind(window);

  /* ---------- 1. Configuração (links, contatos, valores) ---------- */
  $$("[data-app-link]").forEach((a) => (a.href = cfg.appUrl));
  const digits = String(cfg.whatsappNumber || "").replace(/\D/g, "");
  if (digits) {
    const li = $('[data-contact="whatsapp"]');
    const a = $("#ctWhats");
    a.href = `https://wa.me/${digits}`;
    a.target = "_blank"; a.rel = "noopener";
    a.textContent = digits.length > 11 ? `+${digits.slice(0, 2)} (${digits.slice(2, 4)}) ${digits.slice(4, digits.length - 4)}-${digits.slice(-4)}` : digits;
    li.hidden = false;
  }
  if (cfg.email) {
    const a = $("#ctMail");
    a.href = `mailto:${cfg.email}`; a.textContent = cfg.email;
    $('[data-contact="email"]').hidden = false;
  }
  Object.entries(cfg.plans || {}).forEach(([k, v]) => { const el = $(`[data-plan="${k}"]`); if (el && v) el.textContent = v; });
  const yearEl = $("#year"); if (yearEl) yearEl.textContent = new Date().getFullYear();

  /* ---------- 2. Título animado (palavra por palavra) ---------- */
  function splitWords(root) {
    let i = 0;
    const walk = (node, inGrad) => {
      Array.from(node.childNodes).forEach((n) => {
        if (n.nodeType === 3) {
          const parts = n.textContent.split(/(\s+)/);
          const frag = document.createDocumentFragment();
          parts.forEach((p) => {
            if (!p) return;
            if (/^\s+$/.test(p)) { frag.appendChild(document.createTextNode(" ")); return; }
            const w = document.createElement("span"); w.className = "w";
            const wi = document.createElement("span"); wi.className = "wi" + (inGrad ? " grad" : "");
            wi.style.setProperty("--i", i++); wi.textContent = p; w.appendChild(wi); frag.appendChild(w);
          });
          node.replaceChild(frag, n);
        } else if (n.nodeType === 1) {
          const grad = n.classList.contains("grad");
          if (grad) n.classList.remove("grad");
          walk(n, inGrad || grad);
        }
      });
    };
    walk(root, false);
  }
  $$("[data-split]").forEach(splitWords);

  /* ---------- 3. Revelar ao rolar ---------- */
  const revealTargets = $$("[data-reveal], [data-split]");
  if ("IntersectionObserver" in window && !reduce) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); } });
    }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
    revealTargets.forEach((el) => io.observe(el));
  } else {
    revealTargets.forEach((el) => el.classList.add("is-in"));
  }

  /* ---------- 4. Contadores ---------- */
  function countUp(el, dur = 1600) {
    const target = parseFloat(el.dataset.count || "0");
    if (reduce) { el.textContent = target; return; }
    const t0 = performance.now();
    el.textContent = "0";
    const step = (t) => {
      const p = clamp((t - t0) / dur, 0, 1);
      el.textContent = Math.round(target * (1 - Math.pow(1 - p, 4)));
      if (p < 1) raf(step);
    };
    raf(step);
  }
  const counterIO = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) { countUp(e.target); counterIO.unobserve(e.target); } });
  }, { threshold: 0.6 }) : null;
  $$("[data-count]").forEach((el) => {
    if (el.closest(".tabpanel")) return; // contadores dos mockups rodam ao abrir a aba
    counterIO ? counterIO.observe(el) : (el.textContent = el.dataset.count);
  });

  /* ---------- 5. Cabeçalho, progresso, seção ativa, flutuantes ---------- */
  const header = $("#siteHeader");
  const progress = $("#scrollProgress");
  const fab = $("#fab");
  const toTop = $("#toTop");
  const nav = $("#nav");
  const glider = $(".nav-glider", nav);
  const navLinks = $$("a", nav);
  const contactSec = $("#contato");

  const secMap = {
    proposta: ["proposta"], plataforma: ["plataforma"], integracoes: ["integracoes"],
    modulos: ["modulos", "canais", "crm"], campanhas: ["campanhas"],
    nichos: ["ia", "nichos", "seguranca"], planos: ["planos", "faq"], contato: ["contato"],
    cenarios: ["cenarios"], etapas: ["etapas"], exemplos: ["exemplos"], "seguranca-camp": ["seguranca-camp"]
  };
  const secEls = Object.entries(secMap).flatMap(([key, ids]) => ids.map((id) => ({ key, el: document.getElementById(id) }))).filter((s) => s.el);
  let activeKey = null;

  function moveGlider(link) {
    if (!link) { glider.style.opacity = 0; return; }
    glider.style.opacity = 1;
    glider.style.left = link.offsetLeft + "px";
    glider.style.width = link.offsetWidth + "px";
  }
  function setActive(key) {
    activeKey = key;
    navLinks.forEach((a) => a.classList.toggle("active", a.dataset.sec === key));
    moveGlider(navLinks.find((a) => a.dataset.sec === key));
  }
  navLinks.forEach((a) => {
    a.addEventListener("mouseenter", () => moveGlider(a));
    a.addEventListener("focus", () => moveGlider(a));
  });
  nav.addEventListener("mouseleave", () => moveGlider(navLinks.find((a) => a.dataset.sec === activeKey)));
  window.addEventListener("resize", () => moveGlider(navLinks.find((a) => a.dataset.sec === activeKey)));

  /* ---------- 6. Menu mobile ---------- */
  const burger = $("#burger");
  const mobileMenu = $("#mobileMenu");
  const closeMenu = () => { mobileMenu.classList.remove("open"); burger.setAttribute("aria-expanded", "false"); };
  burger.addEventListener("click", () => {
    const open = !mobileMenu.classList.contains("open");
    mobileMenu.classList.toggle("open", open);
    burger.setAttribute("aria-expanded", String(open));
  });
  $$("a", mobileMenu).forEach((a) => a.addEventListener("click", closeMenu));

  /* ---------- 7. Jornada (linha que acompanha a rolagem) ---------- */
  const journey = $("#journey");
  const journeyFill = $("#journeyFill");
  const jSteps = $$(".j-step", journey || document);

  function updateJourney() {
    if (!journey) return;
    const vh = window.innerHeight;
    const r = journey.getBoundingClientRect();
    const anchor = vh * 0.58;
    const p = clamp((anchor - r.top - 20) / (r.height - 40), 0, 1);
    journeyFill.style.transform = `scaleY(${p})`;
    jSteps.forEach((s) => {
      const nr = $(".j-node", s).getBoundingClientRect();
      s.classList.toggle("lit", nr.top + nr.height / 2 < anchor);
    });
  }

  /* ---------- 8. Paralaxe de fundos + hero ---------- */
  const bgs = $$(".section-bg, .contact-art");
  const heroVisual = $("#heroVisual");
  const hero = $("#inicio");

  let ticking = false;
  function onScroll() {
    const y = window.scrollY || 0;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    header.classList.toggle("scrolled", y > 24);
    progress.style.transform = `scaleX(${max > 0 ? clamp(y / max, 0, 1) : 0})`;

    const heroH = hero ? hero.offsetHeight : 800;
    fab.classList.toggle("show", y > heroH * 0.7 && !isInView(contactSec, 0.3));
    toTop.classList.toggle("show", y > heroH);

    // seção ativa
    let current = null; const line = window.innerHeight * 0.38;
    secEls.forEach((s) => { if (s.el.getBoundingClientRect().top <= line) current = s.key; });
    if (current !== activeKey) setActive(current);

    if (!reduce) {
      if (y < heroH && heroVisual) heroVisual.style.transform = `translate3d(0, ${y * 0.1}px, 0)`;
      bgs.forEach((b) => {
        const host = b.parentElement; const r = host.getBoundingClientRect();
        if (r.bottom < -200 || r.top > window.innerHeight + 200) return;
        b.style.transform = `translate3d(0, ${(r.top + r.height / 2 - window.innerHeight / 2) * -0.06}px, 0)`;
      });
      updateJourney();
    }
    ticking = false;
  }
  function isInView(el, ratio = 0) {
    if (!el) return false; const r = el.getBoundingClientRect(); const vh = window.innerHeight;
    return r.top < vh * (1 - ratio) && r.bottom > vh * ratio;
  }
  window.addEventListener("scroll", () => { if (!ticking) { ticking = true; raf(onScroll); } }, { passive: true });
  window.addEventListener("resize", () => raf(onScroll));
  onScroll();
  toTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" }));

  /* ---------- 9. Spotlight, brilho do cursor, tilt e botões magnéticos ---------- */
  if (finePointer && !reduce) {
    const glow = $(".cursor-glow");
    let gx = -999, gy = -999, tx = -999, ty = -999;
    window.addEventListener("pointermove", (e) => { tx = e.clientX - 260; ty = e.clientY - 260; }, { passive: true });
    (function loop() { gx += (tx - gx) * 0.12; gy += (ty - gy) * 0.12; glow.style.transform = `translate3d(${gx}px, ${gy}px, 0)`; raf(loop); })();

    document.addEventListener("pointermove", (e) => {
      const spot = e.target.closest && e.target.closest(".spot");
      if (spot) {
        const r = spot.getBoundingClientRect();
        spot.style.setProperty("--mx", e.clientX - r.left + "px");
        spot.style.setProperty("--my", e.clientY - r.top + "px");
      }
    }, { passive: true });

    $$("[data-tilt]").forEach((el) => {
      const max = el.classList.contains("art-frame") ? 2.8 : 6;
      const lift = el.classList.contains("plan") && el.classList.contains("featured") ? "-14px" : "-6px";
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
        el.style.transform = `perspective(1000px) rotateX(${(-py * max).toFixed(2)}deg) rotateY(${(px * max).toFixed(2)}deg) translateY(${lift})`;
      });
      el.addEventListener("pointerleave", () => { el.style.transform = ""; });
    });

    $$("[data-magnetic]").forEach((el) => {
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect();
        el.style.translate = `${((e.clientX - (r.left + r.width / 2)) * 0.22).toFixed(1)}px ${((e.clientY - (r.top + r.height / 2)) * 0.32).toFixed(1)}px`;
      });
      el.addEventListener("pointerleave", () => { el.style.translate = "0 0"; });
    });
  }

  /* ---------- 10. Paralaxe do mouse no herói ---------- */
  if (hero && finePointer && !reduce) {
    const layers = $$("[data-depth]", hero);
    let tx = 0, ty = 0, cx = 0, cy = 0;
    hero.addEventListener("pointermove", (e) => {
      const r = hero.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width - 0.5) * 2; ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
    });
    hero.addEventListener("pointerleave", () => { tx = 0; ty = 0; });
    (function loop() {
      cx += (tx - cx) * 0.07; cy += (ty - cy) * 0.07;
      layers.forEach((l) => { const d = parseFloat(l.dataset.depth); l.style.translate = `${(cx * d).toFixed(2)}px ${(cy * d).toFixed(2)}px`; });
      raf(loop);
    })();
  }

  /* ---------- 11. Rede de partículas (herói) ---------- */
  (function network() {
    const c = $("#heroNet"); if (!c) return;
    const ctx = c.getContext("2d");
    let w = 0, h = 0, nodes = [], visible = true;
    const mouse = { x: -999, y: -999 };
    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const r = c.getBoundingClientRect(); w = r.width; h = r.height;
      c.width = w * dpr; c.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = Math.round(clamp((w * h) / 17000, 24, 85));
      nodes = Array.from({ length: n }, () => {
        const k = Math.random();
        return { x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - 0.5) * 0.32, vy: (Math.random() - 0.5) * 0.32, r: Math.random() * 1.7 + 0.8, c: k < 0.18 ? "150,110,255" : k < 0.55 ? "39,227,255" : "70,140,255" };
      });
    }
    function draw() {
      ctx.clearRect(0, 0, w, h);
      for (const a of nodes) {
        a.x += a.vx; a.y += a.vy;
        if (a.x < -10) a.x = w + 10; if (a.x > w + 10) a.x = -10; if (a.y < -10) a.y = h + 10; if (a.y > h + 10) a.y = -10;
      }
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j]; const dx = a.x - b.x, dy = a.y - b.y; const d = dx * dx + dy * dy;
          if (d < 19600) { ctx.strokeStyle = `rgba(90,150,255,${(1 - Math.sqrt(d) / 140) * 0.32})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
        }
        const mx = a.x - mouse.x, my = a.y - mouse.y, md = mx * mx + my * my;
        if (md < 32400) { ctx.strokeStyle = `rgba(39,227,255,${(1 - Math.sqrt(md) / 180) * 0.6})`; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(mouse.x, mouse.y); ctx.stroke(); a.x += (mouse.x - a.x) * 0.004; a.y += (mouse.y - a.y) * 0.004; }
        ctx.fillStyle = `rgba(${a.c},.9)`; ctx.shadowColor = `rgba(${a.c},.9)`; ctx.shadowBlur = 10;
        ctx.beginPath(); ctx.arc(a.x, a.y, a.r, 0, 6.2832); ctx.fill(); ctx.shadowBlur = 0;
      }
    }
    function loop() { if (visible) draw(); raf(loop); }
    resize(); window.addEventListener("resize", resize);
    window.addEventListener("pointermove", (e) => { const r = c.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; }, { passive: true });
    if ("IntersectionObserver" in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; }, { threshold: 0 }).observe(hero);
    if (reduce) draw(); else loop();
  })();

  /* ---------- 12. Abas dos módulos ---------- */
  (function tabs() {
    const root = $("#tabs"); if (!root) return;
    const list = $(".tablist", root);
    const buttons = $$('[role="tab"]', list);
    const panels = $$(".tabpanel", root);
    const tglider = $(".tab-glider", list);
    let courierRAF = 0;

    function placeGlider(btn) { tglider.style.left = btn.offsetLeft + "px"; tglider.style.width = btn.offsetWidth + "px"; }
    function startCourier(panel) {
      cancelAnimationFrame(courierRAF);
      const path = $("#routePath"), courier = $("#courier");
      if (!path || !courier || !panel.classList.contains("active") || !panel.contains(courier)) return;
      const len = path.getTotalLength(); const t0 = performance.now();
      const tick = (t) => {
        const p = ((t - t0) % 7000) / 7000; const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
        const pt = path.getPointAtLength(e * len);
        courier.style.left = (pt.x / 400) * 100 + "%"; courier.style.top = (pt.y / 240) * 100 + "%";
        courierRAF = raf(tick);
      };
      courierRAF = raf(tick);
    }
    function activate(btn, focus) {
      buttons.forEach((b) => { b.setAttribute("aria-selected", String(b === btn)); b.tabIndex = b === btn ? 0 : -1; });
      panels.forEach((p) => {
        const on = p.id === btn.getAttribute("aria-controls");
        p.classList.toggle("active", on); p.hidden = !on;
        if (on) { $$("[data-count]", p).forEach((el) => countUp(el, 1200)); startCourier(p); }
      });
      cancelAnimationFrame(courierRAF); const act = panels.find((p) => p.classList.contains("active")); if (act) startCourier(act);
      placeGlider(btn); if (focus) btn.focus();
      if (!focus && list.scrollWidth > list.clientWidth) list.scrollTo({ left: btn.offsetLeft - (list.clientWidth - btn.offsetWidth) / 2, behavior: reduce ? "auto" : "smooth" });
    }
    buttons.forEach((b, i) => {
      b.addEventListener("click", () => activate(b));
      b.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const n = buttons[(i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length]; activate(n, true); }
      });
    });
    const initial = buttons.find((b) => b.getAttribute("aria-selected") === "true") || buttons[0];
    const init = () => { placeGlider(initial); $$("[data-count]", panels[0]).forEach((el) => countUp(el, 1200)); };
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(init);
    window.addEventListener("resize", () => placeGlider(buttons.find((b) => b.getAttribute("aria-selected") === "true")));
    buttons.forEach((b) => b.tabIndex = b === initial ? 0 : -1);

    // Alternador interno do mockup de Rastreamento (Motoboy <-> Correios/Transportadoras)
    const trackMock = $("#trackMock");
    if (trackMock) {
      const tBtns = $$("[data-track-mode]", trackMock);
      const tPanes = $$("[data-track-pane]", trackMock);
      tBtns.forEach((btn) => btn.addEventListener("click", () => {
        const mode = btn.dataset.trackMode;
        tBtns.forEach((b) => b.classList.toggle("on", b === btn));
        tPanes.forEach((p) => {
          const on = p.dataset.trackPane === mode;
          p.classList.toggle("active", on);
          p.hidden = !on;
        });
        if (mode === "motoboy") {
          const rPanel = $("#p-rastr");
          if (rPanel) startCourier(rPanel);
        } else {
          cancelAnimationFrame(courierRAF);
        }
      }));
    }
  })();

  /* ---------- 12b. Alternador CRM <-> ERP ---------- */
  let switchSuite = () => {};
  (function suiteTabs() {
    const bar = $("#suiteBar"); if (!bar) return;
    const buttons = $$('[role="tab"]', bar);
    const gliderEl = $(".suite-glider", bar);
    const panels = { crm: $("#suite-crm"), erp: $("#suite-erp") };

    function place(btn) {
      if (!btn || !gliderEl) return;
      gliderEl.style.left = btn.offsetLeft + "px";
      gliderEl.style.width = btn.offsetWidth + "px";
    }
    function activate(key, focus) {
      const btn = buttons.find((b) => b.dataset.suite === key) || buttons[0];
      buttons.forEach((b) => { b.setAttribute("aria-selected", String(b === btn)); b.tabIndex = b === btn ? 0 : -1; });
      Object.entries(panels).forEach(([k, p]) => {
        if (!p) return;
        const on = k === btn.dataset.suite;
        p.classList.toggle("active", on);
        p.hidden = !on;
      });
      place(btn);
      if (focus) btn.focus();
    }
    switchSuite = (k) => activate(k, false);
    buttons.forEach((b, i) => {
      b.addEventListener("click", () => activate(b.dataset.suite));
      b.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          const next = buttons[(i + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length];
          activate(next.dataset.suite, true);
        }
      });
    });
    const init = () => place(buttons.find((b) => b.getAttribute("aria-selected") === "true") || buttons[0]);
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(init);
    window.addEventListener("resize", init);
  })();

  /* ---------- 12c. Nichos interativos (detalhes ao clicar) ---------- */
  (function nicheTabs() {
    const tabsWrap = $("#nicheTabs"); if (!tabsWrap) return;
    const cards = $$('[role="tab"]', tabsWrap);
    const stage = $("#nicheStage");
    const details = $$(".niche-detail", stage || document);

    function activate(card, scrollOnMobile) {
      const targetId = card.getAttribute("aria-controls");
      cards.forEach((c) => {
        const on = c === card;
        c.classList.toggle("active", on);
        c.setAttribute("aria-selected", String(on));
        const label = $(".n-cta span", c);
        if (label) label.textContent = on ? "Detalhes abertos" : "Ver fluxo completo";
      });
      details.forEach((d) => {
        const on = d.id === targetId;
        d.classList.toggle("active", on);
        d.hidden = !on;
      });
      if (scrollOnMobile && window.innerWidth <= 960 && stage) {
        const y = stage.getBoundingClientRect().top + window.scrollY - 104;
        window.scrollTo({ top: y, behavior: reduce ? "auto" : "smooth" });
      }
    }
    cards.forEach((c, i) => {
      c.addEventListener("click", () => activate(c, true));
      c.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          const next = cards[(i + (e.key === "ArrowRight" ? 1 : -1) + cards.length) % cards.length];
          activate(next, false);
          next.focus();
        }
      });
    });
    const initial = cards.find((c) => c.classList.contains("active")) || cards[0];
    if (initial) activate(initial, false);
  })();

  /* ---------- 12d. Atendimento Multiplataforma (filtro de canais no mockup) ---------- */
  (function inboxChannelDemo() {
    const mock = $("#inboxMock"); if (!mock) return;
    const btns = $$("[data-ch-filter]", mock);
    const convs = $$(".conv[data-ch]", mock);
    const bar = $("#chatChBar"), msgIn = $("#chatMsgIn"), msgOut = $("#chatMsgOut");
    const sideCh = $("#chatSideCh"), sideName = $("#chatSideName");
    const samples = {
      whatsapp: { pill: "wa", ch: "WhatsApp", name: "Mariana Costa", sub: "Atendimento humano · em tempo real", inp: "Oi! Queria um orçamento para amanhã 👋", out: "Claro, Mariana! Já preparo sua proposta." },
      instagram: { pill: "ig", ch: "Instagram Direct", name: "@camila.lopes", sub: "Graph API · triagem BOT + humano", inp: "Vi nos stories! Qual o valor desse kit?", out: "Oi Camila! Já te envio o orçamento completo por aqui." },
      facebook: { pill: "fb", ch: "Facebook Messenger", name: "Loja Primavera", sub: "Página conectada · tempo real", inp: "Vocês enviam para Curitiba via transportadora?", out: "Sim! Enviamos com rastreamento automático." },
      olx: { pill: "olx", ch: "OLX Anúncios", name: "Tiago Gomes", sub: "Chat de anúncio · sincronizado", inp: "Olá, o item anunciado na OLX ainda está disponível?", out: "Está disponível sim! Posso reservar para você?" }
    };
    function showChannel(ch) {
      const key = samples[ch] ? ch : "whatsapp";
      const s = samples[key];
      if (bar) bar.innerHTML = `<span class="ch-pill ${s.pill}">${s.ch}</span><b>${s.name}</b><small>${s.sub}</small>`;
      if (msgIn) msgIn.textContent = s.inp;
      if (msgOut) msgOut.textContent = s.out;
      if (sideCh) sideCh.textContent = s.ch;
      if (sideName) sideName.textContent = s.name;
      convs.forEach((c) => c.classList.toggle("on", c.dataset.ch === key));
    }
    btns.forEach((btn) => btn.addEventListener("click", () => {
      const f = btn.dataset.chFilter;
      btns.forEach((b) => b.classList.toggle("on", b === btn));
      convs.forEach((c) => c.classList.toggle("hidden-ch", f !== "all" && c.dataset.ch !== f));
      showChannel(f === "all" ? "whatsapp" : f);
    }));
    convs.forEach((c) => c.addEventListener("click", () => showChannel(c.dataset.ch)));
  })();

  /* ---------- 12e. Filtro de Integrações & Tabs Site do Cliente ---------- */
  (function integrationsUI() {
    const bar = $("#intFilters"), grid = $("#intGrid");
    if (bar && grid) {
      const btns = $$("[data-int-cat]", bar);
      const cards = $$(".int-card", grid);
      btns.forEach((btn) => btn.addEventListener("click", () => {
        const cat = btn.dataset.intCat;
        btns.forEach((b) => { b.classList.toggle("on", b === btn); b.setAttribute("aria-selected", String(b === btn)); });
        cards.forEach((c) => { c.hidden = cat !== "all" && c.dataset.cat !== cat; });
      }));
    }
    const ss = $("#siteSyncBox");
    if (ss) {
      const btns = $$("[data-ss]", ss);
      const panes = $$("[data-ss-pane]", ss);
      btns.forEach((btn) => btn.addEventListener("click", () => {
        const key = btn.dataset.ss;
        btns.forEach((b) => { b.classList.toggle("on", b === btn); b.setAttribute("aria-selected", String(b === btn)); });
        panes.forEach((p) => { const on = p.dataset.ssPane === key; p.classList.toggle("active", on); p.hidden = !on; });
      }));
    }
  })();

  /* ---------- 12f. Campanhas (teaser na Home + simulador em /campanhas/) ---------- */
  (function campaignsUI() {
    const hTabs = $("#homeCampTabs");
    if (hTabs) {
      const btns = $$("[data-hcamp]", hTabs);
      const panes = $$("[data-hcamp-pane]");
      const msg = $("#homeCampMsg");
      const previews = {
        reativar: "“Olá <b>{{nome}}</b>! Já faz 45 dias desde o seu último pedido de <b>{{ultimo_servico}}</b>. Preparamos uma condição especial nos novos serviços desta semana — posso te enviar os detalhes?”",
        frios: "“Oi <b>{{nome}}</b>! Tudo bem? Vi que conversamos sobre seu orçamento recentemente. Atualizamos nosso portfólio com novas opções e condições facilitadas — quer receber o PDF atualizado?”"
      };
      btns.forEach((btn) => btn.addEventListener("click", () => {
        const key = btn.dataset.hcamp;
        btns.forEach((b) => { b.classList.toggle("on", b === btn); b.setAttribute("aria-selected", String(b === btn)); });
        panes.forEach((p) => { const on = p.dataset.hcampPane === key; p.classList.toggle("active", on); p.hidden = !on; });
        if (msg && previews[key]) msg.innerHTML = previews[key];
      }));
    }
    const pTabs = $("#campPageTabs"), pStage = $("#campPageStage");
    if (pTabs && pStage) {
      const btns = $$("[data-cp]", pTabs);
      const panes = $$("[data-cp-pane]", pStage);
      btns.forEach((btn) => btn.addEventListener("click", () => {
        const key = btn.dataset.cp;
        btns.forEach((b) => { b.classList.toggle("on", b === btn); b.setAttribute("aria-selected", String(b === btn)); });
        panes.forEach((p) => { const on = p.dataset.cpPane === key; p.classList.toggle("active", on); p.hidden = !on; });
      }));
    }
    const msgField = $("#cMsg");
    $$("[data-camp-cta]").forEach((a) => a.addEventListener("click", () => {
      if (msgField) msgField.value = `Quero saber mais sobre o módulo de Campanhas (${a.dataset.campCta}).`;
    }));
  })();

  /* ---------- 13. Demonstração do Assistente IA ---------- */
  (function aiDemo() {
    const root = $("#aiDemo"); if (!root) return;
    const msgs = $$(".aim", root);
    let timers = [], running = false;
    const clear = () => { timers.forEach(clearTimeout); timers = []; };
    const reset = () => { msgs.forEach((m) => m.classList.remove("show")); };
    function play() {
      clear(); reset(); running = true;
      const delays = reduce ? [0, 0, 0, 0] : [500, 1900, 4100, 5600];
      msgs.forEach((m, i) => timers.push(setTimeout(() => m.classList.add("show"), delays[i])));
      if (!reduce) timers.push(setTimeout(play, 14500));
    }
    if ("IntersectionObserver" in window) {
      new IntersectionObserver((es) => {
        es.forEach((e) => { if (e.isIntersecting && !running) play(); else if (!e.isIntersecting && running) { running = false; clear(); } });
      }, { threshold: 0.35 }).observe(root);
    } else { msgs.forEach((m) => m.classList.add("show")); }
  })();

  /* ---------- 14. FAQ ---------- */
  $$(".faq-item").forEach((item) => {
    const btn = $("button", item);
    btn.addEventListener("click", () => {
      const open = item.classList.contains("open");
      $$(".faq-item.open").forEach((o) => { o.classList.remove("open"); $("button", o).setAttribute("aria-expanded", "false"); });
      if (!open) { item.classList.add("open"); btn.setAttribute("aria-expanded", "true"); }
    });
  });

  /* ---------- 15. Contato ---------- */
  const form = $("#contactForm");
  const status = $("#formStatus");
  const planSelect = $("#cPlan");
  const nicheSelect = $("#cNiche");
  $$("select", form).forEach((s) => s.addEventListener("change", () => s.parentElement.classList.add("has-value")));
  $$("[data-plan-cta]").forEach((a) => a.addEventListener("click", () => {
    planSelect.value = a.dataset.planCta; planSelect.parentElement.classList.add("has-value");
  }));
  $$("[data-niche-cta]").forEach((a) => a.addEventListener("click", () => {
    if (!nicheSelect) return;
    nicheSelect.value = a.dataset.nicheCta; nicheSelect.parentElement.classList.add("has-value");
  }));
  const setStatus = (msg, cls) => { status.textContent = msg; status.className = "form-status " + (cls || ""); };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(form).entries());
    let ok = true;
    [["cName", d.name], ["cPhone", d.phone], ["cNiche", d.niche]].forEach(([id, val]) => {
      const f = document.getElementById(id).parentElement; const bad = !String(val || "").trim();
      f.classList.toggle("invalid", bad); if (bad) ok = false;
    });
    if (!ok) { setStatus("Preencha nome, WhatsApp e segmento para continuarmos.", "err"); return; }

    const text = [
      "Olá! Vim pelo site da MegaDesk e gostaria de falar com um especialista.",
      "",
      `*Nome:* ${d.name}`,
      d.company ? `*Empresa:* ${d.company}` : "",
      `*Segmento:* ${d.niche}`,
      d.plan ? `*Formato de interesse:* ${d.plan}` : "",
      `*WhatsApp:* ${d.phone}`,
      d.email ? `*E-mail:* ${d.email}` : "",
      d.message ? `*Mensagem:* ${d.message}` : ""
    ].filter(Boolean).join("\n");

    const submitBtn = $('button[type="submit"]', form);
    submitBtn.disabled = true;
    try {
      if (cfg.formEndpoint) {
        const res = await fetch(cfg.formEndpoint, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ ...d, text }) });
        if (!res.ok) throw new Error("endpoint");
        form.reset(); $$(".field", form).forEach((f) => f.classList.remove("has-value", "invalid"));
        setStatus("Recebemos seu contato! Nosso time falará com você em breve.", "ok");
      } else if (digits) {
        window.open(`https://wa.me/${digits}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
        setStatus("Abrindo o WhatsApp com a sua mensagem pronta…", "ok");
      } else if (cfg.email) {
        window.location.href = `mailto:${cfg.email}?subject=${encodeURIComponent("Contato pelo site — MegaDesk")}&body=${encodeURIComponent(text)}`;
        setStatus("Abrindo seu e-mail com a mensagem pronta…", "ok");
      } else {
        console.info("[MegaDesk] Configure whatsappNumber, email ou formEndpoint em landing/js/config.js para ativar o envio do formulário.");
        setStatus("Obrigado pelo interesse! O canal de atendimento está sendo ativado — tente novamente em instantes.", "err");
      }
    } catch (err) {
      setStatus("Não foi possível enviar agora. Tente novamente em instantes.", "err");
    } finally { submitBtn.disabled = false; }
  });
  $$("input, select", form).forEach((i) => i.addEventListener("input", () => i.parentElement.classList.remove("invalid")));

  /* ---------- 16. Navegação suave com offset ---------- */
  $$('a[href^="#"]').forEach((a) => a.addEventListener("click", (e) => {
    const id = a.getAttribute("href"); if (id.length < 2) return;
    if (id === "#crm") switchSuite("crm");
    if (id === "#erp") switchSuite("erp");
    const t = document.querySelector(id === "#erp" ? "#crm" : id); if (!t) return;
    e.preventDefault();
    window.scrollTo({ top: t.getBoundingClientRect().top + window.scrollY - (id === "#inicio" ? 0 : 96), behavior: reduce ? "auto" : "smooth" });
    history.replaceState(null, "", id);
  }));
})();
