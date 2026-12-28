import type { TransportMode } from './types';

export interface VehicleDrawOptions {
  x: number;
  y: number;
  shadowX: number;
  shadowY: number;
  bearingDeg: number;
  mode: TransportMode;
  color: string;
  scale: number;
  altitudeNorm: number;
  climbPitch: number;
}

function shadeHex(hex: string, percent: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return hex;
  const r = Math.min(255, Math.max(0, Math.round(((num >> 16) & 255) * (1 + percent))));
  const g = Math.min(255, Math.max(0, Math.round(((num >> 8) & 255) * (1 + percent))));
  const b = Math.min(255, Math.max(0, Math.round((num & 255) * (1 + percent))));
  return `rgb(${r}, ${g}, ${b})`;
}

function drawGroundShadow(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  rx: number,
  ry: number,
  angleRad: number,
  alpha: number
) {
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(angleRad);
  ctx.beginPath();
  ctx.ellipse(0, 0, Math.max(2, rx), Math.max(1.5, ry), 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(10, 12, 16, ${Math.max(0.06, Math.min(0.45, alpha))})`;
  ctx.fill();
  ctx.restore();
}

function drawPlane3D(
  ctx: CanvasRenderingContext2D,
  opts: VehicleDrawOptions
) {
  const { x, y, shadowX, shadowY, bearingDeg, color, scale, altitudeNorm, climbPitch } = opts;
  const headingRad = ((bearingDeg - 90) * Math.PI) / 180; // model faces +X
  const s = scale * (1 + altitudeNorm * 0.14);
  const shadowShrink = Math.max(0.65, 1 - altitudeNorm * 0.30);
  const shadowAlpha = Math.max(0.11, 0.34 - altitudeNorm * 0.2);

  // Ground shadow directly beneath the aircraft at Z = 0
  ctx.save();
  ctx.translate(shadowX, shadowY);
  ctx.rotate(headingRad);
  ctx.scale(scale * shadowShrink, scale * shadowShrink * 0.72);
  ctx.fillStyle = `rgba(10, 12, 16, ${shadowAlpha})`;
  ctx.beginPath();
  // Fuselage shadow
  ctx.moveTo(22, 0);
  ctx.lineTo(14, 3);
  ctx.lineTo(-18, 2.5);
  ctx.lineTo(-22, 0);
  ctx.lineTo(-18, -2.5);
  ctx.lineTo(14, -3);
  ctx.closePath();
  ctx.fill();
  // Wings shadow
  ctx.beginPath();
  ctx.moveTo(5, 0);
  ctx.lineTo(-6, -21);
  ctx.lineTo(-10, -21);
  ctx.lineTo(-3, 0);
  ctx.lineTo(-10, 21);
  ctx.lineTo(-6, 21);
  ctx.closePath();
  ctx.fill();
  // Tailplane shadow
  ctx.beginPath();
  ctx.moveTo(-14, 0);
  ctx.lineTo(-20, -9);
  ctx.lineTo(-22, -9);
  ctx.lineTo(-18, 0);
  ctx.lineTo(-22, 9);
  ctx.lineTo(-20, 9);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Elevated 3D aircraft body
  ctx.save();
  ctx.translate(x, y);
  // Subtle visual pitch on climb/descent
  ctx.rotate(headingRad - climbPitch * 0.14 * (Math.cos(headingRad) >= 0 ? 1 : -1));
  ctx.scale(s, s);

  const bodyDark = shadeHex('#E8ECF2', -0.26);
  const bodyLight = '#FFFFFF';
  const accentDark = shadeHex(color, -0.24);

  // Far wing (slightly darker for depth)
  ctx.fillStyle = shadeHex('#DFE5EE', -0.16);
  ctx.beginPath();
  ctx.moveTo(6, -1.5);
  ctx.lineTo(-6, -22);
  ctx.lineTo(-11, -21);
  ctx.lineTo(-4, -1.5);
  ctx.closePath();
  ctx.fill();

  // Far winglet
  ctx.fillStyle = accentDark;
  ctx.beginPath();
  ctx.moveTo(-6, -22);
  ctx.lineTo(-11, -21);
  ctx.lineTo(-12.5, -23.5);
  ctx.lineTo(-8, -24);
  ctx.closePath();
  ctx.fill();

  // Twin under-wing engines
  ctx.fillStyle = shadeHex('#9AA4B2', -0.2);
  ctx.beginPath();
  ctx.roundRect(-2, -10.5, 7, 3.4, 1.5);
  ctx.fill();
  ctx.fillStyle = '#B8C1CE';
  ctx.beginPath();
  ctx.roundRect(-2, 7.1, 7, 3.4, 1.5);
  ctx.fill();

  // Tailplane (horizontal stabilizer)
  ctx.fillStyle = '#D5DCE6';
  ctx.beginPath();
  ctx.moveTo(-13, 0);
  ctx.lineTo(-20.5, -9.5);
  ctx.lineTo(-23, -8.5);
  ctx.lineTo(-17.5, 0);
  ctx.lineTo(-23, 8.5);
  ctx.lineTo(-20.5, 9.5);
  ctx.closePath();
  ctx.fill();

  // Lower fuselage belly (shaded 3D extrusion)
  ctx.fillStyle = bodyDark;
  ctx.beginPath();
  ctx.moveTo(22.5, 1.4);
  ctx.quadraticCurveTo(15, 5.2, 4, 4.6);
  ctx.lineTo(-18.5, 3.2);
  ctx.quadraticCurveTo(-22.5, 2.2, -22.5, 1.0);
  ctx.lineTo(-22.5, -1.2);
  ctx.lineTo(22.5, -0.5);
  ctx.closePath();
  ctx.fill();

  // Top fuselage body
  const fuseGrad = ctx.createLinearGradient(0, -4, 0, 4);
  fuseGrad.addColorStop(0, bodyLight);
  fuseGrad.addColorStop(0.65, '#F2F5F9');
  fuseGrad.addColorStop(1, '#CFD7E2');
  ctx.fillStyle = fuseGrad;
  ctx.beginPath();
  ctx.moveTo(23, 0);
  ctx.quadraticCurveTo(16, -4.4, 5, -4);
  ctx.lineTo(-18.5, -2.5);
  ctx.quadraticCurveTo(-23, -1.4, -23, 0);
  ctx.quadraticCurveTo(-23, 1.8, -18.5, 2.5);
  ctx.lineTo(5, 3.8);
  ctx.quadraticCurveTo(16, 4.0, 23, 0);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = 'rgba(20, 24, 32, 0.25)';
  ctx.stroke();

  // Near wing (brighter top face)
  ctx.fillStyle = '#F7F9FC';
  ctx.beginPath();
  ctx.moveTo(6, 1.5);
  ctx.lineTo(-6, 22);
  ctx.lineTo(-11, 21);
  ctx.lineTo(-4, 1.5);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(20, 24, 32, 0.2)';
  ctx.stroke();

  // Near winglet
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-6, 22);
  ctx.lineTo(-11, 21);
  ctx.lineTo(-12.5, 23.5);
  ctx.lineTo(-8, 24);
  ctx.closePath();
  ctx.fill();

  // Cockpit glass visor
  ctx.fillStyle = '#1E293B';
  ctx.beginPath();
  ctx.moveTo(19, 0);
  ctx.quadraticCurveTo(16, -2.2, 13.5, -1.9);
  ctx.lineTo(13.5, 1.9);
  ctx.quadraticCurveTo(16, 2.2, 19, 0);
  ctx.closePath();
  ctx.fill();

  // Subtle vertical tail fin standing upright
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-11, 0);
  ctx.lineTo(-19, -0.5);
  ctx.lineTo(-22.5, -7.2);
  ctx.lineTo(-18, -7.2);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawCar3D(
  ctx: CanvasRenderingContext2D,
  opts: VehicleDrawOptions
) {
  const { x, y, shadowX, shadowY, bearingDeg, color, scale } = opts;
  const headingRad = ((bearingDeg - 90) * Math.PI) / 180;
  const s = scale * 1.05;

  // Ground contact shadow
  drawGroundShadow(ctx, shadowX + 1.5 * s, shadowY + 3.5 * s, 16 * s, 8.5 * s, headingRad, 0.36);

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(headingRad);
  ctx.scale(s, s);

  const sideDark = shadeHex(color, -0.34);
  const topLight = shadeHex(color, 0.14);

  // Tires protruding subtly from extruded body
  ctx.fillStyle = '#141518';
  const wheels = [
    [-9.5, -7.6],
    [8, -7.6],
    [-9.5, 5.2],
    [8, 5.2],
  ];
  for (const [wx, wy] of wheels) {
    ctx.beginPath();
    ctx.roundRect(wx, wy, 5.2, 2.6, 1);
    ctx.fill();
  }

  // Extruded chassis side/skirt (creates 3D height)
  ctx.fillStyle = sideDark;
  ctx.beginPath();
  ctx.roundRect(-15, -6.2, 30, 14.4, 4.2);
  ctx.fill();

  // Chassis top deck (shifted slightly up for 3D look)
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(-15, -8.0, 30, 13.6, 4.2);
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.stroke();

  // Front headlights
  ctx.fillStyle = '#FEF3C7';
  ctx.beginPath();
  ctx.roundRect(12.8, -6.1, 2.1, 3.0, 0.8);
  ctx.roundRect(12.8, 0.8, 2.1, 3.0, 0.8);
  ctx.fill();

  // Rear taillights
  ctx.fillStyle = '#EF4444';
  ctx.beginPath();
  ctx.roundRect(-15.0, -5.8, 1.8, 2.6, 0.6);
  ctx.roundRect(-15.0, 1.0, 1.8, 2.6, 0.6);
  ctx.fill();

  // Cabin glass house
  ctx.fillStyle = '#1E242E';
  ctx.beginPath();
  ctx.roundRect(-8.5, -6.2, 16, 10.0, 2.8);
  ctx.fill();

  // Windshield highlight
  ctx.fillStyle = 'rgba(226, 232, 240, 0.35)';
  ctx.beginPath();
  ctx.moveTo(4, -5.4);
  ctx.lineTo(7, -4.6);
  ctx.lineTo(7, 2.2);
  ctx.lineTo(4, 3.0);
  ctx.closePath();
  ctx.fill();

  // Roof cap
  ctx.fillStyle = topLight;
  ctx.beginPath();
  ctx.roundRect(-6.8, -4.9, 10.5, 7.4, 2.0);
  ctx.fill();

  ctx.restore();
}

function drawTrain3D(
  ctx: CanvasRenderingContext2D,
  opts: VehicleDrawOptions
) {
  const { x, y, shadowX, shadowY, bearingDeg, color, scale } = opts;
  const headingRad = ((bearingDeg - 90) * Math.PI) / 180;
  const s = scale * 0.98;

  drawGroundShadow(ctx, shadowX + 1.5 * s, shadowY + 3.5 * s, 26 * s, 8 * s, headingRad, 0.35);

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(headingRad);
  ctx.scale(s, s);

  const sideDark = shadeHex('#CBD5E1', -0.35);

  // Trailing carriage
  ctx.fillStyle = sideDark;
  ctx.beginPath();
  ctx.roundRect(-27, -5.5, 20, 12.2, 2.5);
  ctx.fill();
  ctx.fillStyle = '#F1F5F9';
  ctx.beginPath();
  ctx.roundRect(-27, -7.8, 20, 11.2, 2.5);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillRect(-26, -3.5, 18, 2.6);

  // Coupling
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(-7.5, -3.6, 2.6, 4.2);

  // Aerodynamic locomotive
  ctx.fillStyle = sideDark;
  ctx.beginPath();
  ctx.moveTo(-5, -5.5);
  ctx.lineTo(14, -5.5);
  ctx.quadraticCurveTo(22, -4.5, 23, 0.6);
  ctx.quadraticCurveTo(22, 5.8, 14, 6.7);
  ctx.lineTo(-5, 6.7);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.moveTo(-5, -7.8);
  ctx.lineTo(14, -7.8);
  ctx.quadraticCurveTo(22, -6.8, 23, -2.2);
  ctx.quadraticCurveTo(22, 2.4, 14, 3.4);
  ctx.lineTo(-5, 3.4);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)';
  ctx.stroke();

  // Accent racing stripe
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-5, -3.5);
  ctx.lineTo(16, -3.5);
  ctx.lineTo(19, -2.2);
  ctx.lineTo(16, -0.9);
  ctx.lineTo(-5, -0.9);
  ctx.closePath();
  ctx.fill();

  // Dark cab windshield
  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.moveTo(11, -5.6);
  ctx.lineTo(16.5, -4.5);
  ctx.quadraticCurveTo(18.5, -2.2, 16.5, 0.1);
  ctx.lineTo(11, 1.2);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawBike3D(
  ctx: CanvasRenderingContext2D,
  opts: VehicleDrawOptions
) {
  const { x, y, shadowX, shadowY, bearingDeg, color, scale } = opts;
  const headingRad = ((bearingDeg - 90) * Math.PI) / 180;
  const s = scale * 1.05;

  drawGroundShadow(ctx, shadowX + 1.5 * s, shadowY + 3 * s, 14 * s, 5.5 * s, headingRad, 0.3);

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(headingRad);
  ctx.scale(s, s);

  // Rear & front wheels
  ctx.fillStyle = '#18181B';
  ctx.beginPath();
  ctx.roundRect(-12, -1.6, 8.5, 2.8, 1.4);
  ctx.roundRect(4.5, -1.6, 8.5, 2.8, 1.4);
  ctx.fill();

  // Bike frame extrusion
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-7.5, -2);
  ctx.lineTo(0, -6);
  ctx.lineTo(8.5, -2.5);
  ctx.moveTo(0, -6);
  ctx.lineTo(6.5, -9);
  ctx.stroke();

  // Handlebars
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(6.5, -11.5);
  ctx.lineTo(6.5, -5.5);
  ctx.stroke();

  // Stylized cyclist torso + helmet
  ctx.fillStyle = shadeHex(color, -0.2);
  ctx.beginPath();
  ctx.ellipse(-1, -7.2, 5.5, 3.6, -0.25, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(3.5, -9.2, 3.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.stroke();

  ctx.restore();
}

function drawBoat3D(
  ctx: CanvasRenderingContext2D,
  opts: VehicleDrawOptions
) {
  const { x, y, shadowX, shadowY, bearingDeg, color, scale } = opts;
  const headingRad = ((bearingDeg - 90) * Math.PI) / 180;
  const s = scale * 1.02;

  // V-shaped water wake trails behind hull
  ctx.save();
  ctx.translate(shadowX, shadowY);
  ctx.rotate(headingRad);
  ctx.scale(s, s);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-10, -4);
  ctx.lineTo(-27, -11);
  ctx.moveTo(-10, 4);
  ctx.lineTo(-27, 11);
  ctx.stroke();
  ctx.restore();

  drawGroundShadow(ctx, shadowX + 1 * s, shadowY + 3 * s, 18 * s, 8 * s, headingRad, 0.25);

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(headingRad);
  ctx.scale(s, s);

  // Shaded lower hull
  ctx.fillStyle = shadeHex(color, -0.35);
  ctx.beginPath();
  ctx.moveTo(19, 0.8);
  ctx.quadraticCurveTo(10, 8.2, -15, 7.2);
  ctx.lineTo(-17, 1.5);
  ctx.lineTo(-17, -4.5);
  ctx.quadraticCurveTo(10, -6.2, 19, 0.8);
  ctx.closePath();
  ctx.fill();

  // White deck top
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.moveTo(19, -1.6);
  ctx.quadraticCurveTo(10, -8.2, -16, -6.5);
  ctx.lineTo(-16, 3.3);
  ctx.quadraticCurveTo(10, 5.0, 19, -1.6);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.24)';
  ctx.stroke();

  // Deck accent rim
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(-13, -4.5, 18, 5.8, 2);
  ctx.fill();

  // Cabin house & dark windshield
  ctx.fillStyle = '#F8FAFC';
  ctx.beginPath();
  ctx.roundRect(-10, -4.0, 12, 4.8, 1.6);
  ctx.fill();
  ctx.fillStyle = '#1E293B';
  ctx.beginPath();
  ctx.roundRect(-0.5, -3.5, 3.5, 3.8, 0.9);
  ctx.fill();

  ctx.restore();
}

function drawWalk3D(
  ctx: CanvasRenderingContext2D,
  opts: VehicleDrawOptions
) {
  const { x, y, shadowX, shadowY, color, scale } = opts;
  const s = scale * 1.05;

  drawGroundShadow(ctx, shadowX + 1 * s, shadowY + 2.5 * s, 9 * s, 5 * s, 0, 0.34);

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);

  // Legs (mid-stride)
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-2, -1);
  ctx.lineTo(-5, 6);
  ctx.moveTo(2, -1);
  ctx.lineTo(5.5, 5);
  ctx.stroke();

  // Backpack
  ctx.fillStyle = shadeHex(color, -0.25);
  ctx.beginPath();
  ctx.roundRect(-7.5, -14, 6.2, 9.5, 2);
  ctx.fill();

  // Torso jacket
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(-4.2, -15, 9.2, 12, 3.5);
  ctx.fill();
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.stroke();

  // Head
  ctx.fillStyle = '#FDE6C4';
  ctx.beginPath();
  ctx.arc(0.5, -19.2, 4.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Cap / highlight
  ctx.fillStyle = shadeHex(color, -0.15);
  ctx.beginPath();
  ctx.arc(0.5, -20.2, 4.5, Math.PI, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawDot3D(
  ctx: CanvasRenderingContext2D,
  opts: VehicleDrawOptions
) {
  const { x, y, shadowX, shadowY, color, scale } = opts;
  const s = scale * 1.05;

  // Ground shadow ring
  drawGroundShadow(ctx, shadowX, shadowY + 2 * s, 11 * s, 5.5 * s, 0, 0.34);

  ctx.save();
  ctx.translate(x, y - 5 * s);

  // Outer ambient glow
  ctx.beginPath();
  ctx.arc(0, 0, 15 * s, 0, Math.PI * 2);
  ctx.fillStyle = `${color}2E`;
  ctx.fill();

  // 3D glossy beacon sphere
  const r = 8.8 * s;
  const grad = ctx.createRadialGradient(-r * 0.32, -r * 0.35, r * 0.1, 0, 0, r);
  grad.addColorStop(0, '#FFFFFF');
  grad.addColorStop(0.28, shadeHex(color, 0.25));
  grad.addColorStop(0.75, color);
  grad.addColorStop(1, shadeHex(color, -0.38));

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 1.4 * s;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.stroke();

  ctx.restore();
}

export function draw3DVehicle(
  ctx: CanvasRenderingContext2D,
  opts: VehicleDrawOptions
): void {
  switch (opts.mode) {
    case 'plane':
      drawPlane3D(ctx, opts);
      break;
    case 'car':
      drawCar3D(ctx, opts);
      break;
    case 'train':
      drawTrain3D(ctx, opts);
      break;
    case 'bike':
      drawBike3D(ctx, opts);
      break;
    case 'boat':
      drawBoat3D(ctx, opts);
      break;
    case 'walk':
      drawWalk3D(ctx, opts);
      break;
    case 'dot':
    default:
      drawDot3D(ctx, opts);
      break;
  }
}
