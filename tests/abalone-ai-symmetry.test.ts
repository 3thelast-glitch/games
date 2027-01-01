import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyAbalone,
  abaloneLegalMoves,
} from '../packages/games/abalone/rules.ts';
import {
  createAbalone,
  abalonePosition,
  hexKey,
  DIRECTIONS,
  type AbaloneMove,
  type AbaloneState,
  type Hex,
} from '../packages/games/abalone/state.ts';
import { chooseAbaloneExpertMove } from '../packages/games/abalone/ai.ts';
import { moveInfos } from '../packages/games/abalone/tactics.ts';

/**
 * Symmetry expansion of Astra's 13 Abalone fixtures (his acceptance
 * requirement: 312/312). Each fixture is expanded by the 12 dihedral
 * transforms of the hex board (6 rotations × reflection) crossed with
 * the colour swap (owners, side to move and captured counts flipped)
 * = 24 transforms, and the fixture's own property class is asserted on
 * every transformed position:
 * - the legal move count equals the fixture's count;
 * - certificates (AB02/08/09/10/11): the setup move is legal, the
 *   opponent reply count matches, every reply is listed, and every
 *   listed response is legal and ejecting;
 * - bad-move maps (AB03/04/05/06/13): in allow mode every legal move
 *   is required or mapped bad (and no required move is mapped bad),
 *   and every bad move allows a listed ejecting reply;
 * - chooser picks at depth 3, with the base file's settings: allow
 *   fixtures pick inside the listed set, reject fixtures pick outside
 *   it. AB02 keeps the base file's treatment — no raw pick is asserted
 *   (see the header of tests/abalone-ai.test.ts); its certificate is
 *   the asserted property.
 *
 * All 24 transforms are faithful for all 13 fixtures: the dihedral
 * group and the colour swap are exact symmetries of the rules engine
 * (legality, ejections, counts), and the chooser's depth-3 root scores
 * are full-window, so a fixture whose required move is the unique
 * argmax transforms exactly. No case had to be dropped: the final
 * test asserts the executed count is the full 13 × 24 = 312.
 */

const data = JSON.parse(
  readFileSync(new URL('./fixtures/abalone-tactics.json', import.meta.url), 'utf8'),
) as any;

const key = (m: AbaloneMove) =>
  `${m.marbles.map(hexKey).sort().join('|')}#${m.direction}`;

/** Astra token: digit pairs (q+4)(r+4) concatenated + ':' + direction. */
const tokenToKey = (token: string): string => {
  const [cells, dir] = token.split(':');
  const marbles: Hex[] = [];
  for (let i = 0; i < cells.length; i += 2)
    marbles.push([Number(cells[i]) - 4, Number(cells[i + 1]) - 4] as unknown as Hex);
  return `${marbles.map(hexKey).sort().join('|')}#${dir}`;
};
const tokenToMove = (token: string): AbaloneMove => {
  const [cells, dir] = tokenToKey(token).split('#');
  return {
    marbles: cells.split('|').map((c) => c.split(',').map(Number) as unknown as Hex),
    direction: Number(dir),
  };
};

function buildState(fx: any): AbaloneState {
  const s = createAbalone();
  s.board = {};
  fx.black.forEach((p: number[], i: number) => (s.board[hexKey(p as unknown as Hex)] = { owner: 1, id: `B${i}` }));
  fx.white.forEach((p: number[], i: number) => (s.board[hexKey(p as unknown as Hex)] = { owner: 0, id: `W${i}` }));
  s.turn = fx.toMove === 'B' ? 1 : 0;
  s.captured = [fx.ejectionsBy.W, fx.ejectionsBy.B];
  s.ply = fx.ply;
  s.pliesSinceEjection = fx.pliesSinceEjection;
  s.positions = [abalonePosition(s)];
  s.lastMove = [];
  s.winner = null;
  s.drawReason = null;
  return s;
}

const listedKeys = (fx: any): string[] =>
  (fx.moves ?? []).map((m: any) => {
    const dir = data.directions.findIndex(
      (d: number[]) => d[0] === m.delta[0] && d[1] === m.delta[1],
    );
    return `${(m.from as number[][]).map((c) => hexKey(c as unknown as Hex)).sort().join('|')}#${dir}`;
  });

const findByKey = (state: AbaloneState, k: string): AbaloneMove | undefined =>
  abaloneLegalMoves(state).find((m) => key(m) === k);

// ------------------------------------------------------------- transforms

type Pt = readonly [number, number];
const rot60 = ([q, r]: Pt): Pt => [-r, q + r];
const reflect = ([q, r]: Pt): Pt => [r, q];
const rotK = (p: Pt, k: number): Pt => {
  let out = p;
  for (let i = 0; i < k; i++) out = rot60(out);
  return out;
};

interface Transform {
  name: string;
  f: (p: Pt) => Pt;
  swap: boolean;
}

const TRANSFORMS: Transform[] = [];
for (const swap of [false, true])
  for (let k = 0; k < 6; k++) {
    TRANSFORMS.push({ name: `rot${k * 60}${swap ? '+swap' : ''}`, f: (p) => rotK(p, k), swap });
    TRANSFORMS.push({
      name: `rot${k * 60}refl${swap ? '+swap' : ''}`,
      f: (p) => rotK(reflect(p), k),
      swap,
    });
  }

