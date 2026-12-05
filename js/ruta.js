/* ProduPOS · Rutas, enlaces profundos y boton atras
   - Cada pantalla tiene su ruta (#/catalogo, #/pedidos...). Se puede abrir directo.
   - El boton atras de Android cierra primero lo temporal (hoja, modal, barra de
     productos) y solo despues vuelve a la pantalla anterior.
   - La app nunca se cierra por un atras accidental en medio de una venta. */
(function (global) {
  "use strict";

  var RUTAS = {
    panel: "venta", clientes: "clientes", proveedores: "suplidores", historial: "pedidos",
    catalogo: "inventario", analitica: "analitica", fiscal: "fiscal", rechazos: "rechazos",
    certificacion: "certificacion", config: "ajustes", soporte: "soporte", avisos: "avisos",
    infraestructura: "infraestructura"
  };
  var INVERSA = {};
  Object.keys(RUTAS).forEach(function (k) { INVERSA[RUTAS[k]] = k; });

  var interno = false;        /* true mientras la app misma mueve el historial */
  var ultimaPantalla = "";
  var capas = [];             /* pila de cosas temporales abiertas (hojas, paneles) */

  function ui() { return global.PPUI || {}; }
  function leer() {
    var h = String(global.location.hash || "").replace(/^#\/?/, "").split("?")[0];
    return INVERSA[h] || "";
  }

  /* ---- pantallas ---- */
  function alIr(tab) {
    if (!tab || tab === ultimaPantalla) return;
    ultimaPantalla = tab;
    var url = "#/" + (RUTAS[tab] || tab);
    if (interno) return;
    try {
      /* una pantalla nueva es una entrada nueva del historial */
      global.history.pushState({ pp: "pantalla", tab: tab }, "", url);
    } catch (e) {}
  }

  /* ---- capas temporales (hojas, modales, barra de productos) ---- */
  function abrirCapa(cerrar, id) {
    if (typeof cerrar !== "function") return;
    capas.push({ cerrar: cerrar, id: id || "" });
    if (reutilizar) { reutilizar = false; return; }   /* reemplazo: la entrada ya existe */
    try { global.history.pushState({ pp: "capa", n: capas.length }, "", global.location.href); } catch (e) {}
  }
  /* la capa se cerro por otro medio (boton X, tocar fuera): se retira sin tocar el historial extra */
  function cerroSola() {
    if (!capas.length) return;
    capas.pop();
    interno = true;
    try { global.history.back(); } catch (e) {}
    setTimeout(function () { interno = false; }, 60);
  }

  /* Se reemplaza una hoja por otra: la entrada de historial de la capa vieja se REUTILIZA.
     Asi hay siempre una sola entrada por "nivel temporal" abierto, no una por hoja. */
  var reutilizar = false;
  function retirar() {
    if (!capas.length) return;
    capas.pop();
    reutilizar = true;      /* la proxima capa no empuja otra entrada */
  }

  function atras(ev) {
    var st = ev && ev.state;
    /* hay algo temporal abierto: se cierra eso primero */
    if (capas.length) {
      var c = capas.pop();
      interno = true;
      try { c.cerrar(); } catch (e) {}
      setTimeout(function () { interno = false; }, 60);
      return;
    }
    var tab = (st && st.tab) || leer();
    if (tab && ui().go) {
      interno = true;
      ultimaPantalla = tab;
      try { ui().go(tab); } catch (e) {}
      /* la direccion vuelve a apuntar a la pantalla en la que quedamos: recargar
         o compartir el enlace abre exactamente esta, no el panel */
      try { global.history.replaceState({ pp: "pantalla", tab: tab }, "", "#/" + (RUTAS[tab] || tab)); } catch (e) {}
      /* ninguna subpantalla de ajustes puede dejar el encabezado oculto */
      try { global.document.body.classList.remove("config-sub"); } catch (e) {}
      setTimeout(function () { interno = false; }, 60);
    }
  }

  /* ---- arranque: abrir directo en la pantalla del enlace ---- */
  function arrancar() {
    var inicial = leer();
    try {
      global.history.replaceState({ pp: "pantalla", tab: inicial || "panel" }, "", "#/" + (RUTAS[inicial || "panel"] || "venta"));
    } catch (e) {}
    ultimaPantalla = inicial || "panel";
    global.addEventListener("popstate", atras);
    if (inicial && ui().go && inicial !== "panel") {
      setTimeout(function () { interno = true; try { ui().go(inicial); } catch (e) {} setTimeout(function () { interno = false; }, 60); }, 60);
    }
  }

  global.PPRuta = { alIr: alIr, abrirCapa: abrirCapa, cerroSola: cerroSola, retirar: retirar, leer: leer, arrancar: arrancar, RUTAS: RUTAS };
})(window);
