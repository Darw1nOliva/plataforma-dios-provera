# Guía Rápida: Configuración de Cloudflare (DNS, SSL, Email Service y Turnstile)

Aunque muchos administradores ya conocen los conceptos básicos de DNS en Cloudflare, esta guía resume los ajustes exactos necesarios para que la plataforma funcione sin conflictos de certificados, bloqueos de CORS/CSP ni correos en spam.

---

## 1. Agregar el Dominio y Configurar DNS con AWS Amplify

1. Inicia sesión en [dash.cloudflare.com](https://dash.cloudflare.com) y selecciona tu dominio (o haz clic en **Add a site** para registrarlo y apuntar los *Nameservers* desde tu registrador).
2. Ve a **DNS → Records** y agrega los registros entregados por **AWS Amplify → Custom domains**:
   * **Registro CNAME de validación de certificado SSL (`_xxxx.tudominio.org`):**
     * **Proxy status:** Debe estar en **DNS only (nube gris)** para que AWS Certificate Manager (ACM) valide la propiedad del dominio sin interferencias.
   * **Registros CNAME / ALIAS del sitio (`@` y `www` apuntando a `xxxxx.cloudfront.net`):**
     * Puedes dejarlos en **Proxied (nube naranja)** para aprovechar la protección DDoS y caché de Cloudflare, o en **DNS only (nube gris)** si prefieres tráfico directo a CloudFront.
3. **Configuración SSL/TLS Obligatoria (Evitar error `ERR_TOO_MANY_REDIRECTS`):**
   * Ve a **SSL/TLS → Overview**.
   * Selecciona el modo **Full (strict)** (nunca uses *Flexible*, ya que AWS Amplify fuerza HTTPS y provocará un bucle de redirección infinito).
   * En **SSL/TLS → Edge Certificates**, activa **Always Use HTTPS** y **Automatic HTTPS Rewrites**.

---

## 2. Configurar Cloudflare Email Service (Envío de Correos Transaccionales)

La Lambda `cloudflare-mailer` utiliza la API oficial de Cloudflare para enviar notificaciones y códigos sin depender de servidores SMTP externos.

### 2.1 Activar el Dominio Remitente

1. En el menú lateral de Cloudflare, ve a **Compute → Email Service → Email Sending**.
2. Haz clic en **Onboard Domain** y selecciona tu dominio (`tudominio.org`).
3. Cloudflare añadirá automáticamente los registros criptográficos en tu DNS:
   * **SPF (`TXT`)** y **DKIM (`TXT`)** para autenticar el origen de los correos.
   * **MX (`cf-bounce.tudominio.org`)** para gestión automática de rebotes.
   * **DMARC (`TXT` en `_dmarc`):** Asegúrate de tener al menos `v=DMARC1; p=quarantine;` o `p=reject;`.
4. Espera unos minutos hasta que el estado del dominio aparezca como **Active / Verified**.

### 2.2 Plan Free vs. Plan Paid

* **Workers Free ($0/mes):** Permite enviar correos **gratuitos e ilimitados únicamente a direcciones verificadas** en *Email Service → Destination Addresses*. Es ideal durante pruebas y puesta en marcha inicial.
* **Workers Paid ($5/mes):** Permite enviar correos a **cualquier destinatario externo** sin verificación previa (incluye 3,000 correos al mes).

### 2.3 Crear el API Token de Mínimo Privilegio

1. Haz clic en el ícono de tu perfil (arriba a la derecha) → **My Profile → API Tokens → Create Token**.
2. Selecciona **Create Custom Token** y configura:
   * **Token name:** `amplify-iglesia-mailer`
   * **Permissions:** `Account` → `Email Sending` → `Edit`
   * **Account Resources:** `Include` → Selecciona tu cuenta de Cloudflare.
3. Haz clic en **Continue to summary → Create Token** y copia el token generado.
4. Copia también tu **Account ID** (visible en la barra lateral derecha de la vista general de tu dominio).
5. Registra ambos valores (`CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_EMAIL_API_TOKEN`) en **AWS Amplify → Hosting → Secrets**.

---

## 3. Configurar Cloudflare Turnstile (Protección Anti-Bots Opcional)

Si deseas proteger formularios públicos contra bots sin usar CAPTCHAs invasivos:

1. En el menú lateral de Cloudflare, ve a **Turnstile → Add widget**.
2. Configura:
   * **Widget name:** `Portal Institucional`
   * **Domain:** Agrega `tudominio.org` y `localhost` (para pruebas locales).
   * **Widget Mode:** `Managed` (recomendado).
3. Copia la **Site Key** (`0x4AA...`) y la **Secret Key**:
   * Guarda `NEXT_PUBLIC_TURNSTILE_SITE_KEY` en **Amplify → Environment variables**.
   * Guarda `TURNSTILE_SECRET_KEY` en **Amplify → Hosting → Secrets**.

---

## 4. Reglas Recomendadas de Seguridad (WAF Básico)

En **Security → WAF** (disponible incluso en el plan gratuito de Cloudflare):

1. **Bot Fight Mode:** Actívalo en **Security → Bots** para mitigar tráfico automatizado malicioso.
2. **Security Level:** Configúralo en **Medium** en **Security → Settings**.
3. **Browser Integrity Check:** Déjalo activado para bloquear peticiones sin cabeceras HTTP legítimas.