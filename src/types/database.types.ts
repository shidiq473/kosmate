export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.2"
  }
  public: {
    Tables: {
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          after_state: Json | null
          before_state: Json | null
          created_at: string
          entity_id: string
          entity_type: string
          household_id: string
          id: string
          reason: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          after_state?: Json | null
          before_state?: Json | null
          created_at?: string
          entity_id: string
          entity_type: string
          household_id: string
          id?: string
          reason?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          after_state?: Json | null
          before_state?: Json | null
          created_at?: string
          entity_id?: string
          entity_type?: string
          household_id?: string
          id?: string
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_logs_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      chore_assignments: {
        Row: {
          assigned_to: string
          chore_id: string
          completed_at: string | null
          completed_by: string | null
          created_at: string
          due_at: string
          household_id: string
          id: string
          notes: string | null
          scheduled_date: string
          status: Database["public"]["Enums"]["chore_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to: string
          chore_id: string
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string
          due_at: string
          household_id: string
          id?: string
          notes?: string | null
          scheduled_date: string
          status?: Database["public"]["Enums"]["chore_status"]
          updated_at?: string
        }
        Update: {
          assigned_to?: string
          chore_id?: string
          completed_at?: string | null
          completed_by?: string | null
          created_at?: string
          due_at?: string
          household_id?: string
          id?: string
          notes?: string | null
          scheduled_date?: string
          status?: Database["public"]["Enums"]["chore_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "chore_assignments_chore_household_fk"
            columns: ["chore_id", "household_id"]
            isOneToOne: false
            referencedRelation: "chores"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "chore_assignments_completed_by_fkey"
            columns: ["completed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chore_assignments_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chore_assignments_member_fk"
            columns: ["household_id", "assigned_to"]
            isOneToOne: false
            referencedRelation: "household_member_balances"
            referencedColumns: ["household_id", "user_id"]
          },
          {
            foreignKeyName: "chore_assignments_member_fk"
            columns: ["household_id", "assigned_to"]
            isOneToOne: false
            referencedRelation: "household_members"
            referencedColumns: ["household_id", "user_id"]
          },
        ]
      }
      chores: {
        Row: {
          created_at: string
          created_by: string
          description: string | null
          frequency: Database["public"]["Enums"]["chore_frequency"]
          household_id: string
          id: string
          is_active: boolean
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          description?: string | null
          frequency?: Database["public"]["Enums"]["chore_frequency"]
          household_id: string
          id?: string
          is_active?: boolean
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          description?: string | null
          frequency?: Database["public"]["Enums"]["chore_frequency"]
          household_id?: string
          id?: string
          is_active?: boolean
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "chores_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chores_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_shares: {
        Row: {
          created_at: string
          expense_id: string
          household_id: string
          id: string
          percentage_bps: number | null
          share_amount: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expense_id: string
          household_id: string
          id?: string
          percentage_bps?: number | null
          share_amount: number
          user_id: string
        }
        Update: {
          created_at?: string
          expense_id?: string
          household_id?: string
          id?: string
          percentage_bps?: number | null
          share_amount?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "expense_shares_expense_household_fk"
            columns: ["expense_id", "household_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "expense_shares_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_shares_member_fk"
            columns: ["household_id", "user_id"]
            isOneToOne: false
            referencedRelation: "household_member_balances"
            referencedColumns: ["household_id", "user_id"]
          },
          {
            foreignKeyName: "expense_shares_member_fk"
            columns: ["household_id", "user_id"]
            isOneToOne: false
            referencedRelation: "household_members"
            referencedColumns: ["household_id", "user_id"]
          },
        ]
      }
      expenses: {
        Row: {
          amends_expense_id: string | null
          amount: number
          category: Database["public"]["Enums"]["expense_category"]
          created_at: string
          created_by: string
          expense_date: string
          household_id: string
          id: string
          notes: string | null
          paid_by: string
          root_expense_id: string
          split_method: Database["public"]["Enums"]["split_method_type"]
          status: Database["public"]["Enums"]["expense_status"]
          superseded_by_id: string | null
          title: string
          updated_at: string
          version: number
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        ComputedFields: never
        Insert: {
          amends_expense_id?: string | null
          amount: number
          category?: Database["public"]["Enums"]["expense_category"]
          created_at?: string
          created_by: string
          expense_date?: string
          household_id: string
          id?: string
          notes?: string | null
          paid_by: string
          root_expense_id: string
          split_method?: Database["public"]["Enums"]["split_method_type"]
          status?: Database["public"]["Enums"]["expense_status"]
          superseded_by_id?: string | null
          title: string
          updated_at?: string
          version?: number
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          amends_expense_id?: string | null
          amount?: number
          category?: Database["public"]["Enums"]["expense_category"]
          created_at?: string
          created_by?: string
          expense_date?: string
          household_id?: string
          id?: string
          notes?: string | null
          paid_by?: string
          root_expense_id?: string
          split_method?: Database["public"]["Enums"]["split_method_type"]
          status?: Database["public"]["Enums"]["expense_status"]
          superseded_by_id?: string | null
          title?: string
          updated_at?: string
          version?: number
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "expenses_amends_household_fk"
            columns: ["amends_expense_id", "household_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "expenses_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_paid_by_member_fk"
            columns: ["household_id", "paid_by"]
            isOneToOne: false
            referencedRelation: "household_member_balances"
            referencedColumns: ["household_id", "user_id"]
          },
          {
            foreignKeyName: "expenses_paid_by_member_fk"
            columns: ["household_id", "paid_by"]
            isOneToOne: false
            referencedRelation: "household_members"
            referencedColumns: ["household_id", "user_id"]
          },
          {
            foreignKeyName: "expenses_root_household_fk"
            columns: ["root_expense_id", "household_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "expenses_superseded_household_fk"
            columns: ["superseded_by_id", "household_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "expenses_voided_by_fkey"
            columns: ["voided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      household_invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          code_hash: string
          code_hint: string
          created_at: string
          created_by: string
          expires_at: string
          household_id: string
          id: string
          invited_email: string | null
          max_uses: number
          revoked_at: string | null
          revoked_by: string | null
          role: Database["public"]["Enums"]["household_role"]
          status: Database["public"]["Enums"]["invitation_status"]
          token_hash: string
          updated_at: string
          use_count: number
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          code_hash: string
          code_hint: string
          created_at?: string
          created_by: string
          expires_at: string
          household_id: string
          id?: string
          invited_email?: string | null
          max_uses?: number
          revoked_at?: string | null
          revoked_by?: string | null
          role?: Database["public"]["Enums"]["household_role"]
          status?: Database["public"]["Enums"]["invitation_status"]
          token_hash: string
          updated_at?: string
          use_count?: number
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          code_hash?: string
          code_hint?: string
          created_at?: string
          created_by?: string
          expires_at?: string
          household_id?: string
          id?: string
          invited_email?: string | null
          max_uses?: number
          revoked_at?: string | null
          revoked_by?: string | null
          role?: Database["public"]["Enums"]["household_role"]
          status?: Database["public"]["Enums"]["invitation_status"]
          token_hash?: string
          updated_at?: string
          use_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "household_invitations_accepted_by_fkey"
            columns: ["accepted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "household_invitations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "household_invitations_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "household_invitations_revoked_by_fkey"
            columns: ["revoked_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      household_members: {
        Row: {
          created_at: string
          household_id: string
          id: string
          joined_at: string
          left_at: string | null
          role: Database["public"]["Enums"]["household_role"]
          status: Database["public"]["Enums"]["member_status"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          household_id: string
          id?: string
          joined_at?: string
          left_at?: string | null
          role?: Database["public"]["Enums"]["household_role"]
          status?: Database["public"]["Enums"]["member_status"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          household_id?: string
          id?: string
          joined_at?: string
          left_at?: string | null
          role?: Database["public"]["Enums"]["household_role"]
          status?: Database["public"]["Enums"]["member_status"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "household_members_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "household_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      households: {
        Row: {
          address: string | null
          created_at: string
          created_by: string
          description: string | null
          id: string
          name: string
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          created_at?: string
          created_by: string
          description?: string | null
          id?: string
          name: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          created_by?: string
          description?: string | null
          id?: string
          name?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "households_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_sensitive_details: {
        Row: {
          active_household_id: string | null
          created_at: string
          payment_info: string | null
          payment_info_visibility: Database["public"]["Enums"]["payment_visibility_type"]
          phone: string | null
          phone_visibility: Database["public"]["Enums"]["contact_visibility_type"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active_household_id?: string | null
          created_at?: string
          payment_info?: string | null
          payment_info_visibility?: Database["public"]["Enums"]["payment_visibility_type"]
          phone?: string | null
          phone_visibility?: Database["public"]["Enums"]["contact_visibility_type"]
          updated_at?: string
          user_id: string
        }
        Update: {
          active_household_id?: string | null
          created_at?: string
          payment_info?: string | null
          payment_info_visibility?: Database["public"]["Enums"]["payment_visibility_type"]
          phone?: string | null
          phone_visibility?: Database["public"]["Enums"]["contact_visibility_type"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_sensitive_details_active_household_id_fkey"
            columns: ["active_household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_sensitive_details_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          full_name: string
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          full_name: string
          id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          full_name?: string
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      settlements: {
        Row: {
          amount: number
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          created_by: string
          entry_type: Database["public"]["Enums"]["settlement_entry_type"]
          escalated_at: string | null
          escalated_by: string | null
          escalation_note: string | null
          household_id: string
          id: string
          idempotency_key: string
          last_reminded_at: string | null
          notes: string | null
          payee_id: string
          payer_id: string
          payment_date: string
          payment_method: string | null
          reversal_of_id: string | null
          reversal_reason: string | null
          reversed_at: string | null
          reversed_by: string | null
          status: Database["public"]["Enums"]["settlement_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          created_by: string
          entry_type?: Database["public"]["Enums"]["settlement_entry_type"]
          escalated_at?: string | null
          escalated_by?: string | null
          escalation_note?: string | null
          household_id: string
          id?: string
          idempotency_key: string
          last_reminded_at?: string | null
          notes?: string | null
          payee_id: string
          payer_id: string
          payment_date?: string
          payment_method?: string | null
          reversal_of_id?: string | null
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          status?: Database["public"]["Enums"]["settlement_status"]
          updated_at?: string
        }
        Update: {
          amount?: number
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          created_by?: string
          entry_type?: Database["public"]["Enums"]["settlement_entry_type"]
          escalated_at?: string | null
          escalated_by?: string | null
          escalation_note?: string | null
          household_id?: string
          id?: string
          idempotency_key?: string
          last_reminded_at?: string | null
          notes?: string | null
          payee_id?: string
          payer_id?: string
          payment_date?: string
          payment_method?: string | null
          reversal_of_id?: string | null
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          status?: Database["public"]["Enums"]["settlement_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "settlements_cancelled_by_fkey"
            columns: ["cancelled_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_confirmed_by_fkey"
            columns: ["confirmed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_escalated_by_fkey"
            columns: ["escalated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_payee_member_fk"
            columns: ["household_id", "payee_id"]
            isOneToOne: false
            referencedRelation: "household_member_balances"
            referencedColumns: ["household_id", "user_id"]
          },
          {
            foreignKeyName: "settlements_payee_member_fk"
            columns: ["household_id", "payee_id"]
            isOneToOne: false
            referencedRelation: "household_members"
            referencedColumns: ["household_id", "user_id"]
          },
          {
            foreignKeyName: "settlements_payer_member_fk"
            columns: ["household_id", "payer_id"]
            isOneToOne: false
            referencedRelation: "household_member_balances"
            referencedColumns: ["household_id", "user_id"]
          },
          {
            foreignKeyName: "settlements_payer_member_fk"
            columns: ["household_id", "payer_id"]
            isOneToOne: false
            referencedRelation: "household_members"
            referencedColumns: ["household_id", "user_id"]
          },
          {
            foreignKeyName: "settlements_reversal_household_fk"
            columns: ["reversal_of_id", "household_id"]
            isOneToOne: false
            referencedRelation: "settlements"
            referencedColumns: ["id", "household_id"]
          },
          {
            foreignKeyName: "settlements_reversed_by_fkey"
            columns: ["reversed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      household_member_balances: {
        Row: {
          available_credit_to_receive: number | null
          available_debt_to_settle: number | null
          confirmed_balance: number | null
          household_id: string | null
          pending_in: number | null
          pending_out: number | null
          projected_balance: number | null
          role: Database["public"]["Enums"]["household_role"] | null
          status: Database["public"]["Enums"]["member_status"] | null
          total_completed_in: number | null
          total_completed_out: number | null
          total_paid: number | null
          total_share: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "household_members_household_id_fkey"
            columns: ["household_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "household_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      accept_household_invitation: {
        Args: { p_code_hash?: string; p_token_hash?: string }
        Returns: {
          household_id: string
          role: Database["public"]["Enums"]["household_role"]
        }[]
      }
      amend_expense_with_shares: {
        Args: {
          p_amend_reason: string
          p_amount: number
          p_category: Database["public"]["Enums"]["expense_category"]
          p_expense_date: string
          p_expense_id: string
          p_notes: string
          p_paid_by: string
          p_shares: Json
          p_split_method: Database["public"]["Enums"]["split_method_type"]
          p_title: string
        }
        Returns: {
          new_expense_id: string
          previous_expense_id: string
          version: number
        }[]
      }
      cancel_pending_settlement: {
        Args: { p_reason?: string; p_settlement_id: string }
        Returns: {
          cancelled_at: string
          settlement_id: string
          status: Database["public"]["Enums"]["settlement_status"]
        }[]
      }
      complete_chore_and_schedule_next: {
        Args: { p_assignment_id: string; p_notes?: string }
        Returns: {
          completed_assignment_id: string
          next_assignment_id: string
        }[]
      }
      confirm_settlement: {
        Args: { p_settlement_id: string }
        Returns: {
          confirmed_at: string
          settlement_id: string
          status: Database["public"]["Enums"]["settlement_status"]
        }[]
      }
      create_expense_with_shares: {
        Args: {
          p_amount: number
          p_category: Database["public"]["Enums"]["expense_category"]
          p_expense_date: string
          p_household_id: string
          p_idempotency_key?: string
          p_notes: string
          p_paid_by: string
          p_shares: Json
          p_split_method: Database["public"]["Enums"]["split_method_type"]
          p_title: string
        }
        Returns: {
          expense_id: string
          replayed: boolean
          version: number
        }[]
      }
      create_household_invitation: {
        Args: {
          p_code_hash: string
          p_code_hint: string
          p_expires_in_hours?: number
          p_household_id: string
          p_invited_email?: string
          p_role?: Database["public"]["Enums"]["household_role"]
          p_token_hash: string
        }
        Returns: {
          expires_at: string
          invitation_id: string
        }[]
      }
      create_household_with_admin: {
        Args: {
          p_address?: string
          p_description?: string
          p_idempotency_key?: string
          p_name: string
          p_timezone?: string
        }
        Returns: {
          household_id: string
          replayed: boolean
        }[]
      }
      deactivate_or_leave_member: {
        Args: { p_household_id: string; p_target_user_id: string }
        Returns: {
          left_at: string
          status: Database["public"]["Enums"]["member_status"]
          user_id: string
        }[]
      }
      get_household_member_directory: {
        Args: { p_household_id: string }
        Returns: {
          full_name: string
          joined_at: string
          payment_info: string
          phone: string
          role: Database["public"]["Enums"]["household_role"]
          status: Database["public"]["Enums"]["member_status"]
          user_id: string
        }[]
      }
      preview_household_invitation: {
        Args: { p_code_hash?: string; p_token_hash?: string }
        Returns: {
          assigned_role: Database["public"]["Enums"]["household_role"]
          email_restricted: boolean
          expires_at: string
          household_id: string
          household_name: string
          household_timezone: string
          inviter_name: string
          preview_status: string
        }[]
      }
      record_settlement: {
        Args: {
          p_amount: number
          p_household_id: string
          p_idempotency_key: string
          p_notes: string
          p_payee_id: string
          p_payer_id: string
          p_payment_date: string
          p_payment_method: string
        }
        Returns: {
          replayed: boolean
          settlement_id: string
          status: Database["public"]["Enums"]["settlement_status"]
        }[]
      }
      remind_or_escalate_pending_settlement: {
        Args: { p_action: string; p_note?: string; p_settlement_id: string }
        Returns: {
          action_applied: string
          action_at: string
          settlement_id: string
        }[]
      }
      reverse_completed_settlement: {
        Args: {
          p_idempotency_key: string
          p_reason: string
          p_settlement_id: string
        }
        Returns: {
          original_settlement_id: string
          reversal_settlement_id: string
          reversed_at: string
        }[]
      }
      revoke_household_invitation: {
        Args: { p_household_id: string; p_invitation_id: string }
        Returns: {
          invitation_id: string
          revoked_at: string
          status: Database["public"]["Enums"]["invitation_status"]
        }[]
      }
      update_household_member_role: {
        Args: {
          p_household_id: string
          p_new_role: Database["public"]["Enums"]["household_role"]
          p_target_user_id: string
        }
        Returns: {
          role: Database["public"]["Enums"]["household_role"]
          user_id: string
        }[]
      }
      void_expense: {
        Args: { p_expense_id: string; p_reason: string }
        Returns: {
          expense_id: string
          status: Database["public"]["Enums"]["expense_status"]
          voided_at: string
        }[]
      }
    }
    Enums: {
      chore_frequency: "once" | "daily" | "weekly" | "monthly"
      chore_status: "pending" | "completed"
      contact_visibility_type: "private" | "household_active"
      expense_category:
        | "utilities"
        | "internet"
        | "groceries"
        | "cleaning"
        | "gas_water"
        | "maintenance"
        | "rent"
        | "other"
      expense_status: "active" | "superseded" | "voided"
      household_role: "admin" | "member"
      invitation_status: "pending" | "accepted" | "revoked" | "expired"
      member_status: "active" | "inactive"
      payment_visibility_type:
        | "private"
        | "counterparties_only"
        | "household_active"
      settlement_entry_type: "payment" | "reversal"
      settlement_status: "pending" | "completed" | "cancelled"
      split_method_type: "equal" | "custom" | "percentage"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      chore_frequency: ["once", "daily", "weekly", "monthly"],
      chore_status: ["pending", "completed"],
      contact_visibility_type: ["private", "household_active"],
      expense_category: [
        "utilities",
        "internet",
        "groceries",
        "cleaning",
        "gas_water",
        "maintenance",
        "rent",
        "other",
      ],
      expense_status: ["active", "superseded", "voided"],
      household_role: ["admin", "member"],
      invitation_status: ["pending", "accepted", "revoked", "expired"],
      member_status: ["active", "inactive"],
      payment_visibility_type: [
        "private",
        "counterparties_only",
        "household_active",
      ],
      settlement_entry_type: ["payment", "reversal"],
      settlement_status: ["pending", "completed", "cancelled"],
      split_method_type: ["equal", "custom", "percentage"],
    },
  },
} as const
