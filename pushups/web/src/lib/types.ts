export type Day = string; // YYYY-MM-DD
export type Month = string; // YYYY-MM
export type Status = 'pending' | 'approved' | 'rejected';

export interface Profile {
  id: string;
  display_name: string;
  timezone: string;
  is_admin: boolean;
  is_active: boolean;
}

export interface Entry {
  id: number;
  user_id: string;
  day: Day;
  reps: number;
  status: Status;
  video_url: string | null;
  reject_reason: string | null;
  created_by: string;
  created_at: string;
  verified_by: string | null;
}

export interface Invite {
  code: string;
  created_at: string;
  expires_at: string;
  max_uses: number;
  uses: number;
  revoked: boolean;
}

export interface MonthTotal {
  month: Month;
  user_id: string;
  total: number;
  days: number;
}
