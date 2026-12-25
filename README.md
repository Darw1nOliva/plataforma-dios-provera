# Plataforma Institucional Segura — Iglesia Dios Proveerá

Aplicación web institucional *full-stack* construida con **Next.js (App Router + TypeScript + Tailwind CSS)** y **AWS Amplify Gen 2**, diseñada bajo arquitectura **Zero-Trust** con control de acceso basado en roles y atributos (**RBAC + ABAC**), doble factor de autenticación obligatorio (**MFA TOTP**), sanitización de archivos en cuarentena, gestión de contenidos (**CMS**) y gobernanza departamental.

## 1. Arquitectura y Módulos Consolidados

### Seguridad e Infraestructura (`amplify/`)

* **Amazon Cognito (`amplify/auth/resource.ts` + `amplify/backend.ts`):**

  * Inicio de sesión nativo SRP con **MFA TOTP obligatorio** (`mode: 'REQUIRED'`) para todos los usuarios.

  * Auto-registro público deshabilitado (`allowAdminCreateUserOnly: true`), prevención de enumeración de usuarios y contraseñas de mínimo 12 caracteres con complejidad estricta.

  * **6 Roles Base:** `SA` (Super Administrador), `ADM` (Administrador), `LIDER` (Líder de Ministerio/Departamento), `OP` (Operador), `AUD` (Auditor de solo lectura) y `MIEM` (Miembro).

  * **Capacidades Transversales (ABAC):** `✦ FIN` (Contabilidad departamental), `✦ ACT` (Informes de actividades), `✦ MED` (Medios y biblioteca pública) y `✦ TES-G` (Tesorería general).

* **Base de Datos Zero-Trust (`amplify/data/resource.ts`):**

  * Esquema en Amazon DynamoDB + AWS AppSync con aislamiento por grupos y propietarios (`UserProfile`, `SiteSettings`, `Ministry`, `Leader`, `NewsItem`, `ServiceSchedule`, `DepartmentFinanceEntry`, `ActivityReport`, `StoredFile`, `FileFolder`, `FileReference`) y bitácora inmutable `SecurityAuditLog` (*append-only*).

* **Almacenamiento y Sanitización (`amplify/storage/resource.ts` + Lambdas):**

  * Flujo de cuarentena (`quarantine/`) con validación binaria (*Magic Bytes*), bloqueo de vectores XSS y re-codificación `sharp` hacia `media-clean/`.

  * **Administrador Centralizado de Archivos** con carpetas, control de visibilidad (`PUBLIC_PORTAL` vs. `PRIVATE` con URLs firmadas temporales) y rastreo de referencias activas.

* **Notificaciones Transaccionales (`amplify/functions/cloudflare-mailer/`):**

  * Integración vía REST API con **Cloudflare Email Service** usando secretos administrados en AWS Amplify Secrets Manager.

### Portal Público y Panel Administrativo (`src/`)

* **Portal Público Dinámico (`/`):** Hero institucional, horarios de culto, ministerios, liderazgo, noticias recientes, datos de contacto/WhatsApp y soporte de tema **Rojo Brasa Nocturno** y **Modo Claro Editorial** (`v8.7`).

* **Panel Administrativo (`/admin`):**

  * **CMS Institucional:** Personalización completa de identidad (nombre, ciudad, lema, bienvenida, paleta de 6 colores, tipografías y logotipo local o en S3), horarios, líderes, ministerios y noticias.

  * **Gestión de Usuarios (`/admin/usuarios`):** Creación y administración de cuentas, roles, departamentos y permisos transversales (`SA` / `ADM`).

  * **Gobernanza Departamental:** Registro contable con segregación de funciones (`OP` crea borrador → `LIDER`/`ADM` valida) e informes de actividades de 9 secciones.

  * **Biblioteca de Archivos (`/admin/archivos`):** Carga, organización y reutilización segura de imágenes, PDFs y CSVs en todos los formularios mediante `EntityFileField`.

## 2. Requisitos Previos

