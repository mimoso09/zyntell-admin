# Zyntell · Administración

Panel interno de Zyntell en `admin.zyntell.com.mx`: clientes y cobranza, gastos y ganancia, prospectos, estado y uso de los bots, avisos por Telegram, documentos en Cloudflare R2, reporte mensual en PDF y bitácora.

- Solo para el equipo (Mauro y Cristo): correo + contraseña + verificación en dos pasos obligatoria.
- Los clientes no entran al panel.
- Montos en pesos, sin IVA, guardados en centavos.

## Cómo está hecho

| Parte | Qué usa |
| --- | --- |
| Panel | Next.js 16 (App Router, Server Actions), React 19, Tailwind 4 |
| Datos | SQLite (better-sqlite3) en `/app/data`, con respaldo diario a R2 |
| Proceso de tareas | `scripts/worker.ts`, que corre cada minuto en el mismo contenedor |
| Archivos | Cloudflare R2 (bucket privado). Si R2 no está configurado, se guardan en `/app/data/files` |
| Avisos | Telegram (bot propio) y la campana del panel |
| PDF | @react-pdf/renderer, con las fuentes de `assets/fonts` (licencia OFL) |

El proceso de tareas hace esto:

- **Cada minuto:**
  - genera las mensualidades y los gastos fijos que ya tocan;
  - marca sin señal a los bots que dejaron de reportar;
  - abre y cierra avisos, y manda a Telegram los pendientes;
  - limpia las sesiones vencidas.
- **Cada noche a las 3:00 a. m. (hora de México):** respalda la base.

## Desarrollo local

```bash
npm install
cp .env.example .env.local   # llena APP_ENCRYPTION_KEY y ADMIN_SETUP_TOKEN
npm run dev                  # panel + proceso de tareas en http://localhost:3000
npm test                     # pruebas de la lógica (node:test)
npm run typecheck && npm run lint
```

Abre `/setup` para crear el primer usuario.

## Despliegue en EasyPanel

### 1. DNS

En el DNS de `zyntell.com.mx`, crea un registro **A**: nombre `admin`, valor `187.77.202.200`, la IP del VPS.

### 2. Servicio

En EasyPanel:

1. Entra al proyecto de Zyntell y elige **+ Service → App**.
2. Nombre del servicio: `zyntell-admin`.
3. **Source:** GitHub, repositorio `mimoso09/zyntell-admin`, rama `main`.
4. **Build:** Dockerfile (está en la raíz del repositorio).
5. **Mounts → Add Volume:** nombre `zyntell-admin-data`, ruta de montaje `/app/data`.

   > Este paso es obligatorio: sin el volumen, la base se borra en cada despliegue.

6. **Domains:** `admin.zyntell.com.mx`, con HTTPS y el puerto **80**.

   > EasyPanel le pone al contenedor la variable `PORT=80`, y el panel escucha ahí. Si pones 3000, el navegador muestra «Service is not reachable». Mira en los logs la línea `Local: http://localhost:…` y usa ese puerto.

### 3. Variables de entorno

Pégalas en **Environment**. La lista completa está en `.env.example`. Genera los secretos en tu computadora y nunca los pegues en chats:

```bash
openssl rand -base64 32   # → APP_ENCRYPTION_KEY
openssl rand -hex 24      # → ADMIN_SETUP_TOKEN
```

| Variable | Para qué |
| --- | --- |
| `PUBLIC_URL` | `https://admin.zyntell.com.mx` |
| `APP_ENCRYPTION_KEY` | Cifra los secretos 2FA. Si cambia, todos deben volver a activar su 2FA. |
| `ADMIN_SETUP_TOKEN` | Solo para crear el primer usuario. Después puedes quitarla. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Avisos y secretaria por Telegram. |
| `ANTHROPIC_API_KEY` | Opcional. Para hacerle preguntas libres a la secretaria de Telegram. |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Documentos y respaldos. |

Después, **Deploy**.

### 4. Primer acceso

1. Abre `https://admin.zyntell.com.mx/setup`.
2. Escribe el `ADMIN_SETUP_TOKEN`, tu nombre, correo y contraseña (mínimo 12 caracteres).
3. Escanea el QR con Google Authenticator, Microsoft Authenticator o 1Password, y escribe el código.
4. **Guarda los 10 códigos de recuperación.** Sirven si pierdes el teléfono.
5. Opcional: borra `ADMIN_SETUP_TOKEN` de EasyPanel. Con un usuario creado, `/setup` ya no funciona.

