# Resolume Remote

Control Resolume Arena from a phone, tablet or laptop on the same Wi-Fi. No app to install on the phone.

Made by **Chintu** ([@chintu-izwi](https://github.com/chintu-izwi)).

![Clips](docs/clips.png)

> **Works with my own Arena.** The newest parts (live picture, time left, the Hold / Click switch) are still fresh, so try it with your own set before a show, and please [tell me](https://github.com/chintu-izwi/resolume-remote/issues) how it went.

## Start (Windows)

1. Install [Node.js](https://nodejs.org) 22 or newer.
2. Press **Code > Download ZIP** on this page and unzip it.
3. In Arena: **Preferences > Webserver**, switch on **Enable Webserver & REST API**.
4. Double-click `Start Remote.bat`. Leave the black window open.
5. On the PC open http://localhost:8090 and press **⚙**. Scan the QR code with the phone.

Switch the phone's Auto-Lock off during a show.

## What it does

| Screen | |
|---|---|
| **Clips** | Decks, columns and clips, what is playing on each layer, time left, pause and restart |
| **My Pages** | Your own pages with buttons, faders and knobs. Start with the **Layout gallery** |
| **Layers** | Groups and layers: master, opacity, bypass, solo, clear |
| **Master** | Tempo, crossfader, fade to black, clear all |
| **📺** | Live picture of the output |

- STROBE and BLACKOUT let go by themselves about 2 seconds after a phone loses the Wi-Fi. A **Click** switch makes them stay on instead.
- A red line on top means taps do nothing, and says why, also when Arena hangs.

## Safety

**There is no password.** Everybody on the same Wi-Fi can control your show. Use a Wi-Fi only your team knows, and never open port 8090 to the internet.

## Port 8080 is already used

Give Arena another port in **Preferences > Webserver > Port**, for example 8082. The remote finds it by itself.

## Versions

**2.3** (26 December 2026): STROBE and BLACKOUT also let go when the server is closed or the line to Arena drops. Fade to black goes by the real level. Swiping a wide page starts no clips. The All-in-one page is fixed. A red line when Arena hangs.

Known faults, next to be fixed: a phone can jump to another page when someone deletes one, Duplicate puts the copy on top of the original, a wrong Arena address typed on the PC crashes the server, and very quick taps on +1 BPM can get lost.

## Tests

`node test/test-server.mjs` and `node test/test-page.mjs` (needs Chrome or Edge on Windows).

MIT license. Not connected to Resolume. The QR code maker in `lib/qrcode.js` is by Kazuhiko Arase (MIT).
