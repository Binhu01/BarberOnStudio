export type UserRole = "OWNER" | "ADMIN" | "MANAGER" | "EMPLOYEE";

export interface Profile {
  id: string;
  full_name: string | null;
  email: string;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface Membership {
  id: string;
  organization_id: string;
  user_id: string;
  role: UserRole;
  status: "active" | "suspended";
  created_at: string;
}

export type { Database, Json } from './database.generated';
import type { Database } from './database.generated';
export type TableName = keyof Database['public']['Tables'];
export type TableRow<Name extends TableName> = Database['public']['Tables'][Name]['Row'];
export type TableInsert<Name extends TableName> = Database['public']['Tables'][Name]['Insert'];
export type TableUpdate<Name extends TableName> = Database['public']['Tables'][Name]['Update'];
