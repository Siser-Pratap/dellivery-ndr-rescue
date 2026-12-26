export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: { name: string; phone: string; preferred_language: string | null };
  address: { line1: string; city: string; pincode: string };
  items: { sku: string; name: string; qty: number }[];
}

export interface NdrPage {
  events: NdrEvent[];
  nextPage: number | null;
}

export type Slot = "morning" | "afternoon" | "evening";

export interface Reattempt {
  /** YYYY-MM-DD in IST: today to 3 days ahead, never a Sunday. */
  date: string;
  slot: Slot;
  note?: string;
}

export interface AddressUpdate {
  line1: string;
  landmark: string;
  city: string;
  pincode: string;
}
