# Two-phase Rubik's Cube solver with exact phase-1 tables

An entry for the make.fun competition "Build the best Rubik's Cube solver, 29 November 2026".

`main.ts` reads every `/input/<id>/cube.txt` (54 facelets, order U R F D L B), and writes the shortest
solution it finds to `/output/<id>/solution.txt` in face-turn metric (`U`, `U2`, `U'` ...).
Node 22, no dependencies, nothing downloaded: every table is built when the program starts.

## How it works

- **Cubie model and coordinates** written from scratch: corner twist, edge flip, slice-edge placement,
  corner permutation and U/D-edge permutation, with move tables for each.
- **Exact phase-1 distance table**: flip and slice positions are reduced by the 16 symmetries that keep
  the U-D axis (64,430 classes), combined with corner twist: 140.9 million entries, built breadth-first
  at start-up.
- **Six searches per cube**: the cube, seen along each of its three axes, and its inverse. Phase-1 paths of
  every length are tried in all six before going one move deeper, so the shortest total wins.
- **Extra pruning** inside phase 1: a corner (permutation x twist) distance table, and the phase-1 distance
  of the two other axes, both lower bounds on the moves any solution still needs.
- **Phase 2** is bounded by the best length found so far minus one, so every hit is an improvement.
- **Work budget, not time**: the whole set shares a fixed node budget. Every cube is deepened together
  first; the rest goes, one level at a time, to the cube whose solution is still longest. Cubes already at
  14 moves (the lowest possible par) stop early. No clock is read, so two runs give byte-identical output.
- Every solution is replayed on the cube before it is written.

## Results on the practice set

| | score | mean moves |
|---|---|---|
| two-phase 1.0.0 (house baseline) | 564,967 | 21.8 |
| this solver | 828,887 | 16.6 |

On 50 more random 16-18 move scrambles (five sets of ten, fixed seed) the solver averaged 799,408 and
17.6 moves against the baseline's 591,382 and 21.7. One run of ten cubes takes about 20 s on one core and
peaks near 350 MB.

## Run locally

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

License: MIT.
