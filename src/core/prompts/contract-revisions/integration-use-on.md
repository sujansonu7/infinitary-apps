# A connection's Use on limits which projects reach it

An outside contribution, from the request that integrations be controlled per project so personal and work connections each stay where they belong.
The Google row and each MCP server row, Slack included, now have Use on in their menu in Settings → Integrations, as an AI account does: All projects, the default, or Selected projects.
Work in a project reaches a connection only when it is on All projects or lists that project, and work tied to no project, the first mate's own calls included, reaches only a connection on All projects.

What the first mate is now told:

- `app_change` gains the action `integration-use-on`, tier yours, whose one catalog line says only the captain changes which projects a connection is used on, with Use on in Settings → Integrations. It reaches the first mate through `app_state`, so the line itself is not fixed context.
- Its integrations roster names a limited connection with where it is used (`used only on ACME, API`), and `show` carries the same project keys, only when a connection is limited, so it sends that work to a task in one of those projects.
- Its `use_integration` on a limited connection is refused in words that name the projects that pass and that only the captain changes Use on.

Considered and not built: a tool description or core rule for Use on. A crewmate's list already shows only what its project reaches, and the first mate's one home for the rule is the roster fact plus the refusal (`src/shared/integrationUseOn.ts`).

Homes: the `integration-use-on` catalog line, the roster fact, and the three refusals for a task, the first mate and a panel.
The new action name costs the fixed part about 5 tokens by the app's count (`tests/firstmate-fixed-context.test.ts`), under the unchanged budget.
No served sentence is removed or altered.