function transformMove(move: AbaloneMove, t: Transform): AbaloneMove {
  const delta = DIRECTIONS[move.direction];
  const nd = t.f([delta[0], delta[1]]);
  const direction = DIRECTIONS.findIndex((d) => d[0] === nd[0] && d[1] === nd[1]);
  return {
    marbles: move.marbles.map((m) => {
      const [q, r] = t.f([m[0], m[1]]);
      return [q, r] as unknown as Hex;
    }),
    direction,
  };
}

function transformState(state: AbaloneState, t: Transform): AbaloneState {
  const s = createAbalone();
  s.board = {};
  for (const [k, m] of Object.entries(state.board)) {
    const [q, r] = k.split(',').map(Number);
    const [nq, nr] = t.f([q, r]);
    s.board[hexKey([nq, nr] as unknown as Hex)] = {
      owner: (t.swap ? m.owner ^ 1 : m.owner) as 0 | 1,
      id: m.id,
    };
  }
  s.turn = (t.swap ? state.turn ^ 1 : state.turn) as 0 | 1;
  s.captured = t.swap
    ? [state.captured[1], state.captured[0]]
    : [state.captured[0], state.captured[1]];
  s.ply = state.ply;
  s.pliesSinceEjection = state.pliesSinceEjection;
  s.positions = [abalonePosition(s)];
  s.lastMove = [];
  s.winner = null;
  s.drawReason = null;
  return s;
}

const transformKey = (k: string, t: Transform): string => {
  const [cells, dir] = k.split('#');
  const move: AbaloneMove = {
    marbles: cells.split('|').map((c) => c.split(',').map(Number) as unknown as Hex),
    direction: Number(dir),
  };
  return key(transformMove(move, t));
};

// ------------------------------------------------------------- assertions

let executedChecks = 0;

function assertFixtureUnderTransform(fx: any, t: Transform): void {
  const label = `${fx.id}/${t.name}`;
  const state = transformState(buildState(fx), t);

  assert.equal(abaloneLegalMoves(state).length, fx.legalMoveCount, `${label} legal count`);

  if (fx.certificates) {
    for (const cert of fx.certificates) {
      const first = findByKey(state, transformKey(tokenToKey(cert.first), t));
      assert.ok(first, `${label} setup move legal`);
      const after = applyAbalone(state, first!);
      const replies = abaloneLegalMoves(after);
      assert.equal(replies.length, cert.opponentLegalReplies, `${label} reply count`);
      const listed = new Map<string, string[]>(
        cert.everyReplyAndAllEjectingResponses.map(([r, res]: [string, string[]]) => [
          transformKey(tokenToKey(r), t),
          res.map((rk) => transformKey(tokenToKey(rk), t)),
        ]),
      );
      for (const reply of replies) {
        const responses = listed.get(key(reply));
        assert.ok(responses, `${label} reply ${key(reply)} listed`);
        const afterReply = applyAbalone(after, reply);
        const infos = moveInfos(afterReply);
        assert.ok(
          responses!.some((rk) => infos.find((i) => key(i.move) === rk)?.ejected),
          `${label} reply ${key(reply)} has a legal ejecting response`,
        );
      }
    }
  }

  if (fx.losingReplyByBadMove) {
    const bad = new Map<string, string[]>(
      Object.entries(fx.losingReplyByBadMove).map(([k, v]) => [
        transformKey(tokenToKey(k), t),
        (v as string[]).map((rk) => transformKey(tokenToKey(rk), t)),
      ]),
    );
    if (fx.requiredSetMode === 'allow') {
      const listed = listedKeys(fx).map((k) => transformKey(k, t));
      for (const move of abaloneLegalMoves(state))
        assert.ok(
          listed.includes(key(move)) || bad.has(key(move)),
          `${label} move ${key(move)} is required or mapped bad`,
        );
      for (const k of bad.keys())
        assert.ok(!listed.includes(k), `${label} required move not in bad map`);
    }
    for (const [badKey, replies] of bad) {
      const badMove = findByKey(state, badKey);
      assert.ok(badMove, `${label} bad move ${badKey} legal`);
      const after = applyAbalone(state, badMove!);
      const infos = moveInfos(after);
      assert.ok(
        replies.some((rk) => infos.find((i) => key(i.move) === rk)?.ejected),
        `${label} bad move ${badKey} allows a listed ejecting reply`,
      );
    }
  }

  if (fx.requiredSetMode === 'allow' && fx.id !== 'AB02') {
    const pick = chooseAbaloneExpertMove(state, 'hard', { maxDepth: 3, budgetMs: 120_000 });
    assert.ok(pick, `${label} pick exists`);
    const listed = listedKeys(fx).map((k) => transformKey(k, t));
    assert.ok(listed.includes(key(pick!)), `${label} pick ${key(pick!)} in required set`);
  }
  if (fx.requiredSetMode === 'reject') {
    const pick = chooseAbaloneExpertMove(state, 'hard', { maxDepth: 3, budgetMs: 120_000 });
    assert.ok(pick, `${label} pick exists`);
    const listed = listedKeys(fx).map((k) => transformKey(k, t));
    assert.ok(!listed.includes(key(pick!)), `${label} pick ${key(pick!)} avoids rejected move`);
  }

  executedChecks++;
}

for (const fx of data.fixtures) {
  test(`${fx.id}: property class holds under all 24 symmetry transforms`, () => {
    for (const t of TRANSFORMS) assertFixtureUnderTransform(fx, t);
  });
}

test('symmetry expansion executed the full 13 x 24 = 312 checks', () => {
  assert.equal(executedChecks, 312);
});
