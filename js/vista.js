/* ProduPOS · Vista inteligente multi pantalla
   Una sola aplicacion, una sola logica y tres experiencias:
     A  panoramico  : PC y tablet horizontal (navegacion lateral + contenido + panel)
     B  dos areas   : tablet vertical con espacio para lista y panel a la vez
     C  una columna : movil vertical
   Los modos son perfiles de presentacion segun el espacio REAL, no categorias de
   dispositivo. Nunca se mira el user-agent. Al cambiar de modo no se reinicia
   nada: solo cambia una clase en <html>, asi no se pierden borradores, filtros,
   seleccion ni la venta en curso. */
(function (global) {
  "use strict";

  var doc = document.documentElement;
  var modo = "", orient = "";
  var oyentes = [];
  var PUNTOS = { A: 1024, B: 700 };   /* referencia inicial; se ajusta probando el contenido */

  /* espacio util en px CSS: respeta zoom, pantalla dividida y barras */
  function medir() {
    var vv = global.visualViewport;
    var w = Math.round((vv && vv.width) || global.innerWidth || doc.clientWidth);
    var h = Math.round((vv && vv.height) || global.innerHeight || doc.clientHeight);
    return { w: w, h: h };
  }

  function clasificar() {
    var m = medir();
    var horizontal = m.w > m.h;
    var o = horizontal ? "h" : "v";
    var r;
    if (m.w >= PUNTOS.A) r = "A";
    /* horizontal estrecho (tablet pequena girada o ventana baja): si cabe la navegacion
       compacta + contenido se queda en A, si no pasa a dos areas */
    else if (horizontal && m.w >= 820) r = "A";
    else if (m.w >= PUNTOS.B && !horizontal) r = "B";
    else if (m.w >= PUNTOS.B && horizontal) r = "B";
    else r = "C";
    return { modo: r, orient: o, w: m.w, h: m.h };
  }

  function aplicar(forzar) {
    var c = clasificar();
    if (!forzar && c.modo === modo && c.orient === orient) return;
    var previo = modo;
    modo = c.modo; orient = c.orient;
    doc.setAttribute("data-modo", modo);
    doc.setAttribute("data-orient", orient);
    doc.style.setProperty("--vp-w", c.w + "px");
    doc.style.setProperty("--vp-h", c.h + "px");
    /* se avisa a quien dependa del modo, sin redibujar la app entera */
    oyentes.forEach(function (fn) { try { fn(modo, previo, c); } catch (e) {} });
    try { global.dispatchEvent(new CustomEvent("pp:modo", { detail: { modo: modo, previo: previo, w: c.w, h: c.h } })); } catch (e) {}
  }

  var t = null;
  function pronto() {
    /* un solo recalculo por cuadro: evita parpadeos al arrastrar el borde de la ventana */
    if (t) return;
    t = global.requestAnimationFrame(function () { t = null; aplicar(false); });
  }

  function iniciar() {
    aplicar(true);
    global.addEventListener("resize", pronto, { passive: true });
    global.addEventListener("orientationchange", function () { setTimeout(pronto, 120); }, { passive: true });
    if (global.visualViewport) global.visualViewport.addEventListener("resize", pronto, { passive: true });
    /* cambio de zoom del navegador */
    try {
      var mq = global.matchMedia("(resolution: 1dppx)");
      if (mq.addEventListener) mq.addEventListener("change", pronto);
    } catch (e) {}
  }

  global.PPVista = {
    modo: function () { return modo; },
    orient: function () { return orient; },
    esA: function () { return modo === "A"; },
    esB: function () { return modo === "B"; },
    esC: function () { return modo === "C"; },
    /* "panorama" = hay navegacion lateral fija (A) */
    panorama: function () { return modo === "A"; },
    /* "dosAreas" = el panel secundario cabe junto al contenido (A o B) */
    dosAreas: function () { return modo === "A" || modo === "B"; },
    alCambiar: function (fn) { oyentes.push(fn); },
    medir: medir,
    reevaluar: function () { aplicar(true); }
  };

  iniciar();
})(window);
