-- Replace full unique constraint on voice_matches(initiator_id, target_id)
-- with a partial unique index scoped to active statuses only.
--
-- Rationale: the old UNIQUE constraint prevented users from re-matching
-- after a previous match was closed (closed_no_match / closed_by_timeout).
-- Per spec (Part M), bidirectional independent matches must be allowed,
-- and closed matches should not block future re-attempts.

ALTER TABLE public.voice_matches
  DROP CONSTRAINT IF EXISTS voice_matches_initiator_id_target_id_key;

-- Only one active match per (initiator, target) direction is allowed.
-- Terminal statuses (matched, closed_no_match, closed_by_timeout) are excluded,
-- so closed matches don't block future re-matching.
CREATE UNIQUE INDEX IF NOT EXISTS voice_matches_active_pair_unique
  ON public.voice_matches (initiator_id, target_id)
  WHERE status IN ('initiator_recording', 'pending_review', 'responder_recording', 'pending_final');
