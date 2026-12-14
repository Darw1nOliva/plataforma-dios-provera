import fs from 'node:fs';
import path from 'node:path';

export interface AmplifyOutputsShape {
  auth?: {
    user_pool_id?: string;
    user_pool_client_id?: string;
    identity_pool_id?: string;
    aws_region?: string;
  };
  [key: string]: unknown;
}

export type AmplifyOutputsData = AmplifyOutputsShape | null;

export function getAmplifyServerOutputs(): AmplifyOutputsData {
  try {
    const filePath = path.join(process.cwd(), 'amplify_outputs.json');
    if (!fs.existsSync(filePath)) return null;

    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as AmplifyOutputsShape;

    const hasCognitoAuth = Boolean(
      parsed?.auth?.user_pool_id && parsed?.auth?.user_pool_client_id
    );

    return hasCognitoAuth ? parsed : null;
  } catch {
    return null;
  }
}