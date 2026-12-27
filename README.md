# Discord Notifications for DeskThing

Pops up Discord DMs, mentions and messages on a Spotify Car Thing running DeskThing 0.11. Windows only.
See [PRIMER.md](PRIMER.md) for the background.

## How it works

1. `deskthing/bin/toast-listener.ps1` polls Windows' `UserNotificationListener` and prints Discord's toasts as JSON.
2. `server/toastSource.ts` runs that script and restarts it if it dies.
3. `server/session.ts` decides what is on screen. For a pop-up it switches the Car Thing to this app, waits for the page to load, shows the message, then switches to the configured view.
4. `src/` is the page on the Car Thing: the pop-up and a list of recent messages.

Message text goes only from Windows to DeskThing to the device. It is kept in memory, never written to disk by this app.

## Install

1. `npm install`, then `npm run build`.
2. In DeskThing: Downloads > Upload App, and pick `dist/discord-notifications-v0.1.0.zip`.
3. In the app's settings, set "After a pop-up, go to" to the view you normally use.

Discord must have desktop notifications on. Discord doesn't raise a notification for the channel you are looking at.

## On the device

- Tap the pop-up, press the dial, or press the back button to dismiss it.
- The dial scrolls the message list.
- "Dismiss pop-up", "Clear messages" and "Send test pop-up" can be mapped to buttons in DeskThing.

## Testing

| Command | What it checks |
|---|---|
| `npm test` | Pop-up, queue and return logic |
| `npm run test:e2e` | The built server, with a real Windows toast and a simulated device (build first) |
| `npm run toast` | Shows a toast as "Windows PowerShell". Add that name to "Windows apps to show" to see it on the device |
| `npm run listen` | Prints matching notifications in the terminal, including their text |

## Findings

- **Toasts need no app package.** Microsoft documents the listener for packaged apps, but an ordinary PowerShell process gets `Allowed` on this PC (Windows 11, build 26300) and can read Discord's toasts. The change event isn't used; the script polls every 750 ms.
- **Discord RPC was not used.** `NOTIFICATION_CREATE` needs the `rpc.notifications.read` scope, which Discord limits to approved partners and an app's own testers, plus a client secret. It would add `channel_id` and an icon URL, so it remains an option if those are wanted.
- **DeskThing has no pop-up overlay for apps.** The client's notification overlay is an empty stub, and messages reach only the app on screen. This app instead sends the client a `configuration` message with a new `currentView`. That is not a documented app API, so a DeskThing update could break it.
- **Apps can't see the previous view.** DeskThing reports only when this app itself opens or closes, which is why the return view is a setting.
- **Apps start with almost no environment variables.** PowerShell needs `SystemRoot` and `PATH`, so `toastSource.ts` supplies them.
- **The Car Thing runs an old browser** (the CLI targets Chrome 69). Avoid newer CSS such as flex `gap`.
