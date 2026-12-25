# Guía Paso a Paso: Despliegue en AWS Amplify Gen 2 y Configuración de Amazon Cognito

Esta guía detalla cómo crear desde cero una nueva aplicación en **AWS Amplify Hosting**, aprovisionar su backend seguro (**Cognito, DynamoDB, AppSync, S3 y Lambdas**) y configurar el primer **Super Administrador (`SA`)**.

---

## 1. Requisitos Previos en AWS

1. **Cuenta de AWS activa** con acceso a la consola de **AWS Amplify**, **Amazon Cognito**, **IAM** y **CloudFormation**.
2. **Repositorio Git** (GitHub, GitLab o Bitbucket) con el código fuente de la plataforma y una rama principal limpia (`main` o `dev`).
3. **Región recomendada:** Selecciona una región cercana y consistente para todos los recursos (por ejemplo, `us-east-1` Norte de Virginia o `us-east-2` Ohio).

---

## 2. Crear la Nueva Aplicación en AWS Amplify Hosting

1. Ingresa a la consola de **AWS Amplify** → haz clic en **Create new app** (o **Deploy an app**).
2. Selecciona tu proveedor Git (ej. **GitHub**), autoriza el acceso y elige:
   * **Repository:** `plataforma-dios-provera` (o el fork de tu iglesia).
   * **Branch:** `main` (o `dev` si estás trabajando en entorno de desarrollo).
3. En la pantalla **App settings**:
   * **App name:** Asigna un nombre identificable (ej. `iglesia-dios-provera-prod`).
   * **Build settings:** Amplify detectará automáticamente el archivo `amplify.yml` del repositorio.
   * **Service role:** Si es la primera vez que despliegas Amplify Gen 2 en esta cuenta AWS, haz clic en **Create new role** para que Amplify genere el rol IAM (`AmplifySSRLoggingRole` / `AdministratorAccess-Amplify`) con permisos para crear Cognito, DynamoDB, S3 y Lambdas.
4. **No hagas clic en "Save and deploy" todavía** (o si lo haces, cancela el primer build mientras agregas los secretos y variables de entorno del siguiente paso).

---

## 3. Configurar Secretos y Variables de Entorno

Antes de ejecutar la compilación inicial, registra los valores requeridos en el menú lateral de tu aplicación en Amplify:

### 3.1 Secretos de Backend (`Hosting → Secrets`)

Ve a **Hosting → Secrets → Manage secrets** y agrega:

1. `CLOUDFLARE_ACCOUNT_ID`: Tu ID de cuenta de Cloudflare (32 caracteres hexadecimales).
2. `CLOUDFLARE_EMAIL_API_TOKEN`: Token API de Cloudflare con permiso exclusivo `Account -> Email Sending -> Edit`.
3. `TURNSTILE_SECRET_KEY` *(opcional)*: Llave secreta de Cloudflare Turnstile.

### 3.2 Variables de Entorno (`Hosting → Environment variables`)

Ve a **Hosting → Environment variables → Manage variables** y agrega:

| Key | Value de Ejemplo | Cuándo usarla |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_SITE_URL` | `https://tudominio.org` | **Siempre.** URL pública oficial de la iglesia (debe empezar exactamente con `NEXT_PUBLIC_`). |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | `0x4AAAAAAA...` | **Opcional.** Llave pública del widget anti-bots de Cloudflare Turnstile. |
| `AMPLIFY_BACKEND_STACK` | `amplify-...-sandbox-...` | **Solo si reutilizas un backend existente.** Déjala vacía si quieres que Amplify cree una base de datos y Cognito nuevos e independientes para esta app. |

---

## 4. Ejecutar el Primer Despliegue (`Build & Deploy`)

