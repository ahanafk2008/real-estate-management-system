export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type UserRole = "ADMIN" | "STAFF";
export type CustomerStatus = "ACTIVE" | "ARCHIVED";
export type ProjectStatus = "ACTIVE" | "ARCHIVED";
export type BmrStatus = "ACTIVE" | "CANCELLED";
export type BmrPropertyStatus = "ACTIVE" | "COMPLETED" | "CANCELLED";
export type PropertyStatus = "AVAILABLE" | "BOOKED" | "SOLD";
export type InstallmentStatus = "ACTIVE" | "CANCELLED";
export type PaymentStatus = "ACTIVE" | "CANCELLED" | "BOUNCED";
export type PaymentMethod = "CASH" | "CHEQUE" | "MOBILE_BANKING" | "BANK";
export type AllocationType = "BOOKING" | "INSTALLMENT" | "DEV_CHARGE";
export type AllocationStatus = "ACTIVE" | "REVERSED";
export type RefundStatus = "ACTIVE" | "CANCELLED";
export type DocumentTypeCustomer =
  | "NID_FRONT"
  | "NID_BACK"
  | "PHOTO"
  | "NOMINEE"
  | "SUCCESSOR_CERTIFICATE"
  | "OTHER";
export type DocumentTypeBmr =
  | "BOOKING_FORM"
  | "TRANSFER"
  | "RECEIPT"
  | "REFUND_RECEIPT"
  | "SUCCESSOR_CERTIFICATE"
  | "OTHER";

