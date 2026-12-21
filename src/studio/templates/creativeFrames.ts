export type CreativeFrameKind =
  | 'polaroid-single'
  | 'airdrop'
  | 'music-player'
  | 'captcha'
  | 'incoming-call'
  | 'polaroid-stack'
  | 'polaroid-cluster'
  | 'camera-viewfinder'
  | 'film-strip'
  | 'imessage-notif'
  | 'retro-window'
  | 'boarding-pass'
  | 'postage-stamp'
  | 'vinyl-sleeve'
  | 'minecraft-armor'
  | 'minecraft-hotbar';

export interface FrameTextFieldDef {
  key: string;
  label: string;
  defaultValue: string;
  placeholder?: string;
}

export interface FrameSlotDef {
  id: string;
  label: string;
}

export interface CreativeFrameDefinition {
  kind: CreativeFrameKind;
  name: string;
  category: 'scrl' | 'creative';
  defaultWidth: number;
  defaultHeight: number;
  minWidth: number;
  minHeight: number;
  /** True for Single Polaroid: allows dragging corners/edges freely to adjust both size and dimensions. */
  freeAspectResize?: boolean;
  /** True for Minecraft HUD frames: enables 3D Yaw/Pitch perspective controls & canvas handle. */
  supportsPerspective?: boolean;
  slots: FrameSlotDef[];
  textFields: FrameTextFieldDef[];
}

