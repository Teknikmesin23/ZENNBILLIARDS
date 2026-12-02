import React, { useState } from 'react';
import { Check, Copy, MoreVertical, ThumbsUp, Zap } from 'lucide-react';
import { formatPlayerId, stripPlayerId } from '../game/playerId.ts';
import { getRankFromPoints } from '../game/rank.ts';
import type { GuildMember, GuildRole } from '../game/types.ts';
import { audioEngine } from '../services/audio.ts';
import { t, type Language } from '../services/i18n.ts';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { ProfileBackgroundLayer } from './ProfileBackgroundLayer.tsx';
import { RankShieldIcon } from './RankBadge.tsx';

interface MemberBannerCardProps {
  member: GuildMember;
  guildTag?: string;
  isSelf: boolean;
  language: Language;
  availableActions: Array<
    'promote_admin' | 'demote_member' | 'set_acting_leader' | 'clear_acting_leader' | 'transfer_ownership' | 'kick'
  >;
  onLike?: (targetUserId: string) => void;
  likingBusy?: boolean;
  onAction?: (
    target: GuildMember,
    action: 'promote_admin' | 'demote_member' | 'set_acting_leader' | 'clear_acting_leader' | 'transfer_ownership' | 'kick',
  ) => void;
}

function getRoleBadgeStyle(role: GuildRole, lang: Language): { label: string; cls: string } {
  switch (role) {
    case 'leader':
      return {
        label: t(lang, 'guildRoleLeader'),
        cls: 'bg-amber-400/20 border-amber-300/60 text-amber-200',
      };
    case 'acting_leader':
      return {
        label: t(lang, 'guildRoleActingLeader'),
        cls: 'bg-red-500/20 border-red-400/55 text-red-200',
      };
    case 'admin':
      return {
        label: t(lang, 'guildRoleAdmin'),
        cls: 'bg-sky-500/20 border-sky-400/50 text-sky-200',
      };
    default:
      return {
        label: t(lang, 'guildRoleMember'),
        cls: 'bg-black/45 border-white/20 text-zinc-200',
      };
  }
}

