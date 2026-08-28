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
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          new_values: Json | null
          old_values: Json | null
          summary: string | null
          workspace_id: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          entity_id: string
          entity_type: string
          id?: string
          new_values?: Json | null
          old_values?: Json | null
          summary?: string | null
          workspace_id?: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          entity_id?: string
          entity_type?: string
          id?: string
          new_values?: Json | null
          old_values?: Json | null
          summary?: string | null
          workspace_id?: string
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
            foreignKeyName: "audit_logs_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      bmr_accounts: {
        Row: {
          bmr_number: number
          cancelled_at: string | null
          cancelled_by: string | null
          created_at: string
          customer_id: string
          generated_at: string
          id: string
          installment_amount: number
          installment_count: number
          project_id: string
          status: Database["public"]["Enums"]["bmr_status"]
          updated_at: string
          workspace_id: string
        }
        Insert: {
          bmr_number?: number
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          customer_id: string
          generated_at?: string
          id?: string
          installment_amount: number
          installment_count?: number
          project_id: string
          status?: Database["public"]["Enums"]["bmr_status"]
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          bmr_number?: number
          cancelled_at?: string | null
          cancelled_by?: string | null
          created_at?: string
          customer_id?: string
          generated_at?: string
          id?: string
          installment_amount?: number
          installment_count?: number
          project_id?: string
          status?: Database["public"]["Enums"]["bmr_status"]
          updated_at?: string
          workspace_id?: string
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
            foreignKeyName: "bmr_accounts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bmr_accounts_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          workspace_id: string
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
          workspace_id?: string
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
          workspace_id?: string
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
          {
            foreignKeyName: "bmr_documents_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      bmr_properties: {
        Row: {
          bmr_id: string
          booking_date: string
          booking_money_amount: number
          booking_money_received: number
          created_at: string
          id: string
          notes: string | null
          property_id: string
          status: Database["public"]["Enums"]["bmr_property_status"]
          updated_at: string
          workspace_id: string
        }
        Insert: {
          bmr_id: string
          booking_date: string
          booking_money_amount: number
          booking_money_received?: number
          created_at?: string
          id?: string
          notes?: string | null
          property_id: string
          status?: Database["public"]["Enums"]["bmr_property_status"]
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          bmr_id?: string
          booking_date?: string
          booking_money_amount?: number
          booking_money_received?: number
          created_at?: string
          id?: string
          notes?: string | null
          property_id?: string
          status?: Database["public"]["Enums"]["bmr_property_status"]
          updated_at?: string
          workspace_id?: string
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
          {
            foreignKeyName: "bmr_properties_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          workspace_id: string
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
          workspace_id?: string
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
          workspace_id?: string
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
          {
            foreignKeyName: "customer_documents_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          phone: string
          profession: string | null
          status: Database["public"]["Enums"]["customer_status"]
          updated_at: string
          workspace_id: string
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
          phone: string
          profession?: string | null
          status?: Database["public"]["Enums"]["customer_status"]
          updated_at?: string
          workspace_id?: string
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
          phone?: string
          profession?: string | null
          status?: Database["public"]["Enums"]["customer_status"]
          updated_at?: string
          workspace_id?: string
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
            foreignKeyName: "customers_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          purge_after: string
          purged_at: string | null
          restore_payload: Json | null
          updated_at: string
          workspace_id: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string
          deleted_by?: string | null
          entity_id: string
          entity_type: string
          id?: string
          purge_after?: string
          purged_at?: string | null
          restore_payload?: Json | null
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string
          deleted_by?: string | null
          entity_id?: string
          entity_type?: string
          id?: string
          purge_after?: string
          purged_at?: string | null
          restore_payload?: Json | null
          updated_at?: string
          workspace_id?: string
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
            foreignKeyName: "deleted_records_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          workspace_id: string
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
          workspace_id?: string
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
          workspace_id?: string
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
          {
            foreignKeyName: "development_charges_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          workspace_id: string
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
          workspace_id?: string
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
          workspace_id?: string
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
          {
            foreignKeyName: "installments_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          plot_size: number
          plot_size_unit: string
          purchaser_name: string
          registered_by: string
          registration_date: string
          seller_name: string
          updated_at: string
          workspace_id: string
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
          plot_size: number
          plot_size_unit: string
          purchaser_name: string
          registered_by: string
          registration_date: string
          seller_name: string
          updated_at?: string
          workspace_id?: string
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
          plot_size?: number
          plot_size_unit?: string
          purchaser_name?: string
          registered_by?: string
          registration_date?: string
          seller_name?: string
          updated_at?: string
          workspace_id?: string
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
            foreignKeyName: "land_registrations_registered_by_fkey"
            columns: ["registered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "land_registrations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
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
          workspace_id: string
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
          workspace_id?: string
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
          workspace_id?: string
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
          {
            foreignKeyName: "nominees_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          workspace_id: string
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
          workspace_id?: string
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
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          workspace_id: string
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
          workspace_id?: string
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
          workspace_id?: string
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
          {
            foreignKeyName: "ownership_history_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          reversed_at: string | null
          reversed_by_allocation_id: string | null
          reversed_by_refund_allocation_id: string | null
          status: Database["public"]["Enums"]["allocation_status"]
          updated_at: string
          workspace_id: string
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
          reversed_at?: string | null
          reversed_by_allocation_id?: string | null
          reversed_by_refund_allocation_id?: string | null
          status?: Database["public"]["Enums"]["allocation_status"]
          updated_at?: string
          workspace_id?: string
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
          reversed_at?: string | null
          reversed_by_allocation_id?: string | null
          reversed_by_refund_allocation_id?: string | null
          status?: Database["public"]["Enums"]["allocation_status"]
          updated_at?: string
          workspace_id?: string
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
          {
            foreignKeyName: "payment_allocations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          workspace_id: string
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
          workspace_id?: string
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
          workspace_id?: string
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
          {
            foreignKeyName: "payments_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          backup_email: string | null
          backup_email_verified: boolean
          created_at: string
          email_notifications_enabled: boolean
          full_name: string
          id: string
          in_app_notifications_enabled: boolean
          is_active: boolean
          phone: string | null
          profile_picture: string | null
          recovery_email: string | null
          recovery_email_verified_at: string | null
          role: Database["public"]["Enums"]["user_role"]
          updated_at: string
          workspace_id: string | null
        }
        Insert: {
          backup_email?: string | null
          backup_email_verified?: boolean
          created_at?: string
          email_notifications_enabled?: boolean
          full_name: string
          id: string
          in_app_notifications_enabled?: boolean
          is_active?: boolean
          phone?: string | null
          profile_picture?: string | null
          recovery_email?: string | null
          recovery_email_verified_at?: string | null
          role: Database["public"]["Enums"]["user_role"]
          updated_at?: string
          workspace_id?: string | null
        }
        Update: {
          backup_email?: string | null
          backup_email_verified?: boolean
          created_at?: string
          email_notifications_enabled?: boolean
          full_name?: string
          id?: string
          in_app_notifications_enabled?: boolean
          is_active?: boolean
          phone?: string | null
          profile_picture?: string | null
          recovery_email?: string | null
          recovery_email_verified_at?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      pending_password_changes: {
        Row: {
          id: string
          user_id: string
          email: string
          encrypted_new_password: string
          token_hash: string
          expires_at: string
          consumed_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          email: string
          encrypted_new_password: string
          token_hash: string
          expires_at: string
          consumed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          email?: string
          encrypted_new_password?: string
          token_hash?: string
          expires_at?: string
          consumed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pending_password_changes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          }
        ]
      }
      projects: {
        Row: {
          created_at: string
          deleted_at: string | null
          deleted_by: string | null
          id: string
          location: string | null
          name: string
          status: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          location?: string | null
          name: string
          status?: string
          updated_at?: string
          workspace_id?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          deleted_by?: string | null
          id?: string
          location?: string | null
          name?: string
          status?: string
          updated_at?: string
          workspace_id?: string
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
            foreignKeyName: "projects_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          plot_number: string
          price: number
          project_id: string
          size: number | null
          size_unit: string | null
          status: Database["public"]["Enums"]["property_status"]
          updated_at: string
          workspace_id: string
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
          plot_number: string
          price?: number
          project_id: string
          size?: number | null
          size_unit?: string | null
          status?: Database["public"]["Enums"]["property_status"]
          updated_at?: string
          workspace_id?: string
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
          plot_number?: string
          price?: number
          project_id?: string
          size?: number | null
          size_unit?: string | null
          status?: Database["public"]["Enums"]["property_status"]
          updated_at?: string
          workspace_id?: string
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
            foreignKeyName: "properties_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "properties_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          workspace_id: string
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
          workspace_id?: string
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
          workspace_id?: string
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
          {
            foreignKeyName: "refund_allocations_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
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
          workspace_id: string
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
          workspace_id?: string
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
          workspace_id?: string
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
          {
            foreignKeyName: "refunds_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspaces: {
        Row: {
          created_at: string
          id: string
          name: string
          owner_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          owner_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          owner_id?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      v_bmr_ledger: {
        Row: {
          bmr_id: string | null
          bmr_number: number | null
          bmr_status: Database["public"]["Enums"]["bmr_status"] | null
          booking_money_paid: number | null
          booking_money_payable: number | null
          customer_id: string | null
          dev_charges_paid: number | null
          dev_charges_payable: number | null
          installment_amount: number | null
          installment_count: number | null
          installments_paid: number | null
          installments_payable: number | null
          project_id: string | null
          remaining: number | null
          total_paid: number | null
          total_payable: number | null
        }
        Insert: {
          bmr_id?: string | null
          bmr_number?: number | null
          bmr_status?: Database["public"]["Enums"]["bmr_status"] | null
          booking_money_paid?: never
          booking_money_payable?: never
          customer_id?: string | null
          dev_charges_paid?: never
          dev_charges_payable?: never
          installment_amount?: number | null
          installment_count?: number | null
          installments_paid?: never
          installments_payable?: never
          project_id?: string | null
          remaining?: never
          total_paid?: never
          total_payable?: never
        }
        Update: {
          bmr_id?: string | null
          bmr_number?: number | null
          bmr_status?: Database["public"]["Enums"]["bmr_status"] | null
          booking_money_paid?: never
          booking_money_payable?: never
          customer_id?: string | null
          dev_charges_paid?: never
          dev_charges_payable?: never
          installment_amount?: number | null
          installment_count?: number | null
          installments_paid?: never
          installments_payable?: never
          project_id?: string | null
          remaining?: never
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
      assert_active_admin: { Args: { p_actor_id: string }; Returns: undefined }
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
      create_bmr: {
        Args: {
          p_actor_id: string
          p_customer_id: string
          p_installment_amount: number
          p_project_id: string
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
      generate_installments: {
        Args: { p_actor_id: string; p_bmr_id: string }
        Returns: undefined
      }
      get_current_workspace_id: { Args: never; Returns: string }
      is_admin: { Args: never; Returns: boolean }
      is_staff: { Args: never; Returns: boolean }
      link_plot_to_bmr: {
        Args: {
          p_actor_id: string
          p_bmr_id: string
          p_booking_date: string
          p_booking_money_amount: number
          p_property_id: string
        }
        Returns: string
      }
      rebuild_bmr_caches: {
        Args: { p_actor_id?: string; p_bmr_id: string }
        Returns: undefined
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
      allocation_type: "BOOKING" | "INSTALLMENT" | "DEV_CHARGE"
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
  public: {
    Enums: {
      allocation_status: ["ACTIVE", "REVERSED"],
      allocation_type: ["BOOKING", "INSTALLMENT", "DEV_CHARGE"],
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