export const CREATIVE_FRAMES: CreativeFrameDefinition[] = [
  {
    kind: 'polaroid-single',
    name: 'Polaroid',
    category: 'scrl',
    defaultWidth: 520,
    defaultHeight: 640,
    minWidth: 160,
    minHeight: 190,
    freeAspectResize: true,
    slots: [{ id: 'slot-1', label: 'Photo' }],
    textFields: [
      { key: 'caption', label: 'Bottom caption (optional)', defaultValue: '', placeholder: 'Write a caption…' },
    ],
  },
  {
    kind: 'airdrop',
    name: 'AirDrop',
    category: 'scrl',
    defaultWidth: 480,
    defaultHeight: 590,
    minWidth: 240,
    minHeight: 295,
    slots: [{ id: 'slot-1', label: 'Shared photo' }],
    textFields: [
      { key: 'title', label: 'Title', defaultValue: 'AirDrop' },
      { key: 'subtitle', label: 'Message', defaultValue: 'max_with_a_camera would like to share a photo.' },
      { key: 'decline', label: 'Left button', defaultValue: 'Decline' },
      { key: 'accept', label: 'Right button', defaultValue: 'Accept' },
    ],
  },
  {
    kind: 'music-player',
    name: 'Music Player',
    category: 'scrl',
    defaultWidth: 470,
    defaultHeight: 710,
    minWidth: 230,
    minHeight: 347,
    slots: [{ id: 'slot-1', label: 'Album cover' }],
    textFields: [
      { key: 'track', label: 'Track / Left label', defaultValue: 'Midnight Drive' },
      { key: 'artist', label: 'Artist / Right label', defaultValue: 'max_with_a_camera' },
      { key: 'timestamp', label: 'Timestamp', defaultValue: '2:45' },
    ],
  },
  {
    kind: 'captcha',
    name: 'CAPTCHA 3×3',
    category: 'scrl',
    defaultWidth: 500,
    defaultHeight: 700,
    minWidth: 260,
    minHeight: 364,
    slots: Array.from({ length: 9 }, (_, i) => ({
      id: `slot-${i + 1}`,
      label: `Tile ${i + 1}`,
    })),
    textFields: [
      { key: 'promptPrefix', label: 'Header line', defaultValue: 'Select all images with' },
      { key: 'promptSubject', label: 'Subject (bold)', defaultValue: 'good memories' },
      { key: 'footerBrand', label: 'Footer label', defaultValue: 'max_with_a_camera' },
      { key: 'buttonLabel', label: 'Button label', defaultValue: 'NEXT' },
    ],
  },
  {
    kind: 'incoming-call',
    name: 'Incoming Call',
    category: 'scrl',
    defaultWidth: 740,
    defaultHeight: 190,
    minWidth: 320,
    minHeight: 82,
    slots: [{ id: 'slot-1', label: 'Caller avatar' }],
    textFields: [
      { key: 'caller', label: 'Caller name', defaultValue: 'Incoming Call' },
      { key: 'subtitle', label: 'Subtitle', defaultValue: 'mobile' },
    ],
  },
  {
    kind: 'polaroid-stack',
    name: 'Polaroid Stack (4)',
    category: 'scrl',
    defaultWidth: 540,
    defaultHeight: 840,
    minWidth: 240,
    minHeight: 373,
    slots: [
      { id: 'slot-1', label: 'Top Polaroid' },
      { id: 'slot-2', label: 'Upper-mid Polaroid' },
      { id: 'slot-3', label: 'Lower-mid Polaroid' },
      { id: 'slot-4', label: 'Bottom Polaroid' },
    ],
    textFields: [],
  },
  {
    kind: 'polaroid-cluster',
    name: 'Polaroid Cluster (5)',
    category: 'scrl',
    defaultWidth: 660,
    defaultHeight: 620,
    minWidth: 280,
    minHeight: 263,
    slots: [
      { id: 'slot-1', label: 'Top-right print' },
      { id: 'slot-2', label: 'Mid-left print' },
      { id: 'slot-3', label: 'Mid-right print' },
      { id: 'slot-4', label: 'Bottom-right print' },
      { id: 'slot-5', label: 'Front print' },
    ],
    textFields: [],
  },
  {
    kind: 'camera-viewfinder',
    name: 'Camera Viewfinder',
    category: 'scrl',
    defaultWidth: 460,
    defaultHeight: 740,
    minWidth: 220,
    minHeight: 354,
    slots: [{ id: 'slot-1', label: 'Viewfinder photo' }],
    textFields: [
      { key: 'mode', label: 'Active mode', defaultValue: 'PHOTO' },
      { key: 'zoom', label: 'Active zoom', defaultValue: '1x' },
    ],
  },
  {
    kind: 'film-strip',
    name: '35mm Film Strip',
    category: 'creative',
    defaultWidth: 820,
    defaultHeight: 360,
    minWidth: 340,
    minHeight: 149,
    slots: [
      { id: 'slot-1', label: 'Frame 1' },
      { id: 'slot-2', label: 'Frame 2' },
      { id: 'slot-3', label: 'Frame 3' },
    ],
    textFields: [
      { key: 'stock', label: 'Film stock', defaultValue: 'KODAK PORTRA 400' },
      { key: 'code', label: 'Frame code', defaultValue: '36A' },
    ],
  },
  {
    kind: 'imessage-notif',
    name: 'Notification Banner',
    category: 'creative',
    defaultWidth: 740,
    defaultHeight: 175,
    minWidth: 320,
    minHeight: 76,
    slots: [{ id: 'slot-1', label: 'Avatar' }],
    textFields: [
      { key: 'sender', label: 'Sender / App', defaultValue: 'Messages' },
      { key: 'message', label: 'Notification text', defaultValue: 'Sent a photo from tonight' },
      { key: 'time', label: 'Time', defaultValue: 'now' },
    ],
  },
  {
    kind: 'retro-window',
    name: 'Desktop Window',
    category: 'creative',
    defaultWidth: 560,
    defaultHeight: 460,
    minWidth: 240,
    minHeight: 197,
    slots: [{ id: 'slot-1', label: 'Window photo' }],
    textFields: [
      { key: 'title', label: 'Window title', defaultValue: 'IMG_0429.RAW — Preview' },
    ],
  },
  {
    kind: 'boarding-pass',
    name: 'Boarding Pass',
    category: 'creative',
    defaultWidth: 540,
    defaultHeight: 740,
    minWidth: 250,
    minHeight: 342,
    slots: [{ id: 'slot-1', label: 'Trip photo' }],
    textFields: [
      { key: 'route', label: 'Route / Headline', defaultValue: 'AMS → TFS' },
      { key: 'meta', label: 'Date / Seat / Note', defaultValue: 'DEC 2026 · GATE B14 · SEAT 12A' },
      { key: 'passenger', label: 'Footer note', defaultValue: 'BOARDING PASS · WINDOW' },
    ],
  },
  {
    kind: 'postage-stamp',
    name: 'Vintage Stamp',
    category: 'creative',
    defaultWidth: 460,
    defaultHeight: 560,
    minWidth: 200,
    minHeight: 243,
    slots: [{ id: 'slot-1', label: 'Stamp photo' }],
    textFields: [
      { key: 'label', label: 'Postmark caption', defaultValue: 'NETHERLANDS · 2026' },
      { key: 'value', label: 'Stamp value', defaultValue: '€1' },
    ],
  },
  {
    kind: 'vinyl-sleeve',
    name: 'Vinyl Record',
    category: 'creative',
    defaultWidth: 660,
    defaultHeight: 440,
    minWidth: 280,
    minHeight: 187,
    slots: [{ id: 'slot-1', label: 'Album sleeve' }],
    textFields: [
      { key: 'label', label: 'Record label text', defaultValue: 'SIDE A · 33 RPM' },
    ],
  },
  {
    kind: 'minecraft-armor',
    name: 'Minecraft Armor',
    category: 'creative',
    defaultWidth: 168,
    defaultHeight: 540,
    minWidth: 84,
    minHeight: 270,
    supportsPerspective: true,
    slots: [
      { id: 'slot-1', label: 'Helmet' },
      { id: 'slot-2', label: 'Chestplate' },
      { id: 'slot-3', label: 'Leggings' },
      { id: 'slot-4', label: 'Boots' },
    ],
    textFields: [],
  },
  {
    kind: 'minecraft-hotbar',
    name: 'Minecraft Hotbar',
    category: 'creative',
    defaultWidth: 840,
    defaultHeight: 196,
    minWidth: 360,
    minHeight: 84,
    supportsPerspective: true,
    slots: Array.from({ length: 9 }, (_, i) => ({
      id: `slot-${i + 1}`,
      label: `Slot ${i + 1}`,
    })),
    textFields: [
      { key: 'xpLevel', label: 'XP Level (blank to hide)', defaultValue: '13', placeholder: '13' },
    ],
  },
];

export function getCreativeFrameDefinition(kind: CreativeFrameKind): CreativeFrameDefinition {
  return CREATIVE_FRAMES.find((item) => item.kind === kind) ?? CREATIVE_FRAMES[0];
}

export function getDefaultFrameTexts(kind: CreativeFrameKind): Record<string, string> {
  const def = getCreativeFrameDefinition(kind);
  return Object.fromEntries(def.textFields.map((field) => [field.key, field.defaultValue]));
}

export function getDefaultFrameSlots(kind: CreativeFrameKind): Record<string, string | null> {
  const def = getCreativeFrameDefinition(kind);
  return Object.fromEntries(def.slots.map((slot) => [slot.id, null]));
}
