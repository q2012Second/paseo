# Fork: `q2012Second/paseo`, branch `local`

An unofficial Mac build of [Paseo](https://github.com/getpaseo/paseo). It is not affiliated with the Paseo project.

Upstream tag `v0.23.2` (`c5fe6c9d1b35`).

This file is on branch `local`: the newest stable upstream tag plus the patches below. A beta tag is never the base.

Branch `main` is plain upstream. The license is upstream's (`LICENSE`).

## On top of the base

Kind: **generic** = useful to all Paseo users, a pull request candidate. **custom** = for this fork only.

| Commit on `local`                                                            | Kind    | PR or branch                               | What it does                                                                                                        | Drop when                                                |
| ---------------------------------------------------------------------------- | ------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `fix(server): a typed message keeps an open approval card`                   | custom  | not opened                                 | A message you send while a permission request is open waits in the queue. The request stays open.                   | Upstream adds a setting for it.                          |
| `build(fork): local Mac build, updater off`                                  | custom  | none                                       | The app does not install a stock update over a fork build.                                                          | The fork ends.                                           |
| `docs(fork): list what local carries`                                        | custom  | none                                       | This file.                                                                                                          | The fork ends.                                           |
| `feat(plugins): plugin hooks for sidebar project headers and workspace rows` | generic | not opened yet; 2 branches, see below      | Plugins can add items to a project header and hide workspace rows.                                                  | Upstream ships both hooks, or equal ones.                |
| `fix(server): retry a phone push after a network failure`                    | generic | not opened yet; 1 branch, see below        | A phone push that failed on a network error or a 429/5xx is sent again, for at most 90 s.                           | Paseo retries failed pushes itself.                      |
| `feat(plugins): tell a plugin handler who called it`                         | generic | not opened yet; 1 branch, see below        | A plugin handler learns who called it: transport, peer and Host header, from the daemon's own connection data.      | Upstream ships caller facts for plugin handlers.         |
| `feat(app): let users hide workspace header controls`                        | generic | not opened yet; 1 branch, see below        | Settings → Appearance → Workspace header hides Open in editor and the git actions in the workspace header.          | Upstream ships a setting for header controls.            |
| `feat(plugins): let plugins add a workspace banner`                          | generic | not opened yet; 1 branch, see below        | Plugins can add a strip between the workspace header and the tabs, at most 96 px tall.                              | Upstream ships a workspace banner slot, or an equal one. |
| `feat(app): open web links from chat and Markdown files in a Paseo tab`      | generic | not opened yet; 1 branch, see below        | A setting opens web links from a chat in a Paseo tab, and more web links in agent text are clickable.               | Upstream ships a setting for where web links open.       |
| `feat(app): open chat file links in a floating preview card`                 | generic | not opened yet; 1 branch, see below        | A setting opens file links from a chat in a card over the workspace, not a tab. Plugins can open the same card.     | Upstream ships a preview card for chat files.            |
| `feat(plugins): tell a plugin handler when a proxy forwarded the call`       | generic | not opened yet; on the caller facts branch | A direct caller also reports `forwarded` (an X-Forwarded-\* or Forwarded header) and `funnel` (Tailscale Funnel).   | Upstream ships caller facts with forwarding headers.     |
| `fix(app): double tap zooms an image, a swipe closes it`                     | generic | not opened yet; 1 branch, see below        | Double tap zooms an opened image at the tapped point. At fit, a swipe up or down closes it.                         | Upstream ships double tap zoom and swipe close.          |
| `feat(app): preview a file link on hover`                                    | generic | not opened yet; 1 branch, see below        | A mouse that rests on a file link in a chat shows the file, its linked lines or the image in a card under the link. | Upstream ships a hover preview for chat file links.      |
| `feat: background terminals that the app gives no tab`                       | generic | not opened yet; 1 branch, see below        | A plugin or SDK client can start a terminal with `background: true`. The app opens no tab for it.                   | Upstream ships background terminals, or an equal option. |
| `feat(app): name each usage source in the sidebar strip`                     | generic | not opened yet; 1 branch, see below        | A mouse on a source in the sidebar Usage strip shows its account and values. A long press on touch lists all.       | Upstream names usage sources in the sidebar strip.       |
| `feat(server): let a send refuse a busy agent`                               | generic | not opened yet; 1 branch, see below        | A plugin, SDK or CLI send can say `refuse`: it starts a turn now, or fails at once with `agent_busy`.               | Upstream ships a refuse send, or an equal option.        |
| `fix(app): measure the usage strip again after it was hidden`                | generic | not opened yet; 1 branch, see below        | The sidebar Usage strip fits its values after it was hidden, as in a closed phone sidebar.                          | Upstream ignores zero widths in the strip.               |
| `feat: keep the Manual workspace order on the host`                          | generic | not opened yet; 1 branch, see below        | The order you drag workspaces into is stored per project on the host, so every device shows it.                     | Upstream stores the manual order on the host.            |
| `feat: nest workspaces under a parent in the sidebar`                        | generic | not opened yet; no branch yet, see below   | The sidebar shows a workspace under its parent, with an arrow that folds the rows below it.                         | Upstream nests workspaces in its sidebar.                |
| `feat: show every chat of a workspace in the sidebar`                        | generic | not opened yet; no branch yet, see below   | Each further chat of a workspace has its own sidebar row, nested under the chat that started it.                    | Upstream lists all chats of a workspace in its sidebar.  |
| `feat(server): limit how long saved dictation audio is kept`                 | generic | not opened yet; 1 branch, see below        | With `DICTATION_DEBUG_AUDIO_RETENTION_DAYS` the daemon deletes saved dictation audio that is older.                 | Upstream ships an age limit for saved audio.             |
| `feat(app): keep dictation recordings until they are transcribed`            | generic | not opened yet; 1 branch, see below        | A dictation is saved while you speak. It stays until its text is in the draft or you delete it, at most 14 days.    | Upstream keeps dictation recordings on disk.             |
| `feat(app): show live dictation text`                                        | generic | not opened yet; 1 branch, see below        | The dictation overlay shows the text while you speak.                                                               | Upstream shows live dictation text.                      |
| `fix(app,server): name what a permission request acts on`                    | generic | not opened yet; 1 branch, see below        | A permission card shows the file, pattern or skill that the request is about, and the searched path.                | Upstream shows the target on the permission card.        |
| `fix(server): do not report a compaction as a finished turn`                 | generic | not opened yet; no branch yet, see below   | An agent that waits on another agent gets no second finish notice when that agent only compacts its context.        | Upstream does not count a compaction as a finished turn. |

- Stock Paseo since [#3585](https://github.com/getpaseo/paseo/pull/3585): a message sent at an open permission request denies that request.
  The custom fix keeps the request open instead. Upstream chose the stock behavior, so this fix waits for an opt-in setting.
- The plugin hooks: `addProjectHeaderItem`, `addWorkspaceRowFilter`, and `SidebarStatusIndicator` in the UI kit.
- Pull request source, each branch on upstream `main`:
  - [`feat/project-header-items`](https://github.com/q2012Second/paseo/tree/feat/project-header-items)
  - [`feat/workspace-row-filter`](https://github.com/q2012Second/paseo/tree/feat/workspace-row-filter)
- `local` carries a port of both branches to the base tag.
- The push retry: branch [`fix/push-retry`](https://github.com/q2012Second/paseo/tree/fix/push-retry) on upstream `main`.
  It retries only when a resend cannot double the push, and only while the phone keeps the same login. After the limit, the daemon drops the push and logs one error line.
- The caller facts: branch [`feat/plugin-caller-facts`](https://github.com/q2012Second/paseo/tree/feat/plugin-caller-facts) on upstream `main`.
  A second commit on that branch adds `forwarded` and `funnel`: a request through `tailscale serve` arrives from
  loopback with the client's own `Host`, so `peer` and `host` alone cannot tell it from an app on this Mac.
  It also lifts Node's header-count cap on the daemon's HTTP server, so client padding cannot drop a proxy header.
- The header setting: branch [`feat/top-bar-items`](https://github.com/q2012Second/paseo/tree/feat/top-bar-items) on upstream `main`.
  Hidden git actions stay in the Command Center. Default: every control shows, as upstream.
  A touch screen with a narrow header moves these controls into the header's menu, hidden ones too.
- The workspace banner: branch [`feat/workspace-banner`](https://github.com/q2012Second/paseo/tree/feat/workspace-banner) on upstream `main`.
  `client.addWorkspaceBanner({ id, Component })`. Phones, narrow windows and focus mode show no banner.
- The web link setting: branch [`feat/links-open-in-paseo`](https://github.com/q2012Second/paseo/tree/feat/links-open-in-paseo) on upstream `main`.
  Settings → Chat & panes → Open location, desktop only. Values: default browser (default), Paseo for local and private addresses, Paseo. Command or Ctrl opens the other place.
- The file card: branch [`feat/file-card-from-link`](https://github.com/q2012Second/paseo/tree/feat/file-card-from-link), on the web link branch.
  Settings → Chat & panes → Open location → chat files gets a third value, Card. Default: Main panel, as upstream. Command or Ctrl flips Card and Main panel.
  Plugins open it with the placement `{ type: "card" }`. Bare png, jpg, jpeg, gif, webp, svg and pdf names become file links. A pdf card shows Download only.
- The image gestures: branch [`fix/image-viewer-gestures`](https://github.com/q2012Second/paseo/tree/fix/image-viewer-gestures) on upstream `main`, carried as one commit.
  Double tap or double click zooms to 2.5x; again returns to fit. The swipe close is for the chat image viewer and an image file in the phone sheet, touch and pen only.
  The file card on the Mac gets the double click only.
- The hover preview: branch [`feat/file-hover-preview`](https://github.com/q2012Second/paseo/tree/feat/file-hover-preview), on the file card branch, carried as one commit.
  The card opens after one second and reads the file only then, with a size cap. Esc, leaving, a click, a scroll and a chat switch close it. A click still opens the file.
  No setting. Touch screens and web links do not change.
- The background terminals: branch [`feat/background-terminals`](https://github.com/q2012Second/paseo/tree/feat/background-terminals) on upstream `main`, carried as one commit.
  `run-blocks` uses it: a Run opens no tab. A stock app does not list background terminals, so it opens no tab either.
- The usage source names: branch [`feat/usage-source-hint`](https://github.com/q2012Second/paseo/tree/feat/usage-source-hint) on upstream `main`, carried as one commit.
  The tooltip shows the account name as its Usage card names it, then each pinned value with its reset countdown. A click or tap still opens Usage.
- The refuse send: branch [`feat/send-refuse-busy`](https://github.com/q2012Second/paseo/tree/feat/send-refuse-busy) on upstream `main`, carried as one commit.
  `activeTurnBehavior: "refuse"` or `paseo send --behavior refuse`. A refused message leaves no queue entry, title or receipt. Our `board-sync` plugin uses it.
- The hidden strip widths: branch [`fix/usage-strip-hidden-width`](https://github.com/q2012Second/paseo/tree/fix/usage-strip-hidden-width) on upstream `main`, carried as one commit.
  On web and in the Mac app, a closed phone sidebar reports width 0. The strip took it for a real width, so values were cut off after opening.
- The workspace order: branch [`feat/project-workspace-order`](https://github.com/q2012Second/paseo/tree/feat/project-workspace-order) on upstream `main`.
  It shows in the Manual sort only, and each device still picks its own sort. The first drag carries the device's old order over.
  `paseo project order <project-id> [workspace-ids...]` lists or sets the order. An older host keeps the order on the device, as upstream.
- The nested workspaces: only on `local` so far, on top of the workspace order patch. They show when the sidebar groups by project.
  `paseo workspace parent <workspace-id> [parent-id]` sets or clears a parent. A workspace that an agent creates starts under that agent's workspace.
  A drag in the Manual sort moves a workspace among its siblings. The saved order stays flat, so a stock app shows the same list without the nesting.
- The chats in the sidebar: only on `local` so far, on top of the nested workspaces. App only, so an older host works too. They show in every grouping and under Pinned.
  The workspace row stands for the oldest chat and leads back to it. The number at the arrow counts the rows below, and a mark there says that one of them waits for you.
  Finished chats past the first seven of a workspace go behind Show more. Detach and archive stay in the subagents track and the chat tab.
- The saved audio limit: branch [`feat/dictation-audio-retention`](https://github.com/q2012Second/paseo/tree/feat/dictation-audio-retention) on upstream `main`, carried as one commit.
  It works on the folder in `DICTATION_DEBUG_AUDIO_DIR`. Without the new variable nothing is deleted, as upstream.
- The dictation recordings: branch [`feat/dictation-safe-recording`](https://github.com/q2012Second/paseo/tree/feat/dictation-safe-recording) on upstream `main`.
  Upstream keeps a dictation in memory while you are elsewhere or offline. This patch is the copy on disk behind it, in the Mac app and the web app:
  a reload, a crash or X no longer deletes a recording. A row above the message box plays, transcribes or deletes it.
  A phone build keeps them in memory only. The store phone app does not have this patch.
- The live dictation text: its own commit on the dictation recordings branch. The daemon already sends the text; the app did not show it.
  The commit also has a small fix: in a low window, a long draft stays above the toolbar.
- The permission card target: branch [`fix/permission-card-target`](https://github.com/q2012Second/paseo/tree/fix/permission-card-target) on upstream `main`, carried as one commit.
  Without it a request to read a file names no file. An OpenCode request that has a message also lists its resources now; that part is in the daemon.
  The store phone app gets only the daemon part.
- The compaction turn: only on `local` so far. Daemon only. Our `idle-compact` plugin compacts idle agents, and each compaction woke the agent that waits on them.
  A finish notice that background work holds back still goes out after a compaction. A failed or canceled `/compact` still notifies, as upstream.
  An agent on another host is not covered: its notices do not use the turn id.

## Plugins we use

Our own plugins. Their code is not public yet.

- Each plugin needs Paseo 0.19.1 or newer.
- A coordinator is an agent session with the label `role=coordinator`. It hands tasks to worker sessions and keeps a task board in `tasks/_board.json`.
- Some plugins read our own tools or files. The Needs column names them.

| Plugin                 | What it does                                                                          | Needs                                             |
| ---------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `coordinator-notifier` | Phone push when a coordinator needs you or is done.                                   | coordinator sessions                              |
| `coordinator-rows`     | Sidebar block with each coordinator and its task board counts.                        | coordinator sessions; our board tool (not public) |
| `approval-block`       | Redraws the "needs permission" notice: live state and a link to the agent session.    | stock Paseo                                       |
| `needs-you`            | Sidebar list of agent sessions that wait on you.                                      | our asks list tool (not public)                   |
| `idle-compact`         | Sends `/compact` to a big idle Claude agent session before its prompt cache runs out. | stock Paseo                                       |
| `run-blocks`           | A Run button under each shell code block. A tap runs it in a new terminal.            | stock Paseo                                       |
| `squad-lanes`          | View-only sidebar block for worker runs outside Paseo, with each run's transcript.    | our worker run tool (not public)                  |

- On this fork, `coordinator-rows` also puts the coordinator's state in its project header and hides the coordinator's own workspace row.
- `approval-block` never answers a permission request.
- `needs-you` is based on [multiplehats/paseo-needs-you](https://github.com/multiplehats/paseo-needs-you).
- `run-blocks` tells the agent session how the command ended.

Plugins by others that we use:

- [`better-paseo`](https://github.com/RoundRedDot/better-paseo) by RoundRedDot: richer chat rendering, link cards and a Tasks board.
- [`keep-awake`](https://github.com/hichamboushaba/paseo-plugins) by hichamboushaba (folder `keep-awake`): stops the Mac from sleeping while agents run.

## Check

Run this. It lists one commit per table row:

```
git log --oneline v0.23.2..local
```

## Build

The Mac app for Apple silicon, without an Apple Developer ID:

1. Run `npm ci`.
2. Write `packages/desktop/dist/fork-build.json`. Any JSON works, for example the tag, the commit and the build time.
   The `build(fork)` commit turns the updater off when this file is in the app.
3. Run the build:

   ```
   CSC_IDENTITY_AUTO_DISCOVERY=false npm run build:desktop -- --dir -c.mac.notarize=false -c.mac.hardenedRuntime=false -c.mac.icon=assets/icon.icns -c.publish=null -c.mac.identity=-
   ```

4. Take the app from `packages/desktop/release/mac-arm64/Paseo.app`.

- Notarization needs a Developer ID, so it is off. The hardened runtime matters only for notarization.
- `-c.mac.identity=-` signs ad hoc. To sign with your own code-signing identity, put its name there.
- `-c.mac.icon=assets/icon.icns`: the `icon.icon` source needs Xcode `actool`.
- `-c.publish=null`: no update feed.
- The version string stays upstream's.

## Move to a newer upstream

1. Fetch upstream with its tags. Take the newest stable tag (`^v[0-9]+\.[0-9]+\.[0-9]+$`, by version number). If `local` already has it, stop.
2. Upstream cuts some patch tags on a release branch, so a tag can lack fixes of the old base. List them: `git cherry -v <tag> <old base>`. After the rebase (step 3), cherry-pick (`-x`) each `+` fix onto `local` and add a table row. Skip release plumbing: `chore(release)`, `docs(changelog)`, `chore(nix)`.
3. Run `git rebase --onto <tag> <old base> local`. `<old base>` is the tag in the base line. Commits that upstream already has drop out.
4. On a conflict, take the tag's `package-lock.json`. In code, keep what both sides mean, and make the same fix on the patch's branch. Intent unclear or checks fail → `git rebase --abort`: `local` stays as it was.
5. Update the base line, the table and the check line. Fold the change into the `docs(fork)` commit: `git commit --fixup=<docs commit>`, then `git rebase -i --autosquash <tag>`.
6. Build. Then run the tests next to each carried change (`npx vitest run <file> --bail=1`), not the full suite.
7. Push `local` by hand with `--force-with-lease`: the rebase rewrote it.

A patch branch stays on upstream `main`. Rebase it there only for its pull request.
