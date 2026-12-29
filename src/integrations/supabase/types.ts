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
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      api_action_runs: {
        Row: {
          action: string
          client_id: string | null
          completed_at: string | null
          created_at: string
          id: string
          idempotency_key: string
          owner: string
          request_hash: string
          response: Json | null
          response_status: number | null
          status: string
        }
        ComputedFields: never
        Insert: {
          action: string
          client_id?: string | null
          completed_at?: string | null
          created_at?: string
          id?: string
          idempotency_key: string
          owner: string
          request_hash: string
          response?: Json | null
          response_status?: number | null
          status?: string
        }
        Update: {
          action?: string
          client_id?: string | null
          completed_at?: string | null
          created_at?: string
          id?: string
          idempotency_key?: string
          owner?: string
          request_hash?: string
          response?: Json | null
          response_status?: number | null
          status?: string
        }
        Relationships: []
      }
      api_keys: {
        Row: {
          client_ids: string[] | null
          company_slugs: string[] | null
          created_at: string
          created_by: string | null
          expires_at: string | null
          id: string
          key_hash: string
          key_prefix: string
          last_used_at: string | null
          name: string
          note: string | null
          owner_user_id: string | null
          rate_limit_per_minute: number
          revoked_at: string | null
          scopes: string[]
        }
        ComputedFields: never
        Insert: {
          client_ids?: string[] | null
          company_slugs?: string[] | null
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          key_hash: string
          key_prefix: string
          last_used_at?: string | null
          name: string
          note?: string | null
          owner_user_id?: string | null
          rate_limit_per_minute?: number
          revoked_at?: string | null
          scopes?: string[]
        }
        Update: {
          client_ids?: string[] | null
          company_slugs?: string[] | null
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          key_hash?: string
          key_prefix?: string
          last_used_at?: string | null
          name?: string
          note?: string | null
          owner_user_id?: string | null
          rate_limit_per_minute?: number
          revoked_at?: string | null
          scopes?: string[]
        }
        Relationships: []
      }
      api_rate_buckets: {
        Row: {
          count: number
          key_id: string
          minute: string
        }
        ComputedFields: never
        Insert: {
          count?: number
          key_id: string
          minute: string
        }
        Update: {
          count?: number
          key_id?: string
          minute?: string
        }
        Relationships: [
          {
            foreignKeyName: "api_rate_buckets_key_id_fkey"
            columns: ["key_id"]
            isOneToOne: false
            referencedRelation: "api_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      api_requests: {
        Row: {
          client_id: string | null
          created_at: string
          duration_ms: number | null
          error_code: string | null
          id: number
          ip: string | null
          job_id: string | null
          key_id: string | null
          method: string
          oauth_client_id: string | null
          path: string
          status: number
          target: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          client_id?: string | null
          created_at?: string
          duration_ms?: number | null
          error_code?: string | null
          id?: number
          ip?: string | null
          job_id?: string | null
          key_id?: string | null
          method: string
          oauth_client_id?: string | null
          path: string
          status: number
          target?: string | null
          user_id?: string | null
        }
        Update: {
          client_id?: string | null
          created_at?: string
          duration_ms?: number | null
          error_code?: string | null
          id?: number
          ip?: string | null
          job_id?: string | null
          key_id?: string | null
          method?: string
          oauth_client_id?: string | null
          path?: string
          status?: number
          target?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "api_requests_key_id_fkey"
            columns: ["key_id"]
            isOneToOne: false
            referencedRelation: "api_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      app_events: {
        Row: {
          client_id: string | null
          company: string | null
          company_slug: string | null
          duration_ms: number | null
          email: string | null
          entity_id: string | null
          error_code: string | null
          event: string
          execution_id: string | null
          id: number
          occurred_at: string
          ok: boolean | null
          path: string | null
          props: NonNullable<Json>
          received_at: string
          role: string | null
          seq: number | null
          session_id: string | null
          tool: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          client_id?: string | null
          company?: string | null
          company_slug?: string | null
          duration_ms?: number | null
          email?: string | null
          entity_id?: string | null
          error_code?: string | null
          event: string
          execution_id?: string | null
          id?: number
          occurred_at?: string
          ok?: boolean | null
          path?: string | null
          props?: NonNullable<Json>
          received_at?: string
          role?: string | null
          seq?: number | null
          session_id?: string | null
          tool?: string | null
          user_id?: string | null
        }
        Update: {
          client_id?: string | null
          company?: string | null
          company_slug?: string | null
          duration_ms?: number | null
          email?: string | null
          entity_id?: string | null
          error_code?: string | null
          event?: string
          execution_id?: string | null
          id?: number
          occurred_at?: string
          ok?: boolean | null
          path?: string | null
          props?: NonNullable<Json>
          received_at?: string
          role?: string | null
          seq?: number | null
          session_id?: string | null
          tool?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          id: string
          key: string
          updated_at: string | null
          value: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          key: string
          updated_at?: string | null
          value: string
        }
        Update: {
          id?: string
          key?: string
          updated_at?: string | null
          value?: string
        }
        Relationships: []
      }
      brand_voice_learnings: {
        Row: {
          client_id: string
          created_at: string | null
          evidence: string | null
          id: string
          last_confirmed_at: string
          pattern_description: string
          pattern_type: string
          platform: string | null
          replaced_by: string | null
          source: string
          status: string
          times_confirmed: number
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string | null
          evidence?: string | null
          id?: string
          last_confirmed_at?: string
          pattern_description: string
          pattern_type: string
          platform?: string | null
          replaced_by?: string | null
          source?: string
          status?: string
          times_confirmed?: number
          updated_at?: string | null
        }
        Update: {
          client_id?: string
          created_at?: string | null
          evidence?: string | null
          id?: string
          last_confirmed_at?: string
          pattern_description?: string
          pattern_type?: string
          platform?: string | null
          replaced_by?: string | null
          source?: string
          status?: string
          times_confirmed?: number
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "brand_voice_learnings_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brand_voice_learnings_replaced_by_fkey"
            columns: ["replaced_by"]
            isOneToOne: false
            referencedRelation: "brand_voice_learnings"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_approval_feedback: {
        Row: {
          author_name: string
          client_id: string
          comment: string | null
          created_at: string
          id: string
          kind: string
          link_id: string
          post_key: string
        }
        ComputedFields: never
        Insert: {
          author_name: string
          client_id: string
          comment?: string | null
          created_at?: string
          id?: string
          kind: string
          link_id: string
          post_key: string
        }
        Update: {
          author_name?: string
          client_id?: string
          comment?: string | null
          created_at?: string
          id?: string
          kind?: string
          link_id?: string
          post_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_approval_feedback_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_approval_feedback_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "calendar_approval_links"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_approval_links: {
        Row: {
          client_id: string
          closed_at: string | null
          closed_by: string | null
          created_at: string
          created_by: string | null
          date_from: string
          date_to: string
          expires_at: string
          id: string
          platforms: string[] | null
          snapshot: NonNullable<Json>
          token: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          created_by?: string | null
          date_from: string
          date_to: string
          expires_at?: string
          id?: string
          platforms?: string[] | null
          snapshot: NonNullable<Json>
          token: string
        }
        Update: {
          client_id?: string
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          created_by?: string | null
          date_from?: string
          date_to?: string
          expires_at?: string
          id?: string
          platforms?: string[] | null
          snapshot?: NonNullable<Json>
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_approval_links_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_plans: {
        Row: {
          canceled_at: string | null
          canceled_by: string | null
          claimed_at: string | null
          client_id: string
          created_at: string
          error: string | null
          evidence: Json | null
          id: string
          input_tokens: number | null
          model: string | null
          moments: Json | null
          output_tokens: number | null
          pending_revision: Json | null
          ready_at: string | null
          requested_by: string | null
          revisions: NonNullable<Json>
          rhythm: Json | null
          status: string
          trigger: string
          updated_at: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          canceled_at?: string | null
          canceled_by?: string | null
          claimed_at?: string | null
          client_id: string
          created_at?: string
          error?: string | null
          evidence?: Json | null
          id?: string
          input_tokens?: number | null
          model?: string | null
          moments?: Json | null
          output_tokens?: number | null
          pending_revision?: Json | null
          ready_at?: string | null
          requested_by?: string | null
          revisions?: NonNullable<Json>
          rhythm?: Json | null
          status?: string
          trigger: string
          updated_at?: string
          week_start: string
        }
        Update: {
          canceled_at?: string | null
          canceled_by?: string | null
          claimed_at?: string | null
          client_id?: string
          created_at?: string
          error?: string | null
          evidence?: Json | null
          id?: string
          input_tokens?: number | null
          model?: string | null
          moments?: Json | null
          output_tokens?: number | null
          pending_revision?: Json | null
          ready_at?: string | null
          requested_by?: string | null
          revisions?: NonNullable<Json>
          rhythm?: Json | null
          status?: string
          trigger?: string
          updated_at?: string
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_plans_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_posts: {
        Row: {
          also_on: string | null
          client_id: string
          copy: string
          created_at: string
          created_by: string | null
          cta: string | null
          format: string | null
          hashtags: string[]
          id: string
          language: string | null
          pillar: string | null
          plan_id: string | null
          platform: string
          post_date: string
          post_key: string
          posting_time: string | null
          rationale: string | null
          raw: Json | null
          reasons: NonNullable<Json>
          report_id: string | null
          source: string
          story_of: string | null
          touched_at: string | null
          updated_at: string
          visual_direction: string | null
        }
        ComputedFields: never
        Insert: {
          also_on?: string | null
          client_id: string
          copy?: string
          created_at?: string
          created_by?: string | null
          cta?: string | null
          format?: string | null
          hashtags?: string[]
          id?: string
          language?: string | null
          pillar?: string | null
          plan_id?: string | null
          platform: string
          post_date: string
          post_key: string
          posting_time?: string | null
          rationale?: string | null
          raw?: Json | null
          reasons?: NonNullable<Json>
          report_id?: string | null
          source?: string
          story_of?: string | null
          touched_at?: string | null
          updated_at?: string
          visual_direction?: string | null
        }
        Update: {
          also_on?: string | null
          client_id?: string
          copy?: string
          created_at?: string
          created_by?: string | null
          cta?: string | null
          format?: string | null
          hashtags?: string[]
          id?: string
          language?: string | null
          pillar?: string | null
          plan_id?: string | null
          platform?: string
          post_date?: string
          post_key?: string
          posting_time?: string | null
          rationale?: string | null
          raw?: Json | null
          reasons?: NonNullable<Json>
          report_id?: string | null
          source?: string
          story_of?: string | null
          touched_at?: string | null
          updated_at?: string
          visual_direction?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "calendar_posts_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_posts_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "calendar_plans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_posts_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_posts_archive: {
        Row: {
          also_on: string | null
          archive_reason: string | null
          archived_at: string
          client_id: string
          copy: string
          created_at: string
          created_by: string | null
          cta: string | null
          format: string | null
          hashtags: string[]
          id: string
          language: string | null
          pillar: string | null
          plan_id: string | null
          platform: string
          post_date: string
          post_key: string
          posting_time: string | null
          rationale: string | null
          raw: Json | null
          reasons: NonNullable<Json>
          report_id: string | null
          source: string
          story_of: string | null
          touched_at: string | null
          updated_at: string
          visual_direction: string | null
        }
        ComputedFields: never
        Insert: {
          also_on?: string | null
          archive_reason?: string | null
          archived_at?: string
          client_id: string
          copy: string
          created_at: string
          created_by?: string | null
          cta?: string | null
          format?: string | null
          hashtags: string[]
          id: string
          language?: string | null
          pillar?: string | null
          plan_id?: string | null
          platform: string
          post_date: string
          post_key: string
          posting_time?: string | null
          rationale?: string | null
          raw?: Json | null
          reasons: NonNullable<Json>
          report_id?: string | null
          source: string
          story_of?: string | null
          touched_at?: string | null
          updated_at: string
          visual_direction?: string | null
        }
        Update: {
          also_on?: string | null
          archive_reason?: string | null
          archived_at?: string
          client_id?: string
          copy?: string
          created_at?: string
          created_by?: string | null
          cta?: string | null
          format?: string | null
          hashtags?: string[]
          id?: string
          language?: string | null
          pillar?: string | null
          plan_id?: string | null
          platform?: string
          post_date?: string
          post_key?: string
          posting_time?: string | null
          rationale?: string | null
          raw?: Json | null
          reasons?: NonNullable<Json>
          report_id?: string | null
          source?: string
          story_of?: string | null
          touched_at?: string | null
          updated_at?: string
          visual_direction?: string | null
        }
        Relationships: []
      }
      canva_finish_jobs: {
        Row: {
          attempts: number
          client_id: string
          clip_order: Json | null
          created_at: string
          created_by: string | null
          design_request_id: string | null
          error: string | null
          id: string
          input: NonNullable<Json>
          lease_until: string | null
          option_index: number | null
          output_path: string | null
          slide_count: number | null
          slide_index: number | null
          state: NonNullable<Json>
          status: string
          step: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          client_id: string
          clip_order?: Json | null
          created_at?: string
          created_by?: string | null
          design_request_id?: string | null
          error?: string | null
          id?: string
          input: NonNullable<Json>
          lease_until?: string | null
          option_index?: number | null
          output_path?: string | null
          slide_count?: number | null
          slide_index?: number | null
          state?: NonNullable<Json>
          status?: string
          step?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          client_id?: string
          clip_order?: Json | null
          created_at?: string
          created_by?: string | null
          design_request_id?: string | null
          error?: string | null
          id?: string
          input?: NonNullable<Json>
          lease_until?: string | null
          option_index?: number | null
          output_path?: string | null
          slide_count?: number | null
          slide_index?: number | null
          state?: NonNullable<Json>
          status?: string
          step?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "canva_finish_jobs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "canva_finish_jobs_design_request_id_fkey"
            columns: ["design_request_id"]
            isOneToOne: false
            referencedRelation: "design_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      client_design_systems: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          built_from: NonNullable<Json>
          client_id: string
          created_at: string
          created_by: string | null
          id: string
          previews: NonNullable<Json>
          status: string
          system: NonNullable<Json>
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          built_from?: NonNullable<Json>
          client_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          previews?: NonNullable<Json>
          status?: string
          system: NonNullable<Json>
          updated_at?: string
          version?: number
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          built_from?: NonNullable<Json>
          client_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          previews?: NonNullable<Json>
          status?: string
          system?: NonNullable<Json>
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "client_design_systems_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      client_lifecycle_steps: {
        Row: {
          attempted_at: string | null
          attempts: number
          client_id: string
          done_at: string | null
          error: string | null
          inputs_key: string | null
          next_attempt_at: string | null
          result: Json | null
          status: string
          step: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempted_at?: string | null
          attempts?: number
          client_id: string
          done_at?: string | null
          error?: string | null
          inputs_key?: string | null
          next_attempt_at?: string | null
          result?: Json | null
          status: string
          step: string
          updated_at?: string
        }
        Update: {
          attempted_at?: string | null
          attempts?: number
          client_id?: string
          done_at?: string | null
          error?: string | null
          inputs_key?: string | null
          next_attempt_at?: string | null
          result?: Json | null
          status?: string
          step?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_lifecycle_steps_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      client_note_links: {
        Row: {
          client_id: string
          created_at: string
          id: string
          other_id: string
          point_id: string
          relation: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          id?: string
          other_id: string
          point_id: string
          relation: string
        }
        Update: {
          client_id?: string
          created_at?: string
          id?: string
          other_id?: string
          point_id?: string
          relation?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_note_links_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_note_links_other_id_fkey"
            columns: ["other_id"]
            isOneToOne: false
            referencedRelation: "client_note_points"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_note_links_point_id_fkey"
            columns: ["point_id"]
            isOneToOne: false
            referencedRelation: "client_note_points"
            referencedColumns: ["id"]
          },
        ]
      }
      client_note_points: {
        Row: {
          client_id: string
          created_at: string
          id: string
          kind: string
          note_id: string
          part: number
          platform: string | null
          removed_at: string | null
          removed_by: string | null
          said_on: string | null
          text: string
          until: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          id?: string
          kind: string
          note_id: string
          part?: number
          platform?: string | null
          removed_at?: string | null
          removed_by?: string | null
          said_on?: string | null
          text: string
          until?: string | null
        }
        Update: {
          client_id?: string
          created_at?: string
          id?: string
          kind?: string
          note_id?: string
          part?: number
          platform?: string | null
          removed_at?: string | null
          removed_by?: string | null
          said_on?: string | null
          text?: string
          until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_note_points_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_note_points_note_id_fkey"
            columns: ["note_id"]
            isOneToOne: false
            referencedRelation: "client_notes"
            referencedColumns: ["id"]
          },
        ]
      }
      client_notes: {
        Row: {
          added_by: string | null
          added_by_name: string | null
          client_id: string
          created_at: string
          date_set_by: string
          file_path: string | null
          file_type: string | null
          id: string
          input_tokens: number
          kind: string
          note_date: string
          output_tokens: number
          parts_done: number
          read_at: string | null
          read_tries: number
          source: string
          state: string
          text: string | null
          text_chars: number | null
          text_hash: string | null
          title: string
          unread_reason: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          added_by_name?: string | null
          client_id: string
          created_at?: string
          date_set_by?: string
          file_path?: string | null
          file_type?: string | null
          id?: string
          input_tokens?: number
          kind: string
          note_date?: string
          output_tokens?: number
          parts_done?: number
          read_at?: string | null
          read_tries?: number
          source?: string
          state?: string
          text?: string | null
          text_chars?: number | null
          text_hash?: string | null
          title?: string
          unread_reason?: string | null
          updated_at?: string
        }
        Update: {
          added_by?: string | null
          added_by_name?: string | null
          client_id?: string
          created_at?: string
          date_set_by?: string
          file_path?: string | null
          file_type?: string | null
          id?: string
          input_tokens?: number
          kind?: string
          note_date?: string
          output_tokens?: number
          parts_done?: number
          read_at?: string | null
          read_tries?: number
          source?: string
          state?: string
          text?: string | null
          text_chars?: number | null
          text_hash?: string | null
          title?: string
          unread_reason?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_notes_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      client_public_profiles: {
        Row: {
          client_id: string
          handle: string
          platform: string
          source: string
          updated_at: string
          updated_by: string | null
          url: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          handle: string
          platform: string
          source: string
          updated_at?: string
          updated_by?: string | null
          url?: string | null
        }
        Update: {
          client_id?: string
          handle?: string
          platform?: string
          source?: string
          updated_at?: string
          updated_by?: string | null
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_public_profiles_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      client_users: {
        Row: {
          client_id: string
          created_at: string | null
          id: string
          role: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string | null
          id?: string
          role?: string | null
          user_id: string
        }
        Update: {
          client_id?: string
          created_at?: string | null
          id?: string
          role?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_users_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          archived_at: string | null
          brand_book_file_path: string | null
          brand_book_text: string | null
          brand_book_url: string | null
          brand_identity: Json | null
          brand_notes: string | null
          brief_file_id: string | null
          brief_text: string | null
          company_slug: string | null
          competitor_seed_notes: string | null
          content_pillars: Json | null
          created_at: string | null
          created_by: string | null
          demo_job_id: string | null
          design_references: Json | null
          design_refs_harvested_at: string | null
          design_style_synthesis: Json | null
          exclude_from_reporting: boolean
          field_sources: NonNullable<Json>
          geo: string | null
          harvested_design_references: NonNullable<Json>
          hub_company_name: string | null
          id: string
          language: string | null
          location: Json | null
          logo_url: string | null
          media_backend: string
          name: string
          origin: Json | null
          pillars_derived_at: string | null
          pillars_source: string | null
          posting_rhythm: Json | null
          posts_lookback_months: number
          primary_platforms: string[] | null
          satellite_site_id: number | null
          share_meta_posts: boolean
          social_keywords: string[] | null
          social_voice: Json | null
          sprout_customer_id: string | null
          strategy_doc_file_path: string | null
          strategy_doc_look: Json | null
          thought_leadership_enabled: boolean
          timezone: string | null
          tl_only: boolean
          tl_spend_allowed: boolean
          updated_at: string | null
          video_references: NonNullable<Json>
          video_style: Json | null
          website_url: string | null
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          brand_book_file_path?: string | null
          brand_book_text?: string | null
          brand_book_url?: string | null
          brand_identity?: Json | null
          brand_notes?: string | null
          brief_file_id?: string | null
          brief_text?: string | null
          company_slug?: string | null
          competitor_seed_notes?: string | null
          content_pillars?: Json | null
          created_at?: string | null
          created_by?: string | null
          demo_job_id?: string | null
          design_references?: Json | null
          design_refs_harvested_at?: string | null
          design_style_synthesis?: Json | null
          exclude_from_reporting?: boolean
          field_sources?: NonNullable<Json>
          geo?: string | null
          harvested_design_references?: NonNullable<Json>
          hub_company_name?: string | null
          id?: string
          language?: string | null
          location?: Json | null
          logo_url?: string | null
          media_backend?: string
          name: string
          origin?: Json | null
          pillars_derived_at?: string | null
          pillars_source?: string | null
          posting_rhythm?: Json | null
          posts_lookback_months?: number
          primary_platforms?: string[] | null
          satellite_site_id?: number | null
          share_meta_posts?: boolean
          social_keywords?: string[] | null
          social_voice?: Json | null
          sprout_customer_id?: string | null
          strategy_doc_file_path?: string | null
          strategy_doc_look?: Json | null
          thought_leadership_enabled?: boolean
          timezone?: string | null
          tl_only?: boolean
          tl_spend_allowed?: boolean
          updated_at?: string | null
          video_references?: NonNullable<Json>
          video_style?: Json | null
          website_url?: string | null
        }
        Update: {
          archived_at?: string | null
          brand_book_file_path?: string | null
          brand_book_text?: string | null
          brand_book_url?: string | null
          brand_identity?: Json | null
          brand_notes?: string | null
          brief_file_id?: string | null
          brief_text?: string | null
          company_slug?: string | null
          competitor_seed_notes?: string | null
          content_pillars?: Json | null
          created_at?: string | null
          created_by?: string | null
          demo_job_id?: string | null
          design_references?: Json | null
          design_refs_harvested_at?: string | null
          design_style_synthesis?: Json | null
          exclude_from_reporting?: boolean
          field_sources?: NonNullable<Json>
          geo?: string | null
          harvested_design_references?: NonNullable<Json>
          hub_company_name?: string | null
          id?: string
          language?: string | null
          location?: Json | null
          logo_url?: string | null
          media_backend?: string
          name?: string
          origin?: Json | null
          pillars_derived_at?: string | null
          pillars_source?: string | null
          posting_rhythm?: Json | null
          posts_lookback_months?: number
          primary_platforms?: string[] | null
          satellite_site_id?: number | null
          share_meta_posts?: boolean
          social_keywords?: string[] | null
          social_voice?: Json | null
          sprout_customer_id?: string | null
          strategy_doc_file_path?: string | null
          strategy_doc_look?: Json | null
          thought_leadership_enabled?: boolean
          timezone?: string | null
          tl_only?: boolean
          tl_spend_allowed?: boolean
          updated_at?: string | null
          video_references?: NonNullable<Json>
          video_style?: Json | null
          website_url?: string | null
        }
        Relationships: []
      }
      competitive_alerts: {
        Row: {
          client_id: string
          companies: string[]
          confidence: number
          created_at: string
          id: string
          platforms: string[]
          post_count: number
          post_urls: string[]
          status: string
          summary: string | null
          topic: string
          topic_key: string
          window_end: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          companies?: string[]
          confidence?: number
          created_at?: string
          id?: string
          platforms?: string[]
          post_count?: number
          post_urls?: string[]
          status?: string
          summary?: string | null
          topic: string
          topic_key: string
          window_end: string
          window_start: string
        }
        Update: {
          client_id?: string
          companies?: string[]
          confidence?: number
          created_at?: string
          id?: string
          platforms?: string[]
          post_count?: number
          post_urls?: string[]
          status?: string
          summary?: string | null
          topic?: string
          topic_key?: string
          window_end?: string
          window_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "competitive_alerts_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      competitive_insight_feedback: {
        Row: {
          client_id: string
          created_at: string
          edit_feedback: string | null
          edited: Json | null
          edited_at: string | null
          edited_by: string | null
          gap_text: string
          id: string
          insight_key: string
          platform: string | null
          report_id: string | null
          user_id: string | null
          verdict: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          edit_feedback?: string | null
          edited?: Json | null
          edited_at?: string | null
          edited_by?: string | null
          gap_text: string
          id?: string
          insight_key: string
          platform?: string | null
          report_id?: string | null
          user_id?: string | null
          verdict?: string | null
        }
        Update: {
          client_id?: string
          created_at?: string
          edit_feedback?: string | null
          edited?: Json | null
          edited_at?: string | null
          edited_by?: string | null
          gap_text?: string
          id?: string
          insight_key?: string
          platform?: string | null
          report_id?: string | null
          user_id?: string | null
          verdict?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "competitive_insight_feedback_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "competitive_insight_feedback_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "competitive_reports"
            referencedColumns: ["id"]
          },
        ]
      }
      competitive_learnings: {
        Row: {
          client_id: string
          created_at: string
          created_by: string | null
          id: string
          kind: string
          source_feedback: string | null
          source_insight_key: string | null
          text: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          source_feedback?: string | null
          source_insight_key?: string | null
          text: string
        }
        Update: {
          client_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          kind?: string
          source_feedback?: string | null
          source_insight_key?: string | null
          text?: string
        }
        Relationships: [
          {
            foreignKeyName: "competitive_learnings_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      competitive_reports: {
        Row: {
          client_id: string
          correction_audit: Json | null
          created_at: string
          created_by: string | null
          date_range_end: string | null
          date_range_start: string | null
          demo_job_id: string | null
          duration_minutes: number | null
          gamma_url: string | null
          id: string
          report_data: NonNullable<Json>
          set_id: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          correction_audit?: Json | null
          created_at?: string
          created_by?: string | null
          date_range_end?: string | null
          date_range_start?: string | null
          demo_job_id?: string | null
          duration_minutes?: number | null
          gamma_url?: string | null
          id?: string
          report_data?: NonNullable<Json>
          set_id?: string | null
          status?: string
        }
        Update: {
          client_id?: string
          correction_audit?: Json | null
          created_at?: string
          created_by?: string | null
          date_range_end?: string | null
          date_range_start?: string | null
          demo_job_id?: string | null
          duration_minutes?: number | null
          gamma_url?: string | null
          id?: string
          report_data?: NonNullable<Json>
          set_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "competitive_reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "competitive_reports_set_id_fkey"
            columns: ["set_id"]
            isOneToOne: false
            referencedRelation: "competitor_sets"
            referencedColumns: ["id"]
          },
        ]
      }
      competitor_handles: {
        Row: {
          client_id: string
          competitor_id: string
          detected_at: string
          detection_confidence: number | null
          display_name: string | null
          followers: number | null
          handle: string
          id: string
          is_active: boolean
          platform: string
          profile_url: string | null
          source: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          competitor_id: string
          detected_at?: string
          detection_confidence?: number | null
          display_name?: string | null
          followers?: number | null
          handle: string
          id?: string
          is_active?: boolean
          platform: string
          profile_url?: string | null
          source?: string
        }
        Update: {
          client_id?: string
          competitor_id?: string
          detected_at?: string
          detection_confidence?: number | null
          display_name?: string | null
          followers?: number | null
          handle?: string
          id?: string
          is_active?: boolean
          platform?: string
          profile_url?: string | null
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "competitor_handles_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "competitor_handles_competitor_id_fkey"
            columns: ["competitor_id"]
            isOneToOne: false
            referencedRelation: "competitors"
            referencedColumns: ["id"]
          },
        ]
      }
      competitor_sets: {
        Row: {
          client_id: string
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          demo_job_id: string | null
          generated_by: string | null
          id: string
          notes: string | null
          rivaliq_landscape_id: string | null
          source: string
          status: string
          tracked_since: string | null
          tracking_check: Json | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          demo_job_id?: string | null
          generated_by?: string | null
          id?: string
          notes?: string | null
          rivaliq_landscape_id?: string | null
          source?: string
          status?: string
          tracked_since?: string | null
          tracking_check?: Json | null
          updated_at?: string
        }
        Update: {
          client_id?: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          demo_job_id?: string | null
          generated_by?: string | null
          id?: string
          notes?: string | null
          rivaliq_landscape_id?: string | null
          source?: string
          status?: string
          tracked_since?: string | null
          tracking_check?: Json | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "competitor_sets_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      competitors: {
        Row: {
          client_id: string
          created_at: string
          id: string
          is_selected: boolean
          name: string
          profile_detection: Json | null
          profile_searched_at: string | null
          rationale: string | null
          replaced_by: string | null
          replaces: string | null
          rivaliq_company_id: string | null
          selected_rank: number | null
          set_id: string
          similarity_score: number | null
          source: string
          swapped_out_at: string | null
          website_url: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          id?: string
          is_selected?: boolean
          name: string
          profile_detection?: Json | null
          profile_searched_at?: string | null
          rationale?: string | null
          replaced_by?: string | null
          replaces?: string | null
          rivaliq_company_id?: string | null
          selected_rank?: number | null
          set_id: string
          similarity_score?: number | null
          source?: string
          swapped_out_at?: string | null
          website_url?: string | null
        }
        Update: {
          client_id?: string
          created_at?: string
          id?: string
          is_selected?: boolean
          name?: string
          profile_detection?: Json | null
          profile_searched_at?: string | null
          rationale?: string | null
          replaced_by?: string | null
          replaces?: string | null
          rivaliq_company_id?: string | null
          selected_rank?: number | null
          set_id?: string
          similarity_score?: number | null
          source?: string
          swapped_out_at?: string | null
          website_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "competitors_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "competitors_replaced_by_fkey"
            columns: ["replaced_by"]
            isOneToOne: false
            referencedRelation: "competitors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "competitors_replaces_fkey"
            columns: ["replaces"]
            isOneToOne: false
            referencedRelation: "competitors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "competitors_set_id_fkey"
            columns: ["set_id"]
            isOneToOne: false
            referencedRelation: "competitor_sets"
            referencedColumns: ["id"]
          },
        ]
      }
      content_strategies: {
        Row: {
          client_id: string
          inputs_key: string | null
          models: NonNullable<Json>
          pending: Json | null
          pillars: NonNullable<Json>
          platforms: NonNullable<Json>
          public_read: Json | null
          public_read_at: string | null
          section_texts: NonNullable<Json>
          sections: NonNullable<Json>
          shape: number
          sources: NonNullable<Json>
          updated_at: string
          usage: NonNullable<Json>
          written_at: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          inputs_key?: string | null
          models?: NonNullable<Json>
          pending?: Json | null
          pillars?: NonNullable<Json>
          platforms?: NonNullable<Json>
          public_read?: Json | null
          public_read_at?: string | null
          section_texts?: NonNullable<Json>
          sections?: NonNullable<Json>
          shape?: number
          sources?: NonNullable<Json>
          updated_at?: string
          usage?: NonNullable<Json>
          written_at?: string | null
        }
        Update: {
          client_id?: string
          inputs_key?: string | null
          models?: NonNullable<Json>
          pending?: Json | null
          pillars?: NonNullable<Json>
          platforms?: NonNullable<Json>
          public_read?: Json | null
          public_read_at?: string | null
          section_texts?: NonNullable<Json>
          sections?: NonNullable<Json>
          shape?: number
          sources?: NonNullable<Json>
          updated_at?: string
          usage?: NonNullable<Json>
          written_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "content_strategies_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      content_strategy_edits: {
        Row: {
          client_id: string
          edited_at: string
          edited_by: string | null
          editor_name: string
          section_key: string
          source: string
          text: string
          value: Json | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          edited_at?: string
          edited_by?: string | null
          editor_name?: string
          section_key: string
          source?: string
          text: string
          value?: Json | null
        }
        Update: {
          client_id?: string
          edited_at?: string
          edited_by?: string | null
          editor_name?: string
          section_key?: string
          source?: string
          text?: string
          value?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "content_strategy_edits_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      content_strategy_exports: {
        Row: {
          client_id: string
          created_at: string
          edits_at: string | null
          edits_count: number | null
          file_id: string | null
          id: string
          kind: string
          made_at: string | null
          requested_by: string | null
          requester_name: string
          status: string
          strategy_written_at: string
          updated_at: string
          url: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          edits_at?: string | null
          edits_count?: number | null
          file_id?: string | null
          id?: string
          kind?: string
          made_at?: string | null
          requested_by?: string | null
          requester_name?: string
          status?: string
          strategy_written_at: string
          updated_at?: string
          url?: string | null
        }
        Update: {
          client_id?: string
          created_at?: string
          edits_at?: string | null
          edits_count?: number | null
          file_id?: string | null
          id?: string
          kind?: string
          made_at?: string | null
          requested_by?: string | null
          requester_name?: string
          status?: string
          strategy_written_at?: string
          updated_at?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "content_strategy_exports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      cost_alerts: {
        Row: {
          count: number | null
          day: string
          dedupe_key: string
          details: NonNullable<Json>
          first_seen_at: string
          id: string
          kind: string
          last_seen_at: string
          message: string
          provider: string | null
          resolved_at: string | null
          tool: string
          usd: number | null
        }
        ComputedFields: never
        Insert: {
          count?: number | null
          day: string
          dedupe_key: string
          details?: NonNullable<Json>
          first_seen_at?: string
          id?: string
          kind: string
          last_seen_at?: string
          message: string
          provider?: string | null
          resolved_at?: string | null
          tool: string
          usd?: number | null
        }
        Update: {
          count?: number | null
          day?: string
          dedupe_key?: string
          details?: NonNullable<Json>
          first_seen_at?: string
          id?: string
          kind?: string
          last_seen_at?: string
          message?: string
          provider?: string | null
          resolved_at?: string | null
          tool?: string
          usd?: number | null
        }
        Relationships: []
      }
      cost_events: {
        Row: {
          actor_kind: string
          api_key_id: string | null
          bucket_hint: string
          client_id: string | null
          cost_source: string
          cost_usd: number | null
          duration_ms: number | null
          env: string
          execution_id: string | null
          feature: string
          id: string
          idempotency_key: string
          occurred_at: string
          price_ref: string | null
          provider: string
          provider_ref: string | null
          quantities: NonNullable<Json>
          recorded_at: string
          resource: string
          tool: string
          unattributed: boolean
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_kind: string
          api_key_id?: string | null
          bucket_hint: string
          client_id?: string | null
          cost_source: string
          cost_usd?: number | null
          duration_ms?: number | null
          env: string
          execution_id?: string | null
          feature: string
          id?: string
          idempotency_key: string
          occurred_at: string
          price_ref?: string | null
          provider: string
          provider_ref?: string | null
          quantities?: NonNullable<Json>
          recorded_at?: string
          resource: string
          tool: string
          unattributed?: boolean
          user_id?: string | null
        }
        Update: {
          actor_kind?: string
          api_key_id?: string | null
          bucket_hint?: string
          client_id?: string | null
          cost_source?: string
          cost_usd?: number | null
          duration_ms?: number | null
          env?: string
          execution_id?: string | null
          feature?: string
          id?: string
          idempotency_key?: string
          occurred_at?: string
          price_ref?: string | null
          provider?: string
          provider_ref?: string | null
          quantities?: NonNullable<Json>
          recorded_at?: string
          resource?: string
          tool?: string
          unattributed?: boolean
          user_id?: string | null
        }
        Relationships: []
      }
      cost_intents: {
        Row: {
          client_id: string | null
          completed_at: string | null
          env: string
          events: number | null
          execution_id: string | null
          feature: string
          id: string
          provider: string
          started_at: string
          tool: string
        }
        ComputedFields: never
        Insert: {
          client_id?: string | null
          completed_at?: string | null
          env: string
          events?: number | null
          execution_id?: string | null
          feature: string
          id: string
          provider: string
          started_at?: string
          tool: string
        }
        Update: {
          client_id?: string | null
          completed_at?: string | null
          env?: string
          events?: number | null
          execution_id?: string | null
          feature?: string
          id?: string
          provider?: string
          started_at?: string
          tool?: string
        }
        Relationships: []
      }
      cost_reconciliation: {
        Row: {
          checked_at: string
          day: string
          id: string
          note: string | null
          ours_usd: number
          provider: string
          status: string
          theirs_usd: number | null
        }
        ComputedFields: never
        Insert: {
          checked_at?: string
          day: string
          id?: string
          note?: string | null
          ours_usd?: number
          provider: string
          status: string
          theirs_usd?: number | null
        }
        Update: {
          checked_at?: string
          day?: string
          id?: string
          note?: string | null
          ours_usd?: number
          provider?: string
          status?: string
          theirs_usd?: number | null
        }
        Relationships: []
      }
      cost_unclaimed_runs: {
        Row: {
          actor_class: string
          actor_id: string
          actor_task_id: string | null
          finished_at: string | null
          first_seen_at: string
          last_seen_at: string
          note: string | null
          run_id: string
          started_at: string
          status: string
          tool: string
          usage_usd: number
        }
        ComputedFields: never
        Insert: {
          actor_class: string
          actor_id: string
          actor_task_id?: string | null
          finished_at?: string | null
          first_seen_at?: string
          last_seen_at?: string
          note?: string | null
          run_id: string
          started_at: string
          status: string
          tool: string
          usage_usd?: number
        }
        Update: {
          actor_class?: string
          actor_id?: string
          actor_task_id?: string | null
          finished_at?: string | null
          first_seen_at?: string
          last_seen_at?: string
          note?: string | null
          run_id?: string
          started_at?: string
          status?: string
          tool?: string
          usage_usd?: number
        }
        Relationships: []
      }
      creative_directions: {
        Row: {
          client_id: string
          created_at: string
          created_by: string
          format: string | null
          id: string
          mode: string
          plan: NonNullable<Json>
          platform: string | null
          post_copy: string
          reference_paths: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          created_by: string
          format?: string | null
          id?: string
          mode: string
          plan: NonNullable<Json>
          platform?: string | null
          post_copy: string
          reference_paths: NonNullable<Json>
        }
        Update: {
          client_id?: string
          created_at?: string
          created_by?: string
          format?: string | null
          id?: string
          mode?: string
          plan?: NonNullable<Json>
          platform?: string | null
          post_copy?: string
          reference_paths?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "creative_directions_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      demo_jobs: {
        Row: {
          callback_status: Json | null
          callback_url: string | null
          client_id: string | null
          completed_at: string | null
          created_at: string
          error: string | null
          gaps: NonNullable<Json>
          id: string
          idempotency_key: string | null
          input: NonNullable<Json>
          key_id: string | null
          lease_until: string | null
          next_check_at: string | null
          outputs: Json | null
          requester: Json | null
          run_ids: string[]
          started_at: string | null
          status: string
          steps: NonNullable<Json>
          tool: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          callback_status?: Json | null
          callback_url?: string | null
          client_id?: string | null
          completed_at?: string | null
          created_at?: string
          error?: string | null
          gaps?: NonNullable<Json>
          id?: string
          idempotency_key?: string | null
          input?: NonNullable<Json>
          key_id?: string | null
          lease_until?: string | null
          next_check_at?: string | null
          outputs?: Json | null
          requester?: Json | null
          run_ids?: string[]
          started_at?: string | null
          status?: string
          steps?: NonNullable<Json>
          tool?: string
          updated_at?: string
        }
        Update: {
          callback_status?: Json | null
          callback_url?: string | null
          client_id?: string | null
          completed_at?: string | null
          created_at?: string
          error?: string | null
          gaps?: NonNullable<Json>
          id?: string
          idempotency_key?: string | null
          input?: NonNullable<Json>
          key_id?: string | null
          lease_until?: string | null
          next_check_at?: string | null
          outputs?: Json | null
          requester?: Json | null
          run_ids?: string[]
          started_at?: string | null
          status?: string
          steps?: NonNullable<Json>
          tool?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "demo_jobs_key_id_fkey"
            columns: ["key_id"]
            isOneToOne: false
            referencedRelation: "api_keys"
            referencedColumns: ["id"]
          },
        ]
      }
      design_brand_settings: {
        Row: {
          background: string
          client_id: string
          confirmed_at: string | null
          confirmed_by: string | null
          derived: Json | null
          logo_path: string
          logo_set: Json | null
          placement: NonNullable<Json>
          reference_paths: string[]
          source: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          background: string
          client_id: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          derived?: Json | null
          logo_path: string
          logo_set?: Json | null
          placement: NonNullable<Json>
          reference_paths: string[]
          source?: string
          updated_at?: string
        }
        Update: {
          background?: string
          client_id?: string
          confirmed_at?: string | null
          confirmed_by?: string | null
          derived?: Json | null
          logo_path?: string
          logo_set?: Json | null
          placement?: NonNullable<Json>
          reference_paths?: string[]
          source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "design_brand_settings_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      design_learnings: {
        Row: {
          client_id: string
          confidence: number
          created_at: string
          created_by: string | null
          evidence: string | null
          id: string
          pattern_description: string
          pattern_type: string
          reason: string | null
          source: string
          source_iteration_id: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          confidence?: number
          created_at?: string
          created_by?: string | null
          evidence?: string | null
          id?: string
          pattern_description: string
          pattern_type: string
          reason?: string | null
          source?: string
          source_iteration_id?: string | null
        }
        Update: {
          client_id?: string
          confidence?: number
          created_at?: string
          created_by?: string | null
          evidence?: string | null
          id?: string
          pattern_description?: string
          pattern_type?: string
          reason?: string | null
          source?: string
          source_iteration_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "design_learnings_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "design_learnings_source_iteration_id_fkey"
            columns: ["source_iteration_id"]
            isOneToOne: false
            referencedRelation: "post_iterations"
            referencedColumns: ["id"]
          },
        ]
      }
      design_reference_choices: {
        Row: {
          choice: string
          chosen_at: string
          chosen_by: string | null
          client_id: string
          path: string
          source: string
        }
        ComputedFields: never
        Insert: {
          choice: string
          chosen_at?: string
          chosen_by?: string | null
          client_id: string
          path: string
          source?: string
        }
        Update: {
          choice?: string
          chosen_at?: string
          chosen_by?: string | null
          client_id?: string
          path?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "design_reference_choices_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      design_reference_reviews: {
        Row: {
          caption_hash: string | null
          client_id: string
          confidence: number | null
          content_hash: string | null
          evidence: string | null
          kind: string | null
          network: string
          occasion: string | null
          path: string | null
          posted_at: string | null
          profile_id: string | null
          reason: string | null
          reviewed_at: string
          rule: number
          source_post_id: string
          source_url: string | null
          verdict: string
        }
        ComputedFields: never
        Insert: {
          caption_hash?: string | null
          client_id: string
          confidence?: number | null
          content_hash?: string | null
          evidence?: string | null
          kind?: string | null
          network?: string
          occasion?: string | null
          path?: string | null
          posted_at?: string | null
          profile_id?: string | null
          reason?: string | null
          reviewed_at?: string
          rule?: number
          source_post_id: string
          source_url?: string | null
          verdict: string
        }
        Update: {
          caption_hash?: string | null
          client_id?: string
          confidence?: number | null
          content_hash?: string | null
          evidence?: string | null
          kind?: string | null
          network?: string
          occasion?: string | null
          path?: string | null
          posted_at?: string | null
          profile_id?: string | null
          reason?: string | null
          reviewed_at?: string
          rule?: number
          source_post_id?: string
          source_url?: string | null
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "design_reference_reviews_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      design_refs_conversion: {
        Row: {
          client_id: string
          converted_at: string
          kept: string[]
          left_out: string[]
          posts: string[]
          posts_seen: boolean
          reference_paths: string[]
          settings_updated_at: string | null
          uploads: string[]
        }
        ComputedFields: never
        Insert: {
          client_id: string
          converted_at?: string
          kept: string[]
          left_out: string[]
          posts: string[]
          posts_seen: boolean
          reference_paths: string[]
          settings_updated_at?: string | null
          uploads: string[]
        }
        Update: {
          client_id?: string
          converted_at?: string
          kept?: string[]
          left_out?: string[]
          posts?: string[]
          posts_seen?: boolean
          reference_paths?: string[]
          settings_updated_at?: string | null
          uploads?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "design_refs_conversion_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      design_requests: {
        Row: {
          approved_credits: number | null
          batch_id: string | null
          briefs: NonNullable<Json>
          calendar_post_key: string
          candidates_started: number
          client_id: string
          created_at: string
          end_reason: string | null
          ended_at: string | null
          error: string | null
          footage_path: string | null
          format: string | null
          id: string
          kind: string
          logo_spot: string | null
          note: string | null
          note_learned: Json | null
          on_camera: string | null
          options_ready: number
          options_wanted: number
          plan_attempts: number
          platform: string | null
          post_copy: string
          report_id: string | null
          requested_by: string | null
          stage: string
          started_at: string
          status: string
          updated_at: string
          upload_size: Json | null
          video_route: string | null
          visual_direction: string | null
        }
        ComputedFields: never
        Insert: {
          approved_credits?: number | null
          batch_id?: string | null
          briefs?: NonNullable<Json>
          calendar_post_key: string
          candidates_started?: number
          client_id: string
          created_at?: string
          end_reason?: string | null
          ended_at?: string | null
          error?: string | null
          footage_path?: string | null
          format?: string | null
          id?: string
          kind?: string
          logo_spot?: string | null
          note?: string | null
          note_learned?: Json | null
          on_camera?: string | null
          options_ready?: number
          options_wanted?: number
          plan_attempts?: number
          platform?: string | null
          post_copy: string
          report_id?: string | null
          requested_by?: string | null
          stage?: string
          started_at?: string
          status?: string
          updated_at?: string
          upload_size?: Json | null
          video_route?: string | null
          visual_direction?: string | null
        }
        Update: {
          approved_credits?: number | null
          batch_id?: string | null
          briefs?: NonNullable<Json>
          calendar_post_key?: string
          candidates_started?: number
          client_id?: string
          created_at?: string
          end_reason?: string | null
          ended_at?: string | null
          error?: string | null
          footage_path?: string | null
          format?: string | null
          id?: string
          kind?: string
          logo_spot?: string | null
          note?: string | null
          note_learned?: Json | null
          on_camera?: string | null
          options_ready?: number
          options_wanted?: number
          plan_attempts?: number
          platform?: string | null
          post_copy?: string
          report_id?: string | null
          requested_by?: string | null
          stage?: string
          started_at?: string
          status?: string
          updated_at?: string
          upload_size?: Json | null
          video_route?: string | null
          visual_direction?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "design_requests_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "design_week_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "design_requests_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "design_requests_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      design_shot_briefs: {
        Row: {
          brief: NonNullable<Json>
          calendar_post_key: string
          client_id: string
          created_at: string
          request_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          brief: NonNullable<Json>
          calendar_post_key: string
          client_id: string
          created_at?: string
          request_id: string
          updated_at?: string
        }
        Update: {
          brief?: NonNullable<Json>
          calendar_post_key?: string
          client_id?: string
          created_at?: string
          request_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "design_shot_briefs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "design_shot_briefs_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: true
            referencedRelation: "design_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      design_states: {
        Row: {
          canvas_json: NonNullable<Json>
          client_id: string
          created_at: string | null
          id: string
          is_template: boolean | null
          post_iteration_id: string | null
          template_name: string | null
          thumbnail_url: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          canvas_json: NonNullable<Json>
          client_id: string
          created_at?: string | null
          id?: string
          is_template?: boolean | null
          post_iteration_id?: string | null
          template_name?: string | null
          thumbnail_url?: string | null
          updated_at?: string | null
        }
        Update: {
          canvas_json?: NonNullable<Json>
          client_id?: string
          created_at?: string | null
          id?: string
          is_template?: boolean | null
          post_iteration_id?: string | null
          template_name?: string | null
          thumbnail_url?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "design_states_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "design_states_post_iteration_id_fkey"
            columns: ["post_iteration_id"]
            isOneToOne: false
            referencedRelation: "post_iterations"
            referencedColumns: ["id"]
          },
        ]
      }
      design_week_runs: {
        Row: {
          client_id: string
          created_at: string
          estimate: Json | null
          finished_at: string | null
          id: string
          posts: NonNullable<Json>
          requested_by: string
          status: string
          stopped_by: string | null
          updated_at: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          estimate?: Json | null
          finished_at?: string | null
          id?: string
          posts?: NonNullable<Json>
          requested_by: string
          status?: string
          stopped_by?: string | null
          updated_at?: string
          week_start: string
        }
        Update: {
          client_id?: string
          created_at?: string
          estimate?: Json | null
          finished_at?: string | null
          id?: string
          posts?: NonNullable<Json>
          requested_by?: string
          status?: string
          stopped_by?: string | null
          updated_at?: string
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "design_week_runs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      google_connection: {
        Row: {
          account_email: string | null
          connected_at: string | null
          folder_id: string | null
          id: boolean
          last_used_at: string | null
          pending_return_origin: string | null
          pending_started_at: string | null
          pending_state: string | null
          pending_verifier: string | null
          template_id: string | null
          template_version: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_email?: string | null
          connected_at?: string | null
          folder_id?: string | null
          id?: boolean
          last_used_at?: string | null
          pending_return_origin?: string | null
          pending_started_at?: string | null
          pending_state?: string | null
          pending_verifier?: string | null
          template_id?: string | null
          template_version?: string | null
          updated_at?: string
        }
        Update: {
          account_email?: string | null
          connected_at?: string | null
          folder_id?: string | null
          id?: boolean
          last_used_at?: string | null
          pending_return_origin?: string | null
          pending_started_at?: string | null
          pending_state?: string | null
          pending_verifier?: string | null
          template_id?: string | null
          template_version?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      gos_usage_outbox: {
        Row: {
          company_slug: string | null
          event_id: string
          event_name: string
          execution_id: string
          occurred_at: string
          payload: NonNullable<Json>
          reject_reason: string | null
          sent_at: string
          source_event: string
          status: string
        }
        ComputedFields: never
        Insert: {
          company_slug?: string | null
          event_id: string
          event_name: string
          execution_id: string
          occurred_at: string
          payload: NonNullable<Json>
          reject_reason?: string | null
          sent_at?: string
          source_event: string
          status: string
        }
        Update: {
          company_slug?: string | null
          event_id?: string
          event_name?: string
          execution_id?: string
          occurred_at?: string
          payload?: NonNullable<Json>
          reject_reason?: string | null
          sent_at?: string
          source_event?: string
          status?: string
        }
        Relationships: []
      }
      gos_usage_push_state: {
        Row: {
          blocked_at: string | null
          blocked_reason: string | null
          blocked_token_fp: string | null
          id: number
          last_result: Json | null
          last_run_at: string | null
        }
        ComputedFields: never
        Insert: {
          blocked_at?: string | null
          blocked_reason?: string | null
          blocked_token_fp?: string | null
          id?: number
          last_result?: Json | null
          last_run_at?: string | null
        }
        Update: {
          blocked_at?: string | null
          blocked_reason?: string | null
          blocked_token_fp?: string | null
          id?: number
          last_result?: Json | null
          last_run_at?: string | null
        }
        Relationships: []
      }
      gos_usage_snapshot: {
        Row: {
          company_slug: string | null
          executions_completed: number
          executions_failed: number
          executions_started: number
          frozen_at: string
          id: number
          outputs_delivered: number
          quarter: string
          row_hash: string
          tool: string
          tool_opens: number
          user_email: string | null
        }
        ComputedFields: never
        Insert: {
          company_slug?: string | null
          executions_completed?: number
          executions_failed?: number
          executions_started?: number
          frozen_at?: string
          id?: number
          outputs_delivered?: number
          quarter: string
          row_hash: string
          tool: string
          tool_opens?: number
          user_email?: string | null
        }
        Update: {
          company_slug?: string | null
          executions_completed?: number
          executions_failed?: number
          executions_started?: number
          frozen_at?: string
          id?: number
          outputs_delivered?: number
          quarter?: string
          row_hash?: string
          tool?: string
          tool_opens?: number
          user_email?: string | null
        }
        Relationships: []
      }
      integration_tokens: {
        Row: {
          access_token: string | null
          account_email: string | null
          client_id: string | null
          expires_at: string | null
          last_refresh_ok_at: string | null
          last_refresh_refused_at: string | null
          linked_at: string | null
          pending_return_origin: string | null
          pending_started_at: string | null
          pending_state: string | null
          pending_verifier: string | null
          provider: string
          refresh_token: string | null
          refreshing_until: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          account_email?: string | null
          client_id?: string | null
          expires_at?: string | null
          last_refresh_ok_at?: string | null
          last_refresh_refused_at?: string | null
          linked_at?: string | null
          pending_return_origin?: string | null
          pending_started_at?: string | null
          pending_state?: string | null
          pending_verifier?: string | null
          provider: string
          refresh_token?: string | null
          refreshing_until?: string | null
          updated_at?: string
        }
        Update: {
          access_token?: string | null
          account_email?: string | null
          client_id?: string | null
          expires_at?: string | null
          last_refresh_ok_at?: string | null
          last_refresh_refused_at?: string | null
          linked_at?: string | null
          pending_return_origin?: string | null
          pending_started_at?: string | null
          pending_state?: string | null
          pending_verifier?: string | null
          provider?: string
          refresh_token?: string | null
          refreshing_until?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      live_check_findings: {
        Row: {
          check_name: string
          checked_on: string
          client_id: string | null
          created_at: string
          detail: string
          id: number
          subject: string | null
        }
        ComputedFields: never
        Insert: {
          check_name: string
          checked_on: string
          client_id?: string | null
          created_at?: string
          detail?: string
          id?: never
          subject?: string | null
        }
        Update: {
          check_name?: string
          checked_on?: string
          client_id?: string | null
          created_at?: string
          detail?: string
          id?: never
          subject?: string | null
        }
        Relationships: []
      }
      mcp_rate_buckets: {
        Row: {
          count: number
          minute: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          count?: number
          minute: string
          user_id: string
        }
        Update: {
          count?: number
          minute?: string
          user_id?: string
        }
        Relationships: []
      }
      media_jobs: {
        Row: {
          client_id: string
          created_at: string
          created_by: string | null
          demo_job_id: string | null
          error: string | null
          id: string
          input: NonNullable<Json>
          kind: string
          model_path: string | null
          output_url: string | null
          post_iteration_id: string | null
          provider: string
          request_id: string | null
          review: Json | null
          reviewed_at: string | null
          seed_image_url: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          created_by?: string | null
          demo_job_id?: string | null
          error?: string | null
          id?: string
          input?: NonNullable<Json>
          kind: string
          model_path?: string | null
          output_url?: string | null
          post_iteration_id?: string | null
          provider?: string
          request_id?: string | null
          review?: Json | null
          reviewed_at?: string | null
          seed_image_url?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          created_by?: string | null
          demo_job_id?: string | null
          error?: string | null
          id?: string
          input?: NonNullable<Json>
          kind?: string
          model_path?: string | null
          output_url?: string | null
          post_iteration_id?: string | null
          provider?: string
          request_id?: string | null
          review?: Json | null
          reviewed_at?: string | null
          seed_image_url?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "media_jobs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "media_jobs_post_iteration_id_fkey"
            columns: ["post_iteration_id"]
            isOneToOne: false
            referencedRelation: "post_iterations"
            referencedColumns: ["id"]
          },
        ]
      }
      moment_lists: {
        Row: {
          country: string
          found: number
          input_tokens: number | null
          listed_at: string
          model: string | null
          output_tokens: number | null
          searches: number | null
          through: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          country: string
          found?: number
          input_tokens?: number | null
          listed_at?: string
          model?: string | null
          output_tokens?: number | null
          searches?: number | null
          through: string
          week_start: string
        }
        Update: {
          country?: string
          found?: number
          input_tokens?: number | null
          listed_at?: string
          model?: string | null
          output_tokens?: number | null
          searches?: number | null
          through?: string
          week_start?: string
        }
        Relationships: []
      }
      moment_removals: {
        Row: {
          category: string | null
          client_id: string
          id: string
          moment_key: string | null
          moment_name: string
          plan_id: string | null
          post_date: string | null
          post_key: string | null
          removed_at: string
          removed_by: string | null
        }
        ComputedFields: never
        Insert: {
          category?: string | null
          client_id: string
          id?: string
          moment_key?: string | null
          moment_name?: string
          plan_id?: string | null
          post_date?: string | null
          post_key?: string | null
          removed_at?: string
          removed_by?: string | null
        }
        Update: {
          category?: string | null
          client_id?: string
          id?: string
          moment_key?: string | null
          moment_name?: string
          plan_id?: string | null
          post_date?: string | null
          post_key?: string | null
          removed_at?: string
          removed_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "moment_removals_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      moments: {
        Row: {
          aliases: string[]
          category: string
          country: string
          created_at: string
          date: string
          hashtags: string[]
          id: string
          key: string
          last_year_date: string | null
          link: string
          listed_for: string
          name: string
          terms: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          aliases?: string[]
          category: string
          country: string
          created_at?: string
          date: string
          hashtags?: string[]
          id?: string
          key: string
          last_year_date?: string | null
          link: string
          listed_for: string
          name: string
          terms?: string[]
          updated_at?: string
        }
        Update: {
          aliases?: string[]
          category?: string
          country?: string
          created_at?: string
          date?: string
          hashtags?: string[]
          id?: string
          key?: string
          last_year_date?: string | null
          link?: string
          listed_for?: string
          name?: string
          terms?: string[]
          updated_at?: string
        }
        Relationships: []
      }
      picture_calls: {
        Row: {
          claimed_at: string | null
          id: string
          opened_at: string
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string | null
          id?: string
          opened_at?: string
        }
        Update: {
          claimed_at?: string | null
          id?: string
          opened_at?: string
        }
        Relationships: []
      }
      pipeline_payloads: {
        Row: {
          bytes: number
          created_at: string
          expires_at: string
          key: string
          run_id: string
          storage_path: string
        }
        ComputedFields: never
        Insert: {
          bytes: number
          created_at?: string
          expires_at: string
          key: string
          run_id: string
          storage_path: string
        }
        Update: {
          bytes?: number
          created_at?: string
          expires_at?: string
          key?: string
          run_id?: string
          storage_path?: string
        }
        Relationships: []
      }
      platform_size_outcomes: {
        Row: {
          drawn_at: string | null
          format: string
          height: number
          platform: string
          refusal_confirmed_at: string | null
          refused_at: string | null
          refused_reason: string | null
          width: number
        }
        ComputedFields: never
        Insert: {
          drawn_at?: string | null
          format: string
          height: number
          platform: string
          refusal_confirmed_at?: string | null
          refused_at?: string | null
          refused_reason?: string | null
          width: number
        }
        Update: {
          drawn_at?: string | null
          format?: string
          height?: number
          platform?: string
          refusal_confirmed_at?: string | null
          refused_at?: string | null
          refused_reason?: string | null
          width?: number
        }
        Relationships: []
      }
      platform_size_reads: {
        Row: {
          error: string | null
          id: string
          ok: boolean
          read_at: string
          rows: NonNullable<Json>
          source: string | null
          source_updated: string | null
        }
        ComputedFields: never
        Insert: {
          error?: string | null
          id?: string
          ok: boolean
          read_at?: string
          rows?: NonNullable<Json>
          source?: string | null
          source_updated?: string | null
        }
        Update: {
          error?: string | null
          id?: string
          ok?: boolean
          read_at?: string
          rows?: NonNullable<Json>
          source?: string | null
          source_updated?: string | null
        }
        Relationships: []
      }
      platform_sizes: {
        Row: {
          changed_at: string
          checked_at: string | null
          format: string
          height: number
          pending_at: string | null
          pending_height: number | null
          pending_misses: number
          pending_width: number | null
          platform: string
          previous_height: number | null
          previous_width: number | null
          source: string
          usable: boolean
          width: number
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          checked_at?: string | null
          format: string
          height: number
          pending_at?: string | null
          pending_height?: number | null
          pending_misses?: number
          pending_width?: number | null
          platform: string
          previous_height?: number | null
          previous_width?: number | null
          source?: string
          usable?: boolean
          width: number
        }
        Update: {
          changed_at?: string
          checked_at?: string | null
          format?: string
          height?: number
          pending_at?: string | null
          pending_height?: number | null
          pending_misses?: number
          pending_width?: number | null
          platform?: string
          previous_height?: number | null
          previous_width?: number | null
          source?: string
          usable?: boolean
          width?: number
        }
        Relationships: []
      }
      post_iterations: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          archived_at: string | null
          calendar_post_key: string | null
          client_id: string
          concept: string | null
          created_at: string | null
          created_by: string | null
          cta: string | null
          demo_job_id: string | null
          document_url: string | null
          finishing: string
          format: string | null
          hashtags: string[] | null
          id: string
          is_approved: boolean | null
          is_selected: boolean | null
          media_urls: string[] | null
          platform: string | null
          post_copy: string | null
          recommendation_index: number | null
          rejected_at: string | null
          rejection_note: string | null
          rejection_reason: string | null
          report_id: string | null
          source: string | null
          uploaded_by_name: string | null
          variant_angle: string | null
          variant_group_id: string | null
          version: number
          video_edits: Json | null
          visual_direction: string | null
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          archived_at?: string | null
          calendar_post_key?: string | null
          client_id: string
          concept?: string | null
          created_at?: string | null
          created_by?: string | null
          cta?: string | null
          demo_job_id?: string | null
          document_url?: string | null
          finishing?: string
          format?: string | null
          hashtags?: string[] | null
          id?: string
          is_approved?: boolean | null
          is_selected?: boolean | null
          media_urls?: string[] | null
          platform?: string | null
          post_copy?: string | null
          recommendation_index?: number | null
          rejected_at?: string | null
          rejection_note?: string | null
          rejection_reason?: string | null
          report_id?: string | null
          source?: string | null
          uploaded_by_name?: string | null
          variant_angle?: string | null
          variant_group_id?: string | null
          version?: number
          video_edits?: Json | null
          visual_direction?: string | null
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          archived_at?: string | null
          calendar_post_key?: string | null
          client_id?: string
          concept?: string | null
          created_at?: string | null
          created_by?: string | null
          cta?: string | null
          demo_job_id?: string | null
          document_url?: string | null
          finishing?: string
          format?: string | null
          hashtags?: string[] | null
          id?: string
          is_approved?: boolean | null
          is_selected?: boolean | null
          media_urls?: string[] | null
          platform?: string | null
          post_copy?: string | null
          recommendation_index?: number | null
          rejected_at?: string | null
          rejection_note?: string | null
          rejection_reason?: string | null
          report_id?: string | null
          source?: string | null
          uploaded_by_name?: string | null
          variant_angle?: string | null
          variant_group_id?: string | null
          version?: number
          video_edits?: Json | null
          visual_direction?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "post_iterations_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_iterations_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      post_previews: {
        Row: {
          fetched_at: string
          image_url: string | null
          media_type: string | null
          platform: string | null
          status: string
          title: string | null
          url: string
        }
        ComputedFields: never
        Insert: {
          fetched_at?: string
          image_url?: string | null
          media_type?: string | null
          platform?: string | null
          status?: string
          title?: string | null
          url: string
        }
        Update: {
          fetched_at?: string
          image_url?: string | null
          media_type?: string | null
          platform?: string | null
          status?: string
          title?: string | null
          url?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          allowed_company_slugs: string[] | null
          avatar_url: string | null
          created_at: string | null
          display_name: string | null
          email: string | null
          hub_company_name: string | null
          hub_user_id: string | null
          id: string
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          allowed_company_slugs?: string[] | null
          avatar_url?: string | null
          created_at?: string | null
          display_name?: string | null
          email?: string | null
          hub_company_name?: string | null
          hub_user_id?: string | null
          id?: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          allowed_company_slugs?: string[] | null
          avatar_url?: string | null
          created_at?: string | null
          display_name?: string | null
          email?: string | null
          hub_company_name?: string | null
          hub_user_id?: string | null
          id?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      rate_calls: {
        Row: {
          at: string
          key: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          key: string
        }
        Update: {
          at?: string
          key?: string
        }
        Relationships: []
      }
      recommendation_count_backfill: {
        Row: {
          new_value: number | null
          old_value: number
          outcome: string
          recorded_at: string
          report_id: string
        }
        ComputedFields: never
        Insert: {
          new_value?: number | null
          old_value: number
          outcome: string
          recorded_at?: string
          report_id: string
        }
        Update: {
          new_value?: number | null
          old_value?: number
          outcome?: string
          recorded_at?: string
          report_id?: string
        }
        Relationships: []
      }
      report_decks: {
        Row: {
          added_by: string | null
          added_by_name: string | null
          client_id: string
          competitive_report_id: string | null
          created_at: string
          file_path: string | null
          id: string
          kind: string
          link: string | null
          report_id: string | null
          source: string
          title: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          added_by_name?: string | null
          client_id: string
          competitive_report_id?: string | null
          created_at?: string
          file_path?: string | null
          id: string
          kind: string
          link?: string | null
          report_id?: string | null
          source?: string
          title: string
        }
        Update: {
          added_by?: string | null
          added_by_name?: string | null
          client_id?: string
          competitive_report_id?: string | null
          created_at?: string
          file_path?: string | null
          id?: string
          kind?: string
          link?: string | null
          report_id?: string | null
          source?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_decks_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_decks_competitive_report_id_fkey"
            columns: ["competitive_report_id"]
            isOneToOne: false
            referencedRelation: "competitive_reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_decks_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      report_engines: {
        Row: {
          client_id: string | null
          engine: string
          id: string
          kind: string
          note: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id?: string | null
          engine?: string
          id?: string
          kind: string
          note?: string | null
          updated_at?: string
        }
        Update: {
          client_id?: string | null
          engine?: string
          id?: string
          kind?: string
          note?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_engines_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      report_insights: {
        Row: {
          client_id: string
          confirmed_at: string
          created_at: string
          facts: NonNullable<Json>
          fields: NonNullable<Json>
          id: string
          input_hash: string
          input_tokens: number
          kind: string
          model: string | null
          output_tokens: number
          problems: NonNullable<Json>
          prompt_version: number
          report_id: string
          report_table: string
          source: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          confirmed_at?: string
          created_at?: string
          facts: NonNullable<Json>
          fields: NonNullable<Json>
          id?: string
          input_hash: string
          input_tokens?: number
          kind: string
          model?: string | null
          output_tokens?: number
          problems?: NonNullable<Json>
          prompt_version: number
          report_id: string
          report_table: string
          source: string
        }
        Update: {
          client_id?: string
          confirmed_at?: string
          created_at?: string
          facts?: NonNullable<Json>
          fields?: NonNullable<Json>
          id?: string
          input_hash?: string
          input_tokens?: number
          kind?: string
          model?: string | null
          output_tokens?: number
          problems?: NonNullable<Json>
          prompt_version?: number
          report_id?: string
          report_table?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_insights_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      report_pipeline_runs: {
        Row: {
          app_capable: boolean
          client_id: string
          dedupe_key: string
          finished_at: string | null
          heartbeat_at: string
          id: string
          input: NonNullable<Json>
          job_id: string | null
          kind: string
          mode: string
          outcome: string | null
          pipeline: string
          real_id: string | null
          real_ref: Json | null
          real_table: string | null
          started_at: string
          status: string
          step: string | null
          steps_done: number
        }
        ComputedFields: never
        Insert: {
          app_capable?: boolean
          client_id: string
          dedupe_key: string
          finished_at?: string | null
          heartbeat_at?: string
          id?: string
          input?: NonNullable<Json>
          job_id?: string | null
          kind: string
          mode: string
          outcome?: string | null
          pipeline: string
          real_id?: string | null
          real_ref?: Json | null
          real_table?: string | null
          started_at?: string
          status?: string
          step?: string | null
          steps_done?: number
        }
        Update: {
          app_capable?: boolean
          client_id?: string
          dedupe_key?: string
          finished_at?: string | null
          heartbeat_at?: string
          id?: string
          input?: NonNullable<Json>
          job_id?: string | null
          kind?: string
          mode?: string
          outcome?: string | null
          pipeline?: string
          real_id?: string | null
          real_ref?: Json | null
          real_table?: string | null
          started_at?: string
          status?: string
          step?: string | null
          steps_done?: number
        }
        Relationships: [
          {
            foreignKeyName: "report_pipeline_runs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      report_pipeline_steps: {
        Row: {
          attempt: number
          detail: Json | null
          finished_at: string | null
          id: number
          job_id: string | null
          outcome: string | null
          run_id: string
          started_at: string
          step: string
        }
        ComputedFields: never
        Insert: {
          attempt: number
          detail?: Json | null
          finished_at?: string | null
          id?: never
          job_id?: string | null
          outcome?: string | null
          run_id: string
          started_at?: string
          step: string
        }
        Update: {
          attempt?: number
          detail?: Json | null
          finished_at?: string | null
          id?: never
          job_id?: string | null
          outcome?: string | null
          run_id?: string
          started_at?: string
          step?: string
        }
        Relationships: [
          {
            foreignKeyName: "report_pipeline_steps_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "report_pipeline_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      report_schedules: {
        Row: {
          analysis_date_range_days: number | null
          client_id: string
          created_at: string | null
          created_by: string | null
          dispatch_claimed_at: string | null
          frequency: string
          id: string
          is_active: boolean | null
          last_result: string | null
          last_run_at: string | null
          next_run_at: string | null
          paused_by_archive: boolean
          pending_competitive_report_id: string | null
          range_mode: string
          report_kind: string
          run_day_of_month: number
          trends_date_range_days: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          analysis_date_range_days?: number | null
          client_id: string
          created_at?: string | null
          created_by?: string | null
          dispatch_claimed_at?: string | null
          frequency?: string
          id?: string
          is_active?: boolean | null
          last_result?: string | null
          last_run_at?: string | null
          next_run_at?: string | null
          paused_by_archive?: boolean
          pending_competitive_report_id?: string | null
          range_mode?: string
          report_kind?: string
          run_day_of_month?: number
          trends_date_range_days?: number | null
          updated_at?: string | null
        }
        Update: {
          analysis_date_range_days?: number | null
          client_id?: string
          created_at?: string | null
          created_by?: string | null
          dispatch_claimed_at?: string | null
          frequency?: string
          id?: string
          is_active?: boolean | null
          last_result?: string | null
          last_run_at?: string | null
          next_run_at?: string | null
          paused_by_archive?: boolean
          pending_competitive_report_id?: string | null
          range_mode?: string
          report_kind?: string
          run_day_of_month?: number
          trends_date_range_days?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "report_schedules_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_schedules_pending_competitive_report_id_fkey"
            columns: ["pending_competitive_report_id"]
            isOneToOne: false
            referencedRelation: "competitive_reports"
            referencedColumns: ["id"]
          },
        ]
      }
      report_slides: {
        Row: {
          client_id: string
          competitive_report_id: string | null
          created_at: string
          file_id: string | null
          id: string
          made_at: string | null
          report_id: string | null
          requested_by: string | null
          requester_name: string
          status: string
          updated_at: string
          url: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          competitive_report_id?: string | null
          created_at?: string
          file_id?: string | null
          id?: string
          made_at?: string | null
          report_id?: string | null
          requested_by?: string | null
          requester_name?: string
          status?: string
          updated_at?: string
          url?: string | null
        }
        Update: {
          client_id?: string
          competitive_report_id?: string | null
          created_at?: string
          file_id?: string | null
          id?: string
          made_at?: string | null
          report_id?: string | null
          requested_by?: string | null
          requester_name?: string
          status?: string
          updated_at?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "report_slides_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_slides_competitive_report_id_fkey"
            columns: ["competitive_report_id"]
            isOneToOne: false
            referencedRelation: "competitive_reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "report_slides_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
        ]
      }
      reports: {
        Row: {
          client_id: string
          correction_audit: Json | null
          created_at: string | null
          created_by: string | null
          date_range_end: string | null
          date_range_start: string | null
          demo_job_id: string | null
          duration_minutes: number | null
          gamma_url: string | null
          id: string
          report_data: NonNullable<Json>
          report_type: string | null
          status: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          correction_audit?: Json | null
          created_at?: string | null
          created_by?: string | null
          date_range_end?: string | null
          date_range_start?: string | null
          demo_job_id?: string | null
          duration_minutes?: number | null
          gamma_url?: string | null
          id?: string
          report_data?: NonNullable<Json>
          report_type?: string | null
          status?: string | null
        }
        Update: {
          client_id?: string
          correction_audit?: Json | null
          created_at?: string | null
          created_by?: string | null
          date_range_end?: string | null
          date_range_start?: string | null
          demo_job_id?: string | null
          duration_minutes?: number | null
          gamma_url?: string | null
          id?: string
          report_data?: NonNullable<Json>
          report_type?: string | null
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      rivaliq_connection_state: {
        Row: {
          blocked_until: string | null
          id: boolean
          lease_token: string | null
          lease_until: string | null
        }
        ComputedFields: never
        Insert: {
          blocked_until?: string | null
          id?: boolean
          lease_token?: string | null
          lease_until?: string | null
        }
        Update: {
          blocked_until?: string | null
          id?: boolean
          lease_token?: string | null
          lease_until?: string | null
        }
        Relationships: []
      }
      rivaliq_request_log: {
        Row: {
          id: string
          started_at: string
        }
        ComputedFields: never
        Insert: {
          id: string
          started_at?: string
        }
        Update: {
          id?: string
          started_at?: string
        }
        Relationships: []
      }
      rivaliq_setup_jobs: {
        Row: {
          client_id: string
          fingerprint: string
          landscape_id: string | null
          lease_id: string | null
          lease_until: string | null
          operation_token: string | null
          phase: string
          plan: NonNullable<Json>
          set_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          fingerprint: string
          landscape_id?: string | null
          lease_id?: string | null
          lease_until?: string | null
          operation_token?: string | null
          phase?: string
          plan: NonNullable<Json>
          set_id: string
          updated_at?: string
        }
        Update: {
          client_id?: string
          fingerprint?: string
          landscape_id?: string | null
          lease_id?: string | null
          lease_until?: string | null
          operation_token?: string | null
          phase?: string
          plan?: NonNullable<Json>
          set_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "rivaliq_setup_jobs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rivaliq_setup_jobs_set_id_fkey"
            columns: ["set_id"]
            isOneToOne: true
            referencedRelation: "competitor_sets"
            referencedColumns: ["id"]
          },
        ]
      }
      rivaliq_snapshots: {
        Row: {
          attempt_started_at: string | null
          client_id: string | null
          endpoint: string
          fetched_at: string
          id: string
          landscape_id: string
          params_hash: string | null
          payload: NonNullable<Json>
          report_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_started_at?: string | null
          client_id?: string | null
          endpoint: string
          fetched_at?: string
          id?: string
          landscape_id: string
          params_hash?: string | null
          payload: NonNullable<Json>
          report_id?: string | null
        }
        Update: {
          attempt_started_at?: string | null
          client_id?: string | null
          endpoint?: string
          fetched_at?: string
          id?: string
          landscape_id?: string
          params_hash?: string | null
          payload?: NonNullable<Json>
          report_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "rivaliq_snapshots_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rivaliq_snapshots_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "competitive_reports"
            referencedColumns: ["id"]
          },
        ]
      }
      role_previews: {
        Row: {
          client_id: string | null
          client_name: string
          ended_at: string | null
          ended_reason: string | null
          id: string
          previous_allowed_company_slugs: string[] | null
          previous_client_ids: string[]
          previous_hub_company_name: string | null
          previous_role: Database["public"]["Enums"]["app_role"]
          started_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          client_id?: string | null
          client_name: string
          ended_at?: string | null
          ended_reason?: string | null
          id?: string
          previous_allowed_company_slugs?: string[] | null
          previous_client_ids?: string[]
          previous_hub_company_name?: string | null
          previous_role: Database["public"]["Enums"]["app_role"]
          started_at?: string
          user_id: string
        }
        Update: {
          client_id?: string | null
          client_name?: string
          ended_at?: string | null
          ended_reason?: string | null
          id?: string
          previous_allowed_company_slugs?: string[] | null
          previous_client_ids?: string[]
          previous_hub_company_name?: string | null
          previous_role?: Database["public"]["Enums"]["app_role"]
          started_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_previews_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      satellite_post_results: {
        Row: {
          client_id: string
          error: string | null
          post_id: string
          post_url: string | null
          posted_at: string | null
          reported_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          error?: string | null
          post_id: string
          post_url?: string | null
          posted_at?: string | null
          reported_at?: string
          status: string
        }
        Update: {
          client_id?: string
          error?: string | null
          post_id?: string
          post_url?: string | null
          posted_at?: string | null
          reported_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "satellite_post_results_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "satellite_post_results_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: true
            referencedRelation: "calendar_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      satellite_post_reviews: {
        Row: {
          client_id: string
          copy_at: string
          copy_hash: string | null
          decided_at: string
          decision: string
          iteration_id: string | null
          note: string | null
          post_id: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          copy_at: string
          copy_hash?: string | null
          decided_at?: string
          decision: string
          iteration_id?: string | null
          note?: string | null
          post_id: string
        }
        Update: {
          client_id?: string
          copy_at?: string
          copy_hash?: string | null
          decided_at?: string
          decision?: string
          iteration_id?: string | null
          note?: string | null
          post_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "satellite_post_reviews_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "satellite_post_reviews_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: true
            referencedRelation: "calendar_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      satellite_sites: {
        Row: {
          callback_key_hash: string | null
          callback_url: string | null
          client_id: string
          domain: string
          linked_at: string
          linked_by: string
          paused: boolean
          platforms: string[]
          posts_per_week: number
          review_required: boolean
          setup_at: string | null
          setup_error: string | null
          setup_status: string
          site_id: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          callback_key_hash?: string | null
          callback_url?: string | null
          client_id: string
          domain: string
          linked_at?: string
          linked_by: string
          paused?: boolean
          platforms?: string[]
          posts_per_week?: number
          review_required?: boolean
          setup_at?: string | null
          setup_error?: string | null
          setup_status?: string
          site_id: number
          updated_at?: string
        }
        Update: {
          callback_key_hash?: string | null
          callback_url?: string | null
          client_id?: string
          domain?: string
          linked_at?: string
          linked_by?: string
          paused?: boolean
          platforms?: string[]
          posts_per_week?: number
          review_required?: boolean
          setup_at?: string | null
          setup_error?: string | null
          setup_status?: string
          site_id?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "satellite_sites_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduled_jobs: {
        Row: {
          attempts: number
          available_at: string
          client_id: string | null
          created_at: string
          dedupe_key: string
          finished_at: string | null
          id: string
          kind: string
          lease_until: string | null
          max_attempts: number
          occurrence: string | null
          payload: Json | null
          phase: string | null
          priority: number
          reason: string | null
          report_id: string | null
          result: Json | null
          schedule_id: string | null
          stagger_seconds: number
          started_at: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          available_at?: string
          client_id?: string | null
          created_at?: string
          dedupe_key: string
          finished_at?: string | null
          id?: string
          kind: string
          lease_until?: string | null
          max_attempts?: number
          occurrence?: string | null
          payload?: Json | null
          phase?: string | null
          priority?: number
          reason?: string | null
          report_id?: string | null
          result?: Json | null
          schedule_id?: string | null
          stagger_seconds?: number
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          available_at?: string
          client_id?: string | null
          created_at?: string
          dedupe_key?: string
          finished_at?: string | null
          id?: string
          kind?: string
          lease_until?: string | null
          max_attempts?: number
          occurrence?: string | null
          payload?: Json | null
          phase?: string | null
          priority?: number
          reason?: string | null
          report_id?: string | null
          result?: Json | null
          schedule_id?: string | null
          stagger_seconds?: number
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "scheduled_jobs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduled_jobs_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "report_schedules"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduled_posts: {
        Row: {
          calendar_post_key: string | null
          client_id: string | null
          created_at: string | null
          created_by: string | null
          document_title: string | null
          failure_reason: string | null
          id: string
          media_url: string | null
          platform: string | null
          post_content: string | null
          profile_id: string | null
          published_at: string | null
          published_post: string | null
          report_id: string | null
          scheduled_time: string | null
          sprout_post_id: string | null
          status: string | null
          supersedes: string | null
        }
        ComputedFields: never
        Insert: {
          calendar_post_key?: string | null
          client_id?: string | null
          created_at?: string | null
          created_by?: string | null
          document_title?: string | null
          failure_reason?: string | null
          id?: string
          media_url?: string | null
          platform?: string | null
          post_content?: string | null
          profile_id?: string | null
          published_at?: string | null
          published_post?: string | null
          report_id?: string | null
          scheduled_time?: string | null
          sprout_post_id?: string | null
          status?: string | null
          supersedes?: string | null
        }
        Update: {
          calendar_post_key?: string | null
          client_id?: string | null
          created_at?: string | null
          created_by?: string | null
          document_title?: string | null
          failure_reason?: string | null
          id?: string
          media_url?: string | null
          platform?: string | null
          post_content?: string | null
          profile_id?: string | null
          published_at?: string | null
          published_post?: string | null
          report_id?: string | null
          scheduled_time?: string | null
          sprout_post_id?: string | null
          status?: string | null
          supersedes?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "scheduled_posts_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduled_posts_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "sprout_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduled_posts_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scheduled_posts_supersedes_fkey"
            columns: ["supersedes"]
            isOneToOne: false
            referencedRelation: "scheduled_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      shadow_competitive_reports: {
        Row: {
          client_id: string
          created_at: string
          date_range_end: string | null
          date_range_start: string | null
          real_report_id: string | null
          report_data: NonNullable<Json>
          run_id: string
          set_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          date_range_end?: string | null
          date_range_start?: string | null
          real_report_id?: string | null
          report_data?: NonNullable<Json>
          run_id: string
          set_id?: string | null
          updated_at?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          date_range_end?: string | null
          date_range_start?: string | null
          real_report_id?: string | null
          report_data?: NonNullable<Json>
          run_id?: string
          set_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shadow_competitive_reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shadow_competitive_reports_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: true
            referencedRelation: "report_pipeline_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      shadow_linkedin_sources: {
        Row: {
          client_id: string
          created_at: string
          period_end: string | null
          period_start: string | null
          real_ref: Json | null
          result: NonNullable<Json>
          run_id: string
          sources: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          period_end?: string | null
          period_start?: string | null
          real_ref?: Json | null
          result?: NonNullable<Json>
          run_id: string
          sources?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          period_end?: string | null
          period_start?: string | null
          real_ref?: Json | null
          result?: NonNullable<Json>
          run_id?: string
          sources?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shadow_linkedin_sources_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shadow_linkedin_sources_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: true
            referencedRelation: "report_pipeline_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      shadow_social_reports: {
        Row: {
          client_id: string
          created_at: string
          date_range_end: string | null
          date_range_start: string | null
          real_report_id: string | null
          report_data: NonNullable<Json>
          run_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          date_range_end?: string | null
          date_range_start?: string | null
          real_report_id?: string | null
          report_data?: NonNullable<Json>
          run_id: string
          updated_at?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          date_range_end?: string | null
          date_range_start?: string | null
          real_report_id?: string | null
          report_data?: NonNullable<Json>
          run_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shadow_social_reports_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shadow_social_reports_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: true
            referencedRelation: "report_pipeline_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      social_post_metrics: {
        Row: {
          comments: number | null
          engagement: number | null
          likes: number | null
          post_id: string
          read_at: string
          read_id: string
          shares: number | null
          views: number | null
        }
        ComputedFields: never
        Insert: {
          comments?: number | null
          engagement?: number | null
          likes?: number | null
          post_id: string
          read_at: string
          read_id: string
          shares?: number | null
          views?: number | null
        }
        Update: {
          comments?: number | null
          engagement?: number | null
          likes?: number | null
          post_id?: string
          read_at?: string
          read_id?: string
          shares?: number | null
          views?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "social_post_metrics_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "social_posts"
            referencedColumns: ["id"]
          },
        ]
      }
      social_posts: {
        Row: {
          first_read_at: string
          format: string
          hashtags: string[]
          id: string
          last_read_at: string
          media_url: string | null
          paid: boolean | null
          platform: string
          post_key: string
          profile_id: string
          published_at: string
          text: string
          url: string | null
        }
        ComputedFields: never
        Insert: {
          first_read_at?: string
          format: string
          hashtags?: string[]
          id?: string
          last_read_at?: string
          media_url?: string | null
          paid?: boolean | null
          platform: string
          post_key: string
          profile_id: string
          published_at: string
          text?: string
          url?: string | null
        }
        Update: {
          first_read_at?: string
          format?: string
          hashtags?: string[]
          id?: string
          last_read_at?: string
          media_url?: string | null
          paid?: boolean | null
          platform?: string
          post_key?: string
          profile_id?: string
          published_at?: string
          text?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_posts_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "social_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      social_profile_snapshots: {
        Row: {
          created_at: string
          day: string
          followers: number
          profile_id: string
          read_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          day: string
          followers: number
          profile_id: string
          read_id?: string | null
        }
        Update: {
          created_at?: string
          day?: string
          followers?: number
          profile_id?: string
          read_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_profile_snapshots_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "social_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      social_profiles: {
        Row: {
          active: boolean
          checked_at: string | null
          client_id: string
          competitor_id: string | null
          confirmed: boolean | null
          confirmed_at: string | null
          confirmed_reason: string | null
          created_at: string
          display_name: string | null
          followers: number | null
          handle: string
          handle_source: string
          id: string
          last_read_at: string | null
          last_read_status: string | null
          platform: string
          searched_at: string | null
          updated_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          checked_at?: string | null
          client_id: string
          competitor_id?: string | null
          confirmed?: boolean | null
          confirmed_at?: string | null
          confirmed_reason?: string | null
          created_at?: string
          display_name?: string | null
          followers?: number | null
          handle: string
          handle_source: string
          id?: string
          last_read_at?: string | null
          last_read_status?: string | null
          platform: string
          searched_at?: string | null
          updated_at?: string
          url: string
        }
        Update: {
          active?: boolean
          checked_at?: string | null
          client_id?: string
          competitor_id?: string | null
          confirmed?: boolean | null
          confirmed_at?: string | null
          confirmed_reason?: string | null
          created_at?: string
          display_name?: string | null
          followers?: number | null
          handle?: string
          handle_source?: string
          id?: string
          last_read_at?: string | null
          last_read_status?: string | null
          platform?: string
          searched_at?: string | null
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "social_profiles_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_profiles_competitor_id_fkey"
            columns: ["competitor_id"]
            isOneToOne: false
            referencedRelation: "competitors"
            referencedColumns: ["id"]
          },
        ]
      }
      social_reads: {
        Row: {
          client_id: string
          finished_at: string | null
          followers: number | null
          id: string
          job_id: string | null
          posts: number | null
          profile_id: string
          reason: string | null
          runs: NonNullable<Json>
          started_at: string
          status: string
          usd: number | null
          window_end: string | null
          window_start: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          finished_at?: string | null
          followers?: number | null
          id?: string
          job_id?: string | null
          posts?: number | null
          profile_id: string
          reason?: string | null
          runs?: NonNullable<Json>
          started_at?: string
          status?: string
          usd?: number | null
          window_end?: string | null
          window_start?: string | null
        }
        Update: {
          client_id?: string
          finished_at?: string | null
          followers?: number | null
          id?: string
          job_id?: string | null
          posts?: number | null
          profile_id?: string
          reason?: string | null
          runs?: NonNullable<Json>
          started_at?: string
          status?: string
          usd?: number | null
          window_end?: string | null
          window_start?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_reads_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "social_reads_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: false
            referencedRelation: "social_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sprout_brand_declines: {
        Row: {
          brand: string
          declined_at: string
          declined_by: string | null
          id: string
          note: string | null
          profile_ids: number[]
          sprout_group_id: string | null
        }
        ComputedFields: never
        Insert: {
          brand: string
          declined_at?: string
          declined_by?: string | null
          id?: string
          note?: string | null
          profile_ids?: number[]
          sprout_group_id?: string | null
        }
        Update: {
          brand?: string
          declined_at?: string
          declined_by?: string | null
          id?: string
          note?: string | null
          profile_ids?: number[]
          sprout_group_id?: string | null
        }
        Relationships: []
      }
      sprout_large_files: {
        Row: {
          created_at: string
          customer_id: string
          media_url: string
          submission_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          customer_id: string
          media_url: string
          submission_id: string
        }
        Update: {
          created_at?: string
          customer_id?: string
          media_url?: string
          submission_id?: string
        }
        Relationships: []
      }
      sprout_profile_removals: {
        Row: {
          client_id: string
          removed_at: string
          removed_by: string | null
          sprout_profile_id: number
        }
        ComputedFields: never
        Insert: {
          client_id: string
          removed_at?: string
          removed_by?: string | null
          sprout_profile_id: number
        }
        Update: {
          client_id?: string
          removed_at?: string
          removed_by?: string | null
          sprout_profile_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "sprout_profile_removals_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      sprout_profiles: {
        Row: {
          assigned_at: string | null
          client_id: string
          client_live: boolean
          id: string
          is_active: boolean | null
          left_sprout_at: string | null
          native_link: string | null
          native_name: string | null
          network_type: string
          parked_at: string | null
          parked_reason: string | null
          profile_name: string | null
          sprout_profile_id: number
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string | null
          client_id: string
          client_live?: boolean
          id?: string
          is_active?: boolean | null
          left_sprout_at?: string | null
          native_link?: string | null
          native_name?: string | null
          network_type: string
          parked_at?: string | null
          parked_reason?: string | null
          profile_name?: string | null
          sprout_profile_id: number
        }
        Update: {
          assigned_at?: string | null
          client_id?: string
          client_live?: boolean
          id?: string
          is_active?: boolean | null
          left_sprout_at?: string | null
          native_link?: string | null
          native_name?: string | null
          network_type?: string
          parked_at?: string | null
          parked_reason?: string | null
          profile_name?: string | null
          sprout_profile_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "sprout_profiles_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      tl_linkedin_connections: {
        Row: {
          client_id: string
          connected_at: string | null
          connected_by: string | null
          expires_at: string | null
          member_id: string | null
          member_name: string | null
          member_urn: string | null
          person_id: string
          refused_at: string | null
          refused_reason: string | null
          scope: string | null
          token_sealed: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          connected_at?: string | null
          connected_by?: string | null
          expires_at?: string | null
          member_id?: string | null
          member_name?: string | null
          member_urn?: string | null
          person_id: string
          refused_at?: string | null
          refused_reason?: string | null
          scope?: string | null
          token_sealed?: string | null
          updated_at?: string
        }
        Update: {
          client_id?: string
          connected_at?: string | null
          connected_by?: string | null
          expires_at?: string | null
          member_id?: string | null
          member_name?: string | null
          member_urn?: string | null
          person_id?: string
          refused_at?: string | null
          refused_reason?: string | null
          scope?: string | null
          token_sealed?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tl_linkedin_connections_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_linkedin_connections_person_id_client_id_fkey"
            columns: ["person_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_people"
            referencedColumns: ["id", "client_id"]
          },
        ]
      }
      tl_linkedin_pending: {
        Row: {
          client_id: string
          person_id: string
          return_origin: string | null
          started_at: string
          state: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          person_id: string
          return_origin?: string | null
          started_at?: string
          state: string
          user_id?: string | null
        }
        Update: {
          client_id?: string
          person_id?: string
          return_origin?: string | null
          started_at?: string
          state?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tl_linkedin_pending_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_linkedin_pending_person_id_client_id_fkey"
            columns: ["person_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_people"
            referencedColumns: ["id", "client_id"]
          },
        ]
      }
      tl_linkedin_posts: {
        Row: {
          client_id: string
          finished_at: string | null
          image_urn: string | null
          member_urn: string | null
          person_id: string
          piece_id: string
          post_url: string | null
          post_urn: string | null
          reason: string | null
          started_at: string
          started_by: string | null
          status: string
          version_id: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          finished_at?: string | null
          image_urn?: string | null
          member_urn?: string | null
          person_id: string
          piece_id: string
          post_url?: string | null
          post_urn?: string | null
          reason?: string | null
          started_at?: string
          started_by?: string | null
          status: string
          version_id?: string | null
        }
        Update: {
          client_id?: string
          finished_at?: string | null
          image_urn?: string | null
          member_urn?: string | null
          person_id?: string
          piece_id?: string
          post_url?: string | null
          post_urn?: string | null
          reason?: string | null
          started_at?: string
          started_by?: string | null
          status?: string
          version_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tl_linkedin_posts_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_linkedin_posts_piece_id_client_id_fkey"
            columns: ["piece_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_pieces"
            referencedColumns: ["id", "client_id"]
          },
        ]
      }
      tl_people: {
        Row: {
          about: string | null
          angles_built_at: string | null
          archived_at: string | null
          auto_draft: boolean
          cadence: Json | null
          client_id: string
          created_at: string
          created_by: string | null
          expertise: string | null
          full_name: string | null
          headline: string | null
          id: string
          kind: string
          last_good_read_at: string | null
          last_read_at: string | null
          linkedin_slug: string
          linkedin_url: string
          look: Json | null
          performance: Json | null
          photo_path: string | null
          preferences: NonNullable<Json>
          role: string | null
          status: string
          topics: NonNullable<Json>
          user_id: string | null
          voice: Json | null
        }
        ComputedFields: never
        Insert: {
          about?: string | null
          angles_built_at?: string | null
          archived_at?: string | null
          auto_draft?: boolean
          cadence?: Json | null
          client_id: string
          created_at?: string
          created_by?: string | null
          expertise?: string | null
          full_name?: string | null
          headline?: string | null
          id?: string
          kind?: string
          last_good_read_at?: string | null
          last_read_at?: string | null
          linkedin_slug: string
          linkedin_url: string
          look?: Json | null
          performance?: Json | null
          photo_path?: string | null
          preferences?: NonNullable<Json>
          role?: string | null
          status?: string
          topics?: NonNullable<Json>
          user_id?: string | null
          voice?: Json | null
        }
        Update: {
          about?: string | null
          angles_built_at?: string | null
          archived_at?: string | null
          auto_draft?: boolean
          cadence?: Json | null
          client_id?: string
          created_at?: string
          created_by?: string | null
          expertise?: string | null
          full_name?: string | null
          headline?: string | null
          id?: string
          kind?: string
          last_good_read_at?: string | null
          last_read_at?: string | null
          linkedin_slug?: string
          linkedin_url?: string
          look?: Json | null
          performance?: Json | null
          photo_path?: string | null
          preferences?: NonNullable<Json>
          role?: string | null
          status?: string
          topics?: NonNullable<Json>
          user_id?: string | null
          voice?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "tl_people_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      tl_person_links: {
        Row: {
          cleared_at: string | null
          client_id: string
          id: string
          person_id: string
          set_at: string
          set_by: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          cleared_at?: string | null
          client_id: string
          id?: string
          person_id: string
          set_at?: string
          set_by?: string | null
          user_id?: string | null
        }
        Update: {
          cleared_at?: string | null
          client_id?: string
          id?: string
          person_id?: string
          set_at?: string
          set_by?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tl_person_links_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_person_links_person_id_client_id_fkey"
            columns: ["person_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_people"
            referencedColumns: ["id", "client_id"]
          },
        ]
      }
      tl_person_posts: {
        Row: {
          angle: string | null
          client_id: string
          comments: number | null
          first_read_at: string
          format: string | null
          id: string
          key: string
          person_id: string
          piece_id: string | null
          published_at: string | null
          reactions: number | null
          read_at: string
          reposts: number | null
          text: string
          topic: string | null
          url: string | null
        }
        ComputedFields: never
        Insert: {
          angle?: string | null
          client_id: string
          comments?: number | null
          first_read_at?: string
          format?: string | null
          id?: string
          key: string
          person_id: string
          piece_id?: string | null
          published_at?: string | null
          reactions?: number | null
          read_at?: string
          reposts?: number | null
          text?: string
          topic?: string | null
          url?: string | null
        }
        Update: {
          angle?: string | null
          client_id?: string
          comments?: number | null
          first_read_at?: string
          format?: string | null
          id?: string
          key?: string
          person_id?: string
          piece_id?: string | null
          published_at?: string | null
          reactions?: number | null
          read_at?: string
          reposts?: number | null
          text?: string
          topic?: string | null
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tl_person_posts_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_person_posts_person_id_client_id_fkey"
            columns: ["person_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_people"
            referencedColumns: ["id", "client_id"]
          },
          {
            foreignKeyName: "tl_person_posts_piece_fk"
            columns: ["piece_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_pieces"
            referencedColumns: ["id", "client_id"]
          },
        ]
      }
      tl_piece_versions: {
        Row: {
          at: string
          body: string | null
          by: string | null
          client_id: string
          hashtags: string[]
          hook: string | null
          id: string
          image_path: string | null
          piece_id: string
          reason: string | null
          sections: Json | null
          title: string | null
        }
        ComputedFields: never
        Insert: {
          at?: string
          body?: string | null
          by?: string | null
          client_id: string
          hashtags?: string[]
          hook?: string | null
          id?: string
          image_path?: string | null
          piece_id: string
          reason?: string | null
          sections?: Json | null
          title?: string | null
        }
        Update: {
          at?: string
          body?: string | null
          by?: string | null
          client_id?: string
          hashtags?: string[]
          hook?: string | null
          id?: string
          image_path?: string | null
          piece_id?: string
          reason?: string | null
          sections?: Json | null
          title?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tl_piece_versions_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_piece_versions_piece_id_client_id_fkey"
            columns: ["piece_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_pieces"
            referencedColumns: ["id", "client_id"]
          },
        ]
      }
      tl_pieces: {
        Row: {
          angle: string | null
          approved_at: string | null
          approved_by: string | null
          approved_version_id: string | null
          body: string | null
          check: Json | null
          claim_job_id: string | null
          claimed_at: string | null
          client_id: string
          created_at: string
          current_version_id: string | null
          date_passed: boolean
          drafted_by: string | null
          edited_by: string | null
          hashtags: string[]
          hook: string | null
          id: string
          image_path: string | null
          image_source: string | null
          kind: string
          own_post_id: string | null
          person_id: string
          planned_for: string | null
          posted_without_approval: boolean
          proof_id: string | null
          proof_kind: string | null
          proof_snapshot: Json | null
          published_at: string | null
          published_url: string | null
          sections: Json | null
          seo_description: string | null
          seo_title: string | null
          status: string
          status_before_claim: string | null
          title: string | null
          topic: string | null
          updated_at: string
          why_now: string | null
        }
        ComputedFields: never
        Insert: {
          angle?: string | null
          approved_at?: string | null
          approved_by?: string | null
          approved_version_id?: string | null
          body?: string | null
          check?: Json | null
          claim_job_id?: string | null
          claimed_at?: string | null
          client_id: string
          created_at?: string
          current_version_id?: string | null
          date_passed?: boolean
          drafted_by?: string | null
          edited_by?: string | null
          hashtags?: string[]
          hook?: string | null
          id?: string
          image_path?: string | null
          image_source?: string | null
          kind: string
          own_post_id?: string | null
          person_id: string
          planned_for?: string | null
          posted_without_approval?: boolean
          proof_id?: string | null
          proof_kind?: string | null
          proof_snapshot?: Json | null
          published_at?: string | null
          published_url?: string | null
          sections?: Json | null
          seo_description?: string | null
          seo_title?: string | null
          status?: string
          status_before_claim?: string | null
          title?: string | null
          topic?: string | null
          updated_at?: string
          why_now?: string | null
        }
        Update: {
          angle?: string | null
          approved_at?: string | null
          approved_by?: string | null
          approved_version_id?: string | null
          body?: string | null
          check?: Json | null
          claim_job_id?: string | null
          claimed_at?: string | null
          client_id?: string
          created_at?: string
          current_version_id?: string | null
          date_passed?: boolean
          drafted_by?: string | null
          edited_by?: string | null
          hashtags?: string[]
          hook?: string | null
          id?: string
          image_path?: string | null
          image_source?: string | null
          kind?: string
          own_post_id?: string | null
          person_id?: string
          planned_for?: string | null
          posted_without_approval?: boolean
          proof_id?: string | null
          proof_kind?: string | null
          proof_snapshot?: Json | null
          published_at?: string | null
          published_url?: string | null
          sections?: Json | null
          seo_description?: string | null
          seo_title?: string | null
          status?: string
          status_before_claim?: string | null
          title?: string | null
          topic?: string | null
          updated_at?: string
          why_now?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tl_pieces_approved_version_fk"
            columns: ["approved_version_id"]
            isOneToOne: false
            referencedRelation: "tl_piece_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_pieces_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_pieces_current_version_fk"
            columns: ["current_version_id"]
            isOneToOne: false
            referencedRelation: "tl_piece_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_pieces_own_post_id_client_id_fkey"
            columns: ["own_post_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_person_posts"
            referencedColumns: ["id", "client_id"]
          },
          {
            foreignKeyName: "tl_pieces_person_id_client_id_fkey"
            columns: ["person_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_people"
            referencedColumns: ["id", "client_id"]
          },
          {
            foreignKeyName: "tl_pieces_proof_id_client_id_fkey"
            columns: ["proof_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_proof"
            referencedColumns: ["id", "client_id"]
          },
        ]
      }
      tl_proof: {
        Row: {
          client_id: string
          created_at: string
          facts: NonNullable<Json>
          id: string
          kind: string
          outside_domain: boolean
          page_text: string | null
          person_id: string | null
          published_on: string | null
          read_at: string | null
          removed_at: string | null
          status: string
          title: string | null
          url: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          facts?: NonNullable<Json>
          id?: string
          kind: string
          outside_domain?: boolean
          page_text?: string | null
          person_id?: string | null
          published_on?: string | null
          read_at?: string | null
          removed_at?: string | null
          status?: string
          title?: string | null
          url: string
        }
        Update: {
          client_id?: string
          created_at?: string
          facts?: NonNullable<Json>
          id?: string
          kind?: string
          outside_domain?: boolean
          page_text?: string | null
          person_id?: string | null
          published_on?: string | null
          read_at?: string | null
          removed_at?: string | null
          status?: string
          title?: string | null
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "tl_proof_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_proof_person_id_client_id_fkey"
            columns: ["person_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_people"
            referencedColumns: ["id", "client_id"]
          },
        ]
      }
      tl_reads: {
        Row: {
          client_id: string
          finished_at: string | null
          id: string
          job_id: string | null
          person_id: string
          reason: string | null
          runs: NonNullable<Json>
          started_at: string
          status: string
          usd: number | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          finished_at?: string | null
          id?: string
          job_id?: string | null
          person_id: string
          reason?: string | null
          runs?: NonNullable<Json>
          started_at?: string
          status?: string
          usd?: number | null
        }
        Update: {
          client_id?: string
          finished_at?: string | null
          id?: string
          job_id?: string | null
          person_id?: string
          reason?: string | null
          runs?: NonNullable<Json>
          started_at?: string
          status?: string
          usd?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "tl_reads_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_reads_person_id_client_id_fkey"
            columns: ["person_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_people"
            referencedColumns: ["id", "client_id"]
          },
        ]
      }
      tl_signals: {
        Row: {
          at: string
          client_id: string
          id: string
          kind: string
          merged_at: string | null
          payload: NonNullable<Json>
          person_id: string
        }
        ComputedFields: never
        Insert: {
          at?: string
          client_id: string
          id?: string
          kind: string
          merged_at?: string | null
          payload?: NonNullable<Json>
          person_id: string
        }
        Update: {
          at?: string
          client_id?: string
          id?: string
          kind?: string
          merged_at?: string | null
          payload?: NonNullable<Json>
          person_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tl_signals_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tl_signals_person_id_client_id_fkey"
            columns: ["person_id", "client_id"]
            isOneToOne: false
            referencedRelation: "tl_people"
            referencedColumns: ["id", "client_id"]
          },
        ]
      }
      trend_posts: {
        Row: {
          author: string
          client_id: string
          comments: number
          created_at: string
          drop_reason: string | null
          engagement: number
          fit: number | null
          format: string | null
          id: string
          kept: boolean
          lesson: string | null
          likes: number
          platform: string
          posted_at: string | null
          saves: number
          search: string
          shares: number
          text: string
          tripwire: boolean
          url: string
          views: number
          week_id: string
          why: string | null
        }
        ComputedFields: never
        Insert: {
          author?: string
          client_id: string
          comments?: number
          created_at?: string
          drop_reason?: string | null
          engagement?: number
          fit?: number | null
          format?: string | null
          id?: string
          kept?: boolean
          lesson?: string | null
          likes?: number
          platform: string
          posted_at?: string | null
          saves?: number
          search?: string
          shares?: number
          text?: string
          tripwire?: boolean
          url: string
          views?: number
          week_id: string
          why?: string | null
        }
        Update: {
          author?: string
          client_id?: string
          comments?: number
          created_at?: string
          drop_reason?: string | null
          engagement?: number
          fit?: number | null
          format?: string | null
          id?: string
          kept?: boolean
          lesson?: string | null
          likes?: number
          platform?: string
          posted_at?: string | null
          saves?: number
          search?: string
          shares?: number
          text?: string
          tripwire?: boolean
          url?: string
          views?: number
          week_id?: string
          why?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trend_posts_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trend_posts_week_id_fkey"
            columns: ["week_id"]
            isOneToOne: false
            referencedRelation: "trend_weeks"
            referencedColumns: ["id"]
          },
        ]
      }
      trend_profiles: {
        Row: {
          audience: string
          client_id: string
          fit_rubric: string
          hashtags_at: string | null
          inputs_key: string
          platforms: NonNullable<Json>
          search_overrides: NonNullable<Json>
          written_at: string
        }
        ComputedFields: never
        Insert: {
          audience: string
          client_id: string
          fit_rubric: string
          hashtags_at?: string | null
          inputs_key: string
          platforms?: NonNullable<Json>
          search_overrides?: NonNullable<Json>
          written_at?: string
        }
        Update: {
          audience?: string
          client_id?: string
          fit_rubric?: string
          hashtags_at?: string | null
          inputs_key?: string
          platforms?: NonNullable<Json>
          search_overrides?: NonNullable<Json>
          written_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "trend_profiles_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      trend_terms: {
        Row: {
          client_id: string
          created_at: string
          id: string
          kind: string
          platform: string | null
          reason: string
          removed_at: string | null
          removed_by: string | null
          source: string
          term: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          id?: string
          kind: string
          platform?: string | null
          reason?: string
          removed_at?: string | null
          removed_by?: string | null
          source: string
          term: string
        }
        Update: {
          client_id?: string
          created_at?: string
          id?: string
          kind?: string
          platform?: string | null
          reason?: string
          removed_at?: string | null
          removed_by?: string | null
          source?: string
          term?: string
        }
        Relationships: [
          {
            foreignKeyName: "trend_terms_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      trend_themes: {
        Row: {
          angle: string
          client_id: string
          created_at: string
          dismissed_at: string | null
          dismissed_by: string | null
          happening: string
          id: string
          platforms: string[]
          position: number
          post_ids: string[]
          title: string
          week_id: string
          why_it_matters: string
        }
        ComputedFields: never
        Insert: {
          angle?: string
          client_id: string
          created_at?: string
          dismissed_at?: string | null
          dismissed_by?: string | null
          happening?: string
          id?: string
          platforms?: string[]
          position?: number
          post_ids?: string[]
          title: string
          week_id: string
          why_it_matters?: string
        }
        Update: {
          angle?: string
          client_id?: string
          created_at?: string
          dismissed_at?: string | null
          dismissed_by?: string | null
          happening?: string
          id?: string
          platforms?: string[]
          position?: number
          post_ids?: string[]
          title?: string
          week_id?: string
          why_it_matters?: string
        }
        Relationships: [
          {
            foreignKeyName: "trend_themes_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trend_themes_week_id_fkey"
            columns: ["week_id"]
            isOneToOne: false
            referencedRelation: "trend_weeks"
            referencedColumns: ["id"]
          },
        ]
      }
      trend_weeks: {
        Row: {
          client_id: string
          cost: NonNullable<Json>
          created_at: string
          filter_status: string | null
          finished_at: string | null
          id: string
          platforms: NonNullable<Json>
          status: string
          week_start: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          cost?: NonNullable<Json>
          created_at?: string
          filter_status?: string | null
          finished_at?: string | null
          id?: string
          platforms?: NonNullable<Json>
          status?: string
          week_start: string
        }
        Update: {
          client_id?: string
          cost?: NonNullable<Json>
          created_at?: string
          filter_status?: string | null
          finished_at?: string | null
          id?: string
          platforms?: NonNullable<Json>
          status?: string
          week_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "trend_weeks_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      worker_leases: {
        Row: {
          holder: string | null
          lease_until: string | null
          name: string
        }
        ComputedFields: never
        Insert: {
          holder?: string | null
          lease_until?: string | null
          name: string
        }
        Update: {
          holder?: string | null
          lease_until?: string | null
          name?: string
        }
        Relationships: []
      }
    }
    Views: {
      cost_ledger: {
        Row: {
          actor_kind: string | null
          api_key_id: string | null
          bucket: string | null
          bucket_hint: string | null
          client_id: string | null
          client_name: string | null
          company_slug: string | null
          cost_source: string | null
          cost_usd: number | null
          duration_ms: number | null
          env: string | null
          execution_id: string | null
          feature: string | null
          id: string | null
          idempotency_key: string | null
          occurred_at: string | null
          price_ref: string | null
          provider: string | null
          provider_ref: string | null
          quantities: Json | null
          recorded_at: string | null
          resource: string | null
          tool: string | null
          unattributed: boolean | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      cost_reconciliation_latest: {
        Row: {
          checked_at: string | null
          day: string | null
          note: string | null
          ours_usd: number | null
          provider: string | null
          status: string | null
          theirs_usd: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      gos_events: {
        Row: {
          company_slug: string | null
          duration_ms: number | null
          event: string | null
          execution_id: string | null
          occurred_at: string | null
          ok: boolean | null
          props: Json | null
          tool: string | null
          user_email: string | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      user_activity: {
        Row: {
          action: string | null
          at: string | null
          client_id: string | null
          outcome: string | null
          seconds: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      user_analytics: {
        Row: {
          abandoned: number | null
          actions_total: number | null
          active_days: number | null
          clients_created: number | null
          clients_touched: number | null
          company: string | null
          email: string | null
          failures: number | null
          first_action_at: string | null
          last_action_at: string | null
          last_sign_in_at: string | null
          name: string | null
          posts_approved: number | null
          posts_created: number | null
          posts_iterated: number | null
          provisioned_at: string | null
          reports_ok: number | null
          role: string | null
          state: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      api_action_claim: {
        Args: {
          p_action: string
          p_client: string
          p_hash: string
          p_key: string
          p_owner: string
        }
        Returns: {
          claimed: boolean
          request_hash: string
          response: Json
          response_status: number
          status: string
        }[]
      }
      api_key_touch: {
        Args: { p_key_hash: string }
        Returns: {
          client_ids: string[]
          company_slugs: string[]
          expires_at: string
          id: string
          key_prefix: string
          minute_count: number
          name: string
          rate_limit_per_minute: number
          revoked_at: string
          scopes: string[]
        }[]
      }
      api_purge_audit: { Args: { p_days?: number }; Returns: number }
      attribution_health: {
        Args: Record<PropertyKey, never>
        Returns: {
          check_name: string
          detail: string
          failing: number
        }[]
      }
      calendar_delete_post: { Args: { p_post: string }; Returns: undefined }
      calendar_move_post: {
        Args: { p_date: string; p_post: string }
        Returns: undefined
      }
      calendar_post_share: {
        Args: { p_on: boolean; p_post: string }
        Returns: string
      }
      calendar_post_worked: {
        Args: {
          p_client: string
          p_copy: string
          p_key: string
          p_platform: string
          p_touched: string
        }
        Returns: boolean
      }
      calendar_request_revision: {
        Args: {
          p_note: string
          p_plan: string
          p_scope?: string
          p_user?: string
        }
        Returns: {
          canceled_at: string | null
          canceled_by: string | null
          claimed_at: string | null
          client_id: string
          created_at: string
          error: string | null
          evidence: Json | null
          id: string
          input_tokens: number | null
          model: string | null
          moments: Json | null
          output_tokens: number | null
          pending_revision: Json | null
          ready_at: string | null
          requested_by: string | null
          revisions: NonNullable<Json>
          rhythm: Json | null
          status: string
          trigger: string
          updated_at: string
          week_start: string
        }
        SetofOptions: {
          from: "*"
          to: "calendar_plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      calendar_request_week: {
        Args: {
          p_client: string
          p_trigger: string
          p_user?: string
          p_week: string
        }
        Returns: {
          canceled_at: string | null
          canceled_by: string | null
          claimed_at: string | null
          client_id: string
          created_at: string
          error: string | null
          evidence: Json | null
          id: string
          input_tokens: number | null
          model: string | null
          moments: Json | null
          output_tokens: number | null
          pending_revision: Json | null
          ready_at: string | null
          requested_by: string | null
          revisions: NonNullable<Json>
          rhythm: Json | null
          status: string
          trigger: string
          updated_at: string
          week_start: string
        }
        SetofOptions: {
          from: "*"
          to: "calendar_plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      calendar_stop_plan: {
        Args: { p_intent?: string; p_plan: string; p_user?: string }
        Returns: {
          canceled_at: string | null
          canceled_by: string | null
          claimed_at: string | null
          client_id: string
          created_at: string
          error: string | null
          evidence: Json | null
          id: string
          input_tokens: number | null
          model: string | null
          moments: Json | null
          output_tokens: number | null
          pending_revision: Json | null
          ready_at: string | null
          requested_by: string | null
          revisions: NonNullable<Json>
          rhythm: Json | null
          status: string
          trigger: string
          updated_at: string
          week_start: string
        }
        SetofOptions: {
          from: "*"
          to: "calendar_plans"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      can_access_client: { Args: { _client_id: string }; Returns: boolean }
      can_manage_roster: { Args: Record<PropertyKey, never>; Returns: boolean }
      can_write_client: { Args: { _client_id: string }; Returns: boolean }
      claim_picture_call: { Args: { p_call: string }; Returns: boolean }
      claim_rate_slot: {
        Args: { p_key: string; p_limit: number; p_window_ms?: number }
        Returns: number
      }
      claim_rivaliq_request: { Args: { request_token: string }; Returns: Json }
      claim_worker_lease: {
        Args: { p_holder: string; p_name: string; p_seconds: number }
        Returns: boolean
      }
      client_counts: {
        Args: { client_ids: string[] }
        Returns: {
          client_id: string
          competitive_reports: number
          last_report_id: string
          posts: number
          reports: number
          schedules: number
        }[]
      }
      client_in_sprout: { Args: { p_client: string }; Returns: boolean }
      client_lookback_set: {
        Args: { p_client: string; p_months: number }
        Returns: number
      }
      client_name_key: { Args: { p_name: string }; Returns: string }
      client_notes_queue_read: {
        Args: { p_client: string }
        Returns: undefined
      }
      client_notes_queue_waiting: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      client_public_profile_remove: {
        Args: { p_client: string; p_platform: string }
        Returns: boolean
      }
      client_public_profile_set: {
        Args: {
          p_client: string
          p_handle: string
          p_platform: string
          p_url: string
        }
        Returns: Json
      }
      client_site_key: { Args: { p_website: string }; Returns: string }
      client_strategy_only: { Args: { p_client: string }; Returns: boolean }
      client_value_is_set: {
        Args: { p_field: string; p_value: Json }
        Returns: boolean
      }
      cost_summary: {
        Args: {
          p_filters?: Json
          p_from: string
          p_group?: string[]
          p_to: string
        }
        Returns: Json[]
      }
      demo_jobs_lease: {
        Args: { p_lease_seconds?: number; p_limit?: number }
        Returns: {
          callback_status: Json | null
          callback_url: string | null
          client_id: string | null
          completed_at: string | null
          created_at: string
          error: string | null
          gaps: NonNullable<Json>
          id: string
          idempotency_key: string | null
          input: NonNullable<Json>
          key_id: string | null
          lease_until: string | null
          next_check_at: string | null
          outputs: Json | null
          requester: Json | null
          run_ids: string[]
          started_at: string | null
          status: string
          steps: NonNullable<Json>
          tool: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "demo_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      design_reference_choose: {
        Args: { p_choice: string; p_client: string; p_path: string }
        Returns: Json
      }
      design_refs_refresh: { Args: { p_client: string }; Returns: undefined }
      design_size_refused: {
        Args: { p_job: string; p_reason?: string }
        Returns: number
      }
      enqueue_platform_sizes_job: {
        Args: { p_dry_run?: boolean; p_now?: string }
        Returns: Json
      }
      enqueue_public_feed_jobs: {
        Args: { p_dry_run?: boolean; p_now?: string }
        Returns: Json
      }
      enqueue_satellite_weeks: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      enqueue_scheduled_report_jobs: {
        Args: { p_dry_run?: boolean; p_now?: string }
        Returns: Json
      }
      enqueue_sprout_onboarding_job: {
        Args: { p_dry_run?: boolean; p_now?: string }
        Returns: Json
      }
      enqueue_sprout_onboarding_now: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      enqueue_tl_draft_jobs: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      enqueue_tl_look_upgrades: { Args: { p_version: number }; Returns: number }
      enqueue_tl_plan_jobs: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      enqueue_tl_result_reads: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      enqueue_trend_refresh_jobs: {
        Args: { p_dry_run?: boolean; p_now?: string }
        Returns: {
          due_client: string
          due_key: string
        }[]
      }
      feed_refresh_weekday: { Args: { p_client_id: string }; Returns: number }
      freeze_quarter: {
        Args: { p_quarter: string }
        Returns: {
          note: string
          rows_written: number
          status: string
        }[]
      }
      get_ai_quality: {
        Args: { days?: number }
        Returns: {
          metric: string
          sample: number
          value: number
        }[]
      }
      get_feature_adoption: {
        Args: { days?: number }
        Returns: {
          event: string
          failures: number
          median_ms: number
          users: number
          uses: number
        }[]
      }
      get_funnel: {
        Args: { days?: number }
        Returns: {
          events: number
          step: string
          step_order: number
          users: number
        }[]
      }
      get_report_engagement: {
        Args: { days?: number }
        Returns: {
          metric: string
          sample: number
          value: number
        }[]
      }
      get_session_quality: {
        Args: { days?: number }
        Returns: {
          metric: string
          sample: number
          value: number
        }[]
      }
      get_usage_trend: {
        Args: Record<PropertyKey, never>
        Returns: {
          actions: number
          active_users: number
          day: string
          failures: number
        }[]
      }
      get_user_analytics: {
        Args: Record<PropertyKey, never>
        Returns: {
          abandoned: number | null
          actions_total: number | null
          active_days: number | null
          clients_created: number | null
          clients_touched: number | null
          company: string | null
          email: string | null
          failures: number | null
          first_action_at: string | null
          last_action_at: string | null
          last_sign_in_at: string | null
          name: string | null
          posts_approved: number | null
          posts_created: number | null
          posts_iterated: number | null
          provisioned_at: string | null
          reports_ok: number | null
          role: string | null
          state: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "user_analytics"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_user_detail: {
        Args: { p_email: string }
        Returns: {
          amount: number
          at: string
          kind: string
          metric: string
          tone: string
          value: string
        }[]
      }
      get_user_timeline: {
        Args: { p_email: string; p_limit?: number }
        Returns: {
          at: string
          client_name: string
          detail: string
          entity_id: string
          kind: string
          label: string
          status: string
        }[]
      }
      google_token_clear: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      google_token_read: { Args: Record<PropertyKey, never>; Returns: string }
      google_token_save: { Args: { p_token: string }; Returns: undefined }
      gos_usage_pending: {
        Args: { p_limit?: number; p_since: string }
        Returns: {
          company_slug: string
          duration_ms: number
          event: string
          execution_id: string
          occurred_at: string
          ok: boolean
          props: Json
          user_email: string
          via_api: boolean
          via_schedule: boolean
        }[]
      }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_client_member: { Args: { _client_id: string }; Returns: boolean }
      is_company_restricted: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_demo_client: { Args: { _client_id: string }; Returns: boolean }
      is_moburst_staff: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_oauth_session: { Args: Record<PropertyKey, never>; Returns: boolean }
      lifecycle_enqueue: {
        Args: { p_at?: string; p_client: string; p_priority?: number }
        Returns: undefined
      }
      lifecycle_first_output: {
        Args: { p_client: string; p_now?: string }
        Returns: Json
      }
      lifecycle_request: {
        Args: { p_client: string; p_step: string }
        Returns: undefined
      }
      lifecycle_tracked_fields: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      lifecycle_write_client: {
        Args: { p_by?: string; p_client: string; p_fields: Json }
        Returns: Json
      }
      lifecycle_write_design_library: {
        Args: { p_client: string; p_reference_paths: string[] }
        Returns: boolean
      }
      lifecycle_write_design_settings: {
        Args: {
          p_background: string
          p_client: string
          p_derived: Json
          p_logo_path: string
          p_placement: Json
          p_reference_paths: string[]
        }
        Returns: boolean
      }
      mcp_rate_touch: { Args: { p_user: string }; Returns: number }
      note_platform_size_outcome: {
        Args: {
          p_format: string
          p_height: number
          p_outcome: string
          p_platform: string
          p_reason?: string
          p_width: number
        }
        Returns: undefined
      }
      open_competitor_topics: {
        Args: { p_client_id: string }
        Returns: {
          client_id: string
          companies: string[]
          confidence: number
          created_at: string
          id: string
          platforms: string[]
          post_count: number
          post_urls: string[]
          status: string
          summary: string | null
          topic: string
          topic_key: string
          window_end: string
          window_start: string
        }[]
        SetofOptions: {
          from: "*"
          to: "competitive_alerts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      open_picture_call: { Args: Record<PropertyKey, never>; Returns: string }
      posting_time_hhmm: { Args: { t: string }; Returns: string }
      purge_raw_events: {
        Args: { p_keep_months?: number }
        Returns: {
          deleted: number
          note: string
          status: string
        }[]
      }
      record_platform_size_read: { Args: { p_read: Json }; Returns: Json }
      release_ready_dispatches: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      release_rivaliq_request: {
        Args: { cooldown_seconds?: number; request_token: string }
        Returns: undefined
      }
      release_worker_lease: {
        Args: { p_holder: string; p_name: string }
        Returns: undefined
      }
      report_deck_queue: { Args: { p_report: string }; Returns: undefined }
      report_deck_write: {
        Args: { p_gamma_url?: string; p_patch: Json; p_report: string }
        Returns: undefined
      }
      report_insights_live_from: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      report_insights_queue: {
        Args: { p_report: string; p_table: string }
        Returns: undefined
      }
      report_pipeline_retention: { Args: { p_now?: string }; Returns: Json }
      report_pipeline_start: {
        Args: {
          p_app_capable: boolean
          p_client: string
          p_dedupe: string
          p_first_step: string
          p_input: Json
          p_kind: string
          p_mode: string
          p_pipeline: string
          p_real_id: string
          p_real_ref: Json
          p_real_table: string
        }
        Returns: Json
      }
      report_run_request: {
        Args: { p_client: string; p_kind: string }
        Returns: {
          job_id: string
          next_at: string
          open: boolean
          range_end: string
          range_start: string
          report_id: string
          requested_at: string
          runs: number
          scheduled: boolean
          status: string
        }[]
      }
      report_schedule_first_run: {
        Args: { p_frequency: string; p_from: string; p_run_day: number }
        Returns: string
      }
      report_slides_request: {
        Args: { p_report: string; p_table: string }
        Returns: Json
      }
      report_text_enqueue: {
        Args: {
          p_delay?: string
          p_key: string
          p_report: string
          p_table: string
        }
        Returns: undefined
      }
      role_preview_begin: {
        Args: { p_client: string; p_user: string }
        Returns: Json
      }
      role_preview_end: {
        Args: { p_id: string; p_reason: string }
        Returns: Json
      }
      role_preview_holds: {
        Args: { p_client: string; p_user: string }
        Returns: boolean
      }
      run_live_checks: { Args: { p_now?: string }; Returns: number }
      satellite_spend_on: { Args: Record<PropertyKey, never>; Returns: boolean }
      scheduled_jobs_close_exhausted: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      scheduled_jobs_is_pressed: {
        Args: { p_kind: string; p_payload: Json }
        Returns: boolean
      }
      scheduled_jobs_lease: {
        Args: { p_lease_seconds?: number }
        Returns: {
          attempts: number
          available_at: string
          client_id: string | null
          created_at: string
          dedupe_key: string
          finished_at: string | null
          id: string
          kind: string
          lease_until: string | null
          max_attempts: number
          occurrence: string | null
          payload: Json | null
          phase: string | null
          priority: number
          reason: string | null
          report_id: string | null
          result: Json | null
          schedule_id: string | null
          stagger_seconds: number
          started_at: string | null
          status: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "scheduled_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      scheduled_jobs_lease_pipelines: {
        Args: { p_lease_seconds?: number; p_max_running?: number }
        Returns: {
          attempts: number
          available_at: string
          client_id: string | null
          created_at: string
          dedupe_key: string
          finished_at: string | null
          id: string
          kind: string
          lease_until: string | null
          max_attempts: number
          occurrence: string | null
          payload: Json | null
          phase: string | null
          priority: number
          reason: string | null
          report_id: string | null
          result: Json | null
          schedule_id: string | null
          stagger_seconds: number
          started_at: string | null
          status: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "scheduled_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      scheduled_jobs_lease_pressed: {
        Args: { p_lease_seconds?: number; p_max_running?: number }
        Returns: {
          attempts: number
          available_at: string
          client_id: string | null
          created_at: string
          dedupe_key: string
          finished_at: string | null
          id: string
          kind: string
          lease_until: string | null
          max_attempts: number
          occurrence: string | null
          payload: Json | null
          phase: string | null
          priority: number
          reason: string | null
          report_id: string | null
          result: Json | null
          schedule_id: string | null
          stagger_seconds: number
          started_at: string | null
          status: string
          updated_at: string
        }[]
        SetofOptions: {
          from: "*"
          to: "scheduled_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      scheduled_report_gaps: {
        Args: { p_now?: string }
        Returns: {
          client_id: string
          client_name: string
          next_run_at: string
          report_kind: string
          schedule_id: string
        }[]
      }
      set_client_access: {
        Args: { p_client_ids: string[]; p_user_id: string }
        Returns: number
      }
      set_design_logo_other: {
        Args: { p_client: string; p_path: string }
        Returns: undefined
      }
      set_user_role: {
        Args: {
          p_role: Database["public"]["Enums"]["app_role"]
          p_user_id: string
        }
        Returns: undefined
      }
      settle_design_logo_set: {
        Args: { p_client: string; p_of: string; p_person: Json; p_set: Json }
        Returns: boolean
      }
      sprout_brand_decline: {
        Args: {
          p_brand: string
          p_group_id: string
          p_note?: string
          p_profile_ids: number[]
        }
        Returns: string
      }
      sprout_brand_undecline: { Args: { p_id: string }; Returns: boolean }
      sprout_onboard_client: {
        Args: {
          p_brand?: string
          p_name: string
          p_profiles: Json
          p_website: string
        }
        Returns: Json
      }
      strategy_deck_request: { Args: { p_client: string }; Returns: Json }
      strategy_only_clients: {
        Args: Record<PropertyKey, never>
        Returns: string[]
      }
      strategy_section_save:
        | {
            Args: { p_client: string; p_key: string; p_text: string }
            Returns: Json
          }
        | {
            Args: {
              p_client: string
              p_key: string
              p_text: string
              p_value: Json
            }
            Returns: Json
          }
      strategy_section_save_as: {
        Args: {
          p_client: string
          p_expected?: string
          p_key: string
          p_source: string
          p_text: string
          p_user: string
          p_value?: Json
        }
        Returns: Json
      }
      tl_visible: { Args: { _client_id: string }; Returns: boolean }
      trend_hashtags_refreshed: {
        Args: { p_at: string; p_client: string }
        Returns: undefined
      }
      trend_measures: {
        Args: { p_client?: string }
        Returns: {
          client: string
          client_name: string
          dismissed: number
          kept_per_platform: Json
          run_status: string
          terms_removed: number
          tripwire_hits: number
          used_share: number
          week: string
          week_cost: Json
        }[]
      }
      trend_search_override_clear: {
        Args: { p_client: string; p_platform: string }
        Returns: undefined
      }
      trend_search_override_put: {
        Args: {
          p_check_hashtags?: boolean
          p_client: string
          p_hashtags_at?: string
          p_platform: string
          p_searches: Json
          p_written_at: string
        }
        Returns: boolean
      }
      trend_term_add: {
        Args: {
          p_client: string
          p_kind: string
          p_platform: string
          p_term: string
        }
        Returns: string
      }
      trend_term_remove: { Args: { p_id: string }; Returns: undefined }
      trend_theme_dismiss: { Args: { p_theme: string }; Returns: undefined }
      trend_themes_in_range: {
        Args: { p_client: string; p_from: string; p_to: string }
        Returns: Json
      }
      trend_week_write: {
        Args: {
          p_client: string
          p_cost: Json
          p_filter_status: string
          p_finished_at: string
          p_platforms: Json
          p_posts: Json
          p_status: string
          p_themes: Json
          p_week: string
        }
        Returns: Json
      }
      usage_actions: {
        Args: { p_since?: string }
        Returns: {
          action: string
          at: string
          client_id: string
          outcome: string
          seconds: number
          user_id: string
        }[]
      }
      use_design: { Args: { p_iteration: string }; Returns: boolean }
      user_can_access_client: {
        Args: { _client: string; _user: string }
        Returns: boolean
      }
      verify_quarter: {
        Args: { p_quarter: string }
        Returns: {
          frozen_at: string
          intact: boolean
          quarter: string
          rows: number
        }[]
      }
      video_clip_order: {
        Args: { p_job: string; p_order: Json }
        Returns: boolean
      }
      video_clip_order_time: { Args: { p_at: string }; Returns: string }
      video_clip_ordered: {
        Args: { p_credits: number; p_job: string; p_job_id: string }
        Returns: boolean
      }
      video_clip_stop: {
        Args: { p_job: string; p_reason: string }
        Returns: boolean
      }
      video_clip_unorder: {
        Args: { p_at: string; p_job: string }
        Returns: boolean
      }
      video_style_claim_kit: {
        Args: { p_client: string; p_job: string; p_stale: string }
        Returns: boolean
      }
      video_style_merge: {
        Args: { p_client: string; p_patch: Json }
        Returns: undefined
      }
      video_style_take_kit: {
        Args: { p_client: string; p_ended: string; p_job: string }
        Returns: boolean
      }
      voice_profile_request: { Args: { p_client: string }; Returns: boolean }
    }
    Enums: {
      app_role: "admin" | "user" | "moburst_user" | "client"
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
      app_role: ["admin", "user", "moburst_user", "client"],
    },
  },
} as const
