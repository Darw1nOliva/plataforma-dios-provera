import { PublicPortalView } from '@/components/public/PublicPortalView';
import { fetchPublicPortalDataServer } from '@/lib/cms/server-fetch';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function HomePage() {
  const { settings, schedules, leaders, ministries, news } =
    await fetchPublicPortalDataServer();

  return (
    <PublicPortalView
      settings={settings}
      schedules={schedules}
      leaders={leaders}
      ministries={ministries}
      news={news}
    />
  );
}