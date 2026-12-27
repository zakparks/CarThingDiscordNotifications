# Discord Notifications for DeskThing

Pops up Discord DMs, mentions and messages on a Spotify Car Thing running DeskThing 0.11. Windows only.
See [PRIMER.md](PRIMER.md) for the background.

## How it works

Messages come from one of two sources:

- **Discord RPC** (main, optional): the Discord desktop app sends each notification over a local pipe, with images, custom emoji and avatars. See `server/discordRpc.ts` and `server/discordMessage.ts`.
- **Windows notifications** (backup): `deskthing/bin/toast-listener.ps1` reads Discord's toasts, which are text only. Used whenever RPC isn't set up or isn't connected.

`server/session.ts` decides what is on screen. For a pop-up it switches the Car Thing to this app, waits for the page to load, shows the message, then switches to the configured view. `src/` is the page on the Car Thing. It has no internet access, so images load through DeskThing's proxy on the PC, and only from Discord's own hosts.

Messages are kept in memory and never written to disk by this app.

## Install

1. `npm install`, then `npm run build`.
2. In DeskThing: Downloads > Upload App, and pick the zip in `dist/`.
3. In the app's settings, set "After a pop-up, go to" to the view you normally use.

## Set up Discord RPC

1. Create an app in the [Discord Developer Portal](https://discord.com/developers/applications). On its OAuth2 page, add the redirect `http://localhost`.
2. Create `%LOCALAPPDATA%\deskthing-discord-notifications\discord.env`:
   ```
   CLIENT_ID=...
   CLIENT_SECRET=...
   ```
3. Restart the app in DeskThing and approve the prompt in Discord. The sign-in is saved beside `discord.env` and renews itself.

These are not DeskThing settings because DeskThing sends app settings to every connected device. Discord limits RPC to the app's owner and testers, so each user needs their own Discord app.

Discord must have desktop notifications on. Discord doesn't raise a notification for the channel you are looking at.

## On the device

- Tap the pop-up, press the dial, or press the back button to dismiss it.
- Tap an image in a pop-up to fill the screen with it. Tap anywhere to close it to the message list.
- Tap a message in the list to open it, and tap again to return to the list.
- The dial scrolls the message list.
- "Dismiss pop-up", "Clear messages" and "Send test pop-up" can be mapped to buttons in DeskThing.

## Testing

| Command | What it checks |
|---|---|
| `npm test` | Pop-up, queue and return logic |
| `npm run test:e2e` | The built server, with a real Windows toast and a simulated device (build first) |
| `npm run toast` | Shows a toast as "Windows PowerShell". Add that name to "Windows apps to show" to see it on the device |
| `npm run rpc:check` | Discord is running and accepts the client ID |
| `npm run rpc:probe` | Prints the structure of incoming RPC notifications, without names or text |
| `npm run webhook` | Posts a custom emoji and a picture to your own server. Needs `WEBHOOK_URL` and `EMOJI` in `discord.env` |
| `npm run listen` | Prints matching notifications in the terminal, including their text |

## Findings

- **Toasts need no app package.** Microsoft documents the listener for packaged apps, but an ordinary PowerShell process gets `Allowed` on this PC (Windows 11, build 26300) and can read Discord's toasts. The change event isn't used; the script polls every 750 ms.
- **RPC works for an unapproved app's owner.** Discord documents `rpc.notifications.read` as partner-only, but it was granted here. If the same Discord app is also used by DeskThing's official Discord app, the token carries that app's voice, video and screen share scopes too.
- **DeskThing has no pop-up overlay for apps.** The client's notification overlay is an empty stub, and messages reach only the app on screen. This app instead sends the client a `configuration` message with a new `currentView`. That is not a documented app API, so a DeskThing update could break it.
- **Updates don't reload an open page.** The device keeps running the old page if it was on screen, so the page reports its version and the server reloads it on a mismatch.
- **The media controls are outside the app's page.** To show an image over them, the app hides them through the same `configuration` message, then restores them.
- **DeskThing reports "closed" when the app is still open.** Any change to the client's preferences, including its app tray sliding in or out, does this. The server asks the page before believing it.
- **Apps can't see the previous view.** DeskThing reports only when this app itself opens or closes, which is why the return view is a setting.
- **Apps start with almost no environment variables.** PowerShell needs `SystemRoot` and `PATH`, so `toastSource.ts` supplies them.
- **The Car Thing runs an old browser** (the CLI targets Chrome 69). Avoid newer CSS such as flex `gap`.
