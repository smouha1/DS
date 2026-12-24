/* ============================================================================
   cycleCountHarFallback.ts — Built-in HAR-verified DS60 Offline Snapshot
   ============================================================================ */

/**
 * Built-in HAR-verified DS60 snapshot (`DMARTWALL.CYCVLENEW2.HAR` + `walltowall.HAR`)
 * used when the Extension Bridge is offline and no local snapshot has been cached yet,
 * so Cycle Count and Wall-to-Wall (W2W) remain 100% functional on mobile / localhost / offline.
 */
export function getBuiltInHarFallbackSnapshot() {
  const eoyTaskId = 'e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0';
  const testTaskId = '3071b54a-7271-4bcd-a647-b62ab450c330';
  const completedLocs = [
    {
      location_name: 'A01-01-001',
      picker_name: 'Elsayed Elbanna',
      status: 'COMPLETED',
      batch_status: 'COUNTED',
      skus: [
        {
          sku: '300698',
          name: 'Everyday Roastery Schweppes Orginal Mojito Can, 550ml',
          barcode: '["02503004370090"]',
          image_url: 'https://images.deliveryhero.io/image/darkstores/nv-global-catalog/eg/76c2502f-2224-4e31-b382-3313dbce4d28.png',
          qty: 85,
          counted: 85,
          im_recount: null,
          discrepancy_details: '',
          last_activity_at: '2026-12-01T17:04:53Z',
          is_weighted: false,
        },
        {
          sku: '300699',
          name: 'Everyday Roastery Kiwi Lemonade Can, 550ml',
          barcode: '["02503004370106"]',
          image_url: 'https://talabat.dhmedia.io/image/darkstores-eg/EGY_2503004370106.JPG',
          qty: 40,
          counted: 40,
          im_recount: null,
          discrepancy_details: '',
          last_activity_at: '2026-12-01T17:04:53Z',
          is_weighted: false,
        },
      ],
    },
  ];
  const inProgressLocs = [
    {
      location_name: 'A01-19-005',
      picker_name: 'Elsayed Elbanna',
      status: 'IN_PROGRESS',
      batch_status: 'IN_PROGRESS',
      skus: [
        {
          sku: '902192',
          name: 'El Bawadi Plain Halawa Spread, 160g',
          barcode: '["06223000760376"]',
          image_url: 'https://talabat.dhmedia.io/image/product-information-management/685920e3b4584fb82fdaa31c.jpg',
          qty: 12,
          counted: 12,
          im_recount: null,
          discrepancy_details: '',
          last_activity_at: '2026-12-01T17:04:56Z',
          is_weighted: false,
        },
        {
          sku: '902203',
          name: 'El Bawadi Tahina 240 gm',
          barcode: '["06223000761021"]',
          image_url: 'https://talabat.dhmedia.io/image/darkstores-eg/EGY_6223000761021.JPG',
          qty: 14,
          counted: null,
          im_recount: null,
          discrepancy_details: '',
          last_activity_at: '2026-12-01T17:04:56Z',
          is_weighted: false,
        },
      ],
    },
  ];
  const unassignedLocs = [
    {
      location_name: 'A01-17-008',
      picker_name: '',
      status: 'UNASSIGNED',
      batch_status: 'UNASSIGNED',
      skus: [
        {
          sku: '931620',
          name: 'Elbawadi Strawberry Creamy Jam, 365g',
          barcode: '["06223000762738"]',
          image_url: 'https://images.deliveryhero.io/image/darkstores/nv-global-catalog/eg/29bc89e2-78f7-4e2e-840e-c423b721d0e0.JPG',
          qty: 2,
          counted: null,
          im_recount: null,
          discrepancy_details: '',
          last_activity_at: '2026-12-01T17:04:56Z',
          is_weighted: false,
        },
      ],
    },
    {
      location_name: 'A01-19-007',
      picker_name: '',
      status: 'UNASSIGNED',
      batch_status: 'UNASSIGNED',
      skus: [
        {
          sku: '902202',
          name: 'El Bawadi Tahina - 125 gm',
          barcode: '["06223000761014"]',
          image_url: 'https://images.deliveryhero.io/image/product-information-management/67e3f99af7d12b672b0abb90.JPG',
          qty: 22,
          counted: null,
          im_recount: null,
          discrepancy_details: '',
          last_activity_at: '2026-12-01T17:04:56Z',
          is_weighted: false,
        },
      ],
    },
  ];

  return {
    kpi: {
      number_cycle_count_completed: 1,
      total_distinct_counted_sku: 399,
      share_of_assortment_pct: 2.1344888,
      sku_level_defect_rate_pct: 5.764411,
      unit_level_defect_rate_pct: 0,
    },
    rawList: {
      items: [
        {
          id: 'ebeb0059-8d64-40b0-938a-2622ad06f994',
          strategy: 'MANUAL',
          reference: 851418,
          is_deletable: false,
          batches: [
            {
              id: 'd6ef3917-910e-42c2-9b51-eeafc276faa5',
              reference: 3692353,
              status: 'IN_PROGRESS',
              picked_by: 'mahmoudsmuhammed1@gmail.com',
              products: [
                {
                  id: '0d52edf2-6e21-4b36-9f53-a6cc662f4d44',
                  sku: '922395',
                  name: 'Mickey Magazines Bundle (1001 to 1004)',
                  barcodes: ['00110104042023'],
                  image_url: 'https://talabat.dhmedia.io/image/darkstores-eg/EGY_110104042023.JPG',
                  on_hand_quantity: 6,
                  location_expiry_mapping: [
                    { location_name: 'E01-02-006', location_type: 'NORMAL', quantities: [{ quantity: 6, expiry_date: null }] },
                  ],
                  counts: [],
                },
                {
                  id: 'ef4d6f49-0192-4888-a76f-545f12dc9318',
                  sku: '300698',
                  name: 'Everyday Roastery Schweppes Orginal Mojito Can, 550ml',
                  barcodes: ['02503004370090'],
                  image_url: 'https://images.deliveryhero.io/image/darkstores/nv-global-catalog/eg/76c2502f-2224-4e31-b382-3313dbce4d28.png',
                  on_hand_quantity: 85,
                  location_expiry_mapping: [
                    { location_name: 'A01-01-001', location_type: 'NORMAL', quantities: [{ quantity: 85, expiry_date: null }] },
                  ],
                  counts: [{ location_name: 'A01-01-001', count: 85 }],
                },
                {
                  id: 'b712edf2-6e21-4b36-9f53-a6cc662f9021',
                  sku: '902192',
                  name: 'El Bawadi Plain Halawa Spread, 160g',
                  barcodes: ['06223000760376'],
                  image_url: 'https://talabat.dhmedia.io/image/product-information-management/685920e3b4584fb82fdaa31c.jpg',
                  on_hand_quantity: 12,
                  location_expiry_mapping: [
                    { location_name: 'A01-19-005', location_type: 'NORMAL', quantities: [{ quantity: 12, expiry_date: null }] },
                  ],
                  counts: [{ location_name: 'A01-19-005', count: 12 }],
                },
              ],
            },
          ],
        },
      ],
    },
    w2wData: {
      provenance: 'cached',
      raw: {
        items: [
          {
            id: eoyTaskId,
            reference_code: 852285,
            reference_name: 'EOY Stock Take',
            status: 'IN_PROGRESS',
            location_sample: 'full_store_location',
            locations_count: 1006,
            sku_count: 8313,
            total_units: 415674,
            discrepancies_count: 81,
            placed_at: '2026-12-01T17:04:43Z',
          },
          {
            id: testTaskId,
            reference_code: 787491,
            reference_name: 'Test',
            status: 'COMPLETED',
            location_sample: 'partial_store_location',
            locations_count: 5,
            sku_count: 19,
            total_units: 142,
            discrepancies_count: 10,
            placed_at: '2026-11-28T11:20:00Z',
          },
        ],
        pagination: { page: 1, per_page: 5, total_items: 2, total_pages: 1 },
      },
      detailsByTaskId: {
        [eoyTaskId]: {
          provenance: 'cached',
          skus: {
            items: [
              {
                sku: '922395',
                name: 'Mickey Magazines Bundle (1001 to 1004)',
                barcode: '00110104042023',
                image_url: 'https://talabat.dhmedia.io/image/darkstores-eg/EGY_110104042023.JPG',
                location_data: [
                  {
                    location_name: 'E01-02-006',
                    qty: 6,
                    counted: null,
                    recount_qty: null,
                    im_recount_qty: null,
                    discrepancy_text: '',
                    discrepancy_value: 0,
                    date: '2026-12-01T17:05:18Z',
                    expiry_dates: null,
                    adjusted_stock_delta: null,
                    discrepancies: null,
                  },
                ],
                enable_location_only_adjustment: false,
                is_weighted: false,
              },
              {
                sku: '300698',
                name: 'Everyday Roastery Schweppes Orginal Mojito Can, 550ml',
                barcode: '02503004370090',
                image_url: 'https://images.deliveryhero.io/image/darkstores/nv-global-catalog/eg/76c2502f-2224-4e31-b382-3313dbce4d28.png',
                location_data: [
                  {
                    location_name: 'A01-01-001',
                    qty: 85,
                    counted: 85,
                    recount_qty: null,
                    im_recount_qty: null,
                    discrepancy_text: '',
                    discrepancy_value: 0,
                    date: '2026-12-01T17:04:53Z',
                    expiry_dates: null,
                    adjusted_stock_delta: null,
                    discrepancies: null,
                  },
                ],
                enable_location_only_adjustment: false,
                is_weighted: false,
              },
              {
                sku: '902192',
                name: 'El Bawadi Plain Halawa Spread, 160g',
                barcode: '06223000760376',
                image_url: 'https://talabat.dhmedia.io/image/product-information-management/685920e3b4584fb82fdaa31c.jpg',
                location_data: [
                  {
                    location_name: 'A01-19-005',
                    qty: 12,
                    counted: 12,
                    recount_qty: null,
                    im_recount_qty: null,
                    discrepancy_text: '',
                    discrepancy_value: 0,
                    date: '2026-12-01T17:04:56Z',
                    expiry_dates: null,
                    adjusted_stock_delta: null,
                    discrepancies: null,
                  },
                ],
                enable_location_only_adjustment: false,
                is_weighted: false,
              },
              {
                sku: '931620',
                name: 'Elbawadi Strawberry Creamy Jam, 365g',
                barcode: '06223000762738',
                image_url: 'https://images.deliveryhero.io/image/darkstores/nv-global-catalog/eg/29bc89e2-78f7-4e2e-840e-c423b721d0e0.JPG',
                location_data: [
                  {
                    location_name: 'A01-17-008',
                    qty: 2,
                    counted: null,
                    recount_qty: null,
                    im_recount_qty: null,
                    discrepancy_text: '',
                    discrepancy_value: 0,
                    date: '2026-12-01T17:04:56Z',
                    expiry_dates: null,
                    adjusted_stock_delta: null,
                    discrepancies: null,
                  },
                ],
                enable_location_only_adjustment: false,
                is_weighted: false,
              },
            ],
            pagination: { page: 1, per_page: 50, total_items: 8311, loaded_items: 4, total_pages: 167, loaded_pages: 1, has_more: true },
          },
          locations: {
            items: [...completedLocs, ...inProgressLocs, ...unassignedLocs],
            pagination: { page: 1, per_page: 50, total_items: 1006, loaded_items: 4, total_pages: 21, loaded_pages: 1, has_more: true },
          },
          locationsByStatus: {
            ALL: {
              items: [...completedLocs, ...inProgressLocs, ...unassignedLocs],
              pagination: { page: 1, per_page: 50, total_items: 1006, loaded_items: 4, total_pages: 21, loaded_pages: 1, has_more: true },
            },
            UNASSIGNED: {
              items: unassignedLocs,
              pagination: { page: 1, per_page: 50, total_items: 887, loaded_items: 2, total_pages: 18, loaded_pages: 1, has_more: true },
            },
            IN_PROGRESS: {
              items: inProgressLocs,
              pagination: { page: 1, per_page: 50, total_items: 1, loaded_items: 1, total_pages: 1, loaded_pages: 1, has_more: false },
            },
            COMPLETED: {
              items: completedLocs,
              pagination: { page: 1, per_page: 50, total_items: 118, loaded_items: 1, total_pages: 3, loaded_pages: 1, has_more: true },
            },
          },
          recounts: { items: [], pagination: { page: 1, per_page: 50, total_items: 0, total_pages: 0 } },
        },
        [testTaskId]: {
          provenance: 'cached',
          skus: {
            items: [
              {
                sku: '300698',
                name: 'Everyday Roastery Schweppes Orginal Mojito Can, 550ml',
                barcode: '02503004370090',
                image_url: 'https://images.deliveryhero.io/image/darkstores/nv-global-catalog/eg/76c2502f-2224-4e31-b382-3313dbce4d28.png',
                location_data: [
                  {
                    location_name: 'A01-01-001',
                    qty: 15,
                    counted: 14,
                    recount_qty: 14,
                    im_recount_qty: null,
                    discrepancy_text: '-1 Short',
                    discrepancy_value: -1,
                    date: '2026-11-28T11:25:00Z',
                    expiry_dates: ['2027-03-01'],
                    adjusted_stock_delta: -1,
                    discrepancies: { damaged_items: 1, expired_items: 0, other_notes: '' },
                  },
                ],
                enable_location_only_adjustment: false,
                is_weighted: false,
              },
            ],
            pagination: { page: 1, per_page: 50, total_items: 19, loaded_items: 1, total_pages: 1, loaded_pages: 1, has_more: false },
          },
          locations: {
            items: completedLocs,
            pagination: { page: 1, per_page: 50, total_items: 5, loaded_items: 1, total_pages: 1, loaded_pages: 1, has_more: false },
          },
          recounts: {
            items: [
              {
                batch_id: 'rec-b1',
                recount_id: 'R-787491',
                status: 'COMPLETED',
                batch_status: 'DONE',
                picker_name: 'Abdallah',
                products: [
                  {
                    sku: '300698',
                    name: 'Everyday Roastery Schweppes Orginal Mojito Can, 550ml',
                    barcode: '02503004370090',
                    image_url: 'https://images.deliveryhero.io/image/darkstores/nv-global-catalog/eg/76c2502f-2224-4e31-b382-3313dbce4d28.png',
                    location_name: 'A01-01-001',
                    total_stock: 15,
                    counted: 14,
                    recounted: 14,
                    discrepancy_value: -1,
                    discrepancy_details: '-1 Short',
                    date: '2026-11-28T11:25:00Z',
                  },
                ],
              },
            ],
            pagination: { page: 1, per_page: 50, total_items: 1, total_pages: 1 },
          },
        },
      },
    },
    fetchedAt: Date.now(),
  };
}

