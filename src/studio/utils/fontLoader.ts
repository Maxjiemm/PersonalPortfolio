import '@fontsource/oswald/latin-400.css';
import '@fontsource/oswald/latin-500.css';
import '@fontsource/oswald/latin-600.css';
import '@fontsource/oswald/latin-700.css';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-sans/latin-700.css';
import {
  IDE_FONT_FAMILIES,
  PERSONAL_FONT_FAMILIES,
  type TextFontFamily,
  type TextWeight,
} from '../store/editorStore';

const WEIGHTS: TextWeight[] = [400, 500, 600, 700];

const IDE_FONT_SPECS = IDE_FONT_FAMILIES.flatMap((family) =>
  WEIGHTS.map((weight) => `${weight} 16px "${family}"`),
);

const PERSONAL_GOOGLE_FONTS_HREF =
  'https://fonts.googleapis.com/css2?' +
  [
    'family=Cormorant+Garamond:wght@400;500;600;700',
    'family=Playfair+Display:wght@400;500;600;700',
    'family=Bodoni+Moda:wght@400;500;600;700',
    'family=Cinzel:wght@400;500;600;700',
    'family=Manrope:wght@400;500;600;700',
    'family=Fraunces:wght@400;500;600;700',
    'family=Syne:wght@400;500;600;700',
    'family=Bricolage+Grotesque:wght@400;500;600;700',
    'family=Caveat:wght@400;500;600;700',
    'family=Fredoka:wght@400;500;600;700',
    'family=Silkscreen:wght@400;700',
  ].join('&') +
  '&display=swap';

const PERSONAL_STYLESHEET_ID = 'slide-studio-personal-fonts';

export function injectPersonalFontsStylesheet(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(PERSONAL_STYLESHEET_ID)) return;
  const link = document.createElement('link');
  link.id = PERSONAL_STYLESHEET_ID;
  link.rel = 'stylesheet';
  link.href = PERSONAL_GOOGLE_FONTS_HREF;
  document.head.appendChild(link);
}

export async function ensureFontLoaded(
  fontFamily: TextFontFamily,
  fontWeight: TextWeight = 400,
): Promise<void> {
  injectPersonalFontsStylesheet();
  try {
    await document.fonts.load(`${fontWeight} 16px "${fontFamily}"`);
    await document.fonts.ready;
  } catch {
    // Allow graceful fallback if offline or font network fetch fails.
  }
}

export async function ensureEditorFonts(extraFamilies: TextFontFamily[] = []): Promise<void> {
  injectPersonalFontsStylesheet();

  await Promise.all(IDE_FONT_SPECS.map((font) => document.fonts.load(font)));

  const uniqueExtras = Array.from(new Set(extraFamilies));
  if (uniqueExtras.length > 0) {
    await Promise.allSettled(
      uniqueExtras.flatMap((family) =>
        WEIGHTS.map((weight) => document.fonts.load(`${weight} 16px "${family}"`)),
      ),
    );
  }

  await document.fonts.ready;

  // Warm up personal fonts in the background without blocking editor startup.
  void Promise.allSettled(
    PERSONAL_FONT_FAMILIES.map((family) => document.fonts.load(`400 16px "${family}"`)),
  );

  const missingFonts = IDE_FONT_SPECS.filter((font) => !document.fonts.check(font));
  if (missingFonts.length > 0) {
    throw new Error(`Could not load the editor fonts: ${missingFonts.join(', ')}`);
  }
}