type Relation = { foreignKeyName: string; columns: string[]; isOneToOne: boolean; referencedRelation: string; referencedColumns: string[] };

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: { id: string; full_name: string; role: UserRole; phone: string | null; is_active: boolean; created_at: string; updated_at: string };
        Insert: { id: string; full_name: string; role: UserRole; phone?: string | null; is_active?: boolean; created_at?: string; updated_at?: string };
        Update: { id?: string; full_name?: string; role?: UserRole; phone?: string | null; is_active?: boolean; created_at?: string; updated_at?: string };
        Relationships: [Relation];
      };
      customers: {
        Row: { id: string; full_name: string; father_name: string | null; mother_name: string | null; date_of_birth: string | null; phone: string; alternate_phone: string | null; email: string | null; nid: string | null; address: string | null; profession: string | null; status: CustomerStatus; deleted_at: string | null; deleted_by: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; full_name: string; father_name?: string | null; mother_name?: string | null; date_of_birth?: string | null; phone: string; alternate_phone?: string | null; email?: string | null; nid?: string | null; address?: string | null; profession?: string | null; status?: CustomerStatus; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; full_name?: string; father_name?: string | null; mother_name?: string | null; date_of_birth?: string | null; phone?: string; alternate_phone?: string | null; email?: string | null; nid?: string | null; address?: string | null; profession?: string | null; status?: CustomerStatus; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation];
      };
      nominees: {
        Row: { id: string; customer_id: string; full_name: string; relation: string; nid: string | null; date_of_birth: string | null; phone: string | null; address: string | null; deleted_at: string | null; deleted_by: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; customer_id: string; full_name: string; relation: string; nid?: string | null; date_of_birth?: string | null; phone?: string | null; address?: string | null; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; customer_id?: string; full_name?: string; relation?: string; nid?: string | null; date_of_birth?: string | null; phone?: string | null; address?: string | null; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation];
      };
      projects: {
        Row: { id: string; name: string; location: string | null; status: "ACTIVE" | "ARCHIVED"; deleted_at: string | null; deleted_by: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; name: string; location?: string | null; status?: "ACTIVE" | "ARCHIVED"; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; name?: string; location?: string | null; status?: "ACTIVE" | "ARCHIVED"; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation];
      };
      properties: {
        Row: { id: string; project_id: string; plot_number: string; size: number | null; size_unit: string | null; price: number; status: PropertyStatus; map_row: number | null; map_col: number | null; map_polygon: Json | null; notes: string | null; deleted_at: string | null; deleted_by: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; project_id: string; plot_number: string; size?: number | null; size_unit?: string | null; price?: number; status?: PropertyStatus; map_row?: number | null; map_col?: number | null; map_polygon?: Json | null; notes?: string | null; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; project_id?: string; plot_number?: string; size?: number | null; size_unit?: string | null; price?: number; status?: PropertyStatus; map_row?: number | null; map_col?: number | null; map_polygon?: Json | null; notes?: string | null; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation];
      };
      bmr_accounts: {
        Row: { id: string; bmr_number: number; project_id: string; customer_id: string; installment_count: number; installment_amount: number; status: BmrStatus; generated_at: string; cancelled_at: string | null; cancelled_by: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; bmr_number?: number; project_id: string; customer_id: string; installment_count?: number; installment_amount: number; status?: BmrStatus; generated_at?: string; cancelled_at?: string | null; cancelled_by?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; bmr_number?: number; project_id?: string; customer_id?: string; installment_count?: number; installment_amount?: number; status?: BmrStatus; generated_at?: string; cancelled_at?: string | null; cancelled_by?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation, Relation];
      };
      bmr_properties: {
        Row: { id: string; bmr_id: string; property_id: string; status: BmrPropertyStatus; booking_date: string; booking_money_amount: number; booking_money_received: number; notes: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; bmr_id: string; property_id: string; status?: BmrPropertyStatus; booking_date: string; booking_money_amount: number; booking_money_received?: number; notes?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; bmr_id?: string; property_id?: string; status?: BmrPropertyStatus; booking_date?: string; booking_money_amount?: number; booking_money_received?: number; notes?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation, Relation];
      };
      installments: {
        Row: { id: string; bmr_id: string; installment_no: number; amount: number; status: InstallmentStatus; paid_amount: number; created_at: string; updated_at: string };
        Insert: { id?: string; bmr_id: string; installment_no: number; amount: number; status?: InstallmentStatus; paid_amount?: number; created_at?: string; updated_at?: string };
        Update: { id?: string; bmr_id?: string; installment_no?: number; amount?: number; status?: InstallmentStatus; paid_amount?: number; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation];
      };
      development_charges: {
        Row: { id: string; bmr_id: string; bmr_property_id: string | null; label: string | null; amount_due: number; paid_amount: number; status: "ACTIVE" | "CANCELLED"; created_at: string; updated_at: string };
        Insert: { id?: string; bmr_id: string; bmr_property_id?: string | null; label?: string | null; amount_due: number; paid_amount?: number; status?: "ACTIVE" | "CANCELLED"; created_at?: string; updated_at?: string };
        Update: { id?: string; bmr_id?: string; bmr_property_id?: string | null; label?: string | null; amount_due?: number; paid_amount?: number; status?: "ACTIVE" | "CANCELLED"; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation, Relation];
      };
      payments: {
        Row: { id: string; bmr_id: string; receipt_number: string | null; amount: number; payment_date: string; method: PaymentMethod; cheque_number: string | null; cheque_date: string | null; bank_name: string | null; mobile_banking_provider: string | null; transaction_reference: string | null; notes: string | null; status: PaymentStatus; bounced_at: string | null; bounce_reason: string | null; recorded_by: string; created_at: string; updated_at: string };
        Insert: { id?: string; bmr_id: string; receipt_number?: string | null; amount: number; payment_date: string; method: PaymentMethod; cheque_number?: string | null; cheque_date?: string | null; bank_name?: string | null; mobile_banking_provider?: string | null; transaction_reference?: string | null; notes?: string | null; status?: PaymentStatus; bounced_at?: string | null; bounce_reason?: string | null; recorded_by: string; created_at?: string; updated_at?: string };
        Update: { id?: string; bmr_id?: string; receipt_number?: string | null; amount?: number; payment_date?: string; method?: PaymentMethod; cheque_number?: string | null; cheque_date?: string | null; bank_name?: string | null; mobile_banking_provider?: string | null; transaction_reference?: string | null; notes?: string | null; status?: PaymentStatus; bounced_at?: string | null; bounce_reason?: string | null; recorded_by?: string; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation];
      };
      payment_allocations: {
        Row: { id: string; payment_id: string; bmr_id: string; bmr_property_id: string | null; allocation_type: AllocationType; installment_id: string | null; development_charge_id: string | null; amount: number; status: AllocationStatus; reversed_at: string | null; reversed_by_allocation_id: string | null; reversed_by_refund_allocation_id: string | null; created_by: string; created_at: string; updated_at: string };
        Insert: { id?: string; payment_id: string; bmr_id: string; bmr_property_id?: string | null; allocation_type: AllocationType; installment_id?: string | null; development_charge_id?: string | null; amount: number; status?: AllocationStatus; reversed_at?: string | null; reversed_by_allocation_id?: string | null; reversed_by_refund_allocation_id?: string | null; created_by: string; created_at?: string; updated_at?: string };
        Update: { id?: string; payment_id?: string; bmr_id?: string; bmr_property_id?: string | null; allocation_type?: AllocationType; installment_id?: string | null; development_charge_id?: string | null; amount?: number; status?: AllocationStatus; reversed_at?: string | null; reversed_by_allocation_id?: string | null; reversed_by_refund_allocation_id?: string | null; created_by?: string; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation, Relation, Relation, Relation, Relation, Relation, Relation, Relation];
      };
      refunds: {
        Row: { id: string; bmr_id: string; payment_id: string; amount: number; refund_date: string; method: PaymentMethod; cheque_number: string | null; cheque_date: string | null; bank_name: string | null; mobile_banking_provider: string | null; transaction_reference: string | null; reason: string; status: RefundStatus; approved_by: string; recorded_by: string; cancelled_at: string | null; cancelled_by: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; bmr_id: string; payment_id: string; amount: number; refund_date: string; method: PaymentMethod; cheque_number?: string | null; cheque_date?: string | null; bank_name?: string | null; mobile_banking_provider?: string | null; transaction_reference?: string | null; reason: string; status?: RefundStatus; approved_by: string; recorded_by: string; cancelled_at?: string | null; cancelled_by?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; bmr_id?: string; payment_id?: string; amount?: number; refund_date?: string; method?: PaymentMethod; cheque_number?: string | null; cheque_date?: string | null; bank_name?: string | null; mobile_banking_provider?: string | null; transaction_reference?: string | null; reason?: string; status?: RefundStatus; approved_by?: string; recorded_by?: string; cancelled_at?: string | null; cancelled_by?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation, Relation, Relation, Relation];
      };
      refund_allocations: {
        Row: { id: string; refund_id: string; payment_allocation_id: string; amount: number; status: "ACTIVE" | "REVERSED"; notes: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; refund_id: string; payment_allocation_id: string; amount: number; status?: "ACTIVE" | "REVERSED"; notes?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; refund_id?: string; payment_allocation_id?: string; amount?: number; status?: "ACTIVE" | "REVERSED"; notes?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation, Relation];
      };
      ownership_history: {
        Row: { id: string; bmr_id: string; owner_customer_id: string; valid_from: string; valid_to: string | null; reason: string | null; performed_by: string; notes: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; bmr_id: string; owner_customer_id: string; valid_from: string; valid_to?: string | null; reason?: string | null; performed_by: string; notes?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; bmr_id?: string; owner_customer_id?: string; valid_from?: string; valid_to?: string | null; reason?: string | null; performed_by?: string; notes?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation, Relation, Relation];
      };
      customer_documents: {
        Row: { id: string; customer_id: string; document_type: DocumentTypeCustomer; storage_key: string; original_filename: string; mime_type: "image/jpeg" | "image/png" | "application/pdf"; file_size_bytes: number; version: number; is_current: boolean; uploaded_by: string; deleted_at: string | null; deleted_by: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; customer_id: string; document_type: DocumentTypeCustomer; storage_key: string; original_filename: string; mime_type: "image/jpeg" | "image/png" | "application/pdf"; file_size_bytes: number; version?: number; is_current?: boolean; uploaded_by: string; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; customer_id?: string; document_type?: DocumentTypeCustomer; storage_key?: string; original_filename?: string; mime_type?: "image/jpeg" | "image/png" | "application/pdf"; file_size_bytes?: number; version?: number; is_current?: boolean; uploaded_by?: string; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation, Relation];
      };
      bmr_documents: {
        Row: { id: string; bmr_id: string; ownership_history_id: string | null; document_type: DocumentTypeBmr; storage_key: string; original_filename: string; mime_type: "image/jpeg" | "image/png" | "application/pdf"; file_size_bytes: number; version: number; is_current: boolean; uploaded_by: string; deleted_at: string | null; deleted_by: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; bmr_id: string; ownership_history_id?: string | null; document_type: DocumentTypeBmr; storage_key: string; original_filename: string; mime_type: "image/jpeg" | "image/png" | "application/pdf"; file_size_bytes: number; version?: number; is_current?: boolean; uploaded_by: string; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; bmr_id?: string; ownership_history_id?: string | null; document_type?: DocumentTypeBmr; storage_key?: string; original_filename?: string; mime_type?: "image/jpeg" | "image/png" | "application/pdf"; file_size_bytes?: number; version?: number; is_current?: boolean; uploaded_by?: string; deleted_at?: string | null; deleted_by?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation, Relation, Relation];
      };
      land_registrations: {
        Row: { id: string; deed_number: string; registration_date: string; bmr_id: string; purchaser_name: string; seller_name: string; plot_size: number; plot_size_unit: string; document_storage_key: string | null; document_file_name: string | null; document_file_size: number | null; document_mime_type: string | null; notes: string | null; registered_by: string; created_at: string; updated_at: string };
        Insert: { id?: string; deed_number: string; registration_date: string; bmr_id: string; purchaser_name: string; seller_name: string; plot_size: number; plot_size_unit: string; document_storage_key?: string | null; document_file_name?: string | null; document_file_size?: number | null; document_mime_type?: string | null; notes?: string | null; registered_by: string; created_at?: string; updated_at?: string };
        Update: { id?: string; deed_number?: string; registration_date?: string; bmr_id?: string; purchaser_name?: string; seller_name?: string; plot_size?: number; plot_size_unit?: string; document_storage_key?: string | null; document_file_name?: string | null; document_file_size?: number | null; document_mime_type?: string | null; notes?: string | null; registered_by?: string; created_at?: string; updated_at?: string };
        Relationships: [Relation, Relation];
      };
      audit_logs: {
        Row: { id: string; actor_id: string | null; action: string; entity_type: string; entity_id: string; summary: string | null; old_values: Json | null; new_values: Json | null; created_at: string };
        Insert: { id?: string; actor_id?: string | null; action: string; entity_type: string; entity_id: string; summary?: string | null; old_values?: Json | null; new_values?: Json | null; created_at?: string };
        Update: { id?: string; actor_id?: string | null; action?: string; entity_type?: string; entity_id?: string; summary?: string | null; old_values?: Json | null; new_values?: Json | null; created_at?: string };
        Relationships: [Relation];
      };
      deleted_records: {
        Row: { id: string; entity_type: string; entity_id: string; restore_payload: Json | null; deleted_at: string; deleted_by: string | null; purge_after: string; purged_at: string | null; created_at: string; updated_at: string };
        Insert: { id?: string; entity_type: string; entity_id: string; restore_payload?: Json | null; deleted_at?: string; deleted_by?: string | null; purge_after?: string; purged_at?: string | null; created_at?: string; updated_at?: string };
        Update: { id?: string; entity_type?: string; entity_id?: string; restore_payload?: Json | null; deleted_at?: string; deleted_by?: string | null; purge_after?: string; purged_at?: string | null; created_at?: string; updated_at?: string };
        Relationships: [Relation];
      };
      notifications: {
        Row: { id: string; recipient_id: string; type: string; title: string; message: string; link_path: string | null; entity_type: string | null; entity_id: string | null; read_at: string | null; metadata: Json | null; created_at: string };
        Insert: { id?: string; recipient_id: string; type: string; title: string; message: string; link_path?: string | null; entity_type?: string | null; entity_id?: string | null; read_at?: string | null; metadata?: Json | null; created_at?: string };
        Update: { id?: string; recipient_id?: string; type?: string; title?: string; message?: string; link_path?: string | null; entity_type?: string | null; entity_id?: string | null; read_at?: string | null; metadata?: Json | null; created_at?: string };
        Relationships: [Relation];
      };
    };
    Views: {
      v_bmr_ledger: {
        Row: { bmr_id: string; bmr_number: number; project_id: string; customer_id: string; bmr_status: BmrStatus; installment_count: number; installment_amount: number; booking_money_payable: number; dev_charges_payable: number; installments_payable: number; total_payable: number; total_paid: number; remaining: number; installments_paid: number; dev_charges_paid: number; booking_money_paid: number };
        Relationships: [];
      };
      v_payment_refunds: {
        Row: { payment_id: string; bmr_id: string; receipt_number: string | null; payment_amount: number; payment_status: PaymentStatus; refunded_amount: number; net_received: number };
        Relationships: [];
      };
      v_bmr_refunds: {
        Row: { bmr_id: string; refunded_amount: number | null; active_refund_count: number | null; refunded_amount_all_time: number | null; refund_count_all_time: number | null };
        Relationships: [];
      };
    };
    Functions: {
      require_admin: { Args: { p_actor_id?: string }; Returns: string };
      assert_active_admin: { Args: { p_actor_id: string }; Returns: undefined };
      write_audit: {
        Args: { p_actor_id: string; p_action: string; p_entity_type: string; p_entity_id: string; p_summary?: string; p_old_values?: Json; p_new_values?: Json };
        Returns: undefined;
      };
      create_bmr: { Args: { p_customer_id: string; p_project_id: string; p_installment_amount: number; p_actor_id: string }; Returns: string };
      generate_installments: { Args: { p_bmr_id: string; p_actor_id: string }; Returns: undefined };
      link_plot_to_bmr: { Args: { p_bmr_id: string; p_property_id: string; p_booking_date: string; p_booking_money_amount: number; p_actor_id: string }; Returns: string };
      record_payment: {
        Args: {
          p_bmr_id: string; p_amount: number; p_payment_date: string; p_method: PaymentMethod; p_plan: Json;
          p_actor_id: string; p_receipt_number?: string; p_cheque_number?: string; p_cheque_date?: string;
          p_bank_name?: string; p_mobile_banking_provider?: string; p_transaction_reference?: string; p_notes?: string;
        };
        Returns: string;
      };
      early_settlement: {
        Args: { p_bmr_id: string; p_amount: number; p_payment_date: string; p_method: PaymentMethod; p_actor_id: string; p_notes?: string };
        Returns: string;
      };
      cancel_payment: { Args: { p_payment_id: string; p_reason: string; p_actor_id: string }; Returns: undefined };
      bounce_cheque: { Args: { p_payment_id: string; p_reason: string; p_actor_id: string }; Returns: undefined };
      transfer_ownership: {
        Args: { p_bmr_id: string; p_new_owner_customer_id: string; p_transfer_date: string; p_actor_id: string; p_notes?: string };
        Returns: string;
      };
      cancel_bmr: { Args: { p_bmr_id: string; p_reason: string; p_actor_id: string }; Returns: undefined };
      refund_payment: {
        Args: {
          p_bmr_id: string; p_payment_id: string; p_amount: number; p_refund_date: string; p_method: PaymentMethod;
          p_reason: string; p_approved_by: string; p_target_allocation_ids: string[]; p_actor_id: string;
          p_cheque_number?: string; p_cheque_date?: string; p_bank_name?: string;
          p_mobile_banking_provider?: string; p_transaction_reference?: string;
        };
        Returns: string;
      };
      cancel_refund: { Args: { p_refund_id: string; p_reason: string; p_actor_id: string }; Returns: undefined };
      edit_payment: {
        Args: {
          p_payment_id: string; p_new_amount: number; p_new_payment_date: string; p_new_method: PaymentMethod; p_new_plan: Json;
          p_actor_id: string; p_new_receipt_number?: string; p_new_cheque_number?: string; p_new_cheque_date?: string;
          p_new_bank_name?: string; p_new_mobile_banking_provider?: string; p_new_transaction_reference?: string; p_new_notes?: string;
        };
        Returns: undefined;
      };
      rebuild_bmr_caches: { Args: { p_bmr_id: string; p_actor_id?: string }; Returns: undefined };
      is_staff: { Args: Record<string, never>; Returns: boolean };
      is_admin: { Args: Record<string, never>; Returns: boolean };
      remove_customer: { Args: { p_customer_id: string; p_actor_id: string }; Returns: undefined };
      remove_project: { Args: { p_project_id: string; p_actor_id: string }; Returns: undefined };
      remove_property: { Args: { p_property_id: string; p_actor_id: string }; Returns: undefined };
      remove_customer_document: { Args: { p_document_id: string; p_actor_id: string }; Returns: undefined };
      remove_bmr_document: { Args: { p_document_id: string; p_actor_id: string }; Returns: undefined };
    };
    Enums: {
      user_role: UserRole;
      customer_status: CustomerStatus;
      bmr_status: BmrStatus;
      bmr_property_status: BmrPropertyStatus;
      property_status: PropertyStatus;
      installment_status: InstallmentStatus;
      payment_status: PaymentStatus;
      payment_method: PaymentMethod;
      allocation_type: AllocationType;
      allocation_status: AllocationStatus;
      refund_status: RefundStatus;
      document_type_customer: DocumentTypeCustomer;
      document_type_bmr: DocumentTypeBmr;
    };
    CompositeTypes: Record<string, never>;
  };
};