1. **Node.js 20+** y **npm 10+**.

2. **Cuenta de AWS** con permisos para desplegar recursos de AWS Amplify Gen 2 (Cognito, AppSync, DynamoDB, S3, Lambda, IAM).

3. **Cuenta de Cloudflare** con un dominio activo (para DNS, WAF, Turnstile y *Cloudflare Email Sending*).

## 3. Variables de Entorno y Secretos (Amplify y Local)

El proyecto separa estrictamente los **Secretos de Backend** (que nunca salen de AWS) de las **Variables de Entorno de Compilación**. Nunca subas archivos `.env` con credenciales al repositorio.

### A. Secretos de Backend (AWS Amplify Secrets Manager)

Estos valores son consumidos exclusivamente por las funciones Lambda en el servidor:

| Nombre del Secreto | Uso | Dónde obtenerlo | 
| ----- | ----- | ----- | 
| `CLOUDFLARE_ACCOUNT_ID` | Identificador de cuenta para envío de correos | Panel de Cloudflare → Vista general del dominio (barra derecha) | 
| `CLOUDFLARE_EMAIL_API_TOKEN` | Token con permiso `Account -> Email Sending -> Edit` | Cloudflare → *My Profile → API Tokens* | 
| `TURNSTILE_SECRET_KEY` *(opcional)* | Validación en servidor del captcha anti-bots | Cloudflare → *Turnstile → Widget Settings* | 

* **Configurar en desarrollo local (`ampx sandbox`):**

  ```
  npx ampx sandbox secret set CLOUDFLARE_ACCOUNT_ID
  npx ampx sandbox secret set CLOUDFLARE_EMAIL_API_TOKEN
  
  ```

* **Configurar en producción (AWS Amplify Hosting):**
  Ve a **Hosting → Secrets** en la consola de Amplify y registra cada secreto antes de ejecutar el *build*.

### B. Variables de Entorno en Amplify Hosting (`Environment variables`)

Configúralas en **AWS Amplify Hosting → Environment variables** (y en tu archivo local `.env.local` para desarrollo):

| Variable | Ejemplo / Formato | Obligatoria | Descripción | 
| ----- | ----- | ----- | ----- | 
| `AMPLIFY_BACKEND_STACK` | `amplify-plataformadiosprovera-...-sandbox-...` | Condicional | Nombre del stack de CloudFormation del backend existente cuando la rama reutiliza un backend/sandbox ya desplegado para generar `amplify_outputs.json`. Si la rama despliega su propio backend dedicado con `pipeline-deploy`, no es necesaria. | 
| `NEXT_PUBLIC_SITE_URL` | `https://tudominio.org` | Recomendada | URL pública canónica del portal para enlaces institucionales, metadatos SEO y redirecciones (verificar que comience exactamente con `NEXT_PUBLIC_`). | 
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | `0x4AA...` | Opcional | Llave pública del widget anti-bots de Cloudflare Turnstile para formularios públicos (puede dejarse configurada aunque el widget aún no esté activo). | 

### C. Archivo de Configuración Generado (`amplify_outputs.json`)

* **No lo edites manualmente ni lo subas a Git** (está excluido en `.gitignore`).

* En local, `npx ampx sandbox` lo genera automáticamente en la raíz con los endpoints reales de Cognito, AppSync y S3.

* En la nube, AWS Amplify Hosting lo genera automáticamente durante el despliegue a partir del stack indicado en `AMPLIFY_BACKEND_STACK` o mediante `npx ampx pipeline-deploy` en `amplify.yml`.

## 4. Instalación y Despliegue Inicial (Para Nuevas Iglesias)

### Paso 1: Clonar e instalar dependencias

```
git clone https://github.com/Darw1nOliva/plataforma-dios-provera.git
cd plataforma-dios-provera
npm install

```

### Paso 2: Personalizar el remitente de correo

Antes de desplegar, actualiza el correo remitente y el nombre de la iglesia en `amplify/functions/cloudflare-mailer/resource.ts`:

