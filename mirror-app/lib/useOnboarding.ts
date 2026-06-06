import { useEffect, useState } from 'react';
import { supabase } from './supabase';

export type OnboardingStatus = 'unknown' | 'incomplete' | 'complete';

// Module-level setter so onboarding screens can eagerly mark completion
// without waiting for a DB round-trip on the _layout gate.
let _setStatus: ((s: OnboardingStatus) => void) | null = null;

export function markOnboardingComplete() {
  _setStatus?.('complete');
}

export function useOnboarding(): { status: OnboardingStatus } {
  const [status, setStatus] = useState<OnboardingStatus>('unknown');

  useEffect(() => {
    _setStatus = setStatus;
    let cancelled = false;
    const refresh = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        if (!cancelled) setStatus('unknown');
        return;
      }
      const { data } = await supabase
        .from('users')
        .select('onboarding_completed, display_name')
        .eq('id', user.id)
        .maybeSingle();
      if (cancelled) return;
      const done = Boolean(data?.onboarding_completed) && Boolean(data?.display_name);
      setStatus(done ? 'complete' : 'incomplete');
    };
    refresh();
    const sub = supabase.auth.onAuthStateChange(() => { void refresh(); });
    return () => {
      cancelled = true;
      _setStatus = null;
      sub.data.subscription.unsubscribe();
    };
  }, []);

  return { status };
}
