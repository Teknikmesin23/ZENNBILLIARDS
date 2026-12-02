import React, { useEffect, useState } from 'react';
import { Trophy, X } from 'lucide-react';
import { isRealRegisteredPlayer } from '../game/location.ts';
import { audioEngine } from '../services/audio.ts';
import { fetchSupabaseLeaderboard } from '../services/supabase.ts';
import { fetchSupabaseFriends } from '../services/supabaseFriends.ts';
import { t, type Language } from '../services/i18n.ts';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { RankBadge } from './RankBadge.tsx';

interface RankingEntry {
  uid: string;
  playerId: string;
  username: string;
  authProvider?: 'google' | 'email' | 'guest';
  avatar: string;
  customAvatarUrl?: string;
  frame: string;
  level: number;
  rating: number;
  rankPoints?: number;
  wins: number;
  losses: number;
  matches: number;
  online: boolean;
}

interface LeaderboardModalProps {
  currentUid: string;
  language?: Language;
  token: string;
  isSupabaseAccount?: boolean;
  onClose: () => void;
}

export const LeaderboardModal: React.FC<LeaderboardModalProps> = ({
  currentUid,
  language = 'en',
  isSupabaseAccount = false,
  onClose,
}) => {
  const isId = language === 'id';
  const [scope, setScope] = useState<'global' | 'weekly' | 'monthly' | 'friends'>('global');
  const [rankings, setRankings] = useState<RankingEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const load = async () => {
      if (!isSupabaseAccount) {
        if (active) {
          setRankings([]);
          setLoading(false);
        }
        return;
      }

      const sbEntries = await fetchSupabaseLeaderboard(40).catch(() => []);
      if (!active) return;

      let filtered = sbEntries.filter((entry) => isRealRegisteredPlayer(entry));
      if (scope === 'friends') {
        const friendList = await fetchSupabaseFriends(currentUid).catch(() => []);
        if (!active) return;
        const acceptedIds = new Set(
          friendList.filter((f) => f.status === 'accepted').map((f) => f.player.uid),
        );
        acceptedIds.add(currentUid);
        filtered = filtered.filter((entry) => acceptedIds.has(entry.uid));
      }

      setRankings(filtered.slice(0, 30));
      setLoading(false);
    };
    void load();
    return () => {
      active = false;
    };
  }, [scope, isSupabaseAccount, currentUid]);

  const scopes: Array<{ id: 'global' | 'weekly' | 'monthly' | 'friends'; label: string }> = [
    { id: 'global', label: 'Global' },
    { id: 'weekly', label: isId ? 'Mingguan' : 'Weekly' },
    { id: 'monthly', label: isId ? 'Bulanan' : 'Monthly' },
    { id: 'friends', label: t(language, 'friends') },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t(language, 'leaderboard')}
        className="w-full max-w-2xl zenn-modal-shell liquid-metal-border glass-panel mafia-texture-surface text-[#f4f1ea]"
      >
        <div className="flex items-center justify-between gap-2 px-3.5 sm:px-6 pt-4 sm:pt-5 pb-3.5 border-b border-white/10 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <Trophy className="w-5 h-5 text-amber-400 shrink-0" />
              <h2 className="font-display text-lg sm:text-xl font-black text-[#f8f5ee] truncate">{t(language, 'leaderboard')}</h2>
            </div>
            <p className="text-[11px] text-[#a69a87] mt-0.5 truncate">{t(language, 'realPlayersOnlyNote')}</p>
          </div>
          <button
            type="button"
            aria-label={isId ? 'Tutup Peringkat' : 'Close Leaderboard'}
            onClick={onClose}
            className="w-9 h-9 rounded-full neu-inset text-zinc-300 hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-3.5 sm:px-6 pt-3 shrink-0">
          <div className="grid grid-cols-2 min-[380px]:grid-cols-4 gap-1.5 zenn-segmented-track">
            {scopes.map((s) => (
              <button
                key={s.id}
                type="button"
                data-selected={scope === s.id ? 'true' : 'false'}
                onClick={() => {
                  audioEngine.playClick();
                  setScope(s.id);
                }}
                className="zenn-option-pill py-2 px-1 text-xs font-bold cursor-pointer truncate text-center"
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div className="zenn-modal-body px-3.5 sm:px-6 py-3.5 sm:py-4 space-y-2.5">
          {loading ? (
            <div className="text-xs text-[#a69a87] py-8 text-center">
              {isId ? 'Memuat peringkat...' : 'Loading rankings...'}
            </div>
          ) : rankings.length === 0 ? (
            <div className="text-xs text-[#a69a87] py-10 text-center rounded-2xl neu-inset px-4">
              {t(language, 'noRealLeaderboard')}
            </div>
          ) : (
            rankings.map((entry, idx) => {
              const winRate = entry.matches > 0 ? Math.round((entry.wins / entry.matches) * 100) : 0;
              const isMe = entry.uid === currentUid;
              return (
                <div
                  key={entry.uid}
                  data-selected={isMe ? 'true' : 'false'}
                  className="zenn-option-card flex items-center justify-between p-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-7 text-center font-mono-tabular font-bold text-sm shrink-0 ${
                        idx === 0
                          ? 'text-amber-300'
                          : idx === 1
                            ? 'text-zinc-300'
                            : idx === 2
                              ? 'text-amber-500'
                              : 'text-zinc-500'
                      }`}
                    >
                      #{idx + 1}
                    </span>
                    <PlayerAvatar
                      avatarId={entry.avatar}
                      customAvatarUrl={entry.customAvatarUrl}
                      frameId={entry.frame}
                      username={entry.username}
                      size="sm"
                      online={entry.online}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-[#f4f1ea] truncate">
                          {entry.username}{' '}
                          {isMe && <span className="text-xs text-amber-300">({isId ? 'Anda' : 'You'})</span>}
                        </span>
                        <RankBadge rankPoints={entry.rankPoints ?? 0} size="xs" language={language} />
                      </div>
                      <div className="text-[11px] font-mono-tabular text-[#a69a87]">
                        {entry.wins}W / {entry.losses}L · {winRate}%
                      </div>
                    </div>
                  </div>
                  <div className="text-right font-mono-tabular shrink-0 pl-2">
                    <div className="text-sm font-extrabold text-amber-300">
                      {(entry.rankPoints ?? 0) > 0 ? `${entry.rankPoints} RP` : `${entry.wins}`}
                    </div>
                    <div className="text-[10px] text-[#8c816f]">
                      {(entry.rankPoints ?? 0) > 0 ? 'RANKED' : isId ? 'MENANG' : 'WINS'}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
