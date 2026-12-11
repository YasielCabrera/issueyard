# ymode preferences

## Models

One line per role. Delete a line to use the skill's own default.
`inherit-parent` or `auto` as a value: the role runs on the parent chat model (omit the `model` parameter), except in `arena cross-judge pool`, where it never judges. Alias entries in a panel list still count toward its fan-out.

feature, refactoring: claude-opus-5-5
bug-fix: claude-opus-5-5
perf-issue: claude-opus-5-5
hillclimb: claude-opus-5-5
judgment and prose: inherit-parent
arena runners: claude-opus-5-5, claude-fable-5-2, claude-sonnet-5-5
arena cross-judge pool: claude-fable-5-2
swarm workers: claude-opus-5-5
interrogate reviewers: claude-opus-5-5, claude-fable-5-2, claude-sonnet-5-5

## Implementation tiers

The implementation lines above (feature, refactoring, bug-fix, perf-issue, hillclimb, swarm workers) name the usual model. Choose per task:

- `claude-fable-5-2`: the hardest issues and the most complex parts of the app.
- `claude-opus-5-5`: most tasks.
- `claude-sonnet-5-5`: the easiest tasks.
