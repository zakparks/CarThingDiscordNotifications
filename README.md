# Discord Notifications for DeskThing

Pops up Discord DMs, mentions and messages on a Spotify Car Thing running [DeskThing](https://deskthing.app/), with pictures, custom emoji and avatars.

> **Moved to BridgeThing?** Use [Discord Notifications for BridgeThing](https://github.com/zakparks/BridgeThingDiscordNotifications) instead. New work happens there. This DeskThing version still works, but isn't actively developed.

**[Install](#install)** · [Latest release](https://github.com/zakparks/CarThingDiscordNotifications/releases/latest)

| | |
|---|---|
| ![Pop-up of a message with a custom emoji and a picture](docs/picture.png) | ![Pop-up of a text message](docs/popup.png) |
| ![List of recent messages](docs/list.png) | ![A picture filling the screen](docs/fullscreen.png) |

<sub>The app's own page at the Car Thing's 800x480 resolution, with made-up messages. DeskThing's media controls, if you use them, take up the bottom of the screen unless a picture is filling it.</sub>

## What you need

- A Windows PC. Tested on Windows 11 only.
- A Car Thing already connected to DeskThing 0.11 or later. If yours isn't set up yet, start with the [Car Thing wiki](https://carthing.wiki/first-steps/flashing/).
- The Discord desktop app, with desktop notifications turned on in Discord's settings.

## Install

1. In DeskThing, go to **Downloads > Add App**, paste this address and select **Add Repository**:
   ```
   https://github.com/zakparks/CarThingDiscordNotifications
   ```
2. Close that box and select **Refresh**. Without this, DeskThing may forget the app when it restarts.
3. On the Discord Notifications card, select **Download Latest**, then **Initialize App**.
4. Open the app's settings and set **After a pop-up, go to** to the view you normally use.
5. Open Discord Notifications on the Car Thing and tap **Send a test**.

You now have text-only notifications, read from Windows. For pictures, custom emoji and avatars, continue below.

### Updating

DeskThing finds new versions but doesn't install them for you. It checks about once a day, when it starts.

1. Stop Discord Notifications in DeskThing.
2. Under **Downloads**, select **Refresh** to check for a new version right away.
3. On the Discord Notifications card, select **Download Latest**, then **Initialize App**. Leave **Overwrite Existing App Files?** off to keep your settings.

If the app then stays on "Connecting…", DeskThing has lost track of it: fully quit DeskThing on the PC and open it again.

### Installing from a zip

If adding the repository doesn't work, download `discord-notifications-v<version>.zip` from the [latest release](https://github.com/zakparks/CarThingDiscordNotifications/releases/latest) and don't unzip it. In DeskThing, go to **Downloads > Add App > Upload Local File** and pick the zip. To update, stop the app and do the same with the new zip.

## Turn on pictures, emoji and avatars

This connects to the Discord app on your PC. Discord only allows it for a Discord app's owner and testers, so you need to create your own. It's free and needs no bot.

1. In the [Discord Developer Portal](https://discord.com/developers/applications), select **New Application** and give it any name.
2. On its **OAuth2** page, add the redirect `http://localhost` and save. No port is needed.
3. On the same page, copy the **Client ID**, then reset and copy the **Client Secret**.
4. Press <kbd>Win</kbd>+<kbd>R</kbd> and run:
   ```
   notepad %LOCALAPPDATA%\deskthing-discord-notifications\discord.env
   ```
   The app creates this file, with blanks to fill in, the first time it runs.
5. Paste your values straight after the equals signs, then save:
   ```
   CLIENT_ID=your client ID
   CLIENT_SECRET=your client secret
   ```
6. Restart Discord Notifications in DeskThing, then approve the prompt that appears in Discord.

If the file isn't there, download `discord.env.example` from the release, put it in that folder and rename it to `discord.env`.

Treat the client secret like a password. The app keeps it, and your Discord sign-in (`token.json`), in that folder on your PC. They aren't DeskThing settings because DeskThing sends app settings to every connected device.

## On the Car Thing

- Tap a pop-up, press the dial, or press the back button to dismiss it.
- Tap a picture in a pop-up to fill the screen. Tap again to go to the message list.
- Tap a message in the list to open it. Tap again to return to the list.
- Turn the dial to scroll the list.
- In DeskThing, you can map buttons to "Dismiss pop-up", "Clear messages" and "Send test pop-up".

## Troubleshooting

| Problem | Try this |
|---|---|
| Nothing pops up | Check that Discord shows its own desktop notification. It doesn't for the channel you're looking at. |
| The app says Windows is blocking access | Open Windows **Settings > Privacy & security > Notifications** and allow desktop apps. |
| Messages are text only | Check `discord.env`, make sure Discord is running, then restart the app in DeskThing. Its log lines start with `Discord RPC:`. |
| You declined or missed the Discord prompt | Restart the app in DeskThing to be asked again. |
| The wrong screen appears after a pop-up | Change **After a pop-up, go to** in the app's settings. |

### No apps on the Car Thing after it restarts

If the Car Thing shows only a clock, or says it's disconnected from the server, its USB connection to DeskThing may not have been set up again after a restart. Try turning on **Auto Config** in DeskThing under **Settings > Device**, then replug the Car Thing.

If that doesn't help, set up the connection yourself in PowerShell. The first command lists your devices:

```powershell
$adb = "$env:LOCALAPPDATA\Programs\deskthing\resources\win\adb.exe"
& $adb devices
```

Put your Car Thing's serial number from that list in place of `YOUR_SERIAL`:

```powershell
& $adb -s YOUR_SERIAL reverse tcp:8891 tcp:8891
```

`8891` is DeskThing's default port. If you changed it, use yours in both places.

**Don't run `adb reverse --list`.** On the Car Thing this was tested with, it dropped the USB connection until the device was restarted.

### DeskThing's top menu

DeskThing's top menu drops down for about 3 seconds when a pop-up appears. That comes from DeskThing, and this app can't currently prevent it.

## Privacy

Messages are kept in memory and never written to disk by this app. It contacts only Discord, and pictures load only from Discord's own servers, through DeskThing on your PC. **Hide message text** in the settings shows who a message is from without what it says.

## Development

Needs Node.js 22.

```
npm install
npm run build
```

The installable zip is written to `dist/`, along with `latest.json`. Attach both to each GitHub release: DeskThing reads `latest.json` to find the new version.

| Command | What it does |
|---|---|
| `npm test` | Unit tests |
| `npm run typecheck` | TypeScript checks |
| `npm run test:e2e` | Runs the built server with a real Windows toast and a simulated device (build first) |
| `npm run toast` | Shows a toast as "Windows PowerShell". Add that name to **Windows apps to show** to see it on the device |
| `npm run rpc:check` | Checks that Discord is running and accepts your client ID |
| `npm run rpc:probe` | Prints the structure of incoming notifications, without names or text |
| `npm run webhook` | Posts a custom emoji and a picture to your own server. Needs `WEBHOOK_URL` and `EMOJI` in `discord.env` |
| `npm run screenshots` | Renders the pictures in this README with Chrome (build first) |
| `npm run capture` | Saves what the Car Thing is showing to `captures/`, over USB. Add `-- 5` to wait 5 seconds first |
| `npm run listen` | Prints matching Windows notifications in the terminal, including their text |

### How it works

- **Discord RPC** (main): the Discord desktop app sends each notification over a local pipe. See `server/discordRpc.ts` and `server/discordMessage.ts`.
- **Windows notifications** (backup): `deskthing/bin/toast-listener.ps1` reads Discord's toasts whenever RPC isn't set up or connected.
- **Pop-ups:** `server/session.ts` switches the Car Thing to this app, waits for the page to load, shows the message, then switches to the configured view.
- **The page:** `src/` runs on the Car Thing, which has no internet access, so images load through DeskThing's proxy on the PC.

### Findings that may help other DeskThing developers

- **DeskThing has no pop-up overlay for apps.** Messages reach only the app on screen. This app instead sends the client a `configuration` message with a new `currentView`. That isn't a documented app API, so a DeskThing update could break it.
- **The media controls are outside the app's page.** The app hides and restores them through the same `configuration` message.
- **DeskThing reports "closed" when the app is still open.** Any change to the client's preferences does this, including its app tray sliding in or out. The server asks the page before believing it.
- **Apps can't see the previous view,** which is why the return view is a setting.
- **Tapping an app's page can make the buttons look frozen.** The page then has focus, and DeskThing's client library passes on only key down and up, not the short presses that the top and back buttons are mapped to. The menu opened by the dial also needs real key presses in DeskThing's own page. `src/buttons.ts` sends the missing presses and hands focus back.
- **Updates don't reload an open page.** The page reports its version and the server reloads it on a mismatch.
- **Apps start with almost no environment variables.** PowerShell needs `SystemRoot` and `PATH`, so `server/toastSource.ts` supplies them.
- **The Car Thing runs an old browser** (the CLI targets Chrome 69). Avoid newer CSS such as flex `gap`.
- **Reading toasts needs no app package,** although Microsoft documents the listener for packaged apps. The script polls every 750 ms.
- **Discord documents `rpc.notifications.read` as partner-only,** but it was granted to an unapproved app's owner. If DeskThing's official Discord app uses the same Discord app, the token carries its voice, video and screen share scopes too.

Not affiliated with Discord, Spotify or DeskThing.

## License

[MIT](LICENSE)
