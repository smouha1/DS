/* ============================================================================
   Smouha Pick 4.3.0 — Domain, Storage & Bridge Type Contracts (src/types/contracts.ts)
   Single Source of Truth for TypeScript 5.8.3 Strict Mode
   ============================================================================ */

export type W2WProvenance = 'live' | 'cached' | 'test-fixture' | 'unavailable';
export type W2WDiscrepancyFilter = 'all' | 'location_level' | 'total_stock';
export type W2WDetailTab = 'products' | 'locations' | 'recounts';

export interface CatalogProduct {
  id?: number | string;
  sku: string;
  name: string;
  barcodes: string[];
  last6?: string[];
  image?: string;
  image_url?: string | null;
  productId?: string | null;
  fromDmart?: boolean;
  hasValidBarcode?: boolean;
  location_name?: string | null;
  date?: string | null;
  total_stock?: number | null;
  counted?: number | null;
  recounted?: number | null;
  discrepancy_value?: number | null;
  discrepancy_details?: string | null;
  is_weighted?: boolean;
  [key: string]: any;
}

export interface WarehouseEntry {
  id: string;
  name: string;
}

export interface W2WPagination {
  page: number;
  per_page: number;
  total_items: number;
  total_pages: number;
}

export interface W2WTaskRaw {
  id: string;
  reference_code: number | string;
  reference_name: string;
  status: string;
  location_sample?: string;
  locations_count: number;
  sku_count: number;
  total_units: number;
  discrepancies_count: number;
  placed_at: string;
  job_id?: string;
  job_status?: string;
  job_type?: string;
}

export interface W2WSkuLocationDiscrepancies {
  damaged_items: number | null;
  expired_items: number | null;
  other_notes: string | null;
}

export interface W2WSkuLocationRow {
  location_name: string;
  qty: number | null;
  counted: number | null;
  recount_qty: number | null;
  im_recount_qty: number | null;
  discrepancy_text: string | null;
  discrepancy_value: number | null;
  date: string | null;
  expiry_dates: string | string[] | null;
  adjusted_stock_delta: number | null;
  discrepancies: W2WSkuLocationDiscrepancies | null;
  [key: string]: any;
}

export interface W2WSkuItemRaw {
  sku: string;
  name: string;
  barcode: string | string[] | null;
  barcodes?: string[];
  hasValidBarcode?: boolean;
  image_url: string | null;
  location_data: W2WSkuLocationRow[];
  enable_location_only_adjustment?: boolean;
  is_weighted?: boolean;
  [key: string]: any;
}

export interface W2WLocationNestedSkuRaw {
  sku: string;
  name: string;
  barcode: string | string[] | null;
  barcodes?: string[];
  hasValidBarcode?: boolean;
  image_url: string | null;
  qty: number | null;
  counted: number | null;
  im_recount: number | null;
  discrepancy_details: string | null;
  last_activity_at: string | null;
  is_weighted?: boolean;
  [key: string]: any;
}

export interface W2WLocationItemRaw {
  location_name: string;
  skus: W2WLocationNestedSkuRaw[];
  picker_name: string | null;
  status: string | null;
  batch_status: string | null;
  [key: string]: any;
}

export interface W2WRecountProductRaw {
  sku: string;
  name: string;
  barcode: string | string[] | null;
  barcodes?: string[];
  hasValidBarcode?: boolean;
  image_url: string | null;
  is_weighted?: boolean;
  location_name: string | null;
  total_stock: number | null;
  counted: number | null;
  recounted: number | null;
  discrepancy_value: number | null;
  discrepancy_details: string | null;
  date: string | null;
  [key: string]: any;
}

export interface W2WRecountItemRaw {
  batch_id: string;
  recount_id: number | string;
  status: string | null;
  batch_status: string | null;
  picker_name: string | null;
  products: W2WRecountProductRaw[];
  [key: string]: any;
}