Para invitar a Cristo:

1. Ve a **Ajustes → Usuarios → Invitar** y crea la invitación.
2. Mándale la liga por un medio privado. Sirve una vez y vence en 48 horas.
3. Al abrirla, Cristo pone su contraseña y activa su propio 2FA.

### 5. Telegram

1. En Telegram, habla con **@BotFather**, manda `/newbot` y ponle un nombre, por ejemplo «Zyntell Avisos». BotFather te da el **token**; pégalo en `TELEGRAM_BOT_TOKEN`.
2. Para recibir los avisos entre los dos, crea un grupo con Cristo y agrega al bot.
3. En el grupo, manda `/start@nombre_de_tu_bot`. Los bots no ven los mensajes comunes de un grupo, solo los comandos. Todavía no contesta.
4. En tu navegador, abre `https://api.telegram.org/bot<TOKEN>/getUpdates` y copia el `chat.id`. En grupos es un número negativo. Telegram solo guarda los mensajes 24 horas; si no sale el grupo, repite el paso 3. Pégalo en `TELEGRAM_CHAT_ID`.
5. Redespliega. Luego, en **Avisos → Probar Telegram**, verifica que llegue el mensaje.

Si los avisos dejan de llegar después de cambiar los permisos del grupo, Telegram pudo cambiarle el número. Borra `TELEGRAM_CHAT_ID`, redespliega y repite los pasos 3 a 5: mientras la variable está puesta, el panel recibe los mensajes y `getUpdates` no te los muestra.

Cuándo se mandan los avisos:

- Los urgentes salen a cualquier hora:
  - un bot sin señal;
  - un bot encendido que no puede contestar: falla la IA, Meta rechaza sus mensajes o lleva 5 minutos en pausa;
  - un cobro que pasó la tolerancia.
- El aviso verde de que un bot ya se recuperó también sale a cualquier hora.
- Los demás salen de 8:00 a. m. a 9:00 p. m.

#### Secretaria

El mismo bot contesta preguntas con los datos del panel: uso, cobros, pagos, gastos, bots y prospectos. Solo consulta; no registra ni cambia nada.

- **Comandos**, sin costo: `/uso`, `/cobros`, `/deben`, `/bots` y `/ayuda`.
- **Preguntas libres**, con Claude Haiku 5.5. Necesitan `ANTHROPIC_API_KEY`. Crea en la consola de Anthropic una llave solo para el panel; así ves su gasto aparte del de los bots.
- **En el grupo**, contesta a un mensaje del bot o usa `/pregunta ¿cuánto lleva Pro Pigment?`. De fábrica, los bots no ven los mensajes comunes de un grupo.
- **En el grupo, por su nombre** (el que tenga en Telegram, por ejemplo `Don Claudio, ¿quién debe?`, o `Zyntell, ¿quién debe?`): en **@BotFather** manda `/setprivacy`, elige el bot y pícale a **Disable**; luego saca al bot del grupo y vuélvelo a meter. Desde ahí Telegram le entrega todos los mensajes del grupo. El panel solo atiende los mensajes en que le hablan a él (`ey Claudio, …`, `¿cuánto debemos, Claudio?`), las respuestas a los suyos y los comandos. Si nada más lo mencionan (`ya probaste a don Claudio?`) o no lo nombran, los descarta sin guardarlos ni mandarlos a la IA. La regla está en `calledByName`, en `src/lib/telegram-inbox.ts`.
- **En privado**, escribe normal. Solo le contesta a quien está en el grupo de los avisos; al sacarlo del grupo pierde el acceso. Si no te contesta en privado, el registro del servicio dice por qué.

Habla relajado, como parte del equipo. El tono se cambia en `instructions`, en `src/lib/secretary.ts`; los comandos no llevan ese tono.

Con cada pregunta, a Anthropic se le manda la pregunta, lo último de la plática y un resumen del panel: nombres de clientes y prospectos, planes, cobros, pagos, gastos, uso y avisos. No se mandan teléfonos, correos, contactos ni notas. El siguiente paso de cada prospecto sí va, tal como lo escribiste.

### 6. Cloudflare R2

1. En Cloudflare, ve a **R2 → Create bucket** y crea uno llamado `zyntell-admin`. Déjalo privado, sin dominio público.
2. Ve a **R2 → Manage API tokens → Create API token**, con permiso **Object Read & Write** solo para ese bucket.
3. Copia el **Account ID**, el **Access Key ID** y el **Secret Access Key** a las variables `R2_*`, y redespliega.
4. En **Ajustes → Sistema**, revisa que diga «Cloudflare R2».

