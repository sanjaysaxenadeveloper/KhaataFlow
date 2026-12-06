/**
 * Seed domain catalog and retailers for KhaataFlow.
 * HONESTY NOTICE: All SKU prices, pack sizes, HSN codes, and GST rates below
 * are DEMO DATA for prototype demonstration and testing. In production, GST
 * rates must be loaded from an official HSN-keyed notification table.
 */

import type { Paise } from './money.ts';

export const IS_DEMO_DATA = true;
export const DEMO_DATA_NOTICE =
  'DEMO DATA: Seed wholesale prices, pack tables, and GST rates are demonstration values, not official tax schedules.';

export const HOME_GST_STATE = '27'; // Maharashtra (intra-state = CGST + SGST)

export interface Sku {
  readonly skuId: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly hsn: string;
  readonly gstRatePct: number; // integer percent: 0, 5, 12, 18
  readonly baseUnit: string;
  readonly pricePaise: Paise; // taxable price per base unit in integer paise
  readonly packTable: Readonly<Record<string, number>>; // canonical unit -> base units
  readonly defaultUnit: string;
  readonly typicalMax: number; // in defaultUnit; above this triggers LARGE_QTY flag
  readonly isDemoData: true;
}

export interface Retailer {
  readonly retailerId: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly stateCode: string;
  readonly creditLimitPaise: Paise;
  readonly openingBalancePaise: Paise;
  readonly upiVpa: string;
  readonly email?: string;
  readonly isDemoData?: boolean;
}

export const CATALOG: readonly Sku[] = [
  {
    skuId: 'PARLEG',
    name: 'Parle-G Gluco 56g',
    aliases: ['parle', 'parleg', 'parle-g', 'parle g', 'glucose'],
    hsn: '19053100',
    gstRatePct: 18,
    baseUnit: 'packet',
    pricePaise: 424, // ₹4.24
    packTable: { packet: 1, dozen: 12, carton: 144 },
    defaultUnit: 'carton',
    typicalMax: 40,
    isDemoData: true,
  },
  {
    skuId: 'MAGGI',
    name: 'Maggi Masala 70g',
    aliases: ['maggi', 'magi', 'maggie', 'noodles'],
    hsn: '19023010',
    gstRatePct: 12,
    baseUnit: 'packet',
    pricePaise: 1250, // ₹12.50
    packTable: { packet: 1, dozen: 12, carton: 96 },
    defaultUnit: 'carton',
    typicalMax: 30,
    isDemoData: true,
  },
  {
    skuId: 'OIL1L',
    name: 'Fortune Sunflower Oil 1L pouch',
    aliases: ['fortune', 'tel', 'oil', 'sunflower', 'refined', '1l tel', '1l oil', 'pouch tel', 'pouch oil'],
    hsn: '15121910',
    gstRatePct: 5,
    baseUnit: 'pouch',
    pricePaise: 12800, // ₹128.00
    packTable: { pouch: 1, dozen: 12, carton: 12 },
    defaultUnit: 'carton',
    typicalMax: 40,
    isDemoData: true,
  },
  {
    skuId: 'OIL15T',
    name: 'Fortune Sunflower Oil 15L tin',
    aliases: ['tin tel', 'tin oil', 'dabba tel', '15l tel', '15l oil', 'tel', 'oil', 'fortune', 'sunflower'],
    hsn: '15121910',
    gstRatePct: 5,
    baseUnit: 'tin',
    pricePaise: 189000, // ₹1,890.00
    packTable: { tin: 1 },
    defaultUnit: 'tin',
    typicalMax: 15,
    isDemoData: true,
  },
  {
    skuId: 'ATTA10',
    name: 'Aashirvaad Atta 10kg',
    aliases: ['atta', 'aata', 'aashirvaad', 'ashirvad', 'flour'],
    hsn: '11010000',
    gstRatePct: 0,
    baseUnit: 'bag',
    pricePaise: 38500, // ₹385.00
    packTable: { bag: 1 },
    defaultUnit: 'bag',
    typicalMax: 60,
    isDemoData: true,
  },
  {
    skuId: 'SALT1',
    name: 'Tata Salt 1kg',
    aliases: ['salt', 'namak', 'tata namak', 'tata salt'],
    hsn: '25010010',
    gstRatePct: 0,
    baseUnit: 'packet',
    pricePaise: 2600, // ₹26.00
    packTable: { packet: 1, carton: 25, bori: 25 },
    defaultUnit: 'carton',
    typicalMax: 40,
    isDemoData: true,
  },
  {
    skuId: 'SUGAR',
    name: 'Sugar loose',
    aliases: ['sugar', 'chini', 'cheeni', 'shakkar'],
    hsn: '17019990',
    gstRatePct: 5,
    baseUnit: 'kg',
    pricePaise: 4300, // ₹43.00
    packTable: { kg: 1, bori: 50, quintal: 100 },
    defaultUnit: 'bori',
    typicalMax: 40,
    isDemoData: true,
  },
];

export const CATALOG_BY_ID: Readonly<Record<string, Sku>> = Object.fromEntries(
  CATALOG.map((s) => [s.skuId, s]),
);

export const RETAILERS: readonly Retailer[] = [
  {
    retailerId: 'R001',
    name: 'Sharma General Store',
    aliases: ['sharma', 'sharma ji', 'sharma store', 'sharma general', 'sharma general store'],
    stateCode: '27', // Intra-state (CGST + SGST)
    creditLimitPaise: 5000000, // ₹50,000.00
    openingBalancePaise: 3800000, // ₹38,000.00
    upiVpa: 'khaataflow.demo@upi',
    isDemoData: true,
  },
  {
    retailerId: 'R002',
    name: 'Gupta Kirana',
    aliases: ['gupta', 'gupta ji', 'gupta kirana', 'gupta store'],
    stateCode: '27', // Intra-state (CGST + SGST)
    creditLimitPaise: 2000000, // ₹20,000.00
    openingBalancePaise: 500000, // ₹5,000.00
    upiVpa: 'khaataflow.demo@upi',
    isDemoData: true,
  },
  {
    retailerId: 'R003',
    name: 'Raj Traders',
    aliases: ['raj', 'raj traders', 'raj ji'],
    stateCode: '24', // Gujarat — Inter-state (IGST)
    creditLimitPaise: 10000000, // ₹1,00,000.00
    openingBalancePaise: 0, // ₹0.00
    upiVpa: 'khaataflow.demo@upi',
    isDemoData: true,
  },
  {
    retailerId: 'R004',
    name: 'Verma Super Mart',
    aliases: ['verma', 'verma ji', 'verma super', 'verma mart', 'verma super mart'],
    stateCode: '27', // Intra-state (CGST + SGST)
    creditLimitPaise: 3000000, // ₹30,000.00
    openingBalancePaise: 2900000, // ₹29,000.00
    upiVpa: 'khaataflow.demo@upi',
    isDemoData: true,
  },
];

export const RETAILERS_BY_ID: Readonly<Record<string, Retailer>> = Object.fromEntries(
  RETAILERS.map((r) => [r.retailerId, r]),
);

export function getSkuSpokenUnits(sku: Sku): string[] {
  const map: Record<string, string> = {
    carton: 'peti',
    dozen: 'dozen',
    packet: 'packet',
    pouch: 'pouch',
    tin: 'tin',
    bag: 'bag',
    bori: 'bori',
    kg: 'kg',
    quintal: 'quintal',
  };
  return Object.keys(sku.packTable).map((u) => map[u] ?? u);
}
