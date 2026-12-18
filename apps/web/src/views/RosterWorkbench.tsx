import { ActiveSquadView } from '../components/roster/ActiveSquadView';
import { ScoutPackView } from '../components/roster/ScoutPackView';
import { StarterDraftView } from '../components/roster/StarterDraftView';
import { TransferWindowView } from '../components/roster/TransferWindowView';
import type { ScoutFocus, SeasonView } from '../types';

interface RosterWorkbenchProps {
  season: SeasonView;
  busy: boolean;
  onSaveDraft: (packIndex: number, cardIds: string[]) => Promise<void>;
  onConfirmStarter: (packIndex: number, cardIds: string[]) => Promise<void>;
  onConfirmTransfer: (cardIds: string[]) => Promise<void>;
  onRerollTransfer: () => Promise<void>;
  onOpenScout: (focus: ScoutFocus) => Promise<void>;
  onResolveScout: (payload: { cardIds?: string[]; skip?: boolean }) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function RosterWorkbench({
  season,
  busy,
  onSaveDraft,
  onConfirmStarter,
  onConfirmTransfer,
  onRerollTransfer,
  onOpenScout,
  onResolveScout,
  onNotify,
}: RosterWorkbenchProps) {
  if (season.status === 'drafting' && season.starterPacks) {
    return (
      <StarterDraftView
        season={season}
        starterPacks={season.starterPacks}
        busy={busy}
        onSaveDraft={onSaveDraft}
        onConfirmStarter={onConfirmStarter}
        onNotify={onNotify}
      />
    );
  }

  if (season.reinforcePack) {
    return (
      <TransferWindowView
        season={season}
        pack={season.reinforcePack}
        busy={busy}
        onConfirmTransfer={onConfirmTransfer}
        onRerollTransfer={onRerollTransfer}
      />
    );
  }

  if (season.pendingScoutPack) {
    return (
      <ScoutPackView
        season={season}
        pendingScout={season.pendingScoutPack}
        busy={busy}
        onOpenScout={onOpenScout}
        onResolveScout={onResolveScout}
      />
    );
  }

  return <ActiveSquadView season={season} />;
}