1. Ve a **Hosting → Overview**, selecciona tu rama (`main`) y haz clic en **Run job** (o **Redeploy this version**).
2. El despliegue tomará entre **5 y 10 minutos** la primera vez porque AWS CloudFormation creará:
   * El **User Pool de Amazon Cognito** con políticas NIST (contraseñas de 12+ caracteres, sin auto-registro público, MFA TOTP obligatorio y los 6 grupos: `SA`, `ADM`, `LIDER`, `OP`, `AUD`, `MIEM`).
   * Las **tablas de Amazon DynamoDB** y la API **AWS AppSync**.
   * El **bucket de Amazon S3** (`iglesiaMediaBucket`) con triggers hacia la Lambda sanitizadora (`image-sanitizer`).
   * Las funciones Lambda (`cms-admin`, `file-manager`, `cloudflare-mailer`, `image-sanitizer`).
3. Verifica que todas las fases (**Provision**, **Build**, **Deploy**, **Verify**) terminen en verde y abre la URL temporal `https://main.<app-id>.amplifyapp.com`.

---

## 5. Configurar Amazon Cognito y el Primer Super Administrador (`SA`)

Como el auto-registro público está deshabilitado por seguridad (*Zero-Trust*), el primer usuario administrador debe crearse directamente en Amazon Cognito:

1. En tu aplicación de AWS Amplify, abre el menú lateral **Backend → Authentication** (o busca **Amazon Cognito** en la barra superior de AWS y abre el User Pool creado por Amplify).
2. **Verificar los 6 Grupos de Seguridad:**
   * Ve a la pestaña **Groups** y confirma que existan: `SA`, `ADM`, `LIDER`, `OP`, `AUD`, `MIEM`.
3. **Crear el Primer Usuario:**
   * Ve a la pestaña **Users** → haz clic en **Create user**.
   * **Invitation message:** Selecciona *Don't send an invitation* (o *Send an email invitation* si ya configuraste SES/Cloudflare).
   * **User name / Email:** Ingresa el correo institucional del administrador principal y marca **Mark email address as verified**.
   * **Temporary password:** Escribe una contraseña temporal que cumpla la política estricta (mínimo **12 caracteres**, al menos **1 mayúscula**, **1 minúscula**, **1 número** y **1 símbolo**, ej. `Iglesia#Admin2026!`).
   * Haz clic en **Create user**.
4. **Asignar el Rol `SA` (Super Administrador):**
   * Haz clic sobre el usuario recién creado en la lista de **Users**.
   * En la sección **Group memberships**, haz clic en **Add user to group**, selecciona **`SA`** y confirma.

---

## 6. Primer Inicio de Sesión, MFA TOTP y Configuración Inicial

1. Abre en tu navegador `https://<tu-dominio-o-amplifyapp>/admin/login`.
2. Ingresa el correo y la contraseña temporal creada en Cognito.
3. El sistema te pedirá **establecer tu contraseña definitiva** (mínimo 12 caracteres con complejidad).
4. **Activar MFA TOTP Obligatorio:**
   * Aparecerá un código QR en pantalla.
   * Abre **Google Authenticator**, **Microsoft Authenticator** o **Authy** en tu teléfono y escanea el código QR.
   * Ingresa el código numérico de 6 dígitos que genera la app para confirmar la vinculación.
5. **Guardar Códigos de Respaldo:**
   * Al completar el acceso, genera y guarda en un lugar seguro tus códigos de respaldo de un solo uso por si extravías el teléfono.
6. **Personalizar la Iglesia en el CMS:**
   * Entra a **Panel Admin → CMS → 2.1 Identidad y Estilo**.
   * Configura el nombre de la iglesia, ciudad, lema, paleta de colores y logotipo (`/logo.png` o subido a la Biblioteca de Archivos) y haz clic en **Guardar Identidad y Estilo**.

---

## 7. Conectar tu Dominio Personalizado en Amplify (Opcional)

1. En AWS Amplify, ve a **Hosting → Custom domains → Add domain**.
2. Escribe tu dominio (ej. `tudominio.org`) y elige si deseas mapear el dominio raíz (`tudominio.org`) y el subdominio `www` hacia la rama `main`.
3. Amplify te mostrará dos registros DNS (`CNAME` de validación SSL y `CNAME` / `ANAME` de destino de CloudFront) que deberás agregar en tu panel de Cloudflare (ver guía de Cloudflare).