import type { CompanyRow } from '@/types/common';

export const BRAND_LOGOS = {
  elevaTruck: '/logo-eleva-truck.jpg',
  safeTruck: '/logo-safe-truck.jpg',
} as const;

export function getCompanyLogo(company?: Pick<CompanyRow, 'trade_name' | 'legal_name' | 'logo_url'> | null): {
  src: string;
  alt: string;
} {
  if (company?.logo_url) {
    return { src: company.logo_url, alt: company.trade_name };
  }

  const normalized = `${company?.trade_name ?? ''} ${company?.legal_name ?? ''}`.toLowerCase();
  if (normalized.includes('safe')) {
    return { src: BRAND_LOGOS.safeTruck, alt: company?.trade_name || 'Safe Truck' };
  }

  return { src: BRAND_LOGOS.elevaTruck, alt: company?.trade_name || 'Eleva Truck' };
}
