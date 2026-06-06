/**
 * InterviewActionDock contract — shared types between InterviewSessionPanel
 * (state owner) and InterviewActionDock (UI under the Mirror avatar).
 *
 * The dock NEVER owns interview state. It receives a snapshot via
 * `onDockStateChange` and dispatches user intent via `triggerAction` (exposed
 * on the panel's imperative ref). This keeps the panel as the single source
 * of truth and lets us swap dock UI without touching state machinery.
 */

/** What the dock should currently display. Maps 1:1 to a primary CTA. */
export type InterviewDockPhase =
  | 'idle'                  // session not yet started — dock hidden
  | 'opener_pick_method'    // pre-input mode picker (✍ / 🎤 / ✨ AI)
  | 'opener_input_typing'   // user is typing
  | 'opener_input_speaking' // user is speaking into mic
  | 'opener_input_review'   // user reviews/edits voice or AI text before optimizing
  | 'analyzing'             // optimize-text in flight
  | 'opener_take_unplayed'  // take ready, primary action = play
  | 'opener_take_played'    // take played, primary action = followup
  | 'followup_question'     // question shown, primary = listen to question
  | 'followup_input_typing'
  | 'followup_input_speaking'
  | 'followup_input_review'  // user reviews/edits followup voice or AI text before optimizing
  | 'followup_take_unplayed'
  | 'followup_take_played'  // primary = next followup OR finalize
  | 'all_followups_done'    // 2 followups done, primary = save+report
  | 'saving'                // save in flight
  | 'saved_no_report'       // saved, report failed/pending
  | 'saved_with_report';    // saved + report ready

/** Languages the dock's playback chooser cycles through. */
export type DockLocale = 'zh-TW' | 'en' | 'ja';

export interface InterviewDockState {
  phase: InterviewDockPhase;
  /** Take currently displayed has cached audio (replay free). */
  hasCachedAudio: boolean;
  /** Audio currently playing — toggles play CTA into stop. */
  audioPlaying: boolean;
  /** 0, 1, or 2 — drives "ask another" vs "finalize" branching. */
  followupCount: number;
  /** Active followup index for label (Q1 / Q2). -1 = on opener. */
  activeFollowupIdx: number;
  /** True when a take exists at the current position — drives whether the
   *  dock renders the playback chooser (language picker + advice/optimized
   *  buttons) instead of just a single CTA. */
  showPlaybackChooser: boolean;
  /** Currently selected playback locale (for the chooser highlight). */
  playbackLocale: DockLocale;
  /** TTS request in flight — dock shows an inference progress bar. */
  ttsGenerating: boolean;
  /** v4.6: when true, the chooser is in PREVIEW mode (no take yet — user is
   *  in followup_question phase). Buttons mean "preview Q-approach coaching"
   *  / "preview sample answer to this Q" instead of critiquing the answer. */
  previewMode: boolean;
  /** Text captured by voice/AI generation waiting for user review. Non-null
   *  only when phase is opener_input_review or followup_input_review. */
  pendingReviewText?: string | null;
}

/** Intents the dock can dispatch back to the panel. */
export type InterviewDockAction =
  | { kind: 'pick_draft_method'; method: 'user' | 'voice_record' | 'mirror_generate' }
  | { kind: 'play_take' }
  | { kind: 'play_question' }
  | { kind: 'start_recording' }
  | { kind: 'stop_recording' }
  | { kind: 'request_followup' }
  | { kind: 'jump_to_opener' }
  | { kind: 'retake' }
  | { kind: 'save_and_report' }
  | { kind: 'scroll_to_report' }
  /** Playback chooser actions — replace the panel's old renderPlaybackChooser
   *  buttons by surfacing the same three choices (language + advice/optimized)
   *  directly under the avatar. */
  | { kind: 'set_playback_locale'; locale: DockLocale }
  | { kind: 'play_advice'; locale?: DockLocale }
  | { kind: 'play_optimized'; locale?: DockLocale }
  | { kind: 'jump_to_followup'; idx: number }
  | { kind: 'submit_review'; text: string }
  // P1 ② ③ (tester 0512): from the review-text editor, allow the user to
  // bail out and go back to the method picker instead of being forced to
  // submit the half-baked draft they just transcribed.
  | { kind: 'discard_review' };
