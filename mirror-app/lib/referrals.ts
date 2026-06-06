import { authedFetch } from './api';

export interface ReferralStatus {
  code: string;
  inviteUrl: string;
  reward: {
    inviterCredits: number;
    inviteeCredits: number;
    monthlyCap: number;
    remainingThisMonth: number;
  };
  stats: {
    accepted: number;
    rewarded: number;
    shared: number;
  };
  acceptedInvite: {
    code: string;
    status: 'accepted' | 'rewarded' | 'rejected';
    inviteeCreditsAwarded: number;
  } | null;
}

export interface ReferralAcceptResult {
  inviteId: string;
  accepted: boolean;
  alreadyAccepted: boolean;
  status: 'accepted' | 'rewarded' | 'rejected';
}

export interface ReferralActivationResult {
  status: 'no_referral' | 'not_eligible' | 'rewarded' | 'already_rewarded' | 'monthly_cap_reached';
  reason?: string;
  inviterCreditsAwarded: number;
  inviteeCreditsAwarded: number;
  inviteeBalance?: number;
  inviterBalance?: number;
}

export async function fetchReferralStatus(): Promise<ReferralStatus> {
  const { data } = await authedFetch<ReferralStatus>({
    path: '/api/referrals/me',
    method: 'GET',
  });
  return data;
}

export async function logReferralShare(channel: string = 'native_share') {
  const { data } = await authedFetch<{ logged: boolean; code: string }>({
    path: '/api/referrals/share',
    body: { channel },
  });
  return data;
}

export async function acceptReferralCode(code: string, source: string = 'manual_entry') {
  const { data } = await authedFetch<ReferralAcceptResult>({
    path: '/api/referrals/accept',
    body: { code, source },
  });
  return data;
}

export async function activateReferralReward(source: string = 'manual_activation') {
  const { data } = await authedFetch<ReferralActivationResult>({
    path: '/api/referrals/activate',
    body: { source },
  });
  return data;
}
