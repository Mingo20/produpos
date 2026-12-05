# ProduPOS · Servicio de identidad

Complementa a ProduPOS. **No** es requisito para vender: cada dispositivo autorizado
guarda un permiso firmado con fecha de vencimiento y sigue operando sin conexion.

- URL: https://produpos-identidad.domingoguerra688.workers.dev
- Plataforma: Cloudflare Workers + D1 (`produpos-identidad`)
- Codigo: `worker/produpos-identidad.mjs` · Esquema: `worker/esquema.sql`
- Pruebas: `worker/pruebas.py` (22 casos contra el servicio real)

## Modelo
- `cuentas`: identidad individual (propietario o cajero). Clave con PBKDF2-SHA256
  (100.000 iteraciones, limite de Workers) + sal por cuenta + secreto del servidor.
- `negocios`: espacio del propietario. `horas_autorizacion` define cuanto puede
  operar un dispositivo sin conexion (24 a 720 h, por defecto 72 h).
- `miembros`: une cuenta y negocio con rol, estado y permisos. Un cajero solo
  puede pertenecer al negocio que lo invito.
- `invitaciones`: codigo de un solo uso, con vigencia y permisos.
- `dispositivos`: un registro por telefono, revocable individualmente.
- `sesiones`: token Bearer (se guarda el hash, nunca el token).
- `operaciones`: ventas sincronizadas con `UNIQUE(negocio_id, op_id)` para
  idempotencia.
- `auditoria`: revocaciones y cambios de estado.

## Autorizacion local
El servicio emite un permiso firmado con HMAC-SHA256 (`payload.firma`). El
dispositivo lo guarda y comprueba la fecha sin conexion. Al reconectar consulta
`/autorizacion`: si hay revocacion, bloquea ventas nuevas.

## Limites conocidos
- La revocacion no es instantanea en un dispositivo totalmente desconectado; el
  limite es la vigencia del permiso local.
- Cloudflare bloquea clientes que no son navegador (error 1010): las pruebas usan curl.
- No hay proveedor de correo: la recuperacion de clave crea el codigo pero no lo envia.
