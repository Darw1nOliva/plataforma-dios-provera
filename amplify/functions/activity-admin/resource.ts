import { defineFunction } from '@aws-amplify/backend';

export const activityAdmin = defineFunction({
  name: 'activity-admin',
  entry: './handler.ts',
  runtime: 20,
  timeoutSeconds: 20,
});