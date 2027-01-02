# Fork: `q2012Second/paseo`, branch `local`

An unofficial Mac build of [Paseo](https://github.com/getpaseo/paseo). It is not affiliated with the Paseo project.

Upstream tag `v0.23.2` (`c5fe6c9d1b35`).

This file is on branch `local`: the newest stable upstream tag plus our patches. It lists the plugins that we use and the patches. A beta tag is never the base.

Branch `main` is plain upstream. The license is upstream's (`LICENSE`).

## Plugins

All add-on plugins that run in our Paseo: our own ones first, then the ones by others. Use Paseo 0.22.2 or newer: on an older version some of them do not load or lack an icon.

### Our own plugins

Their code is not public yet.

- A coordinator is an agent chat with the label `role=coordinator`. It hands tasks to worker chats and keeps a task board.
- Our questions list is a tool that keeps each open question of a chat until you answer it.
- The Needs column says what a plugin needs to be useful. Only a row that names this fork needs this fork. "Stock Paseo" = the main part works in plain Paseo.

What waits on you:

| Plugin                 | What it does for you                                                                                                                                                  | Needs                           |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `needs-you`            | Lists the chats that wait on you: open permission requests and open questions.                                                                                        | our questions list (not public) |
| `chat-summary`         | Lists what a chat needs from you, in short rows. You pick or type the answers and send them from there.                                                               | our questions list (not public) |
| `coordinator-notifier` | Sends a phone push when a coordinator needs you or is done, when a top-level chat finishes, and when a worker's question or permission request still waits after 8 s. | coordinator chats               |
| `approval-block`       | Replaces Paseo's notice that a worker needs a permission. The new block shows if the request still waits and links to the worker.                                     | stock Paseo                     |

Chats in the sidebar:

| Plugin             | What it does for you                                                                                                       | Needs                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `coordinator-rows` | Shows each coordinator in a sidebar block, with its state and task counts.                                                 | coordinator chats; our board tool (not public)                         |
| `chat-tags`        | Shows the tags of each chat in Paseo's chat list, and has a second list grouped by tag. Suggests a tag from the chat name. | stock Paseo; our settings file (not public) for suggestions by a model |
| `archive-list`     | Lists the chats that are safe to archive, each with the reason. One tap archives a chat.                                   | our questions list (not public)                                        |
| `archived-history` | Shows the earlier chats above a coordinator chat that took over from them, read-only.                                      | coordinator chats; our hand-over message (not public)                  |
| `running`          | Lists all work that runs in Paseo now, and what a restart does to it. Starts a Paseo update that is ready, after a tap.    | stock Paseo; our build tool (not public) for the updates               |

Actions, files and dictation:

| Plugin           | What it does for you                                                                                                   | Needs                                                                                     |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `run-blocks`     | Puts a Run button under each shell code block. A tap runs the command and shows its output under the block.            | stock Paseo                                                                               |
| `quick-actions`  | Gives a project its own buttons: open a link, run a job or a command, or send a prompt to a chat.                      | our actions tool, and our job tool for jobs (not public); this fork for jobs and commands |
| `sql-viewer`     | Opens a tab where you run SQL on one of your databases. A write needs Touch ID on the Mac, then Commit or Rollback.    | our database tool (not public)                                                            |
| `office-viewer`  | Opens Excel and Word files in a tab. You can make simple edits on the Mac. A save changes only the parts you edited.   | stock Paseo; this fork to save files over 1 MiB                                           |
| `hub-views`      | Adds a Jobs page for scheduled jobs: what failed and why, a calendar, and buttons to run, pause or mute a job.         | our job tool (not public); this fork for the reasons and the buttons                      |
| `phone-recorder` | Adds a Record button to the phone app. The phone keeps the recording until its text is ready, also with no connection. | this fork on the Mac; the store phone app is enough                                       |

In the background:

| Plugin           | What it does for you                                                                                                                 | Needs                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| `account-meters` | Adds Claude usage to the Usage panel, and shows the account limits and context size under each chat.                                 | our settings file (not public)                               |
| `idle-compact`   | Compacts a big idle Claude chat before its prompt cache runs out, so the next message costs less.                                    | stock Paseo; this fork to stop extra finish notices          |
| `awake`          | Stops the Mac from going to sleep by itself while an agent, a background command or a job runs. A closed lid still puts it to sleep. | stock Paseo on a Mac; our job tool (not public) for the jobs |
| `restart-wake`   | After a Paseo restart, wakes the coordinators that had work in progress, so they start their lost background work again.             | coordinator chats; our board tool (not public)               |
| `board-sync`     | Updates the task board when a worker ends a turn. If Paseo did not tell the coordinator about that turn, the plugin does.            | coordinator chats; our board tool (not public)               |

- On this fork, `coordinator-rows` also shows the coordinator's state in the project header and hides the coordinator's own workspace row.
- `run-blocks` sends the agent the exit code and the last lines of the output. You can turn this off on each block. On this fork, it opens no terminal tab.
- `sql-viewer` opens from a SQL block in a chat or from its list of databases. The SQL and the rows stay in the tab: it sends them to no chat and no model. On the phone it only reads.
- `office-viewer` keeps one copy of the original file before the first save. A phone shows the files view-only.
- `approval-block` never answers a permission request.
- `board-sync` also keeps one coordinator chat per project. A closed tab keeps that chat on this fork; stock Paseo archives it. The plugin archives a coordinator chat that a newer one replaced, after 10 quiet minutes. It tells you when the coordinator chat of a board was archived, and restores nothing.
- `chat-tags` sends the chat name to a small Claude model when no word of a tag fits, with the project's tag names and their words. It sends no other text of the chat. You can turn the model off: then only the words tag a chat. Paseo can name a new chat after the first line of your first message, so the start of that line can go too.
- `archive-list` archives nothing without a tap. The tap also archives the chat's workspace when nothing else is in it. If that workspace is a git worktree that Paseo made, Paseo can delete its folder, files that git ignores too. The card says so before the tap.
- `needs-you` is based on [multiplehats/paseo-needs-you](https://github.com/multiplehats/paseo-needs-you). The sidebar row of `archive-list` comes from it too.

### Plugins by others

| Plugin                                                        | What it does for you                                                                    | By          |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------- |
| [`better-paseo`](https://github.com/RoundRedDot/better-paseo) | Shows chats in a richer form, with link cards, and adds a Tasks board with every agent. | RoundRedDot |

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
| `feat(plugins): let a plugin keep an agent when its tab closes`              | generic | not opened yet; no branch yet, see below   | A plugin can say which chats stay alive when you close their tab. Without a rule, the close archives the chat.      | Upstream ships a rule for tab close, or an equal one.    |
| `fix(app): attach copied files pasted in the desktop app`                    | generic | not opened yet; no branch yet, see below   | A file copied in Finder and pasted into the message box is attached. Before, its name went in as text.              | Upstream attaches pasted files in the desktop app.       |
| `feat(app): link file names in chat only when they name one file`            | generic | not opened yet; no branch yet, see below   | A file name in an answer is a link when exactly one file in the chat's folder has it, whatever its type.            | Upstream asks the host which names are files.            |
| `feat(app): open files attached to sent messages`                            | generic | not opened yet; no branch yet, see below   | A press on a file attached to a sent message opens it in a file tab.                                                | Upstream opens sent files.                               |
| `feat(files): save files up to 8 MiB`                                        | generic | not opened yet; no branch yet, see below   | The host saves files up to 8 MiB. Before, a file over 1 MiB was view only.                                          | Upstream raises the limit, or saves in pieces.           |
| `feat(plugins): let a sidebar view draw Paseo's own rows`                    | generic | not opened yet; no branch yet, see below   | A plugin's sidebar view can show the chat rows and project headers of the normal list, with their menus.            | Upstream lets a plugin view draw its rows.               |
| `feat(server,app): keep sent files on the message`                           | generic | not opened yet; no branch yet, see below   | A sent file shows in its message after a reload and on each device.                                                 | Upstream keeps sent files on the message.                |
| `fix(app): send waits for attachments that are still being added`            | generic | not opened yet; no branch yet, see below   | Send waits until each pasted, dropped or picked file is ready. A failed one is named.                               | Upstream waits for images that are still saving.         |
| `fix(app): keep a touch drag from scrolling the list`                        | generic | not opened yet; no branch yet, see below   | On a phone browser, a row that you hold and move keeps moving. Before, the list scrolled and the row went back.     | Upstream fixes the touch drag of a list row.             |
| `feat(server): remove uploads when no chat needs them`                       | generic | not opened yet; no branch yet, see below   | The host removes uploads of deleted chats, and of chats archived for over 365 days.                                 | Upstream cleans up its uploads.                          |
| `test: create no real GitHub repository without an opt-in`                   | generic | not opened yet; no branch yet, see below   | A test run on your Mac makes no repository with your GitHub login, unless you allow it.                             | Upstream asks before its tests write to GitHub.          |
| `feat(app): go back from a plugin screen with a swipe`                       | generic | not opened yet; no branch yet, see below   | In the Mac app, a two-finger swipe to the right goes back from a plugin's full screen, or closes its window.        | Upstream ships a back swipe for plugin screens.          |

<!-- generated: patches -->

Also on `local`, not described yet:

- `docs: say how to check a screen change`

<!-- /generated -->

- Stock Paseo since [#3585](https://github.com/getpaseo/paseo/pull/3585): a message sent at an open permission request denies that request.
  The custom fix keeps the request open instead. Upstream chose the stock behavior, so this fix waits for an opt-in setting.
- The plugin hooks: `addProjectHeaderItem`, `addWorkspaceRowFilter`, and `SidebarStatusIndicator` in the UI kit.
- A branch name without a link is not on GitHub yet.
- Pull request source, each branch on upstream `main`:
  - [`feat/project-header-items`](https://github.com/q2012Second/paseo/tree/feat/project-header-items)
  - [`feat/workspace-row-filter`](https://github.com/q2012Second/paseo/tree/feat/workspace-row-filter)
- `local` carries a port of both branches to the base tag.
- The push retry: branch [`fix/push-retry`](https://github.com/q2012Second/paseo/tree/fix/push-retry) on upstream `main`.
  It retries only when a resend cannot double the push, and only while the phone keeps the same login. After the limit, the daemon drops the push and logs one error line.
- The caller facts: branch `feat/plugin-caller-facts` on upstream `main`.
  A second commit on that branch adds `forwarded` and `funnel`: a request through `tailscale serve` arrives from
  loopback with the client's own `Host`, so `peer` and `host` alone cannot tell it from an app on this Mac.
  It also lifts Node's header-count cap on the daemon's HTTP server, so client padding cannot drop a proxy header.
- The header setting: branch `feat/top-bar-items` on upstream `main`.
  Hidden git actions stay in the Command Center. Default: every control shows, as upstream.
  A touch screen with a narrow header moves these controls into the header's menu, hidden ones too.
- The workspace banner: branch `feat/workspace-banner` on upstream `main`.
  `client.addWorkspaceBanner({ id, Component })`. Phones, narrow windows and focus mode show no banner.
- The web link setting: branch `feat/links-open-in-paseo` on upstream `main`.
  Settings → Chat & panes → Open location, desktop only. Values: default browser (default), Paseo for local and private addresses, Paseo. Command or Ctrl opens the other place.
- The file card: branch `feat/file-card-from-link`, on the web link branch.
  Settings → Chat & panes → Open location → chat files gets a third value, Card. Default: Main panel, as upstream. Command or Ctrl flips Card and Main panel.
  Plugins open it with the placement `{ type: "card" }`. Bare png, jpg, jpeg, gif, webp, svg and pdf names become file links. A pdf card shows Download only.
- The image gestures: branch `fix/image-viewer-gestures` on upstream `main`, carried as one commit.
  Double tap or double click zooms to 2.5x; again returns to fit. The swipe close is for the chat image viewer and an image file in the phone sheet, touch and pen only.
  The file card on the Mac gets the double click only.
- The hover preview: branch `feat/file-hover-preview`, on the file card branch, carried as one commit.
  The card opens after one second and reads the file only then, with a size cap. Esc, leaving, a click, a scroll and a chat switch close it. A click still opens the file.
  No setting. Touch screens and web links do not change.
- The background terminals: branch `feat/background-terminals` on upstream `main`, carried as one commit.
  `run-blocks` uses it: a Run opens no tab. A stock app does not list background terminals, so it opens no tab either.
- The usage source names: branch `feat/usage-source-hint` on upstream `main`, carried as one commit.
  The tooltip shows the account name as its Usage card names it, then each pinned value with its reset countdown. A click or tap still opens Usage.
  Second commit: `fix(app): show the usage source hint on its values too`.
- The refuse send: branch `feat/send-refuse-busy` on upstream `main`, carried as one commit.
  `activeTurnBehavior: "refuse"` or `paseo send --behavior refuse`. A refused message leaves no queue entry, title or receipt. Our `board-sync` plugin uses it.
  Second commit: `fix(server): refuse an out-of-band command when a turn started late`.
- The hidden strip widths: branch `fix/usage-strip-hidden-width` on upstream `main`, carried as one commit.
  On web and in the Mac app, a closed phone sidebar reports width 0. The strip took it for a real width, so values were cut off after opening.
- The workspace order: branch `feat/project-workspace-order` on upstream `main`.
  It shows in the Manual sort only, and each device still picks its own sort. The first drag carries the device's old order over.
  `paseo project order <project-id> [workspace-ids...]` lists or sets the order. An older host keeps the order on the device, as upstream.
- The nested workspaces: only on `local` so far, on top of the workspace order patch. They show when the sidebar groups by project.
  `paseo workspace parent <workspace-id> [parent-id]` sets or clears a parent. A workspace that an agent creates starts under that agent's workspace.
  A drag in the Manual sort moves a workspace among its siblings. The saved order stays flat, so a stock app shows the same list without the nesting.
- The chats in the sidebar: only on `local` so far, on top of the nested workspaces. App only, so an older host works too. They show in every grouping and under Pinned.
  The workspace row stands for the oldest chat and leads back to it. The number at the arrow counts the rows below, and a mark there says that one of them waits for you.
  Finished chats past the first seven of a workspace go behind Show more. Detach and archive stay in the subagents track and the chat tab.
- The saved audio limit: branch `feat/dictation-audio-retention` on upstream `main`, carried as one commit.
  It works on the folder in `DICTATION_DEBUG_AUDIO_DIR`. Without the new variable nothing is deleted, as upstream.
- The dictation recordings: branch `feat/dictation-safe-recording` on upstream `main`.
  Upstream keeps a dictation in memory while you are elsewhere or offline. This patch is the copy on disk behind it, in the Mac app and the web app:
  a reload, a crash or X no longer deletes a recording. A row above the message box plays, transcribes or deletes it.
  A phone build keeps them in memory only. The store phone app does not have this patch.
- The live dictation text: its own commit on the dictation recordings branch. The daemon already sends the text; the app did not show it.
  The commit also has a small fix: in a low window, a long draft stays above the toolbar.
- The permission card target: branch `fix/permission-card-target` on upstream `main`, carried as one commit.
  Without it a request to read a file names no file. An OpenCode request that has a message also lists its resources now; that part is in the daemon.
  The store phone app gets only the daemon part.
- The compaction turn: only on `local` so far. Daemon only. Our `idle-compact` plugin compacts idle agents, and each compaction woke the agent that waits on them.
  A finish notice that background work holds back still goes out after a compaction. A failed or canceled `/compact` still notifies, as upstream.
  An agent on another host is not covered: its notices do not use the turn id.
- The tab close rule: only on `local` so far. App only. `client.addAgentTabCloseRule({ id, keepAgent })`. Our `board-sync` plugin uses it for coordinator chats.
  The tab of a kept chat stays closed until you open the chat again or the app reloads. A press on the workspace row or on the chat opens it. Archive on the chat still archives it.
  A close of several tabs counts a kept chat as a tab, not as an archived agent. The store phone app does not have this patch.
  The app must know the chat and must have loaded the plugin. A close before that, right after the app starts or while the host is offline, archives as usual.
- The pasted files: only on `local` so far. App only. Upstream attaches pasted files in the web app and leaves the desktop app out.
  Limits and errors are those of a drop. Text, a screenshot and document text with a picture paste as before.
  A drop or a paste while the host is offline now shows the error text. Before, a drop showed the name of a missing translation.
- The file names in chat: only on `local` so far. App and daemon; an older host keeps the links of before.
  A relative path in backticks is a link when it exists, or when exactly one file ends with it. Without backticks a path works as before.
  A missing name, or a name that two files have, is plain text.
  A bare name of a file in an ignored folder is no link; its path is. In a folder with more than 50,000 entries only paths are links.
  A login that may see only some projects gets links only for files of those projects.
  Second commit: `fix(app): translate the error of the file name check`.
- The sent files: only on `local` so far. App only. The file opens in the panel for its type, a plugin panel too. A workspace file opens at the attached lines.
  The daemon still decides which files the app may read. A file on a network share does not open. The store phone app does not have this patch.
- The larger saves: only on `local` so far. A plugin reads the limit as `file.maxWriteBytes`; our `office-viewer` plugin uses it.
  The Source panel still opens files over 1 MiB view only, because it sends the whole file on each autosave. A larger limit needs a save in pieces.
- The rows for plugin views: only on `local` so far. `SidebarWorkspaceRow`, `SidebarAgentRow`, `SidebarProjectHeader`, `SidebarProjectList` and
  `SidebarRowOrder` in the UI kit. They are the rows of the normal list, so menu, rename, archive with undo, select mode and shortcut numbers come along.
  They draw what the list's project, label and background filters hide. A host that the host filter leaves out has no rows.
  Second commit, in the SDK: `feat(client): undo the archive of a workspace`. It adds `undoArchive` to a workspace
  handle. The base tag has that request and the calls to mark a workspace as read or unread.
- The kept files: only on `local` so far. App and daemon; both fields are optional, so an old app or host works as before.
  The app reads each chat that it saved before this patch from the host once more.
  Upstream has an open branch for uploads, `diagnose-12483-file-attachments-timeline`, with the same field name `files`.
  Files of the workspace are our addition. Messages from before this patch, issues, pull requests and reviews keep no chip after a reload.
- The waiting send: only on `local` so far. App only. It changes the same code as the pasted files patch, so move both together.
  Upstream holds Send back for a picked image, a photo and an upload. A pasted or dropped image still goes missing there.
  An edit of the text, a change of chat or a failed file drops the waiting send. The text and the other files stay.
  While the image picker or the camera is open, Send is off, as upstream.
- The touch drag: only on `local` so far. Web app only. Since 0.23 a held row is drawn again, which removes the element under the finger.
  Its touch moves then did not reach the window, so the browser scrolled and canceled the drag. The phone app does not use this code.
- The upload cleanup: only on `local` so far. Daemon only. Files are in `$PASEO_HOME/uploads/`, and the table `upload_owners` says which chat got which.
  Uploads from before this patch, and uploads that were never sent, stay: nothing records who uses them.
- The GitHub tests: only on `local` so far. Tests only. `PASEO_TEST_GITHUB_WRITES=1` allows the tests that create a real, private repository.
  Without it the browser tests are skipped, and the daemon tests stop with an error before they create anything.
- The back swipe: only on `local` so far. App only. It does the same as the close button, so you return to the chat you came from.
  The direction holds with natural scrolling, the macOS default. With natural scrolling off, swipe to the left.
  A part that scrolls sideways keeps the swipe. A swipe over an embedded page (`iframe`) does nothing. In a browser, the browser's own back swipe works as before.
  On phones, a swipe to the right on a plugin screen no longer opens the sidebar, as on a Settings page. This leaves the swipe to the system's own back gesture.
  The phone part is not tested on a device. The store phone app does not have this patch.

## Check

Run this. It lists the commits of the table above. A few rows have a second, small fix commit:

```
git log --oneline v0.23.2..local
```

A daily job keeps this page current: the base line, the command above, and the rows of patches and plugins that are gone. It lists new ones by name between `generated` marks, until someone describes them.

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
2. Upstream cuts some patch tags on a release branch, so a tag can lack fixes of the old base. List them: `git cherry -v <tag> <old base>`. After the rebase (step 3), cherry-pick (`-x`) each `+` fix onto the new branch and add a table row. Skip release plumbing: `chore(release)`, `docs(changelog)`, `chore(nix)`.
3. Work on a new branch, because the daily job publishes `local` as it is: `git switch -c local-<tag> local`, then `git rebase --onto <tag> <old base>`. `<old base>` is the tag in the base line. Commits that upstream already has drop out.
4. On a conflict, take the tag's `package-lock.json`. In code, keep what both sides mean, and make the same fix on the patch's branch. Intent unclear or checks fail → `git rebase --abort`. `local` stays as it was.
5. Update the base line, the table and the check line. Fold the change into the `docs(fork)` commit: `git commit --fixup=<docs commit>`, then `git rebase -i --autosquash <tag>`.
6. Build. Then run the tests next to each carried change (`npx vitest run <file> --bail=1`), not the full suite. All pass, and `local` got no new commit in the meantime → `git switch -C local`: `local` is then the tested commit.
7. Do not push by hand. The daily job publishes `local`, with `--force-with-lease` after a rebase. It first checks that every published patch is still on the branch, and it scans for secrets.

A patch branch stays on upstream `main`. Rebase it there only for its pull request.