export const MemberBannerCard: React.FC<MemberBannerCardProps> = ({
  member,
  guildTag,
  isSelf,
  language,
  availableActions,
  onLike,
  likingBusy = false,
  onAction,
}) => {
  const [copied, setCopied] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const rank = getRankFromPoints(member.rankPoints ?? 0);
  const roleBadge = getRoleBadgeStyle(member.role, language);
  const formattedPid = formatPlayerId(member.playerId);

  const handleCopyId = async () => {
    audioEngine.playClick();
    try {
      await navigator.clipboard.writeText(stripPlayerId(member.playerId));
    } catch {
      // Ignore clipboard failure
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const actionLabel = (
    action: 'promote_admin' | 'demote_member' | 'set_acting_leader' | 'clear_acting_leader' | 'transfer_ownership' | 'kick',
  ) => {
    switch (action) {
      case 'promote_admin':
        return t(language, 'guildActionPromoteAdmin');
      case 'demote_member':
        return t(language, 'guildActionDemoteMember');
      case 'set_acting_leader':
        return t(language, 'guildActionSetActing');
      case 'clear_acting_leader':
        return t(language, 'guildActionClearActing');
      case 'transfer_ownership':
        return t(language, 'guildActionTransfer');
      case 'kick':
        return t(language, 'guildActionKick');
    }
  };

  return (
    <div
      data-testid={`guild-member-card-${member.userId}`}
      className="relative overflow-visible rounded-2xl border border-white/15 bg-[#0e1015] shadow-md"
    >
      {/* Background Banner Layer stretched behind content */}
      <ProfileBackgroundLayer
        backgroundId={member.equippedBackground}
        variant="card"
        scrim
        className="absolute inset-0 rounded-2xl"
      />

      <div className="relative z-10 px-3 sm:px-4 py-2.5 sm:py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-4">
        {/* Left: Avatar + Nickname + Metadata */}
        <div className="flex items-center gap-3 min-w-[180px] flex-1">
          <PlayerAvatar
            avatarId={member.avatar}
            customAvatarUrl={member.customAvatarUrl}
            frameId={member.frame}
            username={member.username}
            size="md"
            online={member.online}
          />

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-display text-sm sm:text-base font-black text-[#f8f5ee] truncate drop-shadow-sm">
                {guildTag ? `[${guildTag}] ` : ''}
                {member.username}
              </span>
              {isSelf && (
                <span className="px-1.5 py-0.5 rounded bg-amber-400 text-[#090a0d] text-[9px] font-black uppercase">
                  {t(language, 'youBadge')}
                </span>
              )}
              <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${roleBadge.cls}`}>
                {roleBadge.label}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#e6dbc7]">
              <span className="font-mono-tabular font-black text-amber-300">LV.{member.level}</span>

              <span className="inline-flex items-center gap-1 font-mono-tabular font-semibold">
                <Zap className="w-3 h-3 text-amber-300" />
                {member.activityPoints.toLocaleString()} XP
              </span>

              <span className="inline-flex items-center gap-1 font-mono-tabular font-semibold">
                <ThumbsUp className="w-3 h-3 text-sky-300" />
                <span data-testid={`member-likes-${member.userId}`}>{member.likesCount}</span>
              </span>

              <span className="inline-flex items-center gap-1 font-mono-tabular text-zinc-200/90">
                <span>ID: {formattedPid}</span>
                <button
                  type="button"
                  aria-label={`${t(language, 'copyId')} ${formattedPid}`}
                  onClick={() => void handleCopyId()}
                  className="p-0.5 rounded hover:bg-white/15 text-amber-200 cursor-pointer transition-colors"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-300" /> : <Copy className="w-3 h-3" />}
                </button>
              </span>
            </div>
          </div>
        </div>

        {/* Right: Rank Icon ONLY (NO tier text) + Like Button + Manager Menu */}
        <div className="flex items-center gap-2 shrink-0 ml-auto">
          {!isSelf && onLike && (
            <button
              type="button"
              disabled={Boolean(member.likedByMe) || likingBusy}
              onClick={() => {
                audioEngine.playClick();
                onLike(member.userId);
              }}
              aria-label={member.likedByMe ? t(language, 'likedBtn') : `${t(language, 'likeBtn')} ${member.username}`}
              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold flex items-center gap-1 transition-colors ${
                member.likedByMe
                  ? 'bg-sky-500/20 border-sky-300/45 text-sky-200 cursor-default'
                  : 'bg-black/50 hover:bg-sky-500/25 border-white/20 text-[#f8f5ee] cursor-pointer'
              }`}
            >
              <ThumbsUp className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {member.likedByMe ? t(language, 'likedBtn') : t(language, 'likeBtn')}
              </span>
            </button>
          )}

          {/* Rank Shield Icon ONLY (accessible label/title without visible rank tier name text) */}
          <div
            title={rank.label}
            aria-label={rank.label}
            className="w-10 h-10 rounded-xl bg-black/55 border border-amber-300/35 flex items-center justify-center shadow-inner"
          >
            <RankShieldIcon tier={rank.tier} className="w-6 h-6" />
          </div>

          {availableActions.length > 0 && onAction && (
            <div className="relative">
              <button
                type="button"
                aria-label={`Manage ${member.username}`}
                onClick={() => {
                  audioEngine.playClick();
                  setMenuOpen((o) => !o);
                }}
                className="w-9 h-9 rounded-xl bg-black/55 hover:bg-black/75 border border-white/20 flex items-center justify-center text-[#f4f1ea] cursor-pointer transition-colors"
              >
                <MoreVertical className="w-4 h-4" />
              </button>

              {menuOpen && (
                <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-[#13161f] border border-amber-400/35 shadow-2xl p-1.5 z-30 space-y-1">
                  {availableActions.map((act) => (
                    <button
                      key={act}
                      type="button"
                      onClick={() => {
                        audioEngine.playClick();
                        setMenuOpen(false);
                        onAction(member, act);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        act === 'kick' || act === 'transfer_ownership'
                          ? 'text-red-300 hover:bg-red-500/20'
                          : 'text-[#f4f1ea] hover:bg-white/10'
                      }`}
                    >
                      {actionLabel(act)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
