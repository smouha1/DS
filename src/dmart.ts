/* ============================================================================
   dmart.js — MODULE: dmart
   ------------------------------------------------------------------------
   Builds Dmart Portal deep links.

   Warehouse ID is now dynamic (provided by warehouse.js).
   The URL pattern itself is intentionally unchanged from the production
   version that was already confirmed working:

     https://portal.talabat.com/pv2/eg/p/inventory/w/{WAREHOUSE_ID}
       ?search={SKU}&is_active=0&is_available=0&is_sample=0&sort=0&page=1

   Only the WAREHOUSE_ID segment is substituted. SKU encoding and query
   parameters remain exactly as before.

   Shopper Orders URL still uses its own dedicated warehouse ID constant
   (historically the Smouha ID) because that endpoint is independent of
   the inventory warehouse selector.
   ============================================================================ */

import { getSelectedId, buildInventoryUrl as whBuildInventoryUrl } from './warehouse.js';

/** Fallback only if warehouse module has not finished initialising yet. */
const LEGACY_FALLBACK_ID = 'd24a9f96-f6bc-43b0-af78-b7067f0c901c';


export function buildDmartInventoryUrl(sku: string | number): string {
  const id = getSelectedId();
  if (id) return whBuildInventoryUrl(sku);
  const enc = encodeURIComponent(String(sku));
  return `https://portal.talabat.com/pv2/eg/p/inventory/w/${LEGACY_FALLBACK_ID}?search=${enc}&is_active=0&is_available=0&is_sample=0&sort=0&page=1&product=${enc}`;
}


