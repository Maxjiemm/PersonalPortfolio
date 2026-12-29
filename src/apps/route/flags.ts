export const COUNTRY_NAME_TO_CODE: Record<string, string> = {
  // Netherlands & Benelux
  netherlands: 'NL',
  'the netherlands': 'NL',
  belgium: 'BE',
  luxembourg: 'LU',

  // Western & Central Europe
  germany: 'DE',
  switzerland: 'CH',
  liechtenstein: 'LI',
  austria: 'AT',
  france: 'FR',
  monaco: 'MC',
  italy: 'IT',
  spain: 'ES',
  portugal: 'PT',
  andorra: 'AD',
  'united kingdom': 'GB',
  uk: 'GB',
  'great britain': 'GB',
  ireland: 'IE',
  czechia: 'CZ',
  'czech republic': 'CZ',
  slovakia: 'SK',
  hungary: 'HU',
  poland: 'PL',

  // Nordics & Baltics
  denmark: 'DK',
  sweden: 'SE',
  norway: 'NO',
  finland: 'FI',
  iceland: 'IS',
  estonia: 'EE',
  latvia: 'LV',
  lithuania: 'LT',

  // Balkans, Southern & Eastern Europe
  slovenia: 'SI',
  croatia: 'HR',
  'bosnia and herzegovina': 'BA',
  montenegro: 'ME',
  serbia: 'RS',
  albania: 'AL',
  romania: 'RO',
  bulgaria: 'BG',
  greece: 'GR',
  turkey: 'TR',
  'türkiye': 'TR',
  cyprus: 'CY',
  malta: 'MT',
  ukraine: 'UA',
  russia: 'RU',
  'russian federation': 'RU',

  // Special regions
  'canary islands': 'IC',

  // Global hubs
  'united states': 'US',
  'united states of america': 'US',
  usa: 'US',
  canada: 'CA',
  japan: 'JP',
  'south korea': 'KR',
  'republic of korea': 'KR',
  thailand: 'TH',
  singapore: 'SG',
  uae: 'AE',
  'united arab emirates': 'AE',
  australia: 'AU',
  egypt: 'EG',
  morocco: 'MA',
  'south africa': 'ZA',
  brazil: 'BR',
  mexico: 'MX',
};

function clipRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function hStripes(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  colors: string[],
  ratios?: number[]
) {
  const total = ratios ? ratios.reduce((a, b) => a + b, 0) : colors.length;
  let curY = y;
  colors.forEach((color, idx) => {
    const sh = h * ((ratios ? ratios[idx] : 1) / total);
    ctx.fillStyle = color;
    ctx.fillRect(x, curY, w, sh + 0.5);
    curY += sh;
  });
}

function vStripes(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  colors: string[]
) {
  const sw = w / colors.length;
  colors.forEach((color, idx) => {
    ctx.fillStyle = color;
    ctx.fillRect(x + sw * idx, y, sw + 0.5, h);
  });
}

function drawNordicCross(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bg: string,
  crossColor: string,
  outlineColor?: string
) {
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  const cx = x + w * 0.36;
  const cy = y + h * 0.5;
  if (outlineColor) {
    ctx.fillStyle = outlineColor;
    ctx.fillRect(cx - h * 0.17, y, h * 0.34, h);
    ctx.fillRect(x, cy - h * 0.17, w, h * 0.34);
  }
  ctx.fillStyle = crossColor;
  ctx.fillRect(cx - h * 0.095, y, h * 0.19, h);
  ctx.fillRect(x, cy - h * 0.095, w, h * 0.19);
}

/**
 * Draws a crisp Canvas 2D vector mini-flag clipped inside a rounded rectangle.
 * Includes the Canary Islands ('IC') flag (White | Blue | Yellow vertical tricolor).
 */
