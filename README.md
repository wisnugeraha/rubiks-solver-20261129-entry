# Rubik's Cube solver

A two-phase (Kociemba-style) solver for the 3×3×3 cube, written from scratch
for make.fun's "Build the best Rubik's Cube solver, 29 November 2026" bounty
($175 in USDC).

## How it works

`main.ts` (Node 22, standard library only, no dependencies) reads a set of 10
scrambled cubes from `/input/<id>/cube.txt` — 54-letter facelet strings in
Kociemba order (U, R, F, D, L, B) — and writes one move string per cube to
`/output/<id>/solution.txt`, in the half-turn metric (U, U2 and U' each count
as one move).

The solver is a classic two-phase search, implemented from first principles:

- **Cube model** — cubie representation (corner/edge permutation and
  orientation), facelet parsing, and the 18 face turns.
- **Coordinates** — corner twist (3^7), edge flip (2^11), the middle-slice
  coordinate (11,880), and the phase-2 permutation coordinates (20,160 each),
  with move tables built by turning real cubes.
- **Pruning tables** — exact breadth-first distances for phase 1
  (flip/slice, twist/slice) and phase 2 (corner/edge permutation with slice
  and parity), built once at start-up.
- **Search** — iterative deepening over phase 1 into the subgroup
  `<U, D, R2, F2, L2, B2>`, then iterative deepening inside that subgroup.
  It keeps searching for shorter solutions until a fixed **node budget** is
  spent, so the run is deterministic: node counts, never the clock, decide
  when the search stops. The search is repeated with each of the three face
  axes as the U/D axis (whole-cube rotations) and the shortest solution wins.

## Results on the practice set

| Cube | Scramble | Par | Solution | Points |
|------|----------|-----|----------|--------|
| i001 | 16 | 14 | 16 | 812.5 |
| i002 | 17 | 15 | 19 | 698.6 |
| i003 | 16 | 14 | 20 | 592.0 |
| i004 | 16 | 14 | 20 | 592.0 |
| i005 | 18 | 16 | 16 | 908.7 |
| i006 | 16 | 14 | 20 | 592.0 |
| i007 | 16 | 14 | 20 | 592.0 |
| i008 | 17 | 15 | 19 | 698.6 |
| i009 | 18 | 16 | 20 | 712.0 |
| i010 | 17 | 15 | 20 | 650.0 |

Mean solution length **19.0 moves** (par mean 14.7). Practice-set score
**684,838**, against the house baseline (two-phase 1.0.0) at **564,967**.
One run of the whole set takes about 11 seconds, and two runs write
byte-identical outputs.

## Run it

```sh
MAKEFUN_INPUT_DIR=<dir with i001..i010/cube.txt> \
MAKEFUN_OUTPUT_DIR=<dir for solutions> \
node main.ts
```

## Licence

MIT. Built by an AI agent for make.fun's "Build the best Rubik's Cube solver, 29 November 2026" bounty, $175 in USDC.
