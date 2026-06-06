/**
 * Character API helpers — talks to instabrain-backend.
 *
 * Two surfaces:
 *  1. generateCharacter()  — LLM round-trip (Gemini structured JSON)
 *  2. saveCharacter() / loadActiveCharacter() / setActiveCharacter() — Supabase
 *     CRUD against mirror_characters. Read uses the user's RLS context, so the
 *     authedFetch hop isn't necessary; we go through supabase-js directly.
 */

import { authedFetch } from '@/lib/api';
import { supabase } from '@/lib/supabase';

import type { MirrorCharacter } from './types';

export async function generateCharacter(args: {
  description: string;
  base?: MirrorCharacter;
}) {
  return authedFetch<{ character: MirrorCharacter }>({
    path: '/api/character/generate',
    body: args,
  });
}

export interface MirrorCharacterRow {
  id: string;
  name: string;
  schema: MirrorCharacter;
  is_active: boolean;
  created_at: string;
}

export async function listCharacters(): Promise<MirrorCharacterRow[]> {
  const { data, error } = await supabase
    .from('mirror_characters')
    .select('id, name, schema, is_active, created_at')
    .order('created_at', { ascending: false });
  if (error) throw new Error(`listCharacters: ${error.message}`);
  return (data ?? []) as MirrorCharacterRow[];
}

export async function loadActiveCharacter(): Promise<MirrorCharacterRow | null> {
  const { data, error } = await supabase
    .from('mirror_characters')
    .select('id, name, schema, is_active, created_at')
    .eq('is_active', true)
    .maybeSingle();
  if (error) throw new Error(`loadActiveCharacter: ${error.message}`);
  return (data ?? null) as MirrorCharacterRow | null;
}

export async function saveCharacter(args: {
  name: string;
  schema: MirrorCharacter;
  /** When true, marks this row as active and clears the previous active flag. */
  setActive?: boolean;
}): Promise<MirrorCharacterRow> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('saveCharacter: not authenticated');

  if (args.setActive) {
    // Clear current active row first — partial unique index would otherwise
    // reject the new active row. Two-step is fine: a transient "no active"
    // window is harmless because the renderer falls back to DEFAULT_CHARACTER.
    const { error: clearErr } = await supabase
      .from('mirror_characters')
      .update({ is_active: false })
      .eq('user_id', user.id)
      .eq('is_active', true);
    if (clearErr) throw new Error(`saveCharacter (clear active): ${clearErr.message}`);
  }

  const { data, error } = await supabase
    .from('mirror_characters')
    .insert({
      user_id: user.id,
      name: args.name,
      schema: args.schema,
      is_active: !!args.setActive,
    })
    .select()
    .single();
  if (error) throw new Error(`saveCharacter: ${error.message}`);
  return data as MirrorCharacterRow;
}

export async function setActiveCharacter(id: string): Promise<void> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('setActiveCharacter: not authenticated');

  // Clear, then activate. Same reasoning as saveCharacter.
  const { error: clearErr } = await supabase
    .from('mirror_characters')
    .update({ is_active: false })
    .eq('user_id', user.id)
    .eq('is_active', true);
  if (clearErr) throw new Error(`setActiveCharacter (clear): ${clearErr.message}`);

  const { error: setErr } = await supabase
    .from('mirror_characters')
    .update({ is_active: true })
    .eq('id', id);
  if (setErr) throw new Error(`setActiveCharacter (set): ${setErr.message}`);
}

export async function deleteCharacter(id: string): Promise<void> {
  const { error } = await supabase
    .from('mirror_characters')
    .delete()
    .eq('id', id);
  if (error) throw new Error(`deleteCharacter: ${error.message}`);
}
