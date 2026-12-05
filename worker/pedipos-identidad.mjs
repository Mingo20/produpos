/**
 * ProduPOS · Servicio de identidad, negocios, cajeros y autorizaciones.
 *
 * Principio: esta infraestructura COMPLEMENTA a ProduPOS. Nunca es requisito para
 * vender. Cada dispositivo autorizado guarda su permiso local con fecha de
 * expiracion y sigue operando sin conexion mientras ese permiso siga vigente.
 *
 * Aislamiento: toda consulta se filtra por negocio_id del token. Un cajero solo
 * ve el negocio al que fue invitado. El propietario es el unico que administra.
 */

const TIPOS = {
  dueno: "dueno",
  cajero: "cajero"
};

/* ---------- utilidades ---------- */

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
      ...extra
    }
  });

const err = (mensaje, status = 400, codigo = "error") =>
  json({ ok: false, error: mensaje, codigo }, status);

const ahora = () => Date.now();
const iso = (ms) => new Date(ms).toISOString();

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function azar(n = 32) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b64(b).replace(/[+/=]/g, "").slice(0, n);
}

async function sha256(texto) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return b64(h);
}

/* PBKDF2 con sal por cuenta: nunca se guarda la clave en claro */
async function claveHash(clave, sal, pepper) {
  /* Cloudflare limita PBKDF2 a 100.000 iteraciones: se compensa con un secreto del servidor */
  const material = String(clave) + "|" + String(pepper || "");
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(material), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: unb64(sal), iterations: 100000, hash: "SHA-256" }, base, 256);
  return b64(bits);
}

const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || "").trim().toLowerCase());
const claveOk = (c) => typeof c === "string" && c.length >= 8;

async function leerJSON(req) {
  try { return await req.json(); } catch (e) { return {}; }
}

/* ---------- sesiones ---------- */

