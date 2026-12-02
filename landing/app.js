/* PediPOS · landing: interacciones mínimas y bien comportadas */
(function () {
  "use strict";

  var doc = document;
  var reducido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- cabecera compacta y barra de progreso ---------- */
  var cabecera = doc.getElementById("cabecera");
  var progreso = doc.getElementById("progreso");
  var pendiente = false;

  function alDesplazar() {
    if (pendiente) return;
    pendiente = true;
    requestAnimationFrame(function () {
      pendiente = false;
      var y = window.scrollY || doc.documentElement.scrollTop;
      if (cabecera) cabecera.classList.toggle("compacta", y > 24);
      if (progreso) {
        var alto = doc.documentElement.scrollHeight - window.innerHeight;
        progreso.style.width = (alto > 0 ? Math.min(100, (y / alto) * 100) : 0) + "%";
      }
    });
  }
  window.addEventListener("scroll", alDesplazar, { passive: true });
  window.addEventListener("resize", alDesplazar, { passive: true });
  alDesplazar();

  /* ---------- aparición al desplazar ---------- */
  var objetivos = Array.prototype.slice.call(doc.querySelectorAll("[data-rev]"));

  if (reducido || !("IntersectionObserver" in window)) {
    objetivos.forEach(function (el) { el.classList.add("dentro"); });
    return;
  }

  var observador = new IntersectionObserver(function (entradas) {
    entradas.forEach(function (e) {
      if (!e.isIntersecting) return;
      e.target.classList.add("dentro");
      observador.unobserve(e.target);
    });
  }, { rootMargin: "0px 0px -12% 0px", threshold: 0.12 });

  objetivos.forEach(function (el) { observador.observe(el); });

  /* lo que ya está en pantalla al cargar entra de inmediato */
  requestAnimationFrame(function () {
    objetivos.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.top < window.innerHeight * 0.9) el.classList.add("dentro");
    });
  });
})();