export function drawMiniFlag(
  ctx: CanvasRenderingContext2D,
  rawCode: string,
  x: number,
  y: number,
  w: number,
  h: number,
  radius?: number
): void {
  const code = rawCode.trim().toUpperCase();
  const r = radius ?? Math.max(2, h * 0.18);

  ctx.save();
  clipRoundedRect(ctx, x, y, w, h, r);
  ctx.clip();

  switch (code) {
    // Canary Islands (White | Blue | Yellow)
    case 'IC':
      vStripes(ctx, x, y, w, h, ['#FFFFFF', '#0768A9', '#FFCC00']);
      break;

    // Western Europe & Benelux
    case 'NL':
      hStripes(ctx, x, y, w, h, ['#AE1C28', '#FFFFFF', '#21468B']);
      break;
    case 'BE':
      vStripes(ctx, x, y, w, h, ['#000000', '#FDDA24', '#EF3340']);
      break;
    case 'LU':
      hStripes(ctx, x, y, w, h, ['#EA141D', '#FFFFFF', '#51ADDA']);
      break;
    case 'DE':
      hStripes(ctx, x, y, w, h, ['#000000', '#DD0000', '#FFCE00']);
      break;
    case 'FR':
      vStripes(ctx, x, y, w, h, ['#002395', '#FFFFFF', '#ED2939']);
      break;
    case 'MC':
      hStripes(ctx, x, y, w, h, ['#CE1126', '#FFFFFF']);
      break;
    case 'IT':
      vStripes(ctx, x, y, w, h, ['#009246', '#FFFFFF', '#CE2B37']);
      break;
    case 'IE':
      vStripes(ctx, x, y, w, h, ['#169B62', '#FFFFFF', '#FF883E']);
      break;
    case 'AD':
      vStripes(ctx, x, y, w, h, ['#10069F', '#FEDD00', '#D50032']);
      break;
    case 'ES':
      hStripes(ctx, x, y, w, h, ['#AA151B', '#F1BF00', '#AA151B'], [1, 2, 1]);
      ctx.fillStyle = '#AA151B';
      ctx.fillRect(x + w * 0.2, y + h * 0.36, w * 0.14, h * 0.28);
      break;
    case 'PT':
      ctx.fillStyle = '#006600';
      ctx.fillRect(x, y, w * 0.4, h);
      ctx.fillStyle = '#FF0000';
      ctx.fillRect(x + w * 0.4, y, w * 0.6, h);
      ctx.fillStyle = '#FFCC00';
      ctx.beginPath();
      ctx.arc(x + w * 0.4, y + h * 0.5, h * 0.18, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'CH':
      ctx.fillStyle = '#DA291C';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x + w * 0.5 - h * 0.095, y + h * 0.2, h * 0.19, h * 0.6);
      ctx.fillRect(x + w * 0.5 - h * 0.3, y + h * 0.5 - h * 0.095, h * 0.6, h * 0.19);
      break;
    case 'LI':
      hStripes(ctx, x, y, w, h, ['#002B7F', '#CE1126']);
      ctx.fillStyle = '#FFCE00';
      ctx.beginPath();
      ctx.arc(x + w * 0.22, y + h * 0.28, h * 0.1, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'AT':
      hStripes(ctx, x, y, w, h, ['#ED2939', '#FFFFFF', '#ED2939']);
      break;
    case 'GB': {
      ctx.fillStyle = '#012169';
      ctx.fillRect(x, y, w, h);
      // White diagonals
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = h * 0.24;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y + h);
      ctx.moveTo(x + w, y);
      ctx.lineTo(x, y + h);
      ctx.stroke();
      // Red diagonals
      ctx.strokeStyle = '#C8102E';
      ctx.lineWidth = h * 0.11;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y + h);
      ctx.moveTo(x + w, y);
      ctx.lineTo(x, y + h);
      ctx.stroke();
      // White cross
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x + w * 0.5 - h * 0.16, y, h * 0.32, h);
      ctx.fillRect(x, y + h * 0.5 - h * 0.16, w, h * 0.32);
      // Red cross
      ctx.fillStyle = '#C8102E';
      ctx.fillRect(x + w * 0.5 - h * 0.095, y, h * 0.19, h);
      ctx.fillRect(x, y + h * 0.5 - h * 0.095, w, h * 0.19);
      break;
    }

    // Nordics
    case 'DK':
      drawNordicCross(ctx, x, y, w, h, '#C60C30', '#FFFFFF');
      break;
    case 'SE':
      drawNordicCross(ctx, x, y, w, h, '#006AA7', '#FECC00');
      break;
    case 'NO':
      drawNordicCross(ctx, x, y, w, h, '#BA0C2F', '#00205B', '#FFFFFF');
      break;
    case 'FI':
      drawNordicCross(ctx, x, y, w, h, '#FFFFFF', '#003580');
      break;
    case 'IS':
      drawNordicCross(ctx, x, y, w, h, '#02529C', '#DC1E35', '#FFFFFF');
      break;

    // Central, Southern & Eastern Europe
    case 'SI':
      hStripes(ctx, x, y, w, h, ['#FFFFFF', '#005CE6', '#ED1C24']);
      ctx.fillStyle = '#005CE6';
      ctx.fillRect(x + w * 0.16, y + h * 0.2, w * 0.18, h * 0.26);
      break;
    case 'HR':
      hStripes(ctx, x, y, w, h, ['#FF0000', '#FFFFFF', '#171796']);
      ctx.fillStyle = '#FF0000';
      ctx.fillRect(x + w * 0.42, y + h * 0.25, w * 0.16, h * 0.34);
      break;
    case 'CZ':
      hStripes(ctx, x, y, w, h, ['#FFFFFF', '#D7141A']);
      ctx.fillStyle = '#11457E';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.46, y + h * 0.5);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      ctx.fill();
      break;
    case 'SK':
      hStripes(ctx, x, y, w, h, ['#FFFFFF', '#0B4EA2', '#EE1C25']);
      ctx.fillStyle = '#EE1C25';
      ctx.fillRect(x + w * 0.18, y + h * 0.24, w * 0.18, h * 0.42);
      break;
    case 'HU':
      hStripes(ctx, x, y, w, h, ['#CD2A3E', '#FFFFFF', '#436F4D']);
      break;
    case 'PL':
      hStripes(ctx, x, y, w, h, ['#FFFFFF', '#DC143C']);
      break;
    case 'RO':
      vStripes(ctx, x, y, w, h, ['#002B7F', '#FCD116', '#CE1126']);
      break;
    case 'BG':
      hStripes(ctx, x, y, w, h, ['#FFFFFF', '#00966E', '#D62612']);
      break;
    case 'RS':
      hStripes(ctx, x, y, w, h, ['#C6363C', '#0C4076', '#FFFFFF']);
      break;
    case 'BA':
      ctx.fillStyle = '#002395';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#FECB00';
      ctx.beginPath();
      ctx.moveTo(x + w * 0.26, y);
      ctx.lineTo(x + w * 0.78, y);
      ctx.lineTo(x + w * 0.78, y + h);
      ctx.closePath();
      ctx.fill();
      break;
    case 'ME':
      ctx.fillStyle = '#C40308';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#D4AF37';
      ctx.lineWidth = Math.max(1, h * 0.1);
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
      break;
    case 'AL':
      ctx.fillStyle = '#E41E20';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#111111';
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.22, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'GR': {
      const sCount = 9;
      for (let i = 0; i < sCount; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#0D5EAF' : '#FFFFFF';
        ctx.fillRect(x, y + (h / sCount) * i, w, h / sCount + 0.5);
      }
      ctx.fillStyle = '#0D5EAF';
      ctx.fillRect(x, y, w * 0.42, (h / sCount) * 5);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x + w * 0.17, y, w * 0.08, (h / sCount) * 5);
      ctx.fillRect(x, y + (h / sCount) * 2, w * 0.42, h / sCount);
      break;
    }
    case 'TR':
      ctx.fillStyle = '#E30A17';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(x + w * 0.42, y + h * 0.5, h * 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#E30A17';
      ctx.beginPath();
      ctx.arc(x + w * 0.48, y + h * 0.5, h * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(x + w * 0.63, y + h * 0.5, h * 0.075, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'CY':
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#D57800';
      ctx.beginPath();
      ctx.ellipse(x + w * 0.5, y + h * 0.46, w * 0.22, h * 0.16, -0.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'MT':
      vStripes(ctx, x, y, w, h, ['#FFFFFF', '#CF142B']);
      break;
    case 'UA':
      hStripes(ctx, x, y, w, h, ['#005BBB', '#FFD500']);
      break;
    case 'RU':
      hStripes(ctx, x, y, w, h, ['#FFFFFF', '#0039A6', '#D52B1E']);
      break;
    case 'EE':
      hStripes(ctx, x, y, w, h, ['#0072CE', '#000000', '#FFFFFF']);
      break;
    case 'LV':
      hStripes(ctx, x, y, w, h, ['#9E3039', '#FFFFFF', '#9E3039'], [2, 1, 2]);
      break;
    case 'LT':
      hStripes(ctx, x, y, w, h, ['#FDB913', '#006A44', '#C1272D']);
      break;

    // Global hubs
    case 'US': {
      for (let i = 0; i < 7; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#B22234' : '#FFFFFF';
        ctx.fillRect(x, y + (h / 7) * i, w, h / 7 + 0.5);
      }
      ctx.fillStyle = '#3C3B6E';
      ctx.fillRect(x, y, w * 0.44, h * 0.56);
      break;
    }
    case 'CA':
      ctx.fillStyle = '#FF0000';
      ctx.fillRect(x, y, w * 0.25, h);
      ctx.fillRect(x + w * 0.75, y, w * 0.25, h);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x + w * 0.25, y, w * 0.5, h);
      ctx.fillStyle = '#FF0000';
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'JP':
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#BC002D';
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.28, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'KR':
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#CD2E3A';
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.24, Math.PI, 0);
      ctx.fill();
      ctx.fillStyle = '#0047A0';
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.24, 0, Math.PI);
      ctx.fill();
      break;
    case 'TH':
      hStripes(ctx, x, y, w, h, ['#A51931', '#F4F5F8', '#2D2A4A', '#F4F5F8', '#A51931'], [1, 1, 2, 1, 1]);
      break;
    case 'SG':
      hStripes(ctx, x, y, w, h, ['#EF3340', '#FFFFFF']);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(x + w * 0.24, y + h * 0.25, h * 0.14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#EF3340';
      ctx.beginPath();
      ctx.arc(x + w * 0.29, y + h * 0.25, h * 0.12, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'AE':
      hStripes(ctx, x, y, w, h, ['#00732F', '#FFFFFF', '#000000']);
      ctx.fillStyle = '#FF0000';
      ctx.fillRect(x, y, w * 0.26, h);
      break;
    case 'AU':
      ctx.fillStyle = '#00008B';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(x + w * 0.18, y, w * 0.08, h * 0.5);
      ctx.fillRect(x, y + h * 0.2, w * 0.44, h * 0.1);
      ctx.fillStyle = '#FF0000';
      ctx.fillRect(x + w * 0.2, y, w * 0.04, h * 0.5);
      ctx.fillRect(x, y + h * 0.225, w * 0.44, h * 0.05);
      break;
    case 'EG':
      hStripes(ctx, x, y, w, h, ['#CE1126', '#FFFFFF', '#000000']);
      break;
    case 'MA':
      ctx.fillStyle = '#C1272D';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#006233';
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.18, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'ZA':
      hStripes(ctx, x, y, w, h, ['#E03C31', '#FFFFFF', '#001489'], [2, 1, 2]);
      ctx.fillStyle = '#007749';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.42, y + h * 0.5);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      ctx.fill();
      break;
    case 'BR':
      ctx.fillStyle = '#009C3B';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#FFDF00';
      ctx.beginPath();
      ctx.moveTo(x + w * 0.5, y + h * 0.14);
      ctx.lineTo(x + w * 0.86, y + h * 0.5);
      ctx.lineTo(x + w * 0.5, y + h * 0.86);
      ctx.lineTo(x + w * 0.14, y + h * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#002776';
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.21, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'MX':
      vStripes(ctx, x, y, w, h, ['#006847', '#FFFFFF', '#CE1126']);
      ctx.fillStyle = '#8B5A2B';
      ctx.beginPath();
      ctx.arc(x + w * 0.5, y + h * 0.5, h * 0.14, 0, Math.PI * 2);
      ctx.fill();
      break;

    default:
      // Graceful fallback badge with 2-letter code
      ctx.fillStyle = '#2A2E37';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#F5F3EE';
      ctx.font = `600 ${Math.max(7, Math.round(h * 0.52))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(code.slice(0, 2), x + w / 2, y + h / 2 + 0.5);
      break;
  }

  ctx.restore();

  // Crisp subtle hairline border so white stripes stand out cleanly on the dark stats island
  ctx.save();
  clipRoundedRect(ctx, x, y, w, h, r);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}