async function crearSesion(env, cuentaId, negocioId, dispositivoId, rol) {
  const token = "pk_" + azar(40);
  const hash = await sha256(token);
  const expira = ahora() + 1000 * 60 * 60 * 24 * 30;
  await env.DB.prepare(
    `INSERT INTO sesiones (token_hash, cuenta_id, negocio_id, dispositivo_id, rol, creada, expira)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(hash, cuentaId, negocioId || null, dispositivoId || null, rol, ahora(), expira).run();
  return { token, expira };
}

async function sesionDe(req, env) {
  const cab = req.headers.get("authorization") || "";
  const m = cab.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const hash = await sha256(m[1].trim());
  const s = await env.DB.prepare(
    `SELECT s.*, c.nombre AS cuenta_nombre, c.email AS cuenta_email, c.estado AS cuenta_estado
     FROM sesiones s JOIN cuentas c ON c.id = s.cuenta_id
     WHERE s.token_hash = ? AND s.expira > ?`
  ).bind(hash, ahora()).first();
  if (!s) return null;
  if (s.cuenta_estado && s.cuenta_estado !== "activa") return null;
  return s;
}

/* ---------- autorizacion local ---------- */

/* El permiso local es un sobre firmado con HMAC: el dispositivo lo guarda y puede
   comprobar que no fue alterado, incluso sin conexion. */
async function firmarPermiso(env, datos) {
  const payload = b64(new TextEncoder().encode(JSON.stringify(datos)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.PERMISO_SECRETO || "produpos-local"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return payload + "." + b64(firma);
}

async function permisoDe(env, cuenta, negocio, dispositivo, rol, permisos) {
  const horas = Number(negocio ? negocio.horas_autorizacion : 72) || 72;
  const expira = ahora() + horas * 3600 * 1000;
  const cuerpo = {
    v: 1,
    negocio_id: negocio ? negocio.id : null,
    negocio_nombre: negocio ? negocio.nombre : "",
    cuenta_id: cuenta.id,
    cuenta_nombre: cuenta.nombre,
    rol,
    dispositivo_id: dispositivo ? dispositivo.id : null,
    permisos: permisos || {},
    emitido: ahora(),
    expira
  };
  return { permiso: await firmarPermiso(env, cuerpo), cuerpo };
}

const PERMISOS_BASE = {
  dueno: { vender: true, inventario: true, clientes: true, pedidos: true, fiscal: true, cajeros: true, ajustes: true, analitica: true, suplidores: true },
  cajero: { vender: true, inventario: false, clientes: true, pedidos: true, fiscal: false, cajeros: false, ajustes: false, analitica: false, suplidores: false }
};

/* ---------- rutas ---------- */

async function registro(req, env) {
  const b = await leerJSON(req);
  const email = String(b.email || "").trim().toLowerCase();
  const clave = String(b.clave || "");
  const nombre = String(b.nombre || "").trim();
  const invitacion = String(b.invitacion || "").trim();

  if (!nombre) return err("Falta tu nombre");
  if (!emailOk(email)) return err("El correo no es válido");
  if (!claveOk(clave)) return err("La clave debe tener al menos 8 caracteres");

  const existe = await env.DB.prepare("SELECT id FROM cuentas WHERE email = ?").bind(email).first();
  if (existe) return err("Ya existe una cuenta con ese correo", 409, "correo_en_uso");

  /* registro con invitacion: se valida antes de crear nada */
  let inv = null;
  if (invitacion) {
    inv = await env.DB.prepare(
      "SELECT * FROM invitaciones WHERE codigo = ? AND usada = 0 AND expira > ?"
    ).bind(invitacion.toUpperCase(), ahora()).first();
    if (!inv) return err("La invitación no es válida o ya venció", 410, "invitacion_invalida");
  }

  const id = "cta_" + azar(16);
  const sal = azar(24);
  const hash = await claveHash(clave, sal, env.CLAVE_PEPPER);
  await env.DB.prepare(
    `INSERT INTO cuentas (id, nombre, email, clave_hash, sal, rol, creada, estado, telefono)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'activa', ?)`
  ).bind(id, nombre, email, hash, sal, inv ? TIPOS.cajero : TIPOS.dueno, ahora(), String(b.telefono || "")).run();

  let negocioId = null;
  if (inv) {
    /* un solo uso: se marca en la misma transaccion logica que la vinculacion */
    const uso = await env.DB.prepare("UPDATE invitaciones SET usada = 1, usada_por = ?, usada_en = ? WHERE id = ? AND usada = 0")
      .bind(id, ahora(), inv.id).run();
    if (!uso.meta || uso.meta.changes !== 1) return err("La invitación ya fue usada", 409, "invitacion_usada");
    negocioId = inv.negocio_id;
    await env.DB.prepare(
      "INSERT INTO miembros (id, negocio_id, cuenta_id, rol, estado, permisos, creado) VALUES (?, ?, ?, 'cajero', 'activo', ?, ?)"
    ).bind("mem_" + azar(12), negocioId, id, JSON.stringify(inv.permisos ? JSON.parse(inv.permisos) : PERMISOS_BASE.cajero), ahora()).run();
  }

  const ses = await crearSesion(env, id, negocioId, null, inv ? TIPOS.cajero : TIPOS.dueno);
  const cuenta = { id, nombre, email, rol: inv ? TIPOS.cajero : TIPOS.dueno };
  return json({ ok: true, cuenta, negocio_id: negocioId, ...ses });
}

async function login(req, env) {
  const b = await leerJSON(req);
  const email = String(b.email || "").trim().toLowerCase();
  const clave = String(b.clave || "");
  const c = await env.DB.prepare("SELECT * FROM cuentas WHERE email = ?").bind(email).first();
  if (!c) return err("Correo o clave incorrectos", 401, "credenciales");
  if (c.estado !== "activa") return err("La cuenta está suspendida", 403, "suspendida");
  const hash = await claveHash(clave, c.sal, env.CLAVE_PEPPER);
  if (hash !== c.clave_hash) return err("Correo o clave incorrectos", 401, "credenciales");

  const miembro = await env.DB.prepare(
    "SELECT * FROM miembros WHERE cuenta_id = ? AND estado = 'activo' ORDER BY creado ASC"
  ).bind(c.id).first();

  const ses = await crearSesion(env, c.id, miembro ? miembro.negocio_id : null, null, miembro ? miembro.rol : c.rol);
  return json({
    ok: true,
    cuenta: { id: c.id, nombre: c.nombre, email: c.email, rol: miembro ? miembro.rol : c.rol },
    negocio_id: miembro ? miembro.negocio_id : null,
    ...ses
  });
}

async function yo(req, env, s) {
  const c = await env.DB.prepare("SELECT id, nombre, email, telefono, rol, creada FROM cuentas WHERE id = ?").bind(s.cuenta_id).first();
  let negocio = null, miembro = null;
  if (s.negocio_id) {
    negocio = await env.DB.prepare("SELECT id, nombre, rnc, direccion, telefono, horas_autorizacion, creado FROM negocios WHERE id = ?").bind(s.negocio_id).first();
    miembro = await env.DB.prepare("SELECT rol, estado, permisos FROM miembros WHERE negocio_id = ? AND cuenta_id = ?").bind(s.negocio_id, s.cuenta_id).first();
  }
  return json({ ok: true, cuenta: c, negocio, miembro, rol: s.rol });
}

async function negocioGuardar(req, env, s) {
  if (s.rol !== TIPOS.dueno) return err("Solo el propietario configura el negocio", 403, "solo_dueno");
  const b = await leerJSON(req);
  const nombre = String(b.nombre || "").trim();
  if (!nombre) return err("Falta el nombre del negocio");
  const horas = Math.max(24, Math.min(720, Number(b.horas_autorizacion) || 72));
  const rnc = String(b.rnc || "").replace(/\D/g, "");
  const direccion = String(b.direccion || "").trim();
  const telefono = String(b.telefono || "").trim();

  let id = s.negocio_id;
  if (!id) {
    id = "neg_" + azar(14);
    await env.DB.prepare(
      `INSERT INTO negocios (id, nombre, rnc, direccion, telefono, horas_autorizacion, creado, dueno_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(id, nombre, rnc, direccion, telefono, horas, ahora(), s.cuenta_id).run();
    await env.DB.prepare(
      `INSERT INTO miembros (id, negocio_id, cuenta_id, rol, estado, permisos, creado)
       VALUES (?, ?, ?, 'dueno', 'activo', ?, ?)`
    ).bind("mem_" + azar(12), id, s.cuenta_id, JSON.stringify(PERMISOS_BASE.dueno), ahora()).run();
    /* la sesion se reemite con el negocio nuevo */
    const nueva = await crearSesion(env, s.cuenta_id, id, null, TIPOS.dueno);
    return json({ ok: true, negocio_id: id, ...nueva });
  }
  await env.DB.prepare(
    "UPDATE negocios SET nombre = ?, rnc = ?, direccion = ?, telefono = ?, horas_autorizacion = ? WHERE id = ?"
  ).bind(nombre, rnc, direccion, telefono, horas, id).run();
  return json({ ok: true, negocio_id: id });
}