### 7. Conectar el bot de un cliente

1. Ve a **Clientes → (cliente) → Bots → Conectar bot**. La llave se muestra **una sola vez**.
2. Copia `ZYNTELL_ADMIN_URL` y `ZYNTELL_ADMIN_TOKEN` a las variables del servicio del bot en EasyPanel.
3. Si la llave se expone, usa **Cambiar llave**.

## Respaldos y restauración

El respaldo se hace diario después de las 3:00 a. m.:

- Se guarda en `backups/` del bucket como `zyntell-admin-AAAA-MM-DD-HHMM.db.gz`.
- Se conservan los últimos 30.
- Si falla 3 veces en el día, se abre un aviso.

Para restaurar:

1. Descarga el `.db.gz` desde R2 y descomprímelo con `gunzip`.
2. En EasyPanel, detén el servicio.
3. En el volumen, reemplaza `zyntell-admin.db` y borra `zyntell-admin.db-wal` y `zyntell-admin.db-shm`.
4. Vuelve a iniciar el servicio.

## API para los bots

`POST /api/ingest` lleva estos encabezados:

```
Authorization: Bearer zad_bot_…
Content-Type: application/json
```

```json
{
  "status": "ok",
  "version": "1.4.0",
  "usage": {
    "period": "2026-12",
    "conversations": 212,
    "messages_in": 1300,
    "messages_out": 1480,
    "appointments_created": 61,
    "appointments_cancelled": 4,
    "appointments_rescheduled": 9,
    "handoffs": 17,
    "errors": 2,
    "ai_cost_usd_micros": 4200000,
    "templates_sent": 90
  },
  "events": [{ "kind": "inicio", "code": "ARRANQUE" }]
}
```

Reglas del envío:

- Todo es opcional. Un cuerpo vacío `{}` cuenta como latido.
- El bot manda un latido cada minuto. Si pasan 10 minutos sin señal, se avisa como urgente.
- `usage` lleva los **totales del mes** (no incrementos). El panel guarda el mayor valor recibido, así un reinicio del bot no borra conteos.
- `period` solo puede ser el mes en curso o el anterior.
- Una conversación es el mismo contacto dentro de 24 horas.
- Validación estricta: cualquier campo desconocido se rechaza, y los eventos solo aceptan códigos `MAYUSCULAS_CON_GUION_BAJO`. **Nunca se mandan datos de pacientes.**

Con estos códigos el bot avisa que sigue encendido, pero no puede contestar. El panel abre un aviso con el primero y lo cierra con el `_OK`:

| Código | Qué pasa |
| --- | --- |
| `IA_FALLA`, `IA_FALLA_SALDO`, `IA_FALLA_LLAVE`, `IA_FALLA_LIMITE`, `IA_FALLA_SERVICIO` | La IA falló dos veces seguidas |
| `IA_OK` | La IA volvió a contestar |
| `ENVIO_FALLA`, `ENVIO_FALLA_PAGO`, `ENVIO_FALLA_TOKEN`, `ENVIO_FALLA_NUMERO` | Meta rechazó dos mensajes seguidos |
| `ENVIO_OK` | Los mensajes volvieron a salir |

`"status": "degradado"` durante 5 minutos seguidos también abre un aviso, salvo que el cliente esté suspendido o dado de baja.

| Respuesta | Significado |
| --- | --- |
| `200` | Recibido |
| `400` | Cuerpo inválido |
| `401` | Llave inválida |
| `413` | Más de 16 KB |
| `415` | El cuerpo no es JSON |
| `429` | Demasiadas peticiones |

## Seguridad

- Sesiones:
  - En la base se guarda solo el SHA-256 del token de sesión.
  - La cookie es `__Host-`, httpOnly y SameSite=Lax.
  - Duran 7 días como máximo, o 24 horas sin uso.
- Intentos de acceso:
  - Tras 5 intentos fallidos por correo, o 20 por IP, el acceso se bloquea 15 minutos.
  - 5 códigos 2FA erróneos cierran la sesión.
- 2FA y códigos de recuperación:
  - Los secretos 2FA se guardan cifrados con AES-256-GCM.
  - Los códigos de recuperación se guardan como hash.
- Contenido de las páginas:
  - Llevan CSP con nonce por petición y se prohíbe mostrarlas dentro de iframes.
  - Los documentos se sirven solo con sesión y después de verificar su tipo real.
- El contenedor corre sin privilegios de root.
