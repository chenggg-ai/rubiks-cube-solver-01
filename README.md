# Rubik's Cube Solver — make.fun rubiks-cube-solver-01

A Node 22 (stdlib only) solver for the 3x3x3 Rubik's Cube that answers 10
scrambled cubes in one run, well inside the 60 s wall budget.

## How it works

Herbert Kociemba's two-phase algorithm (`cube.mjs` / `twophase.mjs`, the
cubejs 1.3.2 port shipped in the competition kit's baseline, MIT — see
LICENSE and NOTICE), run on **six variants** of each cube, keeping the
shortest solution:

- the cube as given, under each of the three choices of U/D axis
  (whole-cube rotations; the two-phase subgroup depends on the axis), and
- the inverse cube under the same three axes (solving the inverse with
  moves S means the original is solved by inverse(S)).

Every search is bounded by a **node count** (2,000,000 per variant), never
by the clock, so two runs write byte-identical outputs. A variant that finds
nothing inside its budget is retried once with a larger budget; if every
variant fails, a first-solution search is the deterministic fallback, so
every instance is always answered in the stated format.

## Results (practice set)

| solver | score | avg moves |
| --- | --- | --- |
| this entry | **706,600** | 19.1 |
| house baseline (two-phase 1.0.0) | 585,405 | 21.8 |

## Run

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `<input>/<id>/cube.txt` (54-letter Kociemba facelet string) and writes
`<output>/<id>/solution.txt` (space-separated moves, half-turn metric).
