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

export async function sendCloudflareEmail(payload: SendEmailPayload): Promise<MailerResult> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_EMAIL_API_TOKEN;
  const fromAddress = process.env.MAIL_FROM_ADDRESS;
  const fromName = process.env.MAIL_FROM_NAME || 'Iglesia Dios Proveerá';

  if (!accountId || !apiToken || !fromAddress) {
    throw new Error('Faltan variables secretas de Cloudflare Email Service en Amplify.');
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/send`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: { address: fromAddress, name: fromName },
      to: payload.to,
      reply_to: payload.replyTo,
      subject: payload.subject.slice(0, 200),
      html: payload.html,
      text: payload.text,
      headers: {
        'X-Platform-Origin': 'Iglesia-Dios-Provera-Amplify',
      },
    }),
  });

  const data = (await response.json()) as {
    success?: boolean;
    result?: { message_id?: string };
    errors?: Array<{ code: number; message: string }>;
  };

  if (!response.ok || !data.success) {
    const firstErr = data.errors?.[0];
    return {
      ok: false,
      errorCode: firstErr?.code ?? response.status,
      errorMessage: firstErr?.message ?? 'Error al enviar correo con Cloudflare Email Service.',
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
