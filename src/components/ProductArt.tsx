import {
  BatteryCharging, Cable, Cctv, Fingerprint, HardDrive, HardHat, Package, Router, Siren, Wrench,
  Apple, Croissant, CupSoda, Milk, PawPrint, Snowflake, Sparkles, SprayCan, Wheat,
  type LucideIcon,
} from 'lucide-react';
import type { CategoryId } from '../domain/types.ts';

/** Ilustração neutra por categoria (sem fotos de marcas reais). */
const ART: Record<CategoryId, { icon: LucideIcon; bg: string; fg: string }> = {
  mercearia: { icon: Wheat, bg: '#fff4dc', fg: '#b7791f' },
  bebidas: { icon: CupSoda, bg: '#fde8e8', fg: '#c53030' },
  higiene: { icon: Sparkles, bg: '#e8f1ff', fg: '#2b6cb0' },
  limpeza: { icon: SprayCan, bg: '#e6f7f5', fg: '#2c7a7b' },
  frios: { icon: Milk, bg: '#eef4ff', fg: '#3c5a99' },
  padaria: { icon: Croissant, bg: '#fbeedd', fg: '#a0612a' },
  hortifruti: { icon: Apple, bg: '#e9f7ea', fg: '#2f855a' },
  congelados: { icon: Snowflake, bg: '#e6f6fd', fg: '#2a8bb8' },
  pet: { icon: PawPrint, bg: '#f3eefc', fg: '#6b54a8' },
  cameras: { icon: Cctv, bg: '#fff4cc', fg: '#8a6400' },
  gravadores: { icon: HardDrive, bg: '#e8edf5', fg: '#3b4c68' },
  cabos: { icon: Cable, bg: '#e9f4f1', fg: '#2c6e63' },
  energia: { icon: BatteryCharging, bg: '#fdeeda', fg: '#a0561a' },
  rede: { icon: Router, bg: '#e8f1ff', fg: '#2b6cb0' },
  alarme: { icon: Siren, bg: '#fde8e8', fg: '#b83232' },
  acesso: { icon: Fingerprint, bg: '#f0ecfb', fg: '#5f4aa3' },
  acessorios: { icon: Wrench, bg: '#eef0f3', fg: '#4b5665' },
  servicos: { icon: HardHat, bg: '#fff4cc', fg: '#8a6400' },
};
const OTHER = { icon: Package, bg: '#eef0f3', fg: '#4b5665' };
/** "Câmeras" e "cameras" usam o mesmo desenho; categoria desconhecida usa uma caixa neutra. */
const artOf = (category: string) => ART[category] ?? ART[category.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(' ')[0]] ?? OTHER;

export function CategoryIcon({ category, size = 17 }: { category: CategoryId; size?: number }) {
  const Icon = artOf(category).icon;
  return <Icon size={size} strokeWidth={1.75} aria-hidden="true" />;
}

export function ProductArt({ category, size = 56 }: { category: CategoryId; size?: number }) {
  const { icon: Icon, bg, fg } = artOf(category);
  return (
    <span className="product-art" style={{ background: bg, color: fg, width: size, height: size }} aria-hidden="true">
      <Icon size={Math.round(size * 0.5)} strokeWidth={1.75} />
    </span>
  );
}
