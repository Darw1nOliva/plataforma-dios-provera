import { defineStorage } from '@aws-amplify/backend';
import { imageSanitizer } from '../functions/image-sanitizer/resource';

export const storage = defineStorage({
  name: 'iglesiaMediaBucket',
  access: (allow) => ({
    'quarantine/*': [
      allow.groups(['SA', 'ADM', 'LIDER', 'OP']).to(['write']),
      allow.resource(imageSanitizer).to(['read', 'delete']),
    ],
    'media-clean/*': [
      allow.guest.to(['read']),
      allow.authenticated.to(['read']),
      allow.groups(['SA', 'ADM']).to(['delete']),
      allow.resource(imageSanitizer).to(['write']),
    ],
  }),
  triggers: {
    onUpload: imageSanitizer,
  },
});
