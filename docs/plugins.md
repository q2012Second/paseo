# Plugins

The author contract lives in the [plugin API reference](../public-docs/reference/plugins.md). This page holds the rules for changing the plugin host.

Plugins are trusted, unsandboxed code. Server code runs with the daemon user's access, and client code runs inside the app. Never enable plugins for a user without their explicit permission.

## Ownership

The host owns the workflow. The plugin owns its contribution.

- Layout and router mechanics never enter SDK types. Expose behavior through a facade over the module that owns it.
- To add a composer or New workspace capability, extend the owning model. Never branch on the kind of composer in the host.
- Built-in and plugin file panels share one path for reading, watching and writing. Fix it there. Do not add a host-side loading gate for one panel.

## SDK import boundaries

Classify every SDK export as shared, server or client before you add it.

- The package root is shared: plain data, Zod schemas and functions that run in both runtimes.
- Server entry points live under `server/`. Client entry points live under `client/`. Neither side imports the other.
- A type-only import is still a dependency. Shared types cannot refer to React, hooks, Node APIs or server contexts.
- Re-exports follow the same rules. Tree shaking does not create a boundary.
- React and client hooks are never reachable from the root or a server entry. Node and platform code is never reachable from the root.
- A forbidden import fails compilation. Never replace it with an empty stub.

When an author-facing import changes, update the public reference, migration guide, scaffold and examples. Keep the package export map and the host-provided module maps consistent.

## Lifecycle

- Emit hooks from the module that owns the operation, never from a client subscription.
- History replay must not fire live hooks.
- Never await a notification inside an agent mutation. The handler can prompt that agent or answer its permission, which deadlocks.
- The same applies inside an agent's lifecycle lane. An `agent.open.before` hook that awaits a write to the agent being opened waits on itself.

## Sidebar contributions

- Render project header items with no wrapper view. The trailing actions space their own children with one `gap`, so an empty wrapper leaves a gap on projects the plugin has nothing to say about.
- Release a name press claim when the item unmounts and when its error boundary trips. The fallback replaces the item, and the item's own cleanup may not run.
- While a claim holds the row, keep the chevron a fold target and offer a `fold` accessibility action. A screen reader on native reaches only the row's actions, not the chevron inside it.
- Keep row-only imports out of `components/sidebar/status-glyph.tsx`. The plugin evaluation tests run in the node environment.
- Filter workspace rows once, in the sidebar model provider. Consumers read the filtered lists and never filter again. The rows that a plugin's view draws read the lists from before the filters, because that plugin decides what to show.
- Draw no part of a plugin's view in a drag preview. The app draws the preview outside that view: the plugin's own contexts do not reach it, and an error there takes down the app.

## Agent tab close rules

- Keep `resolveCloseAgentTabPolicy` free of plugins. The tab labels that a client reports to the daemon use it too. The close command asks the rules after it, and only when the policy is to archive.
- Ask once per agent for a bulk or pane close, before its prompt. The prompt counts a kept agent as a tab, so an answer that changes while it is open must not archive the agent.

## Built-in plugins

A built-in can import only host modules and Node built-ins. It ships outside the desktop app archive, where no npm dependency resolves. The dist build test cannot catch this, because it resolves through the repository's `node_modules`.

## Provider protocol

Both sides ignore fields and event kinds they do not know. An input the provider must act on therefore needs a connection capability.
