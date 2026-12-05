/* ProduPOS · Identidad, propietarios y cajeros (cliente)
 *
 * Regla de oro: la nube COMPLEMENTA. Si no hay internet o el servicio no
 * responde, el comerciante sigue vendiendo. El permiso local firmado, con su
 * fecha de vencimiento, es lo que autoriza a vender sin conexion.
 *
 * Guarda: token de sesion, permiso firmado, dispositivo y cola de operaciones.
 * La cola es idempotente: cada operacion lleva un id unico y el servicio
 * descarta las repetidas (ON CONFLICT negocio_id + op_id).
 */
(function (global) {
  "use strict";

  var BASE = "https://produpos-identidad.domingoguerra688.workers.dev";
  var K = {
    sesion: "pp:id:sesion:v1",
    permiso: "pp:id:permiso:v1",
    dispositivo: "pp:id:dispositivo:v1",
    cola: "pp:id:cola:v1",
    perfil: "pp:id:perfil:v1"
  };

  function UI() { return global.PPUI || {}; }
  function leer(k, def) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? def : v; } catch (e) { return def; } }
  function guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function borrar(k) { try { localStorage.removeItem(k); } catch (e) {} }

  function sesion() { return leer(K.sesion, null); }
  function permiso() { return leer(K.permiso, null); }
  function perfil() { return leer(K.perfil, null); }
  function dispositivo() { return leer(K.dispositivo, null); }

  function vigente() {
    var p = permiso();
    if (!p || !p.expira) return false;
    return Date.now() < Number(p.expira);
  }

  /* ---------- red ---------- */

  async function pedir(ruta, opciones) {
    opciones = opciones || {};
    var s = sesion();
    var cab = { "content-type": "application/json" };
    if (s && s.token) cab.authorization = "Bearer " + s.token;
    var r;
    try {
      r = await fetch(BASE + ruta, {
        method: opciones.metodo || "GET",
        headers: cab,
        body: opciones.cuerpo ? JSON.stringify(opciones.cuerpo) : undefined,
        cache: "no-store"
      });
    } catch (e) {
      return { ok: false, red: false, error: "Sin conexión con el servicio" };
    }
    var d = {};
    try { d = await r.json(); } catch (e) { d = {}; }
    if (r.status === 401 && s) { /* sesion muerta: se limpia para no fingir acceso */
      borrar(K.sesion);
    }
    d.ok = r.ok && d.ok !== false;
    d.status = r.status;
    return d;
  }

  /* ---------- sesion ---------- */

  function guardarSesion(d) {
    if (d.token) guardar(K.sesion, { token: d.token, expira: d.expira, negocio_id: d.negocio_id || null });
    if (d.cuenta) guardar(K.perfil, d.cuenta);
  }

  async function registrar(nombre, email, clave, invitacion, telefono) {
    var d = await pedir("/auth/registro", { metodo: "POST", cuerpo: { nombre: nombre, email: email, clave: clave, invitacion: invitacion || "", telefono: telefono || "" } });
    if (d.ok) { guardarSesion(d); await refrescarPerfil(); await vincularEste(); }
    return d;
  }

  async function entrar(email, clave) {
    var d = await pedir("/auth/login", { metodo: "POST", cuerpo: { email: email, clave: clave } });
    if (d.ok) { guardarSesion(d); await refrescarPerfil(); await vincularEste(); }
    return d;
  }

  async function salir() {
    borrar(K.sesion); borrar(K.permiso); borrar(K.perfil);
    /* el dispositivo se conserva para no duplicarlo al volver a entrar */
  }

  /* ---------- negocio ---------- */

  async function guardarNegocio(datos) {
    var d = await pedir("/negocio", { metodo: "POST", cuerpo: datos });
    if (d.ok && d.token) guardarSesion({ token: d.token, expira: d.expira, negocio_id: d.negocio_id });
    return d;
  }

  async function miEstado() { return await pedir("/yo"); }

  /* refresca el perfil local con lo que dice el servicio (negocio, rol, permisos) */
  async function refrescarPerfil() {
    var d = await miEstado();
    if (!d.ok) return d;
    var p = perfil() || {};
    p.cuenta = d.cuenta;
    p.negocio = d.negocio || null;
    p.rol = d.rol;
    guardar(K.perfil, p);
    return d;
  }

  /* ---------- invitaciones y cajeros ---------- */

  async function invitar(horas, permisos) {
    return await pedir("/invitaciones", { metodo: "POST", cuerpo: { horas: horas || 48, permisos: permisos || null } });
  }
  async function invitaciones() { return await pedir("/invitaciones"); }
  async function cancelarInvitacion(id) { return await pedir("/invitaciones/" + id, { metodo: "DELETE" }); }
  async function cajeros() { return await pedir("/cajeros"); }
  async function cambiarCajero(cuentaId, accion) { return await pedir("/cajeros/" + cuentaId + "/" + accion, { metodo: "POST", cuerpo: {} }); }
  async function permisosCajero(cuentaId, permisos) { return await pedir("/cajeros/" + cuentaId + "/permisos", { metodo: "POST", cuerpo: permisos }); }

  /* ---------- dispositivo y autorizacion local ---------- */

  function nombreDispositivo() {
    var ua = navigator.userAgent || "";
    if (/Android/i.test(ua)) return "Android";
    if (/iPhone|iPad/i.test(ua)) return "iPhone";
    if (/Windows/i.test(ua)) return "PC Windows";
    if (/Mac/i.test(ua)) return "Mac";
    return "Este dispositivo";
  }

  async function vincularEste() {
    var d = await pedir("/dispositivos/vincular", {
      metodo: "POST",
      cuerpo: { nombre: (dispositivo() && dispositivo().nombre) || nombreDispositivo(), plataforma: navigator.platform || "" }
    });
    if (d.ok && d.permiso) {
      guardar(K.dispositivo, { id: d.dispositivo.id, nombre: d.dispositivo.nombre });
      guardar(K.permiso, { firma: d.permiso, expira: d.expira, permisos: d.permisos || {} });
      if (global.PPUI && global.PPUI.render) global.PPUI.render();
    }
    return d;
  }

  async function renovarPermiso() {
    var d = await pedir("/autorizacion");
    /* conectado y sin autorizacion valida = revocado: se corta al instante.
       La ventana offline solo aplica al dispositivo que NO puede consultar. */
    if (!d.ok && (d.status === 401 || d.status === 403)) {
      guardar(K.permiso, { firma: "", expira: 0, permisos: {} });
      return { ok: false, revocado: true, error: d.error || "Acceso revocado" };
    }
    if (!d.ok) return d;
    if (d.revocado) {
      guardar(K.permiso, { firma: "", expira: 0, permisos: {} });
      return d;
    }
    guardar(K.permiso, { firma: d.permiso, expira: d.expira, permisos: d.permisos || {} });
    return d;
  }

  /* Se llama al arrancar y al volver la red: renueva o aplica la revocacion */
  async function revisar() {
    if (!sesion()) return { ok: false, sin_sesion: true };
    var d = await renovarPermiso();
    if (d.revocado) {
      if (UI().toast) UI().toast("Tu acceso a este negocio fue revocado");
      return d;
    }
    if (d.ok) await sincronizar();
    return d;
  }

  function puede(accion) {
    var p = permiso();
    if (!p || !vigente()) return false;
    /* con conexion manda el servidor: si la sesion ya no vale, no se permite nada */
    if (global.navigator && global.navigator.onLine === false) return !!(p.permisos && p.permisos[accion]);
    return !!(p.permisos && p.permisos[accion]);
  }

  /* ---------- cola de operaciones (idempotente) ---------- */

  function cola() { return leer(K.cola, []); }
  function guardarCola(c) { guardar(K.cola, c.slice(-500)); }

  function encolar(op) {
    var c = cola();
    if (c.some(function (x) { return x.id === op.id; })) return false;
    c.push(op);
    guardarCola(c);
    return true;
  }

  /* Registro de una venta con negocio, usuario, cajero y dispositivo */
  function registrarVenta(venta) {
    if (!venta) return;
    var s = sesion(), pf = perfil(), dis = dispositivo();
    var op = {
      id: String(venta.vid || venta.id || ("V-" + Date.now().toString(36))),   /* id unico de la operacion */
      tipo: "venta",
      total: Number(venta.total) || 0,
      creado: new Date(venta.fecha || Date.now()).getTime(),
      negocio_id: (s && s.negocio_id) || null,
      cuenta_id: (pf && pf.id) || null,
      cajero: (pf && pf.nombre) || venta.cajero || "",
      dispositivo_id: (dis && dis.id) || null,
      venta: {
        vid: venta.vid, total: venta.total, itbis: venta.itbis, metodo: venta.metodo,
        fecha: venta.fecha, cliente: venta.cliente || "", lineas: (venta.lineas || []).length
      }
    };
    encolar(op);
    if (navigator.onLine) sincronizar();
    return op;
  }

  var sincronizando = false;
  async function sincronizar() {
    if (sincronizando || !sesion() || !navigator.onLine) return { ok: false };
    var pendientes = cola();
    if (!pendientes.length) return { ok: true, guardadas: 0 };
    sincronizando = true;
    try {
      var d = await pedir("/sync", { metodo: "POST", cuerpo: { operaciones: pendientes } });
      if (d.ok) {
        var ids = {};
        pendientes.forEach(function (x) { ids[x.id] = 1; });
        guardarCola(cola().filter(function (x) { return !ids[x.id]; }));
      }
      return d;
    } finally {
      sincronizando = false;
      if (UI().render) UI().render();
    }
  }

  /* ---------- interfaz ---------- */

  function esc(t) { var f = UI().esc; return f ? f(t) : String(t == null ? "" : t); }
  function money(n) { var f = UI().money; return f ? f(n) : "$" + n; }

  function estadoPill() {
    var p = permiso(), s = sesion();
    if (!s) return '<span class="id-pill off">Sin cuenta</span>';
    if (!p || !vigente()) return '<span class="id-pill mal">Autorización vencida</span>';
    var dias = Math.max(0, Math.ceil((Number(p.expira) - Date.now()) / 86400000));
    var clase = dias <= 2 ? "avi" : "ok";
    return '<span class="id-pill ' + clase + '">' + dias + " día" + (dias === 1 ? "" : "s") + " de permiso</span>";
  }

  function bloqueSinSesion(view) {
    view.innerHTML =
      '<section class="id-hero">' +
        '<div class="id-hero-t"><span class="id-pill off">Cuenta</span></div>' +
        "<h2>Tu cuenta en ProduPOS</h2>" +
        "<p>Crea la cuenta del negocio o entra con la tuya. Los cajeros entran con una invitación del propietario.</p>" +
      "</section>" +
      '<section class="id-card">' +
        '<div class="id-tabs" role="tablist">' +
          '<button class="id-tab on" data-modo="entrar">Entrar</button>' +
          '<button class="id-tab" data-modo="crear">Crear cuenta</button>' +
        "</div>" +
        '<div id="idForm"></div>' +
      "</section>";

    var pintar = function (modo) {
      var f = view.querySelector("#idForm");
      f.innerHTML =
        '<label class="id-f"><span>Correo</span><input id="idEmail" type="email" inputmode="email" autocomplete="username" placeholder="tucorreo@ejemplo.com"></label>' +
        '<label class="id-f"><span>Clave</span><input id="idClave" type="password" autocomplete="current-password" placeholder="Mínimo 8 caracteres"></label>' +
        (modo === "crear"
          ? '<label class="id-f"><span>Tu nombre</span><input id="idNombre" placeholder="Nombre y apellido"></label>' +
            '<label class="id-f"><span>WhatsApp (opcional)</span><input id="idTel" inputmode="tel" placeholder="809-000-0000"></label>' +
            '<label class="id-f"><span>Invitación (solo cajeros)</span><input id="idInv" placeholder="Código de 10 caracteres" style="text-transform:uppercase"></label>'
          : "") +
        '<button class="id-btn" id="idGo">' + (modo === "crear" ? "Crear mi cuenta" : "Entrar") + "</button>" +
        '<button class="id-link" id="idOlvido">Olvidé mi clave</button>' +
        '<p class="id-note" id="idMsg"></p>';

      f.querySelector("#idGo").onclick = async function () {
        var b = this; b.disabled = true; b.textContent = "Un momento…";
        var email = f.querySelector("#idEmail").value.trim();
        var clave = f.querySelector("#idClave").value;
        var d = modo === "crear"
          ? await registrar(f.querySelector("#idNombre").value.trim(), email, clave, (f.querySelector("#idInv").value || "").trim().toUpperCase(), f.querySelector("#idTel").value.trim())
          : await entrar(email, clave);
        b.disabled = false; b.textContent = modo === "crear" ? "Crear mi cuenta" : "Entrar";
        if (!d.ok) {
          f.querySelector("#idMsg").textContent = d.error || "No se pudo completar";
          f.querySelector("#idMsg").className = "id-note mal";
          return;
        }
        if (UI().toast) UI().toast(modo === "crear" ? "Cuenta creada" : "Bienvenido de nuevo");
        render(view);
      };

      f.querySelector("#idOlvido").onclick = async function () {
        var email = f.querySelector("#idEmail").value.trim();
        if (!email) { f.querySelector("#idMsg").textContent = "Escribe tu correo primero"; return; }
        var d = await pedir("/auth/recuperar", { metodo: "POST", cuerpo: { email: email } });
        f.querySelector("#idMsg").className = "id-note";
        f.querySelector("#idMsg").textContent = d.ok ? "Si el correo existe, enviamos un código de recuperación." : (d.error || "No se pudo enviar");
      };
    };

    view.querySelectorAll(".id-tab").forEach(function (t) {
      t.onclick = function () {
        view.querySelectorAll(".id-tab").forEach(function (x) { x.classList.remove("on"); });
        t.classList.add("on");
        pintar(t.dataset.modo);
      };
    });
    pintar("entrar");
  }

  function bloqueNegocio(view, p) {
    view.innerHTML =
      '<section class="id-hero ' + (p.negocio ? "bien" : "avi") + '">' +
        '<div class="id-hero-t">' + estadoPill() + "</div>" +
        "<h2>" + esc(p.negocio ? p.negocio.nombre : "Configura tu negocio") + "</h2>" +
        "<p>" + (p.negocio ? "Estás como " + esc(p.cuenta.nombre) + " · propietario." : "Registra el negocio una sola vez. Después invitas a tus cajeros.") + "</p>" +
      "</section>" +
      '<section class="id-card">' +
        "<h3>" + (p.negocio ? "Datos del negocio" : "Registrar negocio") + "</h3>" +
        '<label class="id-f"><span>Nombre del negocio</span><input id="idNeg" placeholder="Colmado La Esquina" value="' + esc(p.negocio ? p.negocio.nombre : "") + '"></label>' +
        '<label class="id-f"><span>RNC (opcional)</span><input id="idRnc" inputmode="numeric" placeholder="131234567" value="' + esc(p.negocio ? p.negocio.rnc : "") + '"></label>' +
        '<label class="id-f"><span>Dirección</span><input id="idDir" placeholder="Calle, sector" value="' + esc(p.negocio ? p.negocio.direccion : "") + '"></label>' +
        '<label class="id-f"><span>Teléfono</span><input id="idTel2" inputmode="tel" placeholder="809-000-0000" value="' + esc(p.negocio ? p.negocio.telefono : "") + '"></label>' +
        '<label class="id-f"><span>Días que un cajero puede vender sin conexión</span><input id="idHoras" inputmode="numeric" placeholder="3" value="' + (p.negocio ? Math.round((p.negocio.horas_autorizacion || 72) / 24) : 3) + '"></label>' +
        '<button class="id-btn" id="idSave">Guardar negocio</button>' +
      "</section>";

    view.querySelector("#idSave").onclick = async function () {
      var b = this; b.disabled = true; b.textContent = "Guardando…";
      var dias = Math.max(1, Math.min(30, parseInt(view.querySelector("#idHoras").value, 10) || 3));
      var d = await guardarNegocio({
        nombre: view.querySelector("#idNeg").value.trim(),
        rnc: view.querySelector("#idRnc").value.trim(),
        direccion: view.querySelector("#idDir").value.trim(),
        telefono: view.querySelector("#idTel2").value.trim(),
        horas_autorizacion: dias * 24
      });
      b.disabled = false; b.textContent = "Guardar negocio";
      if (!d.ok) return UI().toast && UI().toast(d.error || "No se pudo guardar");
      UI().toast && UI().toast("Negocio guardado");
      await renovarPermiso();
      await refrescarPerfil();
      render(view);
    };
  }

  function bloqueCajero(view, p) {
    var perms = (permiso() && permiso().permisos) || {};
    var activas = Object.keys(perms).filter(function (k) { return perms[k]; });
    view.innerHTML =
      '<section class="id-hero bien">' +
        '<div class="id-hero-t">' + estadoPill() + "</div>" +
        "<h2>" + esc(p.cuenta.nombre) + "</h2>" +
        "<p>Cajero en " + esc(p.negocio ? p.negocio.nombre : "el negocio") + ". Puedes vender aunque el propietario esté desconectado.</p>" +
      "</section>" +
      '<section class="id-card">' +
        "<h3>Lo que puedes hacer</h3>" +
        '<div class="id-chips">' + activas.map(function (k) { return '<span class="id-chip">' + esc(k) + "</span>"; }).join("") + "</div>" +
        '<p class="id-note">' + (vigente() ? "Autorización vigente hasta el " + new Date(permiso().expira).toLocaleDateString("es-DO") + ". Si vence, conéctate para renovarla." : "Tu autorización venció. Conéctate a internet para renovarla; mientras tanto no se permiten ventas nuevas.") + "</p>" +
        '<button class="id-btn sec" id="idRenovar">Revisar autorización</button>' +
      "</section>" +
      '<section class="id-card">' +
        "<h3>Este dispositivo</h3>" +
        '<p class="id-note">' + esc((dispositivo() && dispositivo().nombre) || nombreDispositivo()) + " · " + esc(cola().length) + " operación(es) por sincronizar.</p>" +
        '<button class="id-btn sec" id="idSync">Sincronizar ahora</button>' +
      "</section>";

    view.querySelector("#idRenovar").onclick = async function () {
      var d = await revisar();
      UI().toast && UI().toast(d.revocado ? "Acceso revocado" : d.ok ? "Autorización al día" : "Sin conexión: sigues operando con tu permiso local");
      render(view);
    };
    view.querySelector("#idSync").onclick = async function () {
      var d = await sincronizar();
      UI().toast && UI().toast(d.ok ? "Sincronizado" : "Sin conexión: quedó en cola");
      render(view);
    };
  }

  function bloqueDueno(view, p) {
    view.innerHTML =
      '<section class="id-hero ' + (vigente() ? "bien" : "avi") + '">' +
        '<div class="id-hero-t">' + estadoPill() + "</div>" +
        "<h2>" + esc(p.negocio ? p.negocio.nombre : "Tu negocio") + "</h2>" +
        "<p>" + esc(p.cuenta.nombre) + " · propietario</p>" +
      "</section>" +
      '<section class="id-card">' +
        '<div class="id-row"><h3>Cajeros</h3><button class="id-mini" id="idInv">Invitar cajero</button></div>' +
        '<div id="idCajeros" class="id-lista"><p class="id-note">Cargando…</p></div>' +
      "</section>" +
      '<section class="id-card">' +
        "<h3>Invitaciones pendientes</h3>" +
        '<div id="idInvs" class="id-lista"><p class="id-note">Cargando…</p></div>' +
      "</section>" +
      '<section class="id-card">' +
        "<h3>Dispositivos autorizados</h3>" +
        '<div id="idDisp" class="id-lista"><p class="id-note">Cargando…</p></div>' +
      "</section>";

    var cargar = async function () {
      var c = await cajeros();
      var cont = view.querySelector("#idCajeros");
      if (!c.ok) { cont.innerHTML = '<p class="id-note mal">' + esc(c.error || "No se pudo cargar") + "</p>"; }
      else if (!c.cajeros.length) { cont.innerHTML = '<p class="id-note">Todavía no tienes cajeros. Genera una invitación y compártela.</p>'; }
      else {
        cont.innerHTML = c.cajeros.map(function (x) {
          return '<div class="id-item"><div class="id-item-t"><b>' + esc(x.nombre) + '</b><span class="id-pill ' + (x.estado === "activo" ? "ok" : "mal") + '">' + esc(x.estado) + "</span></div>" +
            '<small>' + esc(x.email) + " · " + (x.dispositivos || []).length + " dispositivo(s)</small>" +
            '<div class="id-acc">' +
              (x.estado === "activo"
                ? '<button class="id-mini" data-susp="' + esc(x.cuenta_id) + '">Suspender</button>'
                : '<button class="id-mini" data-act="' + esc(x.cuenta_id) + '">Activar</button>') +
              '<button class="id-mini mal" data-rev="' + esc(x.cuenta_id) + '">Revocar</button>' +
            "</div></div>";
        }).join("");
        cont.querySelectorAll("[data-susp]").forEach(function (b) { b.onclick = function () { accion(b.dataset.susp, "suspender"); }; });
        cont.querySelectorAll("[data-act]").forEach(function (b) { b.onclick = function () { accion(b.dataset.act, "activar"); }; });
        cont.querySelectorAll("[data-rev]").forEach(function (b) { b.onclick = function () { accion(b.dataset.rev, "revocar"); }; });
      }

      var inv = await invitaciones();
      var ci = view.querySelector("#idInvs");
      var pend = (inv.invitaciones || []).filter(function (x) { return !x.usada && x.expira > Date.now(); });
      ci.innerHTML = pend.length
        ? pend.map(function (x) {
            return '<div class="id-item"><div class="id-item-t"><b class="id-cod">' + esc(x.codigo) + "</b>" +
              '<button class="id-mini" data-cop="' + esc(x.codigo) + '">Copiar</button></div>' +
              "<small>Vence " + new Date(x.expira).toLocaleDateString("es-DO") + "</small>" +
              '<div class="id-acc"><button class="id-mini mal" data-cancel="' + esc(x.id) + '">Cancelar</button></div></div>';
          }).join("")
        : '<p class="id-note">Sin invitaciones activas.</p>';
      ci.querySelectorAll("[data-cop]").forEach(function (b) {
        b.onclick = function () { navigator.clipboard && navigator.clipboard.writeText(b.dataset.cop); UI().toast && UI().toast("Código copiado"); };
      });
      ci.querySelectorAll("[data-cancel]").forEach(function (b) {
        b.onclick = async function () { await cancelarInvitacion(b.dataset.cancel); cargar(); };
      });

      var d = await pedir("/dispositivos");
      var cd = view.querySelector("#idDisp");
      cd.innerHTML = (d.dispositivos || []).length
        ? d.dispositivos.map(function (x) {
            return '<div class="id-item"><div class="id-item-t"><b>' + esc(x.nombre || "Dispositivo") + '</b><span class="id-pill ' + (x.revocado ? "mal" : "ok") + '">' + (x.revocado ? "revocado" : "activo") + "</span></div>" +
              "<small>" + esc(x.cuenta_nombre || "") + " · visto " + new Date(x.ultimo_uso || x.creado).toLocaleDateString("es-DO") + "</small>" +
              (x.revocado ? "" : '<div class="id-acc"><button class="id-mini mal" data-drev="' + esc(x.id) + '">Revocar</button></div>') + "</div>";
          }).join("")
        : '<p class="id-note">Sin dispositivos registrados.</p>';
      cd.querySelectorAll("[data-drev]").forEach(function (b) {
        b.onclick = async function () { await pedir("/dispositivos/" + b.dataset.drev, { metodo: "DELETE" }); cargar(); };
      });
    };

    var accion = async function (id, a) {
      var d = await cambiarCajero(id, a);
      UI().toast && UI().toast(d.ok ? "Listo" : d.error || "No se pudo");
      cargar();
    };

    view.querySelector("#idInv").onclick = async function () {
      var d = await invitar(48);
      if (d.ok) {
        UI().toast && UI().toast("Invitación creada");
        if (navigator.share) { try { await navigator.share({ title: "Invitación a ProduPOS", text: "Únete como cajero con este código: " + d.invitacion.codigo }); } catch (e) {} }
        cargar();
      } else UI().toast && UI().toast(d.error || "No se pudo invitar");
    };

    cargar();
  }

  function render(view) {
    var s = sesion();
    if (!s) return bloqueSinSesion(view);
    var p = perfil() || { cuenta: { nombre: "Cuenta" }, negocio: null };
    var rol = (permiso() && permiso().permisos && permiso().permisos.cajeros) ? "dueno" : "cajero";
    if (!p.negocio) return bloqueNegocio(view, p);
    if (rol === "dueno") return bloqueDueno(view, p);
    return bloqueCajero(view, p);
  }

  /* ---------- arranque ---------- */

  async function arrancar() {
    if (!sesion()) return;
    try {
      var d = await refrescarPerfil();
      if (d.ok) {
        /* refrescarPerfil ya dejo cuenta, negocio y rol en el perfil local */
        if (!dispositivo()) await vincularEste();
        else await revisar();
      }
    } catch (e) {}
  }

  global.PPIdentidad = {
    BASE: BASE,
    render: render,
    arrancar: arrancar,
    sesion: sesion,
    perfil: perfil,
    permiso: permiso,
    dispositivo: dispositivo,
    vigente: vigente,
    puede: puede,
    entrar: entrar,
    registrar: registrar,
    salir: salir,
    revisar: revisar,
    sincronizar: sincronizar,
    registrarVenta: registrarVenta,
    refrescarPerfil: refrescarPerfil,
    cola: cola,
    estadoPill: estadoPill
  };

  /* al volver la red se renueva permiso y se sincroniza la cola */
  global.addEventListener("online", function () { revisar(); });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") revisar();
  });
})(window);
