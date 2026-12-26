# Resolume Remote

Control Resolume Arena from a phone, tablet or laptop on the same Wi-Fi. No app to install on the phone.

Made by **Chintu** ([@chintu-izwi](https://github.com/chintu-izwi)).

![Clips](docs/clips.png)

> **Early version.** It passes its tests on a pretend Arena, but this version has not been proven in a real show yet. Try it with your own set before you trust it, and please [tell me](https://github.com/chintu-izwi/resolume-remote/issues) how it went.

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
- A red line on top means taps do nothing, and says why.

## Safety

**There is no password.** Everybody on the same Wi-Fi can control your show. Use a Wi-Fi only your team knows, and never open port 8090 to the internet.

## Port 8080 is already used

Give Arena another port in **Preferences > Webserver > Port**, for example 8082. The remote finds it by itself.

## Tests

`node test/test-server.mjs` and `node test/test-page.mjs` (needs Chrome or Edge on Windows).

MIT license. Not connected to Resolume. The QR code maker in `lib/qrcode.js` is by Kazuhiko Arase (MIT).
