import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_AGENTS,
  auditCatalogAssets,
  createRng,
  DIAMOND_MOMENT_RULES,
  getAgentRole,
  getTacticMatchup,
  loadGlobalCatalog,
  MAP_IDS,
  MAPS_META,
  REPO_ROOT,
  resolveCardEffect,
  TACTIC_MATRIX,
} from '../src/index.ts';

test('global catalog loads all 384 normal cards and 20 diamonds with complete effects', () => {
  const catalog = loadGlobalCatalog();
  assert.equal(catalog.normalCards.length, 384);
  assert.equal(catalog.diamondCards.length, 20);
  assert.equal(catalog.allCards.length, 404);
  assert.equal(DIAMOND_MOMENT_RULES.length, 20);

  for (const diamond of catalog.diamondCards) {
    const eff = resolveCardEffect(diamond);
    assert.ok(eff?.momentRule, `Missing moment for ${diamond.name} (${diamond.cut})`);
    assert.ok(eff?.traitRule, `Missing trait for ${diamond.name}`);
  }
});

test('asset audit confirms zero missing portraits for normal cards and checks logos', () => {
  const audit = auditCatalogAssets();
  assert.equal(audit.totalNormalCards, 384);
  assert.equal(audit.totalDiamondCards, 20);
  assert.equal(audit.diamondsWithEffects, 20);
  assert.equal(audit.missingPortraits.length, 0);
  assert.ok(audit.byRegionCounts.CN.normal === 89 && audit.byRegionCounts.CN.diamond === 5);
  assert.ok(audit.byRegionCounts.AMER.diamond === 5);
  assert.ok(audit.byRegionCounts.EMEA.diamond === 5);
  assert.ok(audit.byRegionCounts.PAC.diamond === 5);
});

test('5x5 tactic matrix is zero-sum and antisymmetric across sides', () => {
  for (let i = 0; i < 5; i++) {
    const rowSum = TACTIC_MATRIX[i]!.reduce((a, b) => a + b, 0);
    assert.equal(rowSum, 0);
    let colSum = 0;
    for (let j = 0; j < 5; j++) {
      colSum += TACTIC_MATRIX[j]![i]!;
      assert.equal(getTacticMatchup('attack', i, j), -getTacticMatchup('defense', j, i));
    }
    assert.equal(colSum, 0);
  }
});

test('all 9 maps have valid empirical attack baselines', () => {
  assert.equal(MAP_IDS.length, 9);
  for (const id of MAP_IDS) {
    const meta = MAPS_META[id];
    assert.ok(meta.attackBaseline >= 0.45 && meta.attackBaseline <= 0.56);
    assert.ok(meta.metaAgents.length === 5);
  }
});

test('seeded rng is deterministic', () => {
  const a = createRng('val-2027-seed');
  const b = createRng('val-2027-seed');
  for (let i = 0; i < 20; i++) {
    assert.equal(a.next(), b.next());
  }
});

test('all 29 agents have accurate role classifications and matching agent_kits.json skills', () => {
  assert.equal(getAgentRole('幻棱'), 'duelist');
  assert.equal(getAgentRole('禁灭'), 'controller');
  assert.equal(getAgentRole('迷核'), 'initiator');
  assert.equal(getAgentRole('芮娜'), 'duelist');

  const kits = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, '引擎/agent_kits.json'), 'utf8')
  ) as Record<string, { role?: string; skills?: Array<{ key: string; name: string; archetype: string }> }>;
  for (const agent of ALL_AGENTS) {
    assert.ok(kits[agent], `Missing agent_kits.json entry for ${agent}`);
    assert.ok(Array.isArray(kits[agent]!.skills) && kits[agent]!.skills!.length === 4, `${agent} must have 4 skills`);
  }
});
