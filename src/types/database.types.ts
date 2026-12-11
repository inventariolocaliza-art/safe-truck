export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Tables: {
      companies: {
        Row: {
          id: string;
          legal_name: string;
          trade_name: string;
          cnpj: string;
          state_registration: string | null;
          municipal_registration: string | null;
          email: string | null;
          phone: string | null;
          address_json: Json;
          logo_url: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          legal_name: string;
          trade_name: string;
          cnpj: string;
          state_registration?: string | null;
          municipal_registration?: string | null;
          email?: string | null;
          phone?: string | null;
          address_json?: Json;
          logo_url?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          legal_name?: string;
          trade_name?: string;
          cnpj?: string;
          state_registration?: string | null;
          municipal_registration?: string | null;
          email?: string | null;
          phone?: string | null;
          address_json?: Json;
          logo_url?: string | null;
          is_active?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          full_name: string;
          email: string;
          phone: string | null;
          avatar_url: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          full_name: string;
          email: string;
          phone?: string | null;
          avatar_url?: string | null;
          is_active?: boolean;
        };
        Update: {
          full_name?: string;
          phone?: string | null;
          avatar_url?: string | null;
          is_active?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      departments: {
        Row: {
          id: string;
          company_id: string;
          name: string;
          cost_center_code: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          company_id: string;
          name: string;
          cost_center_code?: string | null;
          is_active?: boolean;
        };
        Update: {
          name?: string;
          cost_center_code?: string | null;
          is_active?: boolean;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'departments_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
        ];
      };
      roles: {
        Row: {
          id: string;
          company_id: string | null;
          code: string;
          name: string;
          description: string | null;
          is_system: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          company_id?: string | null;
          code: string;
          name: string;
          description?: string | null;
          is_system?: boolean;
        };
        Update: {
          name?: string;
          description?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      permissions: {
        Row: {
          id: string;
          module: string;
          action: string;
          description: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          module: string;
          action: string;
          description: string;
        };
        Update: {
          description?: string;
        };
        Relationships: [];
      };
      role_permissions: {
        Row: {
          role_id: string;
          permission_id: string;
          created_at: string;
        };
        Insert: {
          role_id: string;
          permission_id: string;
        };
        Update: Record<string, never>;
        Relationships: [
          {
            foreignKeyName: 'role_permissions_role_id_fkey';
            columns: ['role_id'];
            isOneToOne: false;
            referencedRelation: 'roles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'role_permissions_permission_id_fkey';
            columns: ['permission_id'];
            isOneToOne: false;
            referencedRelation: 'permissions';
            referencedColumns: ['id'];
          },
        ];
      };
      company_memberships: {
        Row: {
          id: string;
          user_id: string;
          company_id: string;
          role_id: string;
          department_id: string | null;
          expense_monthly_limit: number;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          company_id: string;
          role_id: string;
          department_id?: string | null;
          expense_monthly_limit?: number;
          is_active?: boolean;
        };
        Update: {
          role_id?: string;
          department_id?: string | null;
          expense_monthly_limit?: number;
          is_active?: boolean;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'company_memberships_company_id_fkey';
            columns: ['company_id'];
            isOneToOne: false;
            referencedRelation: 'companies';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'company_memberships_role_id_fkey';
            columns: ['role_id'];
            isOneToOne: false;
            referencedRelation: 'roles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'company_memberships_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      company_settings: {
        Row: {
          company_id: string;
          default_quote_validity_days: number;
          require_expense_receipt: boolean;
          allow_negative_stock: boolean;
          fiscal_provider: string;
          fiscal_environment: 'homologation' | 'production';
          tax_regime: 'mei' | 'simples_nacional' | 'normal' | null;
          city_ibge_code: string | null;
          nfse_service_code: string | null;
          nfse_iss_rate: number | null;
          nfse_simples_rate: number | null;
          nfse_series: number;
          nfse_next_number: number;
          nfse_note_text: string | null;
          nfe_series: number;
          nfe_next_number: number;
          params_json: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          company_id: string;
          default_quote_validity_days?: number;
          require_expense_receipt?: boolean;
          allow_negative_stock?: boolean;
          fiscal_provider?: string;
          fiscal_environment?: 'homologation' | 'production';
          tax_regime?: 'mei' | 'simples_nacional' | 'normal' | null;
          city_ibge_code?: string | null;
          nfse_service_code?: string | null;
          nfse_iss_rate?: number | null;
          nfse_simples_rate?: number | null;
          nfse_series?: number;
          nfse_next_number?: number;
          nfse_note_text?: string | null;
          nfe_series?: number;
          nfe_next_number?: number;
          params_json?: Json;
        };
        Update: {
          default_quote_validity_days?: number;
          require_expense_receipt?: boolean;
          allow_negative_stock?: boolean;
          fiscal_provider?: string;
          fiscal_environment?: 'homologation' | 'production';
          tax_regime?: 'mei' | 'simples_nacional' | 'normal' | null;
          city_ibge_code?: string | null;
          nfse_service_code?: string | null;
          nfse_iss_rate?: number | null;
          nfse_simples_rate?: number | null;
          nfse_series?: number;
          nfse_next_number?: number;
          nfse_note_text?: string | null;
          nfe_series?: number;
          nfe_next_number?: number;
          params_json?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      company_fiscal_certificates: {
        /** só estas colunas podem ser lidas pelo navegador; o .pfx e a senha criptografados ficam no servidor */
        Row: {
          company_id: string;
          subject_name: string;
          cert_cnpj: string | null;
          valid_from: string;
          valid_until: string;
          uploaded_at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      audit_logs: {
        Row: {
          id: string;
          company_id: string | null;
          user_id: string | null;
          entity_type: string;
          entity_id: string | null;
          action: 'INSERT' | 'UPDATE' | 'DELETE' | 'APPROVE' | 'REJECT' | 'CANCEL' | 'LOGIN';
          old_data: Json | null;
          new_data: Json | null;
          created_at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      customers: {
        Row: {
          id: string;
          company_id: string;
          person_type: 'PF' | 'PJ';
          name: string;
          trade_name: string | null;
          document: string;
          email: string | null;
          phone: string | null;
          address_json: Json;
          credit_limit: number;
          notes: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          company_id: string;
          person_type?: 'PF' | 'PJ';
          name: string;
          trade_name?: string | null;
          document: string;
          email?: string | null;
          phone?: string | null;
          address_json?: Json;
          credit_limit?: number;
          notes?: string | null;
          is_active?: boolean;
        };
        Update: {
          person_type?: 'PF' | 'PJ';
          name?: string;
          trade_name?: string | null;
          document?: string;
          email?: string | null;
          phone?: string | null;
          address_json?: Json;
          credit_limit?: number;
          notes?: string | null;
          is_active?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      suppliers: {
        Row: {
          id: string;
          company_id: string;
          name: string;
          trade_name: string | null;
          document: string;
          email: string | null;
          phone: string | null;
          default_payment_terms: string | null;
          bank_info_json: Json;
          notes: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          company_id: string;
          name: string;
          trade_name?: string | null;
          document: string;
          email?: string | null;
          phone?: string | null;
          default_payment_terms?: string | null;
          bank_info_json?: Json;
          notes?: string | null;
          is_active?: boolean;
        };
        Update: {
          name?: string;
          trade_name?: string | null;
          document?: string;
          email?: string | null;
          phone?: string | null;
          default_payment_terms?: string | null;
          bank_info_json?: Json;
          notes?: string | null;
          is_active?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      financial_categories: {
        Row: {
          id: string;
          company_id: string;
          code: string | null;
          name: string;
          type: 'payable' | 'receivable' | 'both';
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          company_id: string;
          code?: string | null;
          name: string;
          type: 'payable' | 'receivable' | 'both';
          is_active?: boolean;
        };
        Update: {
          code?: string | null;
          name?: string;
          type?: 'payable' | 'receivable' | 'both';
          is_active?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      is_company_member: {
        Args: { p_company_id: string };
        Returns: boolean;
      };
      has_company_permission: {
        Args: { p_company_id: string; p_module: string; p_action: string };
        Returns: boolean;
      };
      next_company_sequence: {
        Args: { p_company_id: string; p_entity_type: string; p_default_prefix?: string };
        Returns: string;
      };
      create_company_with_admin: {
        Args: {
          p_legal_name: string;
          p_trade_name: string;
          p_cnpj: string;
          p_email?: string | null;
          p_phone?: string | null;
        };
        Returns: string;
      };
      bootstrap_group_companies: {
        Args: {
          p_eleva_legal_name: string;
          p_eleva_cnpj: string;
          p_safe_legal_name: string;
          p_safe_cnpj: string;
          p_eleva_email?: string | null;
          p_safe_email?: string | null;
        };
        Returns: Json;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
