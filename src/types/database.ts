export type TripStatus = "active" | "closed";
export type MemberRole = "admin" | "member";
export type TravelMode = "car" | "bus" | "train" | "flight" | "bike" | "walk";
export type ExpenseCategory =
  | "stay"
  | "food"
  | "transport"
  | "activities"
  | "shopping"
  | "other";
export type SplitType = "equal" | "exact";
export type PaymentMode = "upi" | "cash";
export type ReminderFrequency = "off" | "daily" | "weekly";

export interface Trip {
  id: string;
  name: string;
  origin: string;
  destination: string;
  start_date: string;
  end_date: string;
  base_currency: string;
  join_code: string;
  status: TripStatus;
  created_by: string;
  version: number;
  created_at: string;
  reminder_frequency?: ReminderFrequency;
  last_reminder_sent_at?: string | null;
}

export interface TripMember {
  id: string;
  trip_id: string;
  user_id: string | null;
  display_name: string;
  role: MemberRole;
  joined_date: string;
  left_date: string | null;
  budget_upi_paise: number;
  budget_cash_paise: number;
  created_at: string;
}

export interface Stop {
  id: string;
  trip_id: string;
  name: string;
  lat: number | null;
  lng: number | null;
  order_index: number;
  travel_mode_from_prev: TravelMode;
  arrival_at: string | null;
  departure_at: string | null;
  duration_mins: number | null;
  notes: string | null;
  version: number;
  created_at: string;
}

export interface ExpenseSplit {
  id: string;
  expense_id: string;
  trip_id: string;
  member_id: string;
  share_paise: number;
}

export interface ExpensePayer {
  memberId: string;
  paidPaise: number;
}

export interface Expense {
  id: string;
  trip_id: string;
  title: string;
  amount_paise: number;
  category: ExpenseCategory;
  expense_date: string;
  paid_by_member_id: string;
  split_type: SplitType;
  is_fixed_upfront: boolean;
  payment_mode: PaymentMode;
  payers?: ExpensePayer[] | null;
  created_by: string;
  created_at: string;
  expense_splits?: ExpenseSplit[];
}

export interface TripMessage {
  id: string;
  trip_id: string;
  sender_member_id: string | null;
  recipient_member_id: string | null;
  ciphertext: string;
  iv: string;
  is_system_reminder: boolean;
  created_at: string;
}