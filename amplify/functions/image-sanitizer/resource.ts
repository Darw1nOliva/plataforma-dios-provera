import { defineFunction } from '@aws-amplify/backend';

export const imageSanitizer = defineFunction({
  name: 'image-sanitizer',
  entry: './handler.ts',
  runtime: 24,
  resourceGroupName: 'storage', // Obligatorio para triggers S3 en Amplify Gen 2
  timeoutSeconds: 30,
  memoryMB: 1024,
});