import type { ApiSite } from '../../../api/types';

interface ProcessedSites {
  featuredSites: ApiSite[];
  allSites: Record<number, ApiSite[]>;
}

export function processSites(sites?: ApiSite[]): ProcessedSites {
  return (sites || []).reduce((acc, site) => {
    if (site.isFeatured) {
      acc.featuredSites.push(site);
    }

    if (!acc.allSites[site.categoryId!]) {
      acc.allSites[site.categoryId!] = [];
    }
    acc.allSites[site.categoryId!].push(site);

    return acc;
  }, { featuredSites: [], allSites: {} } as ProcessedSites);
}
