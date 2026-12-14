import { defineFunction } from '@aws-amplify/backend';

export const imageSanitizer = defineFunction({
  name: 'image-sanitizer',
  entry: './handler.ts',
  timeoutSeconds: 30,
  memoryMB: 1024,
});
