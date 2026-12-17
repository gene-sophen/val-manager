import { ActiveSquadView } from '../components/roster/ActiveSquadView';
import { StarterDraftView } from '../components/roster/StarterDraftView';
import { TransferWindowView } from '../components/roster/TransferWindowView';
import type { SeasonView } from '../types';

interface RosterWorkbenchProps {
  season: SeasonView;
  busy: boolean;
  onSaveDraft: (packIndex: number, cardIds: string[]) => Promise<void>;
  onConfirmStarter: (packIndex: number, cardIds: string[]) => Promise<void>;
  onConfirmTransfer: (cardIds: string[]) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function RosterWorkbench({
  season,
  busy,
  onSaveDraft,
  onConfirmStarter,
  onConfirmTransfer,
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
      />
    );
  }

  return <ActiveSquadView season={season} />;
}