/* ---------- invitaciones ---------- */

async function invitacionCrear(req, env, s) {
  if (s.rol !== TIPOS.dueno || !s.negocio_id) return err("Solo el propietario invita cajeros", 403, "solo_dueno");
  const b = await leerJSON(req);
  const horas = Math.max(1, Math.min(168, Number(b.horas) || 48));
  const permisos = b.permisos && typeof b.permisos === "object" ? b.permisos : PERMISOS_BASE.cajero;
  const codigo = azar(10).toUpperCase();
  const id = "inv_" + azar(12);
  await env.DB.prepare(
    `INSERT INTO invitaciones (id, negocio_id, codigo, permisos, creada, expira, usada, creada_por)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).bind(id, s.negocio_id, codigo, JSON.stringify(permisos), ahora(), ahora() + horas * 3600 * 1000, s.cuenta_id).run();
  return json({ ok: true, invitacion: { id, codigo, expira: ahora() + horas * 3600 * 1000 } });
}

async function invitacionesListar(env, s) {
  if (s.rol !== TIPOS.dueno || !s.negocio_id) return err("Solo el propietario", 403, "solo_dueno");
  const r = await env.DB.prepare(
    `SELECT i.id, i.codigo, i.creada, i.expira, i.usada, i.usada_en, c.nombre AS usada_por_nombre
     FROM invitaciones i LEFT JOIN cuentas c ON c.id = i.usada_por
     WHERE i.negocio_id = ? ORDER BY i.creada DESC LIMIT 100`
  ).bind(s.negocio_id).all();
  return json({ ok: true, invitaciones: r.results || [] });
}

async function invitacionCancelar(env, s, id) {
  if (s.rol !== TIPOS.dueno) return err("Solo el propietario", 403, "solo_dueno");
  await env.DB.prepare("UPDATE invitaciones SET usada = 1, expira = 0 WHERE id = ? AND negocio_id = ? AND usada = 0")
    .bind(id, s.negocio_id).run();
  return json({ ok: true });
}

/* ---------- cajeros ---------- */

async function cajerosListar(env, s) {
  if (s.rol !== TIPOS.dueno || !s.negocio_id) return err("Solo el propietario", 403, "solo_dueno");
  const r = await env.DB.prepare(
    `SELECT m.id, m.estado, m.rol, m.permisos, m.creado,
            c.id AS cuenta_id, c.nombre, c.email, c.telefono
     FROM miembros m JOIN cuentas c ON c.id = m.cuenta_id
     WHERE m.negocio_id = ? AND m.rol = 'cajero' ORDER BY m.creado DESC`
  ).bind(s.negocio_id).all();
  const cajeros = [];
  for (const m of r.results || []) {
    const d = await env.DB.prepare(
      "SELECT id, nombre, plataforma, ultimo_uso, revocado, creado FROM dispositivos WHERE cuenta_id = ? AND negocio_id = ? ORDER BY creado DESC"
    ).bind(m.cuenta_id, s.negocio_id).all();
    cajeros.push({ ...m, permisos: JSON.parse(m.permisos || "{}"), dispositivos: d.results || [] });
  }
  return json({ ok: true, cajeros });
}

async function cajeroEstado(env, s, cuentaId, accion) {
  if (s.rol !== TIPOS.dueno || !s.negocio_id) return err("Solo el propietario", 403, "solo_dueno");
  const estado = accion === "suspender" ? "suspendido" : accion === "activar" ? "activo" : "revocado";
  const r = await env.DB.prepare("UPDATE miembros SET estado = ? WHERE cuenta_id = ? AND negocio_id = ? AND rol = 'cajero'")
    .bind(estado, cuentaId, s.negocio_id).run();
  if (!r.meta || !r.meta.changes) return err("Cajero no encontrado en tu negocio", 404);
  /* la revocacion corta las sesiones activas del cajero en este negocio */
  if (estado !== "activo") {
    await env.DB.prepare("DELETE FROM sesiones WHERE cuenta_id = ? AND negocio_id = ?").bind(cuentaId, s.negocio_id).run();
    await env.DB.prepare("UPDATE dispositivos SET revocado = 1 WHERE cuenta_id = ? AND negocio_id = ?").bind(cuentaId, s.negocio_id).run();
  }
  await env.DB.prepare("INSERT INTO auditoria (id, negocio_id, actor, accion, objeto, creado) VALUES (?, ?, ?, ?, ?, ?)")
    .bind("aud_" + azar(10), s.negocio_id, s.cuenta_id, accion, cuentaId, ahora()).run();
  return json({ ok: true, estado });
}

async function permisosCajero(req, env, s, cuentaId) {
  if (s.rol !== TIPOS.dueno) return err("Solo el propietario", 403, "solo_dueno");
  const b = await leerJSON(req);
  const limpio = {};
  for (const k of Object.keys(PERMISOS_BASE.cajero)) limpio[k] = !!b[k];
  /* vender no se puede apagar: un cajero sin venta no sirve de nada */
  limpio.vender = true;
  await env.DB.prepare("UPDATE miembros SET permisos = ? WHERE cuenta_id = ? AND negocio_id = ? AND rol = 'cajero'")
    .bind(JSON.stringify(limpio), cuentaId, s.negocio_id).run();
  return json({ ok: true, permisos: limpio });
}

/* ---------- dispositivos ---------- */

async function vincularDispositivo(req, env, s) {
  const b = await leerJSON(req);
  const nombre = String(b.nombre || "Teléfono").slice(0, 60);
  const plataforma = String(b.plataforma || "").slice(0, 80);
  const id = "dis_" + azar(14);
  await env.DB.prepare(
    "INSERT INTO dispositivos (id, cuenta_id, negocio_id, nombre, plataforma, creado, ultimo_uso, revocado) VALUES (?, ?, ?, ?, ?, ?, ?, 0)"
  ).bind(id, s.cuenta_id, s.negocio_id, nombre, plataforma, ahora(), ahora()).run();

  const cuenta = await env.DB.prepare("SELECT * FROM cuentas WHERE id = ?").bind(s.cuenta_id).first();
  const negocio = s.negocio_id ? await env.DB.prepare("SELECT * FROM negocios WHERE id = ?").bind(s.negocio_id).first() : null;
  const miembro = s.negocio_id ? await env.DB.prepare("SELECT permisos FROM miembros WHERE cuenta_id = ? AND negocio_id = ?").bind(s.cuenta_id, s.negocio_id).first() : null;
  const permisos = miembro ? JSON.parse(miembro.permisos || "{}") : PERMISOS_BASE[s.rol] || PERMISOS_BASE.cajero;

  const { permiso, cuerpo } = await permisoDe(env, cuenta, negocio, { id }, s.rol, permisos);
  await env.DB.prepare("UPDATE sesiones SET dispositivo_id = ? WHERE token_hash = (SELECT token_hash FROM sesiones WHERE cuenta_id = ? ORDER BY creada DESC LIMIT 1)")
    .bind(id, s.cuenta_id).run();
  return json({ ok: true, dispositivo: { id, nombre, plataforma }, permiso, expira: cuerpo.expira, permisos });
}

async function dispositivosListar(env, s) {
  if (!s.negocio_id) return json({ ok: true, dispositivos: [] });
  const r = s.rol === TIPOS.dueno
    ? await env.DB.prepare("SELECT d.*, c.nombre AS cuenta_nombre FROM dispositivos d JOIN cuentas c ON c.id = d.cuenta_id WHERE d.negocio_id = ? ORDER BY d.creado DESC").bind(s.negocio_id).all()
    : await env.DB.prepare("SELECT * FROM dispositivos WHERE negocio_id = ? AND cuenta_id = ? ORDER BY creado DESC").bind(s.negocio_id, s.cuenta_id).all();
  return json({ ok: true, dispositivos: r.results || [] });
}

async function revocarDispositivo(env, s, id) {
  const d = await env.DB.prepare("SELECT * FROM dispositivos WHERE id = ? AND negocio_id = ?").bind(id, s.negocio_id).first();
  if (!d) return err("Dispositivo no encontrado", 404);
  if (s.rol !== TIPOS.dueno && d.cuenta_id !== s.cuenta_id) return err("No autorizado", 403);
  await env.DB.prepare("UPDATE dispositivos SET revocado = 1 WHERE id = ?").bind(id).run();
  await env.DB.prepare("DELETE FROM sesiones WHERE dispositivo_id = ?").bind(id).run();
  return json({ ok: true });
}

/* ---------- estado de autorizacion (para el dispositivo) ---------- */

async function estadoAutorizacion(env, s) {
  if (!s.negocio_id) return json({ ok: true, sin_negocio: true });
  const m = await env.DB.prepare("SELECT * FROM miembros WHERE negocio_id = ? AND cuenta_id = ?").bind(s.negocio_id, s.cuenta_id).first();
  const negocio = await env.DB.prepare("SELECT * FROM negocios WHERE id = ?").bind(s.negocio_id).first();
  const cuenta = await env.DB.prepare("SELECT * FROM cuentas WHERE id = ?").bind(s.cuenta_id).first();
  const d = s.dispositivo_id ? await env.DB.prepare("SELECT * FROM dispositivos WHERE id = ?").bind(s.dispositivo_id).first() : null;

  if (!m || m.estado !== "activo") return json({ ok: true, revocado: true, estado: m ? m.estado : "sin_miembro" });
  if (d && d.revocado) return json({ ok: true, revocado: true, estado: "dispositivo_revocado" });

  const { permiso, cuerpo } = await permisoDe(env, cuenta, negocio, d, m.rol, JSON.parse(m.permisos || "{}"));
  if (d) await env.DB.prepare("UPDATE dispositivos SET ultimo_uso = ? WHERE id = ?").bind(ahora(), d.id).run();
  return json({ ok: true, revocado: false, permiso, expira: cuerpo.expira, permisos: cuerpo.permisos, rol: m.rol, negocio: { id: negocio.id, nombre: negocio.nombre } });
}

/* ---------- sincronizacion de operaciones ---------- */

async function sincronizar(req, env, s) {
  if (!s.negocio_id) return err("Sin negocio asociado", 409, "sin_negocio");
  const b = await leerJSON(req);
  const ops = Array.isArray(b.operaciones) ? b.operaciones.slice(0, 200) : [];
  let guardadas = 0, repetidas = 0;
  for (const op of ops) {
    const id = String(op.id || "").slice(0, 80);
    if (!id) continue;
    /* idempotencia: la clave unica (negocio_id, op_id) evita duplicados */
    const r = await env.DB.prepare(
      `INSERT INTO operaciones (id, negocio_id, op_id, cuenta_id, dispositivo_id, tipo, total, payload, creado, recibido)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(negocio_id, op_id) DO NOTHING`
    ).bind("op_" + azar(12), s.negocio_id, id, s.cuenta_id, s.dispositivo_id || "", String(op.tipo || "venta"), Number(op.total) || 0,
      JSON.stringify(op).slice(0, 20000), Number(op.creado) || ahora(), ahora()).run();
    if (r.meta && r.meta.changes === 1) guardadas++; else repetidas++;
  }
  return json({ ok: true, guardadas, repetidas, total: ops.length });
}

async function ventasListar(env, s, url) {
  if (!s.negocio_id) return json({ ok: true, ventas: [] });
  const cuenta = url.searchParams.get("cuenta");
  let q = "SELECT o.*, c.nombre AS cajero_nombre FROM operaciones o LEFT JOIN cuentas c ON c.id = o.cuenta_id WHERE o.negocio_id = ?";
  const args = [s.negocio_id];
  if (s.rol !== TIPOS.dueno) { q += " AND o.cuenta_id = ?"; args.push(s.cuenta_id); }
  else if (cuenta) { q += " AND o.cuenta_id = ?"; args.push(cuenta); }
  q += " ORDER BY o.recibido DESC LIMIT 200";
  const r = await env.DB.prepare(q).bind(...args).all();
  return json({ ok: true, ventas: r.results || [] });
}

/* ---------- recuperacion ---------- */

async function recuperar(req, env) {
  const b = await leerJSON(req);
  const email = String(b.email || "").trim().toLowerCase();
  const c = await env.DB.prepare("SELECT id, nombre FROM cuentas WHERE email = ?").bind(email).first();
  /* respuesta identica exista o no la cuenta: no se revela quien esta registrado */
  if (!c) return json({ ok: true, enviado: true });
  const codigo = String(Math.floor(100000 + Math.random() * 900000));
  await env.DB.prepare("INSERT INTO recuperacion (id, cuenta_id, codigo_hash, creada, expira, usado) VALUES (?, ?, ?, ?, ?, 0)")
    .bind("rec_" + azar(10), c.id, await sha256(codigo), ahora(), ahora() + 30 * 60 * 1000).run();
  /* sin proveedor de correo configurado el codigo no se envia: se devuelve solo en desarrollo */
  return json({ ok: true, enviado: true, desarrollo: env.MOSTRAR_CODIGO === "1" ? codigo : undefined });
}

async function recuperarConfirmar(req, env) {
  const b = await leerJSON(req);
  const email = String(b.email || "").trim().toLowerCase();
  const codigo = String(b.codigo || "");
  const clave = String(b.clave || "");
  if (!claveOk(clave)) return err("La clave debe tener al menos 8 caracteres");
  const c = await env.DB.prepare("SELECT * FROM cuentas WHERE email = ?").bind(email).first();
  if (!c) return err("Código incorrecto", 400, "codigo");
  const hash = await sha256(codigo);
  const r = await env.DB.prepare("SELECT * FROM recuperacion WHERE cuenta_id = ? AND codigo_hash = ? AND usado = 0 AND expira > ? ORDER BY creada DESC LIMIT 1")
    .bind(c.id, hash, ahora()).first();
  if (!r) return err("Código incorrecto o vencido", 400, "codigo");
  await env.DB.prepare("UPDATE recuperacion SET usado = 1 WHERE id = ?").bind(r.id).run();
  const sal = azar(24);
  await env.DB.prepare("UPDATE cuentas SET clave_hash = ?, sal = ? WHERE id = ?").bind(await claveHash(clave, sal, env.CLAVE_PEPPER), sal, c.id).run();
  await env.DB.prepare("DELETE FROM sesiones WHERE cuenta_id = ?").bind(c.id).run();
  return json({ ok: true });
}

/* ---------- enrutador ---------- */

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const ruta = url.pathname.replace(/\/+$/, "") || "/";
    const metodo = req.method.toUpperCase();

    if (metodo === "OPTIONS") return json({ ok: true });

    try {
      if (ruta === "/" || ruta === "/salud") return json({ ok: true, servicio: "produpos-identidad", version: 1, build: "2", hora: iso(ahora()) });

      if (ruta === "/auth/registro" && metodo === "POST") return await registro(req, env);
      if (ruta === "/auth/login" && metodo === "POST") return await login(req, env);
      if (ruta === "/auth/recuperar" && metodo === "POST") return await recuperar(req, env);
      if (ruta === "/auth/recuperar/confirmar" && metodo === "POST") return await recuperarConfirmar(req, env);

      /* de aqui en adelante hace falta sesion */
      const s = await sesionDe(req, env);
      if (!s) return err("Sesión no válida o vencida", 401, "sin_sesion");

      if (ruta === "/yo" && metodo === "GET") return await yo(req, env, s);
      if (ruta === "/negocio" && metodo === "POST") return await negocioGuardar(req, env, s);
      if (ruta === "/invitaciones" && metodo === "GET") return await invitacionesListar(env, s);
      if (ruta === "/invitaciones" && metodo === "POST") return await invitacionCrear(req, env, s);
      if (ruta.startsWith("/invitaciones/") && metodo === "DELETE") return await invitacionCancelar(env, s, ruta.split("/")[2]);
      if (ruta === "/cajeros" && metodo === "GET") return await cajerosListar(env, s);
      if (ruta.match(/^\/cajeros\/[^/]+\/(suspender|activar|revocar)$/) && metodo === "POST") {
        const p = ruta.split("/");
        return await cajeroEstado(env, s, p[2], p[3]);
      }
      if (ruta.match(/^\/cajeros\/[^/]+\/permisos$/) && metodo === "POST") return await permisosCajero(req, env, s, ruta.split("/")[2]);
      if (ruta === "/dispositivos" && metodo === "GET") return await dispositivosListar(env, s);
      if (ruta === "/dispositivos/vincular" && metodo === "POST") return await vincularDispositivo(req, env, s);
      if (ruta.startsWith("/dispositivos/") && metodo === "DELETE") return await revocarDispositivo(env, s, ruta.split("/")[2]);
      if (ruta === "/autorizacion" && metodo === "GET") return await estadoAutorizacion(env, s);
      if (ruta === "/sync" && metodo === "POST") return await sincronizar(req, env, s);
      if (ruta === "/ventas" && metodo === "GET") return await ventasListar(env, s, url);

      return err("Ruta no encontrada", 404, "no_encontrada");
    } catch (e) {
      return err("Error del servicio: " + (e && e.message ? e.message : "desconocido"), 500, "interno");
    }
  }
};
