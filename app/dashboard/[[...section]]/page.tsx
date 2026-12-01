import { redirect } from 'next/navigation';
import { settingsSections } from '@/lib/workspace-navigation';

// The persistent dashboard layout renders the section selected by usePathname.
// Settings has no page of its own: it opens on its first tab.
export default async function Page({ params }: { params: Promise<{ section?: string[] }> }) {
    const { section } = await params;
    if (section?.length === 1 && section[0] === 'settings') redirect(settingsSections[0].href);
    return null;
}
