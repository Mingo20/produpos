/* PediPOS · landing: aparicion progresiva, cabecera pegada y paralaje suave. */
(function () {
  "use strict";

  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* aparicion al entrar en pantalla */
  var piezas = document.querySelectorAll(".entrada");
  if (!("IntersectionObserver" in window) || reduce) {
    piezas.forEach(function (el) { el.classList.add("visible"); });
  } else {
    var observador = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (e) {
        if (!e.isIntersecting) return;
        var el = e.target;
        var i = Array.prototype.indexOf.call(el.parentNode.children, el);
        el.style.transitionDelay = Math.min(i, 4) * 70 + "ms";
        el.classList.add("visible");
        observador.unobserve(el);
      });
    }, { rootMargin: "0px 0px -12% 0px", threshold: 0.12 });
    piezas.forEach(function (el) { observador.observe(el); });
  }

  /* cabecera con borde al desplazar */
  var cab = document.getElementById("cabecera");
  var pegado = false;
  function alDesplazar() {
    var y = window.scrollY || document.documentElement.scrollTop;
    var nuevo = y > 12;
    if (nuevo !== pegado) { pegado = nuevo; cab.classList.toggle("pegada", nuevo); }
  }
  window.addEventListener("scroll", alDesplazar, { passive: true });
  alDesplazar();

  /* paralaje muy leve del telefono, solo en pantallas grandes */
  var tel = document.querySelector(".telefono");
  if (tel && !reduce && window.matchMedia("(min-width: 1024px)").matches) {
    var ticking = false;
    window.addEventListener("scroll", function () {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(function () {
        var y = window.scrollY || 0;
        if (y < 900) tel.style.setProperty("--desfase", (y * -0.04).toFixed(1) + "px");
        ticking = false;
      });
    }, { passive: true });
  }

  /* cualquier enlace interno roto se detecta en desarrollo, no en produccion */
  document.querySelectorAll('a[href^="#"]').forEach(function (a) {
    a.addEventListener("click", function (ev) {
      var id = a.getAttribute("href").slice(1);
      if (!id) return;
      if (!document.getElementById(id)) { ev.preventDefault(); }
    });
  });
})();
