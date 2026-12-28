import { Layers, Route, type LucideIcon } from 'lucide-react';

export interface PersonalAppEntry {
  id: string;
  name: string;
  route: string;
  description: string;
  icon: LucideIcon;
  tags: string[];
  status: 'live' | 'soon';
  accentLight: string;
  accentDark: string;
}

/**
 * Single registry for all personal & friends-only web apps under /apps.
 * To add a new app later:
 * 1. Add an entry here.
 * 2. Register its lazy route inside src/App.tsx under /apps/<id>.
 */
export const PERSONAL_APPS: PersonalAppEntry[] = [
  {
    id: 'studio',
    name: 'Slide Studio',
    route: '/apps/studio',
    description:
      'Browser-based Instagram carousel builder with seamless multi-slide grids, creative frames (Polaroids, AirDrop, CAPTCHA, Minecraft HUD), HEIC support, and feed preview.',
    icon: Layers,
    tags: ['Carousel', 'Personal & Pro', 'HEIC'],
    status: 'live',
    accentLight: 'bg-[#F3EFE9] text-[#181715]',
    accentDark: 'dark:bg-[#1E1E22] dark:text-[#F5F3EE]',
  },
  {
    id: 'route',
    name: 'Route Studio',
    route: '/apps/route',
    description:
      'Turn phone GPS Timeline exports (Google Maps JSON or GPX) — or a manual stop list — into smooth animated travel videos and map snapshots right in the browser.',
    icon: Route,
    tags: ['GPS Timeline', 'GPX', 'Video Export'],
    status: 'live',
    accentLight: 'bg-[#F3EFE9] text-[#181715]',
    accentDark: 'dark:bg-[#1E1E22] dark:text-[#F5F3EE]',
  },
];
