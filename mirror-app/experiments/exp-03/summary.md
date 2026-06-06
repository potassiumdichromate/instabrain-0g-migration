# Exp-03: Tag Vocabulary Sweep Results

Estimated cost: $0.460


## Overall (F1 sorted within each mode)

| Run | Mode | Vocab size | TP | FP | FN | Precision | Recall | F1 |
|---|---|---|---|---|---|---|---|---|
| V0_Control__pro | relaxed | 22 | 13 | 11 | 2 | 0.542 | 0.867 | 0.667 |
| V3_Ultra_7__pro | relaxed | 7 | 13 | 11 | 2 | 0.542 | 0.867 | 0.667 |
| V1_Minimal_12__pro | relaxed | 12 | 12 | 10 | 3 | 0.545 | 0.8 | 0.649 |
| V3_Ultra_7__flash | relaxed | 7 | 11 | 9 | 4 | 0.55 | 0.733 | 0.629 |
| V2_Expanded_25__pro | relaxed | 26 | 13 | 18 | 2 | 0.419 | 0.867 | 0.565 |
| V1_Minimal_12__flash | relaxed | 12 | 11 | 13 | 4 | 0.458 | 0.733 | 0.564 |
| V0_Control__flash | relaxed | 22 | 12 | 21 | 3 | 0.364 | 0.8 | 0.5 |
| V2_Expanded_25__flash | relaxed | 26 | 11 | 26 | 4 | 0.297 | 0.733 | 0.423 |
| V3_Ultra_7__flash | strict | 7 | 11 | 9 | 4 | 0.55 | 0.733 | 0.629 |
| V0_Control__pro | strict | 22 | 12 | 12 | 3 | 0.5 | 0.8 | 0.615 |
| V3_Ultra_7__pro | strict | 7 | 12 | 12 | 3 | 0.5 | 0.8 | 0.615 |
| V1_Minimal_12__pro | strict | 12 | 11 | 11 | 4 | 0.5 | 0.733 | 0.595 |
| V2_Expanded_25__pro | strict | 26 | 13 | 18 | 2 | 0.419 | 0.867 | 0.565 |
| V1_Minimal_12__flash | strict | 12 | 10 | 14 | 5 | 0.417 | 0.667 | 0.513 |
| V0_Control__flash | strict | 22 | 11 | 22 | 4 | 0.333 | 0.733 | 0.458 |
| V2_Expanded_25__flash | strict | 26 | 10 | 27 | 5 | 0.27 | 0.667 | 0.385 |


## Per-tag recall — Pro, relaxed

| Tag class | V0_Control | V1_Minimal_12 | V2_Expanded_25 | V3_Ultra_7 |
|---|---|---|---|---|
| assertive | — | — | 0/0 (r=0) | — |
| breath | 2/2 (r=1) | 2/2 (r=1) | 2/2 (r=1) | 2/2 (r=1) |
| declarative | — | — | 0/0 (r=0) | — |
| falling-intonation | 0/0 (r=0) | — | 0/0 (r=0) | — |
| laughter | 2/2 (r=1) | 2/2 (r=1) | 2/2 (r=1) | 2/2 (r=1) |
| measured | 0/0 (r=0) | 0/0 (r=0) | 0/0 (r=0) | — |
| melancholy | 1/1 (r=1) | 1/1 (r=1) | 1/1 (r=1) | 1/1 (r=1) |
| pause-ish | 3/4 (r=0.75) | 3/4 (r=0.75) | 3/4 (r=0.75) | 4/4 (r=1) |
| quiet | 2/2 (r=1) | 2/2 (r=1) | 2/2 (r=1) | 2/2 (r=1) |
| rising-intonation | — | — | 0/0 (r=0) | — |
| stress | 3/4 (r=0.75) | 2/4 (r=0.5) | 3/4 (r=0.75) | 2/4 (r=0.5) |