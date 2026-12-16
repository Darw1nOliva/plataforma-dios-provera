export interface SendEmailPayload {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}

export interface MailerResult {
  ok: boolean;
  messageId?: string;
  errorCode?: number;
  errorMessage?: string;
}

interface CloudflareEmailApiResponse {
  success?: boolean;
  result?: {
    message_id?: string;
    delivered?: string[];
    queued?: string[];
    permanent_bounces?: string[];
    suppressed_recipients?: string[];
  };
  errors?: Array<{ code?: number; message?: string }>;
}

/**
 * Envía correos institucionales mediante Cloudflare Email Service (API v4).
 * Devuelve errores estructurados sin lanzar excepciones no controladas ni exponer secretos.
 */
export async function sendCloudflareEmail(payload: SendEmailPayload): Promise<MailerResult> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_EMAIL_API_TOKEN?.trim();
  const fromAddress = process.env.MAIL_FROM_ADDRESS?.trim();
  const fromName = process.env.MAIL_FROM_NAME?.trim() || 'Iglesia Dios Proveerá';

  if (!accountId || !apiToken || !fromAddress) {
    console.error('[CLOUDFLARE_MAILER_CONFIG_MISSING]', {
      hasAccountId: Boolean(accountId),
      hasApiToken: Boolean(apiToken),
      hasFromAddress: Boolean(fromAddress),
    });
    return {
      ok: false,
      errorCode: 500,
      errorMessage: 'Faltan variables o secretos de Cloudflare Email Service en la Lambda.',
    };
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/send`;

  const requestBody: Record<string, unknown> = {
    from: { address: fromAddress, name: fromName },
    to: payload.to,
    subject: payload.subject.slice(0, 200),
    html: payload.html,
    text: payload.text,
    headers: {
      'X-Platform-Origin': 'Iglesia-Dios-Provera-Amplify',
    },
  };

  if (payload.replyTo) {
    requestBody.reply_to = payload.replyTo;
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    });
  } catch (networkErr) {
    const message = networkErr instanceof Error ? networkErr.message : 'Error de red';
    console.error('[CLOUDFLARE_MAILER_NETWORK_ERROR]', { message });
    return {
      ok: false,
      errorCode: 0,
      errorMessage: `No se pudo conectar con Cloudflare Email Service: ${message}`,
    };
  }

  const rawText = await response.text();
  let data: CloudflareEmailApiResponse = {};
  try {
    data = rawText ? (JSON.parse(rawText) as CloudflareEmailApiResponse) : {};
  } catch {
    console.error('[CLOUDFLARE_MAILER_NON_JSON_RESPONSE]', {
      httpStatus: response.status,
      preview: rawText.slice(0, 200),
    });
    return {
      ok: false,
      errorCode: response.status,
      errorMessage: `Respuesta inesperada de Cloudflare (HTTP ${response.status}).`,
    };
  }

  if (!response.ok || !data.success) {
    const firstErr = data.errors?.[0];
    const errorCode = firstErr?.code ?? response.status;
    const errorMessage =
      firstErr?.message ?? `Error al enviar correo con Cloudflare Email Service (HTTP ${response.status}).`;

    // Log seguro en CloudWatch (jamás imprime tokens, contraseñas temporales ni cuerpo del correo)
    console.error('[CLOUDFLARE_MAILER_ERROR]', {
      httpStatus: response.status,
      errorCode,
      errorMessage,
    });

    return {
      ok: false,
      errorCode,
      errorMessage,
    };
  }

  // Verificar si el destinatario rebotó o fue suprimido aunque la API devolviera 200 OK
  const delivered = data.result?.delivered ?? [];
  const queued = data.result?.queued ?? [];
  const bounced = data.result?.permanent_bounces ?? [];
  const suppressed = data.result?.suppressed_recipients ?? [];

  if (delivered.length === 0 && queued.length === 0 && (bounced.length > 0 || suppressed.length > 0)) {
    const reason =
      suppressed.length > 0
        ? 'Destinatario en lista de supresión de Cloudflare.'
        : 'Rebote permanente reportado por Cloudflare.';

    console.warn('[CLOUDFLARE_MAILER_UNDELIVERED]', {
      bouncedCount: bounced.length,
      suppressedCount: suppressed.length,
    });

    return {
      ok: false,
      errorCode: 10205,
      errorMessage: reason,
    };
  }

  return {
    ok: true,
    messageId: data.result?.message_id,
  };
}

export const handler = async (event: SendEmailPayload): Promise<MailerResult> => {
  return sendCloudflareEmail(event);
};