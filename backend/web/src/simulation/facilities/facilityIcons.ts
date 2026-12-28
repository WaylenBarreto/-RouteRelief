export type FacilityCategory = 'fire_station' | 'hospital' | 'school' | 'market';

export interface FacilityCategoryMeta {
  category: FacilityCategory;
  label: string;
  color: string;
  icon: 'flame' | 'medical_cross' | 'graduation_cap' | 'shopping_basket';
  description: string;
}

export const FACILITY_CATEGORIES: Record<FacilityCategory, FacilityCategoryMeta> = {
  fire_station: {
    category: 'fire_station',
    label: 'Fire Station',
    color: '#F97316',
    icon: 'flame',
    description: 'Fire & rescue station',
  },
  hospital: {
    category: 'hospital',
    label: 'Hospital',
    color: '#0891B2',
    icon: 'medical_cross',
    description: 'Hospital / medical facility',
  },
  school: {
    category: 'school',
    label: 'School',
    color: '#8B5CF6',
    icon: 'graduation_cap',
    description: 'School / educational campus',
  },
  market: {
    category: 'market',
    label: 'Market',
    color: '#16A34A',
    icon: 'shopping_basket',
    description: 'Marketplace / food distribution',
  },
};

export const FACILITY_CATEGORY_ORDER: FacilityCategory[] = [
  'fire_station',
  'hospital',
  'school',
  'market',
];

function drawBadgeBase(ctx: CanvasRenderingContext2D, size: number, color: string): void {
  const cx = size * 0.5;
  const cy = size * 0.48;
  const r = size * 0.37;

  // Soft drop shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.42)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;

  // White rim + pin tail
  ctx.beginPath();
  ctx.arc(cx, cy, r + 3, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx - r * 0.34, cy + r * 0.85);
  ctx.lineTo(cx, size * 0.96);
  ctx.lineTo(cx + r * 0.34, cy + r * 0.85);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Inner colored disc
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

/**
 * Draw crisp offline 2x-DPI ImageData icon sprites for MapLibre symbol layers.
 */
export function buildFacilityIconImage(category: FacilityCategory, size = 96): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const meta = FACILITY_CATEGORIES[category];
  drawBadgeBase(ctx, size, meta.color);

  const cx = size * 0.5;
  const cy = size * 0.48;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (category === 'fire_station') {
    // Flame icon
    ctx.beginPath();
    ctx.moveTo(cx, cy - size * 0.21);
    ctx.bezierCurveTo(cx + size * 0.14, cy - size * 0.08, cx + size * 0.19, cy + size * 0.05, cx + size * 0.12, cy + size * 0.16);
    ctx.quadraticCurveTo(cx + size * 0.04, cy + size * 0.23, cx, cy + size * 0.21);
    ctx.quadraticCurveTo(cx - size * 0.04, cy + size * 0.23, cx - size * 0.12, cy + size * 0.16);
    ctx.bezierCurveTo(cx - size * 0.19, cy + size * 0.05, cx - size * 0.14, cy - size * 0.06, cx - size * 0.05, cy - size * 0.11);
    ctx.quadraticCurveTo(cx - size * 0.02, cy - size * 0.04, cx, cy - size * 0.21);
    ctx.closePath();
    ctx.fill();

    // Inner amber core
    ctx.beginPath();
    ctx.fillStyle = '#FED7AA';
    ctx.moveTo(cx, cy + size * 0.0);
    ctx.quadraticCurveTo(cx + size * 0.07, cy + size * 0.09, cx, cy + size * 0.17);
    ctx.quadraticCurveTo(cx - size * 0.07, cy + size * 0.09, cx, cy + size * 0.0);
    ctx.fill();
  } else if (category === 'hospital') {
    // Medical cross
    const arm = size * 0.29;
    const thick = size * 0.11;
    ctx.fillRect(cx - thick * 0.5, cy - arm * 0.5, thick, arm);
    ctx.fillRect(cx - arm * 0.5, cy - thick * 0.5, arm, thick);
  } else if (category === 'school') {
    // Graduation cap
    ctx.beginPath();
    ctx.moveTo(cx, cy - size * 0.17);
    ctx.lineTo(cx + size * 0.22, cy - size * 0.05);
    ctx.lineTo(cx, cy + size * 0.07);
    ctx.lineTo(cx - size * 0.22, cy - size * 0.05);
    ctx.closePath();
    ctx.fill();

    // Cap band
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.12, cy + size * 0.04);
    ctx.lineTo(cx - size * 0.12, cy + size * 0.14);
    ctx.quadraticCurveTo(cx, cy + size * 0.2, cx + size * 0.12, cy + size * 0.14);
    ctx.lineTo(cx + size * 0.12, cy + size * 0.04);
    ctx.quadraticCurveTo(cx, cy + size * 0.11, cx - size * 0.12, cy + size * 0.04);
    ctx.fill();

    // Tassel
    ctx.lineWidth = size * 0.03;
    ctx.beginPath();
    ctx.moveTo(cx + size * 0.2, cy - size * 0.04);
    ctx.lineTo(cx + size * 0.2, cy + size * 0.14);
    ctx.stroke();
  } else {
    // Shopping basket
    ctx.lineWidth = size * 0.04;
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.1, cy - size * 0.02);
    ctx.lineTo(cx - size * 0.04, cy - size * 0.16);
    ctx.moveTo(cx + size * 0.1, cy - size * 0.02);
    ctx.lineTo(cx + size * 0.04, cy - size * 0.16);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx - size * 0.19, cy - size * 0.02);
    ctx.lineTo(cx + size * 0.19, cy - size * 0.02);
    ctx.lineTo(cx + size * 0.14, cy + size * 0.16);
    ctx.lineTo(cx - size * 0.14, cy + size * 0.16);
    ctx.closePath();
    ctx.fill();
  }

  return ctx.getImageData(0, 0, size, size);
}

/** Accessible inline SVG icon path for legend chips & facility detail cards. */
export function facilityIconSvgPath(category: FacilityCategory): string {
  switch (category) {
    case 'fire_station':
      return 'M12 2c.5 4.2-2.2 5.4-2.5 8.1A4.5 4.5 0 0 0 14 14.5c1.5 0 3-1 3.3-2.9.8 1.3 1.2 2.7 1.2 4.1a6.5 6.5 0 0 1-13 0c0-3.7 2.4-6.3 4.3-8.7C11 5.6 11.7 3.9 12 2z';
    case 'hospital':
      return 'M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5V3z';
    case 'school':
      return 'M12 3 1 9l11 6 9-4.91V17h2V9L12 3zm-7 9.18V16l7 3.82L19 16v-3.82L12 16l-7-3.82z';
    case 'market':
      return 'M5 10 8.5 4h2L7.5 10H16.5L13.5 4h2L19 10h2l-2 10H5L3 10h2zm4 3v4m6-4v4';
  }
}
