CREATE TABLE IF NOT EXISTS cuentas (
  id TEXT PRIMARY KEY, nombre TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  clave_hash TEXT NOT NULL, sal TEXT NOT NULL, rol TEXT NOT NULL,
  telefono TEXT DEFAULT '', creada INTEGER NOT NULL, estado TEXT NOT NULL DEFAULT 'activa'
);
CREATE TABLE IF NOT EXISTS negocios (
  id TEXT PRIMARY KEY, nombre TEXT NOT NULL, rnc TEXT DEFAULT '', direccion TEXT DEFAULT '',
  telefono TEXT DEFAULT '', horas_autorizacion INTEGER NOT NULL DEFAULT 72,
  creado INTEGER NOT NULL, dueno_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS miembros (
  id TEXT PRIMARY KEY, negocio_id TEXT NOT NULL, cuenta_id TEXT NOT NULL,
  rol TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'activo', permisos TEXT DEFAULT '{}',
  creado INTEGER NOT NULL, UNIQUE(negocio_id, cuenta_id)
);
CREATE TABLE IF NOT EXISTS invitaciones (
  id TEXT PRIMARY KEY, negocio_id TEXT NOT NULL, codigo TEXT NOT NULL UNIQUE,
  permisos TEXT DEFAULT '{}', creada INTEGER NOT NULL, expira INTEGER NOT NULL,
  usada INTEGER NOT NULL DEFAULT 0, usada_por TEXT, usada_en INTEGER, creada_por TEXT
);
CREATE TABLE IF NOT EXISTS dispositivos (
  id TEXT PRIMARY KEY, cuenta_id TEXT NOT NULL, negocio_id TEXT,
  nombre TEXT DEFAULT '', plataforma TEXT DEFAULT '', creado INTEGER NOT NULL,
  ultimo_uso INTEGER, revocado INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sesiones (
  token_hash TEXT PRIMARY KEY, cuenta_id TEXT NOT NULL, negocio_id TEXT, dispositivo_id TEXT,
  rol TEXT NOT NULL, creada INTEGER NOT NULL, expira INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS operaciones (
  id TEXT PRIMARY KEY, negocio_id TEXT NOT NULL, op_id TEXT NOT NULL,
  cuenta_id TEXT NOT NULL, dispositivo_id TEXT DEFAULT '', tipo TEXT NOT NULL,
  total REAL DEFAULT 0, payload TEXT, creado INTEGER NOT NULL, recibido INTEGER NOT NULL,
  UNIQUE(negocio_id, op_id)
);
CREATE TABLE IF NOT EXISTS recuperacion (
  id TEXT PRIMARY KEY, cuenta_id TEXT NOT NULL, codigo_hash TEXT NOT NULL,
  creada INTEGER NOT NULL, expira INTEGER NOT NULL, usado INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS auditoria (
  id TEXT PRIMARY KEY, negocio_id TEXT, actor TEXT, accion TEXT, objeto TEXT, creado INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_miembros_negocio ON miembros(negocio_id);
CREATE INDEX IF NOT EXISTS idx_miembros_cuenta ON miembros(cuenta_id);
CREATE INDEX IF NOT EXISTS idx_disp_negocio ON dispositivos(negocio_id);
CREATE INDEX IF NOT EXISTS idx_op_negocio ON operaciones(negocio_id, recibido);
