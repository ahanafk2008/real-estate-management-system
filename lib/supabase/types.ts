export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          company_id: string | null
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          new_values: Json | null
          old_values: Json | null
          owner_id: string
          summary: string | null
        }
        Insert: {
          action: string
          actor_id?: string | null
          company_id?: string | null
          created_at?: string
          entity_id: string
          entity_type: string
          id?: string
          new_values?: Json | null
          old_values?: Json | null
          owner_id?: string
          summary?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          company_id?: string | null
          created_at?: string
          entity_id?: string
          entity_type?: string
          id?: string
          new_values?: Json | null
          old_values?: Json | null
          owner_id?: string
          summary?: string | null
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
            foreignKeyName: "audit_logs_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      bmr_accounts: {
        Row: {
          bmr_number: string
          bmr_number_key: string | null
          booking_money_amount: number | null
          cancelled_at: string | null
          cancelled_by: string | null
          created_at: string
          customer_id: string
          generated_at: string
          id: string
          installment_amount: number | null
          installment_count: number | null
          owner_id: string
          project_id: string
          schedule_source: string
          status: Database["public"]["Enums"]["bmr_status"]
          updated_at: string
        }
        Insert: {
          bmr_number?: string
          bmr_number_key?: never
          booking_money_amount?: number | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          customer_id: string
          generated_at?: string
          id?: string
          installment_amount?: number | null
          installment_count?: number | null
          owner_id?: string
          project_id: string
          schedule_source?: string
          status?: Database["public"]["Enums"]["bmr_status"]
          updated_at?: string
        }
        Update: {
          bmr_number?: string
          bmr_number_key?: never
          booking_money_amount?: number | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          customer_id?: string
          generated_at?: string
          id?: string
          installment_amount?: number | null
          installment_count?: number | null
          owner_id?: string
          project_id?: string
          schedule_source?: string
          status?: Database["public"]["Enums"]["bmr_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bmr_accounts_cancelled_by_fkey"
            columns: ["cancelled_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bmr_accounts_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bmr_accounts_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bmr_accounts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      bmr_documents: {
        Row: {
          bmr_id: string
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          document_type: Database["public"]["Enums"]["document_type_bmr"]
          file_size_bytes: number
          id: string
          is_current: boolean
          mime_type: string
          original_filename: string
          ownership_history_id: string | null
          storage_key: string
          updated_at: string
          uploaded_by: string
          version: number
        }
        Insert: {
          bmr_id: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          document_type: Database["public"]["Enums"]["document_type_bmr"]
          file_size_bytes: number
          id?: string
          is_current?: boolean
          mime_type: string
          original_filename: string
          ownership_history_id?: string | null
          storage_key: string
          updated_at?: string
          uploaded_by: string
          version?: number
        }
        Update: {
          bmr_id?: string
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          document_type?: Database["public"]["Enums"]["document_type_bmr"]
          file_size_bytes?: number
          id?: string
          is_current?: boolean
          mime_type?: string
          original_filename?: string
          ownership_history_id?: string | null
          storage_key?: string
          updated_at?: string
          uploaded_by?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "bmr_documents_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bmr_documents_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
          {
            foreignKeyName: "bmr_documents_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bmr_documents_ownership_history_id_fkey"
            columns: ["ownership_history_id"]
            isOneToOne: false
            referencedRelation: "ownership_history"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bmr_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      bmr_properties: {
        Row: {
          bmr_id: string
          booking_date: string
          booking_money_amount: number | null
          booking_money_received: number
          created_at: string
          id: string
          notes: string | null
          property_id: string
          status: Database["public"]["Enums"]["bmr_property_status"]
          updated_at: string
        }
        Insert: {
          bmr_id: string
          booking_date: string
          booking_money_amount: number | null
          booking_money_received?: number
          created_at?: string
          id?: string
          notes?: string | null
          property_id: string
          status?: Database["public"]["Enums"]["bmr_property_status"]
          updated_at?: string
        }
        Update: {
          bmr_id?: string
          booking_date?: string
          booking_money_amount?: number | null
          booking_money_received?: number
          created_at?: string
          id?: string
          notes?: string | null
          property_id?: string
          status?: Database["public"]["Enums"]["bmr_property_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bmr_properties_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bmr_properties_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
          {
            foreignKeyName: "bmr_properties_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "properties"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_documents: {
        Row: {
          created_at: string
          customer_id: string
          deleted_at: string | null
          deleted_by: string | null
          document_type: Database["public"]["Enums"]["document_type_customer"]
          file_size_bytes: number
          id: string
          is_current: boolean
          mime_type: string
          original_filename: string
          storage_key: string
          updated_at: string
          uploaded_by: string
          version: number
        }
        Insert: {
          created_at?: string
          customer_id: string
          deleted_at?: string | null
          deleted_by?: string | null
          document_type: Database["public"]["Enums"]["document_type_customer"]
          file_size_bytes: number
          id?: string
          is_current?: boolean
          mime_type: string
          original_filename: string
          storage_key: string
          updated_at?: string
          uploaded_by: string
          version?: number
        }
        Update: {
          created_at?: string
          customer_id?: string
          deleted_at?: string | null
          deleted_by?: string | null
          document_type?: Database["public"]["Enums"]["document_type_customer"]
          file_size_bytes?: number
          id?: string
          is_current?: boolean
          mime_type?: string
          original_filename?: string
          storage_key?: string
          updated_at?: string
          uploaded_by?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "customer_documents_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_documents_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_phone_numbers: {
        Row: {
          created_at: string
          customer_id: string
          id: string
          is_primary: boolean
          label: string | null
          phone_number: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          customer_id: string
          id?: string
          is_primary?: boolean
          label?: string | null
          phone_number: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          customer_id?: string
          id?: string
          is_primary?: boolean
          label?: string | null
          phone_number?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_phone_numbers_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          address: string | null
          alternate_phone: string | null
          created_at: string
          date_of_birth: string | null
          deleted_at: string | null
          deleted_by: string | null
          email: string | null
          father_name: string | null
          full_name: string
          id: string
          mother_name: string | null
          nid: string | null
          owner_id: string
          phone: string | null
          profession: string | null
          status: Database["public"]["Enums"]["customer_status"]
          updated_at: string
        }
        Insert: {
          address?: string | null
          alternate_phone?: string | null
          created_at?: string
          date_of_birth?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          email?: string | null
          father_name?: string | null
          full_name: string
          id?: string
          mother_name?: string | null
          nid?: string | null
          owner_id?: string
          phone?: string | null
          profession?: string | null
          status?: Database["public"]["Enums"]["customer_status"]
          updated_at?: string
        }
        Update: {
          address?: string | null
          alternate_phone?: string | null
          created_at?: string
          date_of_birth?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          email?: string | null
          father_name?: string | null
          full_name?: string
          id?: string
          mother_name?: string | null
          nid?: string | null
          owner_id?: string
          phone?: string | null
          profession?: string | null
          status?: Database["public"]["Enums"]["customer_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customers_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customers_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      deleted_records: {
        Row: {
          created_at: string
          deleted_at: string
          deleted_by: string | null
          entity_id: string
          entity_type: string
          id: string
          owner_id: string
          purge_after: string
          purged_at: string | null
          restore_payload: Json | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string
          deleted_by?: string | null
          entity_id: string
          entity_type: string
          id?: string
          owner_id?: string
          purge_after?: string
          purged_at?: string | null
          restore_payload?: Json | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string
          deleted_by?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          owner_id?: string
          purge_after?: string
          purged_at?: string | null
          restore_payload?: Json | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "deleted_records_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deleted_records_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      development_charges: {
        Row: {
          amount_due: number
          bmr_id: string
          bmr_property_id: string | null
          created_at: string
          id: string
          label: string | null
          paid_amount: number
          status: string
          updated_at: string
        }
        Insert: {
          amount_due: number
          bmr_id: string
          bmr_property_id?: string | null
          created_at?: string
          id?: string
          label?: string | null
          paid_amount?: number
          status?: string
          updated_at?: string
        }
        Update: {
          amount_due?: number
          bmr_id?: string
          bmr_property_id?: string | null
          created_at?: string
          id?: string
          label?: string | null
          paid_amount?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "development_charges_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "development_charges_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
          {
            foreignKeyName: "development_charges_bmr_property_id_fkey"
            columns: ["bmr_property_id"]
            isOneToOne: false
            referencedRelation: "bmr_properties"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_adjustments: {
        Row: {
          booking_money_paid_delta: number
          booking_money_payable_delta: number
          bmr_id: string
          created_at: string
          created_by: string
          dev_charges_paid_delta: number
          dev_charges_payable_delta: number
          id: string
          installments_paid_delta: number
          installments_payable_delta: number
          reason: string
          reg_charges_paid_delta: number
          reg_charges_payable_delta: number
          total_paid_delta: number
          total_payable_delta: number
        }
        Insert: {
          booking_money_paid_delta?: number
          booking_money_payable_delta?: number
          bmr_id: string
          created_at?: string
          created_by: string
          dev_charges_paid_delta?: number
          dev_charges_payable_delta?: number
          id?: string
          installments_paid_delta?: number
          installments_payable_delta?: number
          reason: string
          reg_charges_paid_delta?: number
          reg_charges_payable_delta?: number
          total_paid_delta?: number
          total_payable_delta?: number
        }
        Update: {
          booking_money_paid_delta?: number
          booking_money_payable_delta?: number
          bmr_id?: string
          created_at?: string
          created_by?: string
          dev_charges_paid_delta?: number
          dev_charges_payable_delta?: number
          id?: string
          installments_paid_delta?: number
          installments_payable_delta?: number
          reason?: string
          reg_charges_paid_delta?: number
          reg_charges_payable_delta?: number
          total_paid_delta?: number
          total_payable_delta?: number
        }
        Relationships: [
          {
            foreignKeyName: "financial_adjustments_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "financial_adjustments_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      installments: {
        Row: {
          amount: number
          bmr_id: string
          created_at: string
          id: string
          installment_no: number
          paid_amount: number
          status: Database["public"]["Enums"]["installment_status"]
          updated_at: string
        }
        Insert: {
          amount: number
          bmr_id: string
          created_at?: string
          id?: string
          installment_no: number
          paid_amount?: number
          status?: Database["public"]["Enums"]["installment_status"]
          updated_at?: string
        }
        Update: {
          amount?: number
          bmr_id?: string
          created_at?: string
          id?: string
          installment_no?: number
          paid_amount?: number
          status?: Database["public"]["Enums"]["installment_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "installments_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "installments_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
        ]
      }
      land_registration_plots: {
        Row: {
          bmr_property_id: string
          created_at: string
          dag_number: string
          id: string
          khatian: string
          land_registration_id: string
          mouza: string
          updated_at: string
        }
        Insert: {
          bmr_property_id: string
          created_at?: string
          dag_number: string
          id?: string
          khatian: string
          land_registration_id: string
          mouza: string
          updated_at?: string
        }
        Update: {
          bmr_property_id?: string
          created_at?: string
          dag_number?: string
          id?: string
          khatian?: string
          land_registration_id?: string
          mouza?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "land_registration_plots_bmr_property_id_fkey"
            columns: ["bmr_property_id"]
            isOneToOne: false
            referencedRelation: "bmr_properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "land_registration_plots_land_registration_id_fkey"
            columns: ["land_registration_id"]
            isOneToOne: false
            referencedRelation: "land_registrations"
            referencedColumns: ["id"]
          },
        ]
      }
      land_registrations: {
        Row: {
          bmr_id: string
          created_at: string
          deed_number: string
          document_file_name: string | null
          document_file_size: number | null
          document_mime_type: string | null
          document_storage_key: string | null
          id: string
          notes: string | null
          owner_id: string
          plot_size: number
          plot_size_unit: string
          purchaser_name: string
          registered_by: string
          registration_date: string
          seller_name: string
          updated_at: string
        }
        Insert: {
          bmr_id: string
          created_at?: string
          deed_number: string
          document_file_name?: string | null
          document_file_size?: number | null
          document_mime_type?: string | null
          document_storage_key?: string | null
          id?: string
          notes?: string | null
          owner_id?: string
          plot_size: number
          plot_size_unit: string
          purchaser_name: string
          registered_by: string
          registration_date: string
          seller_name: string
          updated_at?: string
        }
        Update: {
          bmr_id?: string
          created_at?: string
          deed_number?: string
          document_file_name?: string | null
          document_file_size?: number | null
          document_mime_type?: string | null
          document_storage_key?: string | null
          id?: string
          notes?: string | null
          owner_id?: string
          plot_size?: number
          plot_size_unit?: string
          purchaser_name?: string
          registered_by?: string
          registration_date?: string
          seller_name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "land_registrations_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "land_registrations_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
          {
            foreignKeyName: "land_registrations_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "land_registrations_registered_by_fkey"
            columns: ["registered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mfa_recovery_codes: {
        Row: {
          code_hash: string
          created_at: string
          id: string
          used_at: string | null
          user_id: string
        }
        Insert: {
          code_hash: string
          created_at?: string
          id?: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          code_hash?: string
          created_at?: string
          id?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      nominees: {
        Row: {
          address: string | null
          created_at: string
          customer_id: string
          date_of_birth: string | null
          deleted_at: string | null
          deleted_by: string | null
          full_name: string
          id: string
          nid: string | null
          phone: string | null
          relation: string
          updated_at: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          customer_id: string
          date_of_birth?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          full_name: string
          id?: string
          nid?: string | null
          phone?: string | null
          relation: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          customer_id?: string
          date_of_birth?: string | null
          deleted_at?: string | null
          deleted_by?: string | null
          full_name?: string
          id?: string
          nid?: string | null
          phone?: string | null
          relation?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "nominees_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "nominees_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_preferences: {
        Row: {
          enabled: boolean
          type: string
          updated_at: string
          user_id: string
        }
        Insert: {
          enabled?: boolean
          type: string
          updated_at?: string
          user_id: string
        }
        Update: {
          enabled?: boolean
          type?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notification_preferences_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "v_profile_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          link_path: string | null
          message: string
          metadata: Json | null
          read_at: string | null
          recipient_id: string
          title: string
          type: string
        }
        Insert: {
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          link_path?: string | null
          message: string
          metadata?: Json | null
          read_at?: string | null
          recipient_id: string
          title: string
          type: string
        }
        Update: {
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          link_path?: string | null
          message?: string
          metadata?: Json | null
          read_at?: string | null
          recipient_id?: string
          title?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ownership_history: {
        Row: {
          bmr_id: string
          created_at: string
          id: string
          notes: string | null
          owner_customer_id: string
          performed_by: string
          reason: string | null
          updated_at: string
          valid_from: string
          valid_to: string | null
        }
        Insert: {
          bmr_id: string
          created_at?: string
          id?: string
          notes?: string | null
          owner_customer_id: string
          performed_by: string
          reason?: string | null
          updated_at?: string
          valid_from: string
          valid_to?: string | null
        }
        Update: {
          bmr_id?: string
          created_at?: string
          id?: string
          notes?: string | null
          owner_customer_id?: string
          performed_by?: string
          reason?: string | null
          updated_at?: string
          valid_from?: string
          valid_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ownership_history_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ownership_history_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
          {
            foreignKeyName: "ownership_history_owner_customer_id_fkey"
            columns: ["owner_customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ownership_history_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_allocations: {
        Row: {
          allocation_type: Database["public"]["Enums"]["allocation_type"]
          amount: number
          bmr_id: string
          bmr_property_id: string | null
          created_at: string
          created_by: string
          development_charge_id: string | null
          id: string
          installment_id: string | null
          payment_id: string
          registration_charge_id: string | null
          reversed_at: string | null
          reversed_by_allocation_id: string | null
          reversed_by_refund_allocation_id: string | null
          status: Database["public"]["Enums"]["allocation_status"]
          updated_at: string
        }
        Insert: {
          allocation_type: Database["public"]["Enums"]["allocation_type"]
          amount: number
          bmr_id: string
          bmr_property_id?: string | null
          created_at?: string
          created_by: string
          development_charge_id?: string | null
          id?: string
          installment_id?: string | null
          payment_id: string
          registration_charge_id?: string | null
          reversed_at?: string | null
          reversed_by_allocation_id?: string | null
          reversed_by_refund_allocation_id?: string | null
          status?: Database["public"]["Enums"]["allocation_status"]
          updated_at?: string
        }
        Update: {
          allocation_type?: Database["public"]["Enums"]["allocation_type"]
          amount?: number
          bmr_id?: string
          bmr_property_id?: string | null
          created_at?: string
          created_by?: string
          development_charge_id?: string | null
          id?: string
          installment_id?: string | null
          payment_id?: string
          registration_charge_id?: string | null
          reversed_at?: string | null
          reversed_by_allocation_id?: string | null
          reversed_by_refund_allocation_id?: string | null
          status?: Database["public"]["Enums"]["allocation_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_allocations_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
          {
            foreignKeyName: "payment_allocations_bmr_property_id_fkey"
            columns: ["bmr_property_id"]
            isOneToOne: false
            referencedRelation: "bmr_properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_development_charge_id_fkey"
            columns: ["development_charge_id"]
            isOneToOne: false
            referencedRelation: "development_charges"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_installment_id_fkey"
            columns: ["installment_id"]
            isOneToOne: false
            referencedRelation: "installments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "v_payment_refunds"
            referencedColumns: ["payment_id"]
          },
          {
            foreignKeyName: "payment_allocations_registration_charge_id_fkey"
            columns: ["registration_charge_id"]
            isOneToOne: false
            referencedRelation: "registration_charges"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_reversed_by_allocation_id_fkey"
            columns: ["reversed_by_allocation_id"]
            isOneToOne: false
            referencedRelation: "payment_allocations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_reversed_by_refund_allocation_id_fkey"
            columns: ["reversed_by_refund_allocation_id"]
            isOneToOne: false
            referencedRelation: "refund_allocations"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          bank_name: string | null
          bmr_id: string
          bounce_reason: string | null
          bounced_at: string | null
          cheque_date: string | null
          cheque_number: string | null
          created_at: string
          id: string
          method: Database["public"]["Enums"]["payment_method"]
          mobile_banking_provider: string | null
          notes: string | null
          payment_date: string
          receipt_number: string | null
          recorded_by: string
          status: Database["public"]["Enums"]["payment_status"]
          transaction_reference: string | null
          updated_at: string
        }
        Insert: {
          amount: number
          bank_name?: string | null
          bmr_id: string
          bounce_reason?: string | null
          bounced_at?: string | null
          cheque_date?: string | null
          cheque_number?: string | null
          created_at?: string
          id?: string
          method: Database["public"]["Enums"]["payment_method"]
          mobile_banking_provider?: string | null
          notes?: string | null
          payment_date: string
          receipt_number?: string | null
          recorded_by: string
          status?: Database["public"]["Enums"]["payment_status"]
          transaction_reference?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number
          bank_name?: string | null
          bmr_id?: string
          bounce_reason?: string | null
          bounced_at?: string | null
          cheque_date?: string | null
          cheque_number?: string | null
          created_at?: string
          id?: string
          method?: Database["public"]["Enums"]["payment_method"]
          mobile_banking_provider?: string | null
          notes?: string | null
          payment_date?: string
          receipt_number?: string | null
          recorded_by?: string
          status?: Database["public"]["Enums"]["payment_status"]
          transaction_reference?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
          {
            foreignKeyName: "payments_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pending_password_changes: {
        Row: {
          consumed_at: string | null
          created_at: string
          email: string
          encrypted_new_password: string
          expires_at: string
          id: string
          token_hash: string
          updated_at: string
          user_id: string
        }
        Insert: {
          consumed_at?: string | null
          created_at?: string
          email: string
          encrypted_new_password: string
          expires_at: string
          id?: string
          token_hash: string
          updated_at?: string
          user_id: string
        }
        Update: {
          consumed_at?: string | null
          created_at?: string
          email?: string
          encrypted_new_password?: string
          expires_at?: string
          id?: string
          token_hash?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          company_id: string | null
          created_at: string
          full_name: string
          id: string
          is_active: boolean
          mfa_enrolled_at: string | null
          phone: string | null
          recovery_email: string | null
          recovery_email_verified_at: string | null
          role: Database["public"]["Enums"]["user_role"]
          updated_at: string
        }
        Insert: {
          company_id?: string | null
          created_at?: string
          full_name: string
          id: string
          is_active?: boolean
          mfa_enrolled_at?: string | null
          phone?: string | null
          recovery_email?: string | null
          recovery_email_verified_at?: string | null
          role: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Update: {
          company_id?: string | null
          created_at?: string
          full_name?: string
          id?: string
          is_active?: boolean
          mfa_enrolled_at?: string | null
          phone?: string | null
          recovery_email?: string | null
          recovery_email_verified_at?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Relationships: []
      }
      projects: {
        Row: {
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          location: string | null
          name: string
          owner_id: string
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          location?: string | null
          name: string
          owner_id?: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          location?: string | null
          name?: string
          owner_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "projects_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      properties: {
        Row: {
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          map_col: number | null
          map_polygon: Json | null
          map_row: number | null
          notes: string | null
          owner_id: string
          plot_number: string
          price: number | null
          project_id: string
          size: number | null
          size_unit: string | null
          status: Database["public"]["Enums"]["property_status"]
          updated_at: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          map_col?: number | null
          map_polygon?: Json | null
          map_row?: number | null
          notes?: string | null
          owner_id?: string
          plot_number: string
          price?: number | null
          project_id: string
          size?: number | null
          size_unit?: string | null
          status?: Database["public"]["Enums"]["property_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          map_col?: number | null
          map_polygon?: Json | null
          map_row?: number | null
          notes?: string | null
          owner_id?: string
          plot_number?: string
          price?: number | null
          project_id?: string
          size?: number | null
          size_unit?: string | null
          status?: Database["public"]["Enums"]["property_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "properties_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "properties_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "properties_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      recovery_email_verifications: {
        Row: {
          consumed_at: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          token_hash: string
          updated_at: string
          user_id: string
        }
        Insert: {
          consumed_at?: string | null
          created_at?: string
          email: string
          expires_at: string
          id?: string
          token_hash: string
          updated_at?: string
          user_id: string
        }
        Update: {
          consumed_at?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          token_hash?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      mfa_recovery_grants: {
        Row: {
          consumed_at: string | null
          created_at: string
          expires_at: string
          grant_id_hash: string
          id: string
          revoked_at: string | null
          revoked_reason: string | null
          session_id: string
          user_id: string
        }
        Insert: {
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          grant_id_hash: string
          id?: string
          revoked_at?: string | null
          revoked_reason?: string | null
          session_id: string
          user_id: string
        }
        Update: {
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          grant_id_hash?: string
          id?: string
          revoked_at?: string | null
          revoked_reason?: string | null
          session_id?: string
          user_id?: string
        }
        Relationships: []
      }
      rate_limit_counters: {
        Row: {
          count: number
          created_at: string
          id: string
          key: string
          updated_at: string
          window_seconds: number
          window_start: string
        }
        Insert: {
          count?: number
          created_at?: string
          id?: string
          key: string
          updated_at?: string
          window_seconds: number
          window_start: string
        }
        Update: {
          count?: number
          created_at?: string
          id?: string
          key?: string
          updated_at?: string
          window_seconds?: number
          window_start?: string
        }
        Relationships: []
      }
      refund_allocations: {
        Row: {
          amount: number
          created_at: string
          id: string
          notes: string | null
          payment_allocation_id: string
          refund_id: string
          status: string
          updated_at: string
        }
        Insert: {
          amount: number
          created_at?: string
          id?: string
          notes?: string | null
          payment_allocation_id: string
          refund_id: string
          status?: string
          updated_at?: string
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          notes?: string | null
          payment_allocation_id?: string
          refund_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "refund_allocations_payment_allocation_id_fkey"
            columns: ["payment_allocation_id"]
            isOneToOne: false
            referencedRelation: "payment_allocations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refund_allocations_refund_id_fkey"
            columns: ["refund_id"]
            isOneToOne: false
            referencedRelation: "refunds"
            referencedColumns: ["id"]
          },
        ]
      }
      refunds: {
        Row: {
          amount: number
          approved_by: string
          bank_name: string | null
          bmr_id: string
          cancelled_at: string | null
          cancelled_by: string | null
          cheque_date: string | null
          cheque_number: string | null
          created_at: string
          id: string
          method: Database["public"]["Enums"]["payment_method"]
          mobile_banking_provider: string | null
          payment_id: string
          reason: string
          recorded_by: string
          refund_date: string
          status: Database["public"]["Enums"]["refund_status"]
          transaction_reference: string | null
          updated_at: string
        }
        Insert: {
          amount: number
          approved_by: string
          bank_name?: string | null
          bmr_id: string
          cancelled_at?: string | null
          cancelled_by?: string | null
          cheque_date?: string | null
          cheque_number?: string | null
          created_at?: string
          id?: string
          method: Database["public"]["Enums"]["payment_method"]
          mobile_banking_provider?: string | null
          payment_id: string
          reason: string
          recorded_by: string
          refund_date: string
          status?: Database["public"]["Enums"]["refund_status"]
          transaction_reference?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number
          approved_by?: string
          bank_name?: string | null
          bmr_id?: string
          cancelled_at?: string | null
          cancelled_by?: string | null
          cheque_date?: string | null
          cheque_number?: string | null
          created_at?: string
          id?: string
          method?: Database["public"]["Enums"]["payment_method"]
          mobile_banking_provider?: string | null
          payment_id?: string
          reason?: string
          recorded_by?: string
          refund_date?: string
          status?: Database["public"]["Enums"]["refund_status"]
          transaction_reference?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "refunds_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
          {
            foreignKeyName: "refunds_cancelled_by_fkey"
            columns: ["cancelled_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "v_payment_refunds"
            referencedColumns: ["payment_id"]
          },
          {
            foreignKeyName: "refunds_recorded_by_fkey"
            columns: ["recorded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      registration_charges: {
        Row: {
          amount: number
          bmr_id: string
          charge_type: string
          created_at: string
          created_by: string
          description: string | null
          due_date: string | null
          id: string
          paid_amount: number
          status: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          amount: number
          bmr_id: string
          charge_type: string
          created_at?: string
          created_by: string
          description?: string | null
          due_date?: string | null
          id?: string
          paid_amount?: number
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          amount?: number
          bmr_id?: string
          charge_type?: string
          created_at?: string
          created_by?: string
          description?: string | null
          due_date?: string | null
          id?: string
          paid_amount?: number
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "registration_charges_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "registration_charges_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
          {
            foreignKeyName: "registration_charges_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "registration_charges_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      v_profile_directory: {
        Row: {
          full_name: string
          id: string
          is_active: boolean
          role: Database["public"]["Enums"]["user_role"]
        }
        Insert: {
          full_name?: never
          id?: never
          is_active?: never
          role?: never
        }
        Update: {
          full_name?: never
          id?: never
          is_active?: never
          role?: never
        }
        Relationships: []
      }
      v_bmr_ledger: {
        Row: {
          bmr_id: string
          bmr_number: string | null
          bmr_status: Database["public"]["Enums"]["bmr_status"]
          booking_money_account_amount: number | null
          booking_money_allocated: number
          booking_money_model: string
          booking_money_paid: number
          booking_money_payable: number
          booking_money_unallocated: number
          customer_id: string
          dev_charges_paid: number
          dev_charges_payable: number
          installment_amount: number | null
          installment_count: number | null
          installments_paid: number
          installments_payable: number
          project_id: string
          reg_charges_paid: number
          reg_charges_payable: number
          remaining: number
          schedule_source: string | null
          total_paid: number
          total_payable: number
        }
        Insert: {
          bmr_id?: string | null
          bmr_number?: string | null
          bmr_status?: Database["public"]["Enums"]["bmr_status"] | null
          booking_money_account_amount?: never
          booking_money_allocated?: never
          booking_money_model?: never
          booking_money_paid?: never
          booking_money_payable?: never
          booking_money_unallocated?: never
          customer_id?: string | null
          dev_charges_paid?: never
          dev_charges_payable?: never
          installment_amount?: number | null
          installment_count?: number | null
          installments_paid?: never
          installments_payable?: never
          project_id?: string | null
          reg_charges_paid?: never
          reg_charges_payable?: never
          remaining?: never
          schedule_source?: string | null
          total_paid?: never
          total_payable?: never
        }
        Update: {
          bmr_id?: string | null
          bmr_number?: string | null
          bmr_status?: Database["public"]["Enums"]["bmr_status"] | null
          booking_money_account_amount?: never
          booking_money_allocated?: never
          booking_money_model?: never
          booking_money_paid?: never
          booking_money_payable?: never
          booking_money_unallocated?: never
          customer_id?: string | null
          dev_charges_paid?: never
          dev_charges_payable?: never
          installment_amount?: number | null
          installment_count?: number | null
          installments_paid?: never
          installments_payable?: never
          project_id?: string | null
          reg_charges_paid?: never
          reg_charges_payable?: never
          remaining?: never
          schedule_source?: string | null
          total_paid?: never
          total_payable?: never
        }
        Relationships: [
          {
            foreignKeyName: "bmr_accounts_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bmr_accounts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      v_bmr_refunds: {
        Row: {
          active_refund_count: number | null
          bmr_id: string | null
          refund_count_all_time: number | null
          refunded_amount: number | null
          refunded_amount_all_time: number | null
        }
        Relationships: [
          {
            foreignKeyName: "refunds_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "refunds_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
        ]
      }
      v_development_charges_with_payment_state: {
        Row: {
          amount_due: number | null
          bmr_id: string | null
          bmr_number: string | null
          bmr_property_id: string | null
          created_at: string | null
          customer_id: string | null
          customer_name: string | null
          id: string | null
          label: string | null
          outstanding: number | null
          paid_amount: number | null
          payment_state: string | null
          status: string | null
          updated_at: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bmr_accounts_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "development_charges_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "development_charges_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
          {
            foreignKeyName: "development_charges_bmr_property_id_fkey"
            columns: ["bmr_property_id"]
            isOneToOne: false
            referencedRelation: "bmr_properties"
            referencedColumns: ["id"]
          },
        ]
      }
      v_installments_with_payment_state: {
        Row: {
          amount: number | null
          bmr_id: string | null
          bmr_number: string | null
          created_at: string | null
          customer_id: string | null
          customer_name: string | null
          id: string | null
          installment_no: number | null
          outstanding: number | null
          paid_amount: number | null
          payment_priority: number | null
          payment_state: string | null
          status: Database["public"]["Enums"]["installment_status"] | null
          updated_at: string | null
        }
        Relationships: [
          {
            foreignKeyName: "bmr_accounts_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "installments_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "installments_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
        ]
      }
      v_payment_refunds: {
        Row: {
          bmr_id: string | null
          net_received: number | null
          payment_amount: number | null
          payment_id: string | null
          payment_status: Database["public"]["Enums"]["payment_status"] | null
          receipt_number: string | null
          refunded_amount: number | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "bmr_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_bmr_id_fkey"
            columns: ["bmr_id"]
            isOneToOne: false
            referencedRelation: "v_bmr_ledger"
            referencedColumns: ["bmr_id"]
          },
        ]
      }
    }
    Functions: {
      apply_allocation_plan: {
        Args: {
          p_actor_id: string
          p_bmr_id: string
          p_expected_total: number
          p_payment_id: string
          p_plan: Json
        }
        Returns: undefined
      }
      accept_staff_invitation: {
        Args: { p_token: string }
        Returns: string
      }
      assert_active_admin: { Args: { p_actor_id: string }; Returns: undefined }
      bootstrap_company: {
        Args: { p_name: string }
        Returns: string
      }
      bounce_cheque: {
        Args: { p_actor_id: string; p_payment_id: string; p_reason: string }
        Returns: undefined
      }
      cancel_bmr: {
        Args: { p_actor_id: string; p_bmr_id: string; p_reason: string }
        Returns: undefined
      }
      cancel_payment: {
        Args: { p_actor_id: string; p_payment_id: string; p_reason: string }
        Returns: undefined
      }
      cancel_refund: {
        Args: { p_actor_id: string; p_reason: string; p_refund_id: string }
        Returns: undefined
      }
      correct_bmr_financials: {
        Args: {
          p_actor_id?: string
          p_bmr_id: string
          p_booking_money_paid: number
          p_booking_money_payable: number
          p_dev_charges_paid: number
          p_dev_charges_payable: number
          p_installments_paid: number
          p_installments_payable: number
          p_reason: string
          p_reg_charges_paid: number
          p_reg_charges_payable: number
          p_total_paid: number
          p_total_payable: number
        }
        Returns: undefined
      }
      create_staff_invitation: {
        Args: { p_expires_in?: unknown }
        Returns: string
      }
      create_bmr: {
        Args: {
          p_actor_id: string
          p_bmr_number?: string | null
          p_customer_id: string
          p_installment_amount: number
          p_project_id: string
        }
        Returns: string
      }
      create_development_charge: {
        Args: {
          p_actor_id?: string
          p_amount_due: number
          p_bmr_id: string
          p_label: string | null
        }
        Returns: string
      }
      create_land_registration: {
        Args: {
          p_actor_id?: string
          p_bmr_id: string
          p_deed_number: string
          p_notes?: string | null
          p_plot_size: number
          p_plot_size_unit: string
          p_plots: Json
          p_purchaser_name: string
          p_registration_date: string
          p_seller_name: string
        }
        Returns: string
      }
      create_registration_charge: {
        Args: {
          p_actor_id?: string
          p_amount: number
          p_bmr_id: string
          p_charge_type: string
          p_description: string
          p_due_date?: string
        }
        Returns: string
      }
      early_settlement: {
        Args: {
          p_actor_id: string
          p_amount: number
          p_bmr_id: string
          p_method: Database["public"]["Enums"]["payment_method"]
          p_notes?: string
          p_payment_date: string
        }
        Returns: string
      }
      edit_bmr_property_booking_money: {
        Args: {
          p_actor_id?: string
          p_bmr_property_id: string
          p_booking_money_amount: number
          p_reason?: string
        }
        Returns: string
      }
      edit_development_charge: {
        Args: {
          p_actor_id?: string
          p_amount_due: number
          p_charge_id: string
          p_label: string
          p_reason?: string
        }
        Returns: undefined
      }
      edit_installment_schedule: {
        Args: {
          p_actor_id?: string
          p_bmr_id: string
          p_installment_amount: number
          p_reason?: string
        }
        Returns: undefined
      }
      edit_payment: {
        Args: {
          p_actor_id: string
          p_new_amount: number
          p_new_bank_name?: string
          p_new_cheque_date?: string
          p_new_cheque_number?: string
          p_new_method: Database["public"]["Enums"]["payment_method"]
          p_new_mobile_banking_provider?: string
          p_new_notes?: string
          p_new_payment_date: string
          p_new_plan: Json
          p_new_receipt_number?: string
          p_new_transaction_reference?: string
          p_payment_id: string
        }
        Returns: undefined
      }
      edit_registration_charge: {
        Args: {
          p_actor_id?: string
          p_amount: number
          p_charge_id: string
          p_charge_type: string
          p_description: string
          p_due_date?: string
          p_reason?: string
        }
        Returns: undefined
      }
      generate_installments: {
        Args: { p_actor_id: string; p_bmr_id: string }
        Returns: undefined
      }
      get_staff_invitation_details: {
        Args: { p_token: string }
        Returns: Json
      }
      is_admin: { Args: never; Returns: boolean }
      is_staff: { Args: never; Returns: boolean }
      link_plot_to_bmr: {
        Args: {
          p_actor_id: string
          p_bmr_id: string
          p_booking_date: string
          p_booking_money_amount: number | null
          p_property_id: string
        }
        Returns: string
      }
      mfa_regenerate_recovery_codes: {
        Args: { p_code_hashes: string[]; p_user_id: string }
        Returns: number
      }
      hash_grant_id: {
        Args: { p_grant_id: string }
        Returns: string
      }
      claim_mfa_recovery_grant: {
        Args: { p_grant_id_hash: string; p_session_id: string; p_user_id: string }
        Returns: Json
      }
      revoke_mfa_recovery_grants: {
        Args: { p_reason: string; p_user_id: string }
        Returns: number
      }
      cleanup_expired_mfa_recovery_grants: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      check_rate_limit: {
        Args: { p_key: string; p_max_requests: number; p_window_seconds: number }
        Returns: Json
      }
      cleanup_expired_rate_limit_counters: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      owns_bmr: { Args: { p_bmr_id: string }; Returns: boolean }
      owns_customer: { Args: { p_customer_id: string }; Returns: boolean }
      owns_deleted_record: {
        Args: { p_deleted_record_id: string }
        Returns: boolean
      }
      owns_land_registration: {
        Args: { p_land_registration_id: string }
        Returns: boolean
      }
      owns_project: { Args: { p_project_id: string }; Returns: boolean }
      owns_property: { Args: { p_property_id: string }; Returns: boolean }
      owns_source_row: {
        Args: { p_entity_id: string; p_entity_type: string }
        Returns: boolean
      }
      promote_staff_to_admin: {
        Args: { p_target_user_id: string }
        Returns: undefined
      }
      rebuild_bmr_caches: {
        Args: { p_actor_id?: string; p_bmr_id: string }
        Returns: undefined
      }
      record_activity: {
        Args: {
          p_entity_id: string
          p_entity_type: string
          p_limit?: number
          p_offset?: number
        }
        Returns: {
          action: string
          actor_id: string | null
          company_id: string | null
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          new_values: Json | null
          old_values: Json | null
          owner_id: string
          summary: string | null
        }[]
      }
      record_payment: {
        Args: {
          p_actor_id: string
          p_amount: number
          p_bank_name?: string
          p_bmr_id: string
          p_cheque_date?: string
          p_cheque_number?: string
          p_method: Database["public"]["Enums"]["payment_method"]
          p_mobile_banking_provider?: string
          p_notes?: string
          p_payment_date: string
          p_plan: Json
          p_receipt_number?: string
          p_transaction_reference?: string
        }
        Returns: string
      }
      refund_payment: {
        Args: {
          p_actor_id: string
          p_amount: number
          p_approved_by: string
          p_bank_name?: string
          p_bmr_id: string
          p_cheque_date?: string
          p_cheque_number?: string
          p_method: Database["public"]["Enums"]["payment_method"]
          p_mobile_banking_provider?: string
          p_payment_id: string
          p_reason: string
          p_refund_date: string
          p_target_allocation_ids: string[]
          p_transaction_reference?: string
        }
        Returns: string
      }
      remove_bmr_document: {
        Args: { p_actor_id: string; p_document_id: string }
        Returns: undefined
      }
      remove_customer: {
        Args: { p_actor_id: string; p_customer_id: string }
        Returns: undefined
      }
      remove_customer_document: {
        Args: { p_actor_id: string; p_document_id: string }
        Returns: undefined
      }
      remove_project: {
        Args: { p_actor_id: string; p_project_id: string }
        Returns: undefined
      }
      remove_property: {
        Args: { p_actor_id: string; p_property_id: string }
        Returns: undefined
      }
      require_admin: { Args: { p_actor_id?: string }; Returns: string }
      revoke_staff_invitation: {
        Args: { p_invitation_id: string }
        Returns: undefined
      }
      transfer_ownership: {
        Args: {
          p_actor_id: string
          p_bmr_id: string
          p_new_owner_customer_id: string
          p_notes?: string
          p_transfer_date: string
        }
        Returns: string
      }
      void_registration_charge: {
        Args: { p_actor_id?: string; p_charge_id: string; p_reason?: string }
        Returns: undefined
      }
      write_audit: {
        Args: {
          p_action: string
          p_actor_id: string
          p_entity_id: string
          p_entity_type: string
          p_new_values?: Json
          p_old_values?: Json
          p_summary?: string
        }
        Returns: undefined
      }
    }
    Enums: {
      allocation_status: "ACTIVE" | "REVERSED"
      allocation_type: "BOOKING" | "INSTALLMENT" | "DEV_CHARGE" | "REG_CHARGE"
      bmr_property_status: "ACTIVE" | "COMPLETED" | "CANCELLED"
      bmr_status: "ACTIVE" | "CANCELLED" | "COMPLETED"
      customer_status: "ACTIVE" | "ARCHIVED"
      document_type_bmr:
        | "BOOKING_FORM"
        | "TRANSFER"
        | "RECEIPT"
        | "REFUND_RECEIPT"
        | "SUCCESSOR_CERTIFICATE"
        | "OTHER"
      document_type_customer:
        | "NID_FRONT"
        | "NID_BACK"
        | "PHOTO"
        | "NOMINEE"
        | "SUCCESSOR_CERTIFICATE"
        | "OTHER"
      installment_status: "ACTIVE" | "CANCELLED"
      payment_method: "CASH" | "CHEQUE" | "MOBILE_BANKING" | "BANK"
      payment_status: "ACTIVE" | "CANCELLED" | "BOUNCED"
      property_status: "AVAILABLE" | "BOOKED" | "SOLD"
      refund_status: "ACTIVE" | "CANCELLED"
      user_role: "ADMIN" | "STAFF"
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      allocation_status: ["ACTIVE", "REVERSED"],
      allocation_type: ["BOOKING", "INSTALLMENT", "DEV_CHARGE", "REG_CHARGE"],
      bmr_property_status: ["ACTIVE", "COMPLETED", "CANCELLED"],
      bmr_status: ["ACTIVE", "CANCELLED", "COMPLETED"],
      customer_status: ["ACTIVE", "ARCHIVED"],
      document_type_bmr: [
        "BOOKING_FORM",
        "TRANSFER",
        "RECEIPT",
        "REFUND_RECEIPT",
        "SUCCESSOR_CERTIFICATE",
        "OTHER",
      ],
      document_type_customer: [
        "NID_FRONT",
        "NID_BACK",
        "PHOTO",
        "NOMINEE",
        "SUCCESSOR_CERTIFICATE",
        "OTHER",
      ],
      installment_status: ["ACTIVE", "CANCELLED"],
      payment_method: ["CASH", "CHEQUE", "MOBILE_BANKING", "BANK"],
      payment_status: ["ACTIVE", "CANCELLED", "BOUNCED"],
      property_status: ["AVAILABLE", "BOOKED", "SOLD"],
      refund_status: ["ACTIVE", "CANCELLED"],
      user_role: ["ADMIN", "STAFF"],
    },
  },
} as const

// Explicit enum type exports for convenience
export type BmrStatus = Database["public"]["Enums"]["bmr_status"]
export type PaymentStatus = Database["public"]["Enums"]["payment_status"]
export type PropertyStatus = Database["public"]["Enums"]["property_status"]
export type UserRole = Database["public"]["Enums"]["user_role"]
export type PaymentMethod = Database["public"]["Enums"]["payment_method"]
export type DocumentTypeBmr = Database["public"]["Enums"]["document_type_bmr"]
export type DocumentTypeCustomer = Database["public"]["Enums"]["document_type_customer"]
export type AllocationType = Database["public"]["Enums"]["allocation_type"]
export type AllocationStatus = Database["public"]["Enums"]["allocation_status"]
export type CustomerStatus = Database["public"]["Enums"]["customer_status"]
export type InstallmentStatus = Database["public"]["Enums"]["installment_status"]
export type RefundStatus = Database["public"]["Enums"]["refund_status"]
export type BmrPropertyStatus = Database["public"]["Enums"]["bmr_property_status"]
// Project status is a plain string in the DB, not an enum
export type ProjectStatus = string

