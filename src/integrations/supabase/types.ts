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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      assets: {
        Row: {
          bucket: string
          created_at: string
          id: string
          metadata: NonNullable<Json>
          mime_type: string
          object_path: string
          owner_id: string
          project_id: string
          sha256: string | null
          size_bytes: number
          status: string
          type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          created_at?: string
          id?: string
          metadata?: NonNullable<Json>
          mime_type: string
          object_path: string
          owner_id?: string
          project_id: string
          sha256?: string | null
          size_bytes?: number
          status?: string
          type: string
          updated_at?: string
        }
        Update: {
          bucket?: string
          created_at?: string
          id?: string
          metadata?: NonNullable<Json>
          mime_type?: string
          object_path?: string
          owner_id?: string
          project_id?: string
          sha256?: string | null
          size_bytes?: number
          status?: string
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "assets_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      audio_clips: {
        Row: {
          created_at: string
          edits: NonNullable<Json>
          element_key: string
          id: string
          label: string
          owner_id: string
          raw_duration_ms: number
          start_ms: number
          take_id: string | null
          track_id: string
          updated_at: string
          version: number
          voiceover_asset_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          edits?: NonNullable<Json>
          element_key?: string
          id?: string
          label?: string
          owner_id?: string
          raw_duration_ms: number
          start_ms?: number
          take_id?: string | null
          track_id: string
          updated_at?: string
          version?: number
          voiceover_asset_id?: string | null
        }
        Update: {
          created_at?: string
          edits?: NonNullable<Json>
          element_key?: string
          id?: string
          label?: string
          owner_id?: string
          raw_duration_ms?: number
          start_ms?: number
          take_id?: string | null
          track_id?: string
          updated_at?: string
          version?: number
          voiceover_asset_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audio_clips_take_id_fkey"
            columns: ["take_id"]
            isOneToOne: false
            referencedRelation: "recording_takes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audio_clips_track_id_fkey"
            columns: ["track_id"]
            isOneToOne: false
            referencedRelation: "audio_tracks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audio_clips_voiceover_asset_id_fkey"
            columns: ["voiceover_asset_id"]
            isOneToOne: false
            referencedRelation: "assets"
            referencedColumns: ["id"]
          },
        ]
      }
      audio_tracks: {
        Row: {
          character_name: string | null
          created_at: string
          gain_db: number
          id: string
          kind: string
          mute: boolean
          name: string
          order_index: number
          owner_id: string
          pan: number
          session_id: string
          solo: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          character_name?: string | null
          created_at?: string
          gain_db?: number
          id?: string
          kind: string
          mute?: boolean
          name: string
          order_index?: number
          owner_id?: string
          pan?: number
          session_id: string
          solo?: boolean
          updated_at?: string
        }
        Update: {
          character_name?: string | null
          created_at?: string
          gain_db?: number
          id?: string
          kind?: string
          mute?: boolean
          name?: string
          order_index?: number
          owner_id?: string
          pan?: number
          session_id?: string
          solo?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "audio_tracks_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "dubbing_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_events: {
        Row: {
          action: string
          actor: string
          client_id: string | null
          created_at: string
          details: NonNullable<Json>
          id: string
          owner_id: string
          project_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor: string
          client_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          owner_id: string
          project_id?: string | null
        }
        Update: {
          action?: string
          actor?: string
          client_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          owner_id?: string
          project_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_events_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      dialogue_lines: {
        Row: {
          character_name: string
          created_at: string
          element_key: string
          id: string
          order_index: number
          owner_id: string
          parenthetical: string | null
          scene_id: string
          text: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          character_name?: string
          created_at?: string
          element_key: string
          id?: string
          order_index?: number
          owner_id?: string
          parenthetical?: string | null
          scene_id: string
          text?: string
          updated_at?: string
        }
        Update: {
          character_name?: string
          created_at?: string
          element_key?: string
          id?: string
          order_index?: number
          owner_id?: string
          parenthetical?: string | null
          scene_id?: string
          text?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "dialogue_lines_scene_id_fkey"
            columns: ["scene_id"]
            isOneToOne: false
            referencedRelation: "scenes"
            referencedColumns: ["id"]
          },
        ]
      }
      dubbing_sessions: {
        Row: {
          created_at: string
          frame_rate: number
          id: string
          markers: NonNullable<Json>
          master_gain_db: number
          owner_id: string
          project_id: string
          sample_rate: number
          script_version_id: string | null
          snap_mode: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          frame_rate?: number
          id?: string
          markers?: NonNullable<Json>
          master_gain_db?: number
          owner_id?: string
          project_id: string
          sample_rate?: number
          script_version_id?: string | null
          snap_mode?: string
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          frame_rate?: number
          id?: string
          markers?: NonNullable<Json>
          master_gain_db?: number
          owner_id?: string
          project_id?: string
          sample_rate?: number
          script_version_id?: string | null
          snap_mode?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "dubbing_sessions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dubbing_sessions_script_version_id_fkey"
            columns: ["script_version_id"]
            isOneToOne: false
            referencedRelation: "script_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      export_jobs: {
        Row: {
          created_at: string
          error_message: string | null
          format: string
          id: string
          idempotency_key: string | null
          output_asset_id: string | null
          owner_id: string
          project_id: string
          scope: string
          settings: NonNullable<Json>
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_message?: string | null
          format?: string
          id?: string
          idempotency_key?: string | null
          output_asset_id?: string | null
          owner_id?: string
          project_id: string
          scope: string
          settings?: NonNullable<Json>
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          error_message?: string | null
          format?: string
          id?: string
          idempotency_key?: string | null
          output_asset_id?: string | null
          owner_id?: string
          project_id?: string
          scope?: string
          settings?: NonNullable<Json>
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "export_jobs_output_asset_id_fkey"
            columns: ["output_asset_id"]
            isOneToOne: false
            referencedRelation: "assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "export_jobs_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_grants: {
        Row: {
          client_name: string
          created_at: string
          expires_at: string | null
          id: string
          oauth_client_id: string
          owner_id: string
          project_id: string
          revoked_at: string | null
          scopes: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_name?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          oauth_client_id: string
          owner_id?: string
          project_id: string
          revoked_at?: string | null
          scopes?: string[]
          updated_at?: string
        }
        Update: {
          client_name?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          oauth_client_id?: string
          owner_id?: string
          project_id?: string
          revoked_at?: string | null
          scopes?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_grants_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_rate_limits: {
        Row: {
          bucket_key: string
          client_id: string
          owner_id: string
          request_count: number
          window_start: string
        }
        ComputedFields: never
        Insert: {
          bucket_key: string
          client_id: string
          owner_id: string
          request_count?: number
          window_start: string
        }
        Update: {
          bucket_key?: string
          client_id?: string
          owner_id?: string
          request_count?: number
          window_start?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          display_name: string
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string
          id: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      project_settings: {
        Row: {
          autosave_enabled: boolean
          created_at: string
          default_language: string
          default_mode: string
          owner_id: string
          preferences: NonNullable<Json>
          project_id: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          autosave_enabled?: boolean
          created_at?: string
          default_language?: string
          default_mode?: string
          owner_id?: string
          preferences?: NonNullable<Json>
          project_id: string
          updated_at?: string
          version?: number
        }
        Update: {
          autosave_enabled?: boolean
          created_at?: string
          default_language?: string
          default_mode?: string
          owner_id?: string
          preferences?: NonNullable<Json>
          project_id?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "project_settings_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          client_idempotency_key: string | null
          created_at: string
          id: string
          language: string
          last_save_key: string | null
          mode: string
          owner_id: string
          title: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          client_idempotency_key?: string | null
          created_at?: string
          id?: string
          language?: string
          last_save_key?: string | null
          mode?: string
          owner_id?: string
          title?: string
          updated_at?: string
          version?: number
        }
        Update: {
          client_idempotency_key?: string | null
          created_at?: string
          id?: string
          language?: string
          last_save_key?: string | null
          mode?: string
          owner_id?: string
          title?: string
          updated_at?: string
          version?: number
        }
        Relationships: []
      }
      recording_takes: {
        Row: {
          channels: number
          character_name: string
          codec: string
          created_at: string
          dialogue_line_id: string | null
          duration_ms: number
          element_key: string
          id: string
          notes: string
          owner_id: string
          performer_label: string
          raw_asset_id: string | null
          sample_rate: number
          session_id: string
          status: string
          take_no: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          channels?: number
          character_name?: string
          codec?: string
          created_at?: string
          dialogue_line_id?: string | null
          duration_ms: number
          element_key: string
          id?: string
          notes?: string
          owner_id?: string
          performer_label?: string
          raw_asset_id?: string | null
          sample_rate?: number
          session_id: string
          status?: string
          take_no: number
          updated_at?: string
        }
        Update: {
          channels?: number
          character_name?: string
          codec?: string
          created_at?: string
          dialogue_line_id?: string | null
          duration_ms?: number
          element_key?: string
          id?: string
          notes?: string
          owner_id?: string
          performer_label?: string
          raw_asset_id?: string | null
          sample_rate?: number
          session_id?: string
          status?: string
          take_no?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "recording_takes_dialogue_line_id_fkey"
            columns: ["dialogue_line_id"]
            isOneToOne: false
            referencedRelation: "dialogue_lines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recording_takes_raw_asset_id_fkey"
            columns: ["raw_asset_id"]
            isOneToOne: false
            referencedRelation: "assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "recording_takes_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "dubbing_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      request_rate_limits: {
        Row: {
          bucket: string
          expires_at: string
          request_count: number
          subject: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          bucket: string
          expires_at: string
          request_count: number
          subject: string
          window_start: string
        }
        Update: {
          bucket?: string
          expires_at?: string
          request_count?: number
          subject?: string
          window_start?: string
        }
        Relationships: []
      }
      scenes: {
        Row: {
          action: string
          created_at: string
          heading: string
          id: string
          int_ext: string
          location: string
          number: number
          owner_id: string
          scene_key: string
          script_version_id: string
          time_of_day: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          action?: string
          created_at?: string
          heading?: string
          id?: string
          int_ext?: string
          location?: string
          number: number
          owner_id?: string
          scene_key: string
          script_version_id: string
          time_of_day?: string
          updated_at?: string
        }
        Update: {
          action?: string
          created_at?: string
          heading?: string
          id?: string
          int_ext?: string
          location?: string
          number?: number
          owner_id?: string
          scene_key?: string
          script_version_id?: string
          time_of_day?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "scenes_script_version_id_fkey"
            columns: ["script_version_id"]
            isOneToOne: false
            referencedRelation: "script_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      script_versions: {
        Row: {
          checksum: string
          content: string
          created_at: string
          generation_status: string
          id: string
          is_complete: boolean
          kind: string
          owner_id: string
          parent_version_id: string | null
          project_id: string
          updated_at: string
          version_no: number
        }
        ComputedFields: never
        Insert: {
          checksum?: string
          content?: string
          created_at?: string
          generation_status?: string
          id?: string
          is_complete?: boolean
          kind: string
          owner_id?: string
          parent_version_id?: string | null
          project_id: string
          updated_at?: string
          version_no?: number
        }
        Update: {
          checksum?: string
          content?: string
          created_at?: string
          generation_status?: string
          id?: string
          is_complete?: boolean
          kind?: string
          owner_id?: string
          parent_version_id?: string | null
          project_id?: string
          updated_at?: string
          version_no?: number
        }
        Relationships: [
          {
            foreignKeyName: "script_versions_parent_version_id_fkey"
            columns: ["parent_version_id"]
            isOneToOne: false
            referencedRelation: "script_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "script_versions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      storyboard_frames: {
        Row: {
          analysis: NonNullable<Json>
          created_at: string
          current_asset_id: string | null
          edited_prompt: string | null
          heading: string
          id: string
          order_index: number
          original_prompt: string
          owner_id: string
          scene_id: string | null
          status: string
          storyboard_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          analysis?: NonNullable<Json>
          created_at?: string
          current_asset_id?: string | null
          edited_prompt?: string | null
          heading?: string
          id?: string
          order_index?: number
          original_prompt?: string
          owner_id?: string
          scene_id?: string | null
          status?: string
          storyboard_id: string
          updated_at?: string
        }
        Update: {
          analysis?: NonNullable<Json>
          created_at?: string
          current_asset_id?: string | null
          edited_prompt?: string | null
          heading?: string
          id?: string
          order_index?: number
          original_prompt?: string
          owner_id?: string
          scene_id?: string | null
          status?: string
          storyboard_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "storyboard_frames_current_asset_id_fkey"
            columns: ["current_asset_id"]
            isOneToOne: false
            referencedRelation: "assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "storyboard_frames_scene_id_fkey"
            columns: ["scene_id"]
            isOneToOne: false
            referencedRelation: "scenes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "storyboard_frames_storyboard_id_fkey"
            columns: ["storyboard_id"]
            isOneToOne: false
            referencedRelation: "storyboards"
            referencedColumns: ["id"]
          },
        ]
      }
      storyboard_settings_history: {
        Row: {
          changed_by: string
          created_at: string
          id: string
          owner_id: string
          settings: NonNullable<Json>
          source: string
          storyboard_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          changed_by?: string
          created_at?: string
          id?: string
          owner_id?: string
          settings: NonNullable<Json>
          source: string
          storyboard_id: string
          version: number
        }
        Update: {
          changed_by?: string
          created_at?: string
          id?: string
          owner_id?: string
          settings?: NonNullable<Json>
          source?: string
          storyboard_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "storyboard_settings_history_storyboard_id_fkey"
            columns: ["storyboard_id"]
            isOneToOne: false
            referencedRelation: "storyboards"
            referencedColumns: ["id"]
          },
        ]
      }
      storyboards: {
        Row: {
          created_at: string
          id: string
          owner_id: string
          project_id: string
          settings: NonNullable<Json>
          settings_version: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          owner_id?: string
          project_id: string
          settings?: NonNullable<Json>
          settings_version?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          owner_id?: string
          project_id?: string
          settings?: NonNullable<Json>
          settings_version?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "storyboards_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      agent_project_allowed: {
        Args: { _project_id: string; _scopes: string[] }
        Returns: boolean
      }
      consume_mcp_rate_limit: {
        Args: {
          _bucket_key: string
          _client_id: string
          _max_requests: number
          _window_seconds: number
        }
        Returns: {
          allowed: boolean
          current_count: number
          reset_at: string
        }[]
      }
      consume_shared_rate_limit: {
        Args: {
          p_bucket: string
          p_limit: number
          p_subject: string
          p_window_seconds: number
        }
        Returns: {
          allowed: boolean
          retry_after: number
        }[]
      }
      log_audit_event: {
        Args: {
          _action: string
          _actor: string
          _client_id: string
          _details?: Json
          _project_id?: string
        }
        Returns: string
      }
      save_storyboard_atomic: {
        Args: {
          p_expected_version: number
          p_frames: Json
          p_project_id: string
          p_settings: Json
        }
        Returns: Json
      }
      save_workspace_atomic: {
        Args: {
          p_creation_key: string
          p_expected_version: number
          p_language: string
          p_mode: string
          p_project_id: string
          p_save_key: string
          p_scripts: Json
          p_title: string
        }
        Returns: Json
      }
      storage_path_owned_by_user: {
        Args: { _object_name: string }
        Returns: boolean
      }
      update_agent_storyboard_settings: {
        Args: {
          p_expected_version: number
          p_project_id: string
          p_settings: Json
        }
        Returns: Json
      }
      user_owns_project: { Args: { _project_id: string }; Returns: boolean }
      user_owns_scene: { Args: { _scene_id: string }; Returns: boolean }
      user_owns_script_version: {
        Args: { _version_id: string }
        Returns: boolean
      }
      user_owns_storyboard: {
        Args: { _storyboard_id: string }
        Returns: boolean
      }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
