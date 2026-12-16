import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '@val-manager/shared';

export interface TacticalProfileV6 {
  holdHomes: string[];
  mid: string;
  sites: Record<
    string,
    {
      main: string[];
      alternate: string[];
      defense: string[];
    }
  >;
  links?: string[];
  features?: string[];
}

export interface AscentV6BalanceProfile {
  holdHomes: string[];
  guards: Record<string, string[]>;
}

export const ASCENT_V6_TACTICAL_PROFILE: TacticalProfileV6 = {
  holdHomes: ['a_site', 'a_heaven', 'mid_bottom', 'b_site', 'market'],
  mid: 'mid',
  sites: {
    A: {
      main: ['a_main', 'a_lobby', 'a_site'],
      alternate: ['mid_top', 'mid', 'a_short', 'a_site'],
      defense: ['a_site', 'a_heaven', 'ct_a'],
    },
    B: {
      main: ['b_main', 'b_lobby', 'b_site'],
      alternate: ['mid_top', 'mid', 'mid_bottom', 'market', 'b_site'],
      defense: ['b_site', 'market', 'b_back', 'ct_b'],
    },
  },
  links: [
    't_spawn a_main',
    't_spawn mid_top',
    't_spawn b_main',
    'a_heaven ct_a',
    'ct_a ct_spawn',
    'market ct_b',
    'b_back ct_b',
    'ct_b ct_spawn',
  ],
  features: ['destructible-door', 'mid-control'],
};

export const ASCENT_V6_BALANCE_PROFILE: AscentV6BalanceProfile = {
  holdHomes: ['a_site', 'a_heaven', 'mid_bottom', 'b_site', 'market'],
  guards: {
    a_site: ['a_main', 'a_short'],
    a_heaven: ['a_main', 'a_short'],
    mid_bottom: ['mid', 'mid_top'],
    market: ['mid_bottom', 'b_main'],
    b_site: ['b_main', 'market'],
  },
};

/**
 * Upgrades legacy ascent-combat-v5.json into the exact unified spatialVersion=6
 * schema shared by the other 8 maps, eliminating all map-id special branches.
 */
export function loadAscentAsV6(rootDir = REPO_ROOT): {
  combat: Record<string, unknown>;
  geometry: Record<string, unknown>;
} {
  const combatRaw = JSON.parse(
    fs.readFileSync(path.join(rootDir, '引擎/maps/ascent-combat-v5.json'), 'utf8')
  ) as Record<string, unknown>;
  const geometryRaw = JSON.parse(
    fs.readFileSync(path.join(rootDir, '引擎/maps/ascent-geometry-v5.json'), 'utf8')
  ) as Record<string, unknown>;

  const combat: Record<string, unknown> = {
    ...combatRaw,
    id: 'ascent',
    spatialVersion: 6,
    layoutVersion: 'ascent-v6-unified',
    viewBounds: { x: 60, y: 52, width: 840, height: 840 },
    tacticalProfile: ASCENT_V6_TACTICAL_PROFILE,
    balanceProfile: ASCENT_V6_BALANCE_PROFILE,
    features: ASCENT_V6_TACTICAL_PROFILE.features,
    mechanismStatus: 'ascent-doors-v6-unified',
  };

  return { combat, geometry: geometryRaw };
}
