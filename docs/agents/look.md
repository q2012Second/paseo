# Look: Paseo app

The design system is `docs/design.md`. Values live in `packages/app/src/styles/theme.ts`. This file only points there and says how to take the pictures. If they differ, `docs/design.md` wins.

```app-design
{
  "ui_globs": ["packages/app/src/*.tsx", "packages/app/src/styles/*"]
}
```

## Before

- Any change: `docs/design.md` § 2 (reuse a component), § 4 (buttons and sizing), § 7 (density), § 14 (forbidden).
- New text or a new state: § 10 (copy) and § 11 (loading, error, notices).
- New screen: § 9. The layout is compact below 600 px and wide from it on. Settings lists with a detail page have their own width gate. No tablet layout exists. Copy the closest screen that exists.

## Pictures

- The app is no plain web page, so this file lists no `screens`. Take the pictures in a Playwright spec: `packages/app/e2e/browser` starts its own daemon, home folder and web build. Use made-up data.
- Never take them on `~/.paseo`, on port 6767 (the installed daemon) or on port 6768 (the dev daemon).
- Sizes: 390 px (phone) and 1440 px (Mac).
- To get the desktop app's parts in the browser, call `installLocalDesktopHost` before the first page load.
- The web app at 390 px is not the phone app. A change of a gesture, the keyboard or a safe area on a phone also needs a simulator or a device: `docs/mobile-testing.md`. Not done: say so in the record.
- A picture of a live app can show chats. Delete it after the look, and write `private pictures deleted`.
