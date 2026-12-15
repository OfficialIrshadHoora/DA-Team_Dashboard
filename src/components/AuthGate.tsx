import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  KeyRound,
  LogIn,
  LogOut,
  MailCheck,
} from 'lucide-react';
import { TeamInvitation } from '../types';
import {
  getEffectiveInvitationStatus,
  isSuperAdminEmail,
  ROLE_META,
} from '../utils/taskHelpers';

const HooraSquareMark: React.FC = () => (
  <svg
    viewBox="0 0 40 40"
    className="w-10 h-10 shrink-0"
    role="img"
    aria-label="Hoora Technologies"
  >
    <rect width="40" height="40" rx="8" fill="#FACC15" />
    <g transform="skewX(-12) translate(4.3, 0)">
      <path
        d="M12.5 11.5h4.4v6.7h5.8v-6.7h4.4v17h-4.4v-6.7h-5.8v6.7h-4.4v-17Z"
        fill="#0F172A"
      />
    </g>
  </svg>
);

interface AuthGateProps {
  user: User | null;
  loading: boolean;
  invitationRequired: boolean;
  inviteTokenFromUrl: string;
  activeInvitation: TeamInvitation | null;
  inviteLookupError: string | null;
  authError: string | null;
  onSignIn: () => void;
  onVerifyInvitationToken: (rawInput: string) => Promise<void>;
  onAcceptInvitation: (invite: TeamInvitation) => Promise<void>;
  onClaimInvitation: (invite: TeamInvitation) => Promise<void>;
  onSignOut: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  user,
  loading,
  invitationRequired,
  inviteTokenFromUrl,
  activeInvitation,
  inviteLookupError,
  authError,
  onSignIn,
  onVerifyInvitationToken,
  onAcceptInvitation,
  onClaimInvitation,
  onSignOut,
}) => {
  const [tokenInput, setTokenInput] = useState(inviteTokenFromUrl);
  const [checkingToken, setCheckingToken] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (inviteTokenFromUrl) {
      setTokenInput(inviteTokenFromUrl);
    }
  }, [inviteTokenFromUrl]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50/70 dark:bg-slate-950 flex items-center justify-center p-6 transition-colors">
        <div className="flex flex-col items-center gap-3">
          <HooraSquareMark />
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Loading Hoora Technologies workspace...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50/70 dark:bg-slate-950 flex items-center justify-center p-6 transition-colors">
        <div className="w-full max-w-[440px] border border-slate-200 dark:border-slate-800 rounded-xl p-8 bg-white dark:bg-slate-900 shadow-xs">
          <div className="flex items-center gap-3.5">
            <HooraSquareMark />
            <div>
              <div className="font-display text-[19px] font-semibold text-slate-900 dark:text-slate-100 leading-tight tracking-tight">
                Hoora Technologies
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                DA Team · Task &amp; TAT Tracker
              </div>
            </div>
          </div>

          <h1 className="mt-7 font-display text-[18px] font-semibold text-slate-900 dark:text-slate-100 leading-snug">
            Sign in to the Data Analyst workspace
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Track Ad-hoc Tasks, Recurring Tasks, and Projects, manage turnaround
            times (TAT), and review individual analyst performance.
          </p>

          {inviteTokenFromUrl && (
            <div className="mt-4 p-3 rounded-lg bg-yellow-50 dark:bg-yellow-400/10 border border-yellow-300 dark:border-yellow-500/30 flex items-start gap-2.5 text-xs text-slate-800 dark:text-yellow-200">
              <MailCheck className="w-4 h-4 text-amber-600 dark:text-yellow-400 shrink-0 mt-0.5" />
              <span>
                An invitation link was detected. Sign in with your Google account
                to activate or claim your workspace access.
              </span>
            </div>
          )}

          {authError && (
            <div className="mt-4 p-3 rounded-md bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={onSignIn}
            className="mt-6 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>Sign in with Google</span>
          </button>

          <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 leading-relaxed space-y-1.5">
            <p>
              <strong className="font-semibold text-slate-700 dark:text-slate-300">
                Admin:
              </strong>{' '}
              Workspace Super Admin (allots tasks, sets TAT, manages team)
            </p>
            <p>
              <strong className="font-semibold text-slate-700 dark:text-slate-300">
                Resources:
              </strong>{' '}
              Add direct or self-initiated tasks, update statuses, and view team
              progress.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (invitationRequired) {
    const effectiveStatus = activeInvitation
      ? getEffectiveInvitationStatus(activeInvitation)
      : null;
    const isOpenInvite = Boolean(
      activeInvitation && activeInvitation.email.trim().length === 0
    );
    const canAccept =
      Boolean(activeInvitation) &&
      !isOpenInvite &&
      (effectiveStatus === 'pending' || effectiveStatus === 'sent') &&
      activeInvitation?.email.toLowerCase() === user.email?.toLowerCase();
    const canClaim =
      Boolean(activeInvitation) &&
      isOpenInvite &&
      (effectiveStatus === 'pending' || effectiveStatus === 'sent');
    const isClaimedWaiting = effectiveStatus === 'claimed';

    return (
      <div className="min-h-screen bg-slate-50/70 dark:bg-slate-950 flex items-center justify-center p-6 transition-colors">
        <div className="w-full max-w-lg border border-slate-200 dark:border-slate-800 rounded-xl p-7 bg-white dark:bg-slate-900 shadow-xs space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <HooraSquareMark />
              <div>
                <div className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                  Hoora Technologies
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  DA Team · Task &amp; TAT Tracker
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>

          {!isSuperAdminEmail(user.email) && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
              Signed in as{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {user.email}
              </strong>
            </div>
          )}

          {(localError || inviteLookupError) && (
            <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 flex items-start gap-2 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{localError || inviteLookupError}</span>
            </div>
          )}

          {activeInvitation ? (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3 bg-slate-50/50 dark:bg-slate-950/60">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Workspace Invitation Details
                </div>
                <span
                  className={`text-xs font-semibold capitalize ${
                    canAccept || canClaim
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : isClaimedWaiting
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {isClaimedWaiting ? 'Awaiting Approval' : effectiveStatus}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <div className="text-slate-400 dark:text-slate-500">Invited Member</div>
                  <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                    {activeInvitation.name}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 dark:text-slate-500">Assigned Role</div>
                  <div className="font-semibold text-slate-900 dark:text-yellow-300 mt-0.5">
                    {ROLE_META[activeInvitation.role]?.label || activeInvitation.role}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400 dark:text-slate-500">Designation</div>
                  <div className="font-medium text-slate-700 dark:text-slate-300 mt-0.5">
                    {activeInvitation.designation}
                  </div>
                </div>
              </div>

              {canAccept ? (
                <button
                  type="button"
                  disabled={accepting}
                  onClick={async () => {
                    setLocalError(null);
                    setAccepting(true);
                    try {
                      await onAcceptInvitation(activeInvitation);
                    } catch (err) {
                      setLocalError(
                        err instanceof Error
                          ? err.message
                          : 'Unable to accept invitation.'
                      );
                    } finally {
                      setAccepting(false);
                    }
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {accepting
                      ? 'Activating Access...'
                      : `Accept Invitation as ${ROLE_META[activeInvitation.role]?.label}`}
                  </span>
                </button>
              ) : canClaim ? (
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={accepting}
                    onClick={async () => {
                      setLocalError(null);
                      setAccepting(true);
                      try {
                        await onClaimInvitation(activeInvitation);
                      } catch (err) {
                        setLocalError(
                          err instanceof Error
                            ? err.message
                            : 'Unable to claim invitation.'
                        );
                      } finally {
                        setAccepting(false);
                      }
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {accepting
                        ? 'Submitting Request...'
                        : `Request Access as ${ROLE_META[activeInvitation.role]?.label}`}
                    </span>
                  </button>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    This links your Google account ({user.email}) to this invite for 1-click Admin approval.
                  </p>
                </div>
              ) : isClaimedWaiting ? (
                <div className="p-3 rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                  <Clock className="w-4 h-4 text-amber-600 dark:text-yellow-400 shrink-0 mt-0.5" />
                  <span>
                    Access requested with <strong>{activeInvitation.email}</strong>. You will enter the workspace automatically as soon as your Admin clicks Approve.
                  </span>
                </div>
              ) : (
                <p className="text-xs text-red-600 dark:text-red-400">
                  {effectiveStatus === 'expired'
                    ? 'This invitation has expired. Ask your Super Admin to issue a new invitation.'
                    : effectiveStatus === 'revoked'
                      ? 'This invitation has been revoked by the Super Admin.'
                      : effectiveStatus === 'accepted'
                        ? 'This invitation has already been used.'
                        : `Sign in with ${isSuperAdminEmail(activeInvitation.email) ? 'the authorized account' : activeInvitation.email} to accept this invitation.`}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-2.5">
                <KeyRound className="w-4 h-4 text-amber-600 dark:text-yellow-400 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Invitation Required
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                    Workspace access is by invitation only. Open the unique
                    invitation link sent by the Super Admin, or paste your
                    invitation link/token below.
                  </p>
                </div>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!tokenInput.trim()) return;
                  setLocalError(null);
                  setCheckingToken(true);
                  try {
                    await onVerifyInvitationToken(tokenInput.trim());
                  } catch (err) {
                    setLocalError(
                      err instanceof Error
                        ? err.message
                        : 'Unable to verify invitation token.'
                    );
                  } finally {
                    setCheckingToken(false);
                  }
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Paste invitation URL or token..."
                  className="flex-1 px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:border-yellow-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={checkingToken || !tokenInput.trim()}
                  className="px-4 py-2 text-sm font-semibold text-slate-950 bg-yellow-400 hover:bg-yellow-300 rounded-md transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  {checkingToken ? 'Checking...' : 'Verify Invite'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    );
  }

  return null;
};