export interface AppSettings {
  autoCopyBarcode: boolean;
  autoCopySku: boolean;
  hoverPreview: boolean;
  performanceMode: boolean;
  qrCode: boolean;
  scanSound: boolean;
  showProductCount: boolean;
  showShelfLocations: boolean;
  warehouseDisplay: 'original' | 'friendly' | string;
  recentBesideBarcode: boolean;
  intensiveAutoFocus: boolean;
  [key: string]: any;
}

export interface VersionMeta {
  version: string;
  build: number;
  updatedAt?: string;
  releaseDate?: string;
  cacheName?: string;
  codename?: string;
  notes?: string;
  products?: number;
}

export interface SearchQueryResult {
  type: 'empty' | 'invalid' | 'none' | 'sku' | 'barcode' | 'suffix' | 'name' | 'dmart';
  results: CatalogProduct[];
}

export interface SuggestionMatch {
  product: CatalogProduct;
  matchField: 'sku-exact' | 'barcode-exact' | 'barcode-suffix' | 'sku-prefix' | 'barcode-prefix' | 'name';
}

export interface LiveStockData {
  ok: boolean;
  onHand: number | null;
  reserved: number | null;
  price: number | null;
  reason?: string;
  via?: string;
  cached?: boolean;
  fromAdjust?: boolean;
  sku?: string;
  image?: string | null;
  productId?: string | null;
  name?: string | null;
}

export interface AdjustConfirmPayload {
  quantity: number;
  reason: string;
}

export interface CycleQuantityDetail {
  quantity: number;
  expiryDate?: string | null;
  expiryFormatted?: string | null;
  [key: string]: any;
}

export interface CycleLocationRow {
  id?: string;
  locationName: string;
  location_name?: string;
  locationType?: string;
  isUnspecified?: boolean;
  systemQty: number;
  qty?: number | null;
  countedQty?: number | null;
  recountQty?: number | null;
  effectivePortalCount?: number | null;
  portalCount?: number | null;
  portalRecount?: number | null;
  portalImRecount?: number | null;
  portalDiscrepancy?: number | null;
  discrepancy_value?: number | null;
  quantities: CycleQuantityDetail[];
  hasExpiry?: boolean;
  status?: string;
  [key: string]: any;
}

export interface CycleProductGroup {
  id?: string | number;
  sku: string;
  name: string;
  barcodes: string[];
  image?: string | null;
  imageUrl?: string | null;
  image_url?: string | null;
  hasValidBarcode?: boolean;
  isMultiLocation?: boolean;
  locationCount?: number;
  portalIndex?: number;
  primaryAisleSortKey?: string;
  isWeighted?: boolean;
  locations: CycleLocationRow[];
  isCompleted?: boolean;
  [key: string]: any;
}

export interface CycleBatchRecord {
  id: string;
  taskId?: string;
  reference?: string | number;
  cycleReference: string | number;
  referenceName?: string;
  status: string;
  isCompleted?: boolean;
  completedAt?: string | null;
  isW2W?: boolean;
  updatedAt?: string;
  locationsCount?: number;
  totalLocationsCount?: number;
  multiLocationSkusCount?: number;
  totalExpectedUnits?: number;
  strategy?: string;
  pickedBy?: string | null;
  skuCount?: number;
  totalUnits?: number;
  discrepanciesCount?: number;
  locationCount?: number;
  portalIndex?: number;
  primaryAisleSortKey?: string;
  locationGroups?: any[];
  w2wDetail?: any;
  products: CycleProductGroup[];
  [key: string]: any;
}

export interface QrCodeInstance {
  addData(data: string, mode?: string): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, col: number): boolean;
  createSvgTag(cellSize?: number | { cellSize?: number; margin?: number; scalable?: boolean }, margin?: number): string;
  createImgTag(cellSize?: number, margin?: number): string;
  createDataURL(cellSize?: number, margin?: number): string;
  createTableTag(cellSize?: number, margin?: number): string;
}

export type QrCodeFactory = (
  typeNumber: number,
  errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H' | string
) => QrCodeInstance;

export interface ShelfLocationSummary {
  locationName: string;
  locationType: string;
  quantity: number;
  expiryDate: string | null;
}