```
MAIL_FROM_ADDRESS: 'notificaciones@tudominio.org',
MAIL_FROM_NAME: 'Nombre de Tu Iglesia',

```

*(Asegúrate de haber completado el onboarding de ese dominio en **Cloudflare → Email Service → Email Sending**).*

### Paso 3: Desplegar el Backend y Frontend en AWS

* **Para pruebas locales:**

  ```
  npx ampx sandbox
  
  ```

  *(En otra terminal, ejecuta `npm run dev` para iniciar Next.js en `http://localhost:3000`).*

* **Para producción en AWS Amplify Hosting:**

  1. Conecta este repositorio en **AWS Amplify → Create new app**.

  2. Selecciona la rama **`main`** (o `dev`).

  3. Registra los **Secretos** y **Variables de Entorno** indicados en la Sección 3.

  4. Ejecuta el despliegue; Amplify detectará `amplify.yml` y aprovisionará toda la infraestructura en AWS.

## 5. Configuración del Primer Super Administrador (`SA`)

Dado que el auto-registro público está bloqueado por seguridad, el primer usuario administrador debe crearse desde la consola de AWS:

1. Abre **Amazon Cognito → User Pools** y selecciona el pool generado por Amplify.

2. En **Users → Create user**, registra el correo y nombre completo del administrador principal con una contraseña temporal segura (mínimo 12 caracteres, mayúsculas, minúsculas, número y símbolo).

3. Entra a la pestaña **Groups**, selecciona el grupo **`SA`** y agrega al usuario recién creado.

4. Ingresa a `https://<tu-dominio>/admin/login`, inicia sesión con la contraseña temporal, define tu contraseña definitiva y escanea el código QR con tu aplicación autenticadora (**Google Authenticator**, **Microsoft Authenticator** o **Authy**) para activar el **MFA TOTP obligatorio**.

5. **Guarda tus Códigos de Respaldo:** Al finalizar la vinculación TOTP, descarga o guarda en un lugar seguro los códigos de respaldo de un solo uso por si llegas a perder tu teléfono.

## 6. Personalización de Marca Blanca (Sin Tocar Código)

Una vez dentro de `/admin`:

1. **Identidad Visual (`/admin` → CMS → 2.1 Identidad y Estilo):**

   * Configura el nombre de la iglesia, ciudad, lema institucional, título de bienvenida, paleta de 6 colores y tipografías.

   * **Logotipo:** Puedes subirlo a la Biblioteca de Archivos o colocar el archivo en `public/logo.png` dentro del repositorio y escribir `public/logo.png` (o `/logo.png`) en el campo de logotipo para servirlo directamente desde el CDN sin latencia.

2. **Estructura Ministerial y Horarios:**

   * Crea tus ministerios, líderes, horarios de reunión y noticias desde las pestañas del CMS.

3. **Equipo de Trabajo (`/admin/usuarios`):**

   * Crea las cuentas de administradores (`ADM`), líderes (`LIDER`), operadores (`OP`) y auditores (`AUD`), asignándoles su departamento y capacidades (`✦ FIN`, `✦ ACT`, `✦ MED`, `✦ TES-G`).

### Adaptación Regional (Si la iglesia está fuera de Honduras)

Por defecto, el sistema utiliza Lempiras (`HNL` / `L.`) y la zona horaria `America/Tegucigalpa`. Para adaptarlo a otro país, ajusta las constantes en:

* `src/lib/security/formatters.ts` (`APP_LOCALE`, `APP_TIMEZONE`, `APP_CURRENCY`).

* `amplify/data/resource.ts` (valores por defecto de `currencyCode`, `currencySymbol` y `timezone` en `SiteSettings`).

## 7. Comandos Útiles de Verificación

```
# Verificar tipos de TypeScript en todo el proyecto
npx tsc --noEmit

# Ejecutar reglas de calidad y estilo ESLint
npm run lint

# Compilar versión de producción localmente
npm run build

```