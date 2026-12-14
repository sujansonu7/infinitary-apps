An integration in the integrations view (`inf:integrations` and the `inf:integrations:*` answers) may carry the optional `useOn`: the project ids whose work may reach it; absent means All projects.
An empty `useOn` means no project's work may reach it, which is also how a home shows a connection whose saved Use on it could not read.
Adds the request `inf:integrations:use-on`, which sets it, null being All projects.
A home with this change answers a call, a list, a show and a look from work outside those projects as refused, wherever that work runs.
A view without the change ignores the field and never sends the request; a home without it refuses the request, and every connection there reaches every project.
An automation rule in the automations view (`inf:automation:list` and the answers that carry a rule) may carry the optional `useOnProjectId`: the project its connection's Use on reads when that is not its `projectId`, a hold's, a start gate's or a put-off's rule reading its task's, null when that task has none.
A view without the change ignores it and words such a rule's wait by its `projectId`; a home without it sends neither it nor a connection's `useOn`, so no rule waits for Use on there.
