/* ProduPOS · landing 3.0 · interacciones con intención (respetan "reducir movimiento") */
(function () {
  "use strict";
  var doc = document;
  var reducido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- cabecera compacta + barra de progreso ---------- */
  var cab = doc.getElementById("cabecera"), prog = doc.getElementById("progreso"), espera = false;
  function alScroll() {
    if (espera) return; espera = true;
    requestAnimationFrame(function () {
      espera = false;
      var y = window.scrollY || doc.documentElement.scrollTop;
      if (cab) cab.classList.toggle("compacta", y > 24);
      if (prog) {
        var alto = doc.documentElement.scrollHeight - window.innerHeight;
        prog.style.width = (alto > 0 ? Math.min(100, (y / alto) * 100) : 0) + "%";
      }
      parallax(y);
    });
  }
  window.addEventListener("scroll", alScroll, { passive: true });
  window.addEventListener("resize", alScroll, { passive: true });

  /* ---------- profundidad: el teléfono y las fichas se mueven a distinto ritmo ---------- */
  var fono = doc.getElementById("fono");
  var flotas = Array.prototype.slice.call(doc.querySelectorAll(".flota"));
  var tiltX = 0, tiltY = 0;
  function parallax(y) {
    if (reducido || !fono) return;
    var lim = window.innerHeight;
    if (y > lim * 1.2) return;
    fono.style.transform = "translateY(" + (y * -0.08).toFixed(1) + "px) rotateX(" + tiltX + "deg) rotateY(" + tiltY + "deg)";
    flotas.forEach(function (f, i) { f.style.marginTop = (y * (0.05 + i * 0.03) * -1).toFixed(1) + "px"; });
  }

  /* ---------- inclinación 3D con el cursor (solo con ratón) ---------- */
  var fina = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  var cont = doc.querySelector(".hero-fono");
  if (fina && !reducido && cont && fono) {
    cont.addEventListener("pointermove", function (e) {
      var r = cont.getBoundingClientRect();
      var px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
      tiltY = (px * 14).toFixed(2); tiltX = (py * -10).toFixed(2);
      parallax(window.scrollY || 0);
    });
    cont.addEventListener("pointerleave", function () { tiltX = 0; tiltY = 0; parallax(window.scrollY || 0); });
    fono.style.transition = "transform .25s ease-out";
    cont.style.perspective = "1100px";
  }

  /* ---------- el talonario del teléfono se llena solo, y la voz graba ---------- */
  var filas = Array.prototype.slice.call(doc.querySelectorAll("[data-f]"));
  var voz = doc.getElementById("voz");
  function ciclo() {
    filas.forEach(function (f) { f.classList.remove("on"); });
    if (voz) voz.classList.remove("grab");
    var t = 700;
    if (voz) { setTimeout(function () { voz.classList.add("grab"); }, t); t += 1500; setTimeout(function () { voz.classList.remove("grab"); }, t); t += 250; }
    filas.forEach(function (f, i) { setTimeout(function () { f.classList.add("on"); }, t + i * 520); });
    setTimeout(ciclo, t + filas.length * 520 + 4200);
  }
  if (reducido) { filas.forEach(function (f) { f.classList.add("on"); }); }
  else if (filas.length) { ciclo(); }

  /* ---------- aparición al desplazar ---------- */
  var objetivos = Array.prototype.slice.call(doc.querySelectorAll("[data-rev]"));
  if (reducido || !("IntersectionObserver" in window)) {
    objetivos.forEach(function (el) { el.classList.add("dentro"); });
  } else {
    var obs = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("dentro"); obs.unobserve(e.target); } });
    }, { rootMargin: "0px 0px -10% 0px", threshold: 0.1 });
    objetivos.forEach(function (el) { obs.observe(el); });
    requestAnimationFrame(function () {
      objetivos.forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (r.top < window.innerHeight * 0.92) { el.classList.add("dentro"); obs.unobserve(el); }
      });
    });
  }

  /* ---------- resplandor que sigue al cursor en las celdas ---------- */
  if (fina && !reducido) {
    Array.prototype.forEach.call(doc.querySelectorAll(".cel, .dolor"), function (c) {
      c.addEventListener("pointermove", function (e) {
        var r = c.getBoundingClientRect();
        c.style.setProperty("--mx", (e.clientX - r.left) + "px");
        c.style.setProperty("--my", (e.clientY - r.top) + "px");
      });
    });
  }

  /* ---------- un solo detalle abierto en las preguntas ---------- */
  var ds = Array.prototype.slice.call(doc.querySelectorAll(".faq details"));
  ds.forEach(function (d) {
    d.addEventListener("toggle", function () { if (d.open) ds.forEach(function (o) { if (o !== d) o.open = false; }); });
  });

  alScroll();
})();
