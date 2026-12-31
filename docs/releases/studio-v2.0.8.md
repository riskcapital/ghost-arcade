<!-- ghost-arcade-channel: compatibility -->
# Ghost Arcade Studio 2.0.8

This update fixes a security problem, adds 23 new visuals and makes everything that follows the music move more smoothly. We recommend it for everyone on Studio.

## Security fix

A show file can contain custom code, such as the JavaScript in a three.js page. In Studio 2.0.7 and earlier, custom code in a show made by someone else could reach the rest of the app. On Windows it could download and start a program as soon as the show was opened, without asking. Mac and Linux were affected too, so please update there as well.

This only concerns shows that came from someone else. Shows you made yourself are not a risk. If you have opened shows from people you don't know, update before you open any more.

What changed:

- Custom code in a show, such as the JavaScript in a three.js or p5.js page, now plays closed off, inside its own picture.
- The problematic related commands were removed.
- We implemented additional security layers around files from other users and network connections.
- Electron updated from 42.0.0 to [42.11.18](https://releases.electronjs.org/release/v42.11.18). This brings in 16 of [Electron's published security fixes](https://github.com/electron/electron/security/advisories), six of them rated high, and fixes for 17 more known vulnerabilities. The six rated high:
  - Windows opened by a closed-off page keep its restrictions (CVE-2026-102673, CVE-2026-102674, CVE-2026-70608).
  - Pages can't read files or web content from another source through Electron's file and web handlers (CVE-2026-102675).
  - Embedded pages can't switch on Node.js in background workers (CVE-2026-102676).
  - Protection against compromised eMudhra certificates (CVE-2026-115570).

Thank you to [kta1kri](https://github.com/kta1kri), who found the problem and sent us a clear report with a fix.

Two things you may notice:

- Hydra layers now run only the sketches that come with Studio.
- On Windows, a show that uses files on a network computer Studio has not used before asks before it connects. Your own network drives keep working as they did.

## 23 new visuals

- Ten line and form pieces: Whalebone, Fault Atlas, Suture, Occultation, Switchyard, Pearl Diver, Selvedge, Echo Chamber, Brine and Snow Fence.
- Eight scenes: Ecdysis, Red Shift, Lacuna, Vesper, Riot Garden, Blackout, Cinderline and Overhang.
- Five glitch visuals: Datamosh, Chroma Tear, VHS Roll, Pixel Sort and Dropout.
- All of them answer the music. You find them at the top of the FX library.
- Visuals that draw in several steps or remember their last frame now work, your own ISF files included.

## Smoother with the music

- A setting linked to the music now glides instead of jumping from frame to frame. Pick how it moves under Feel: Silky, Liquid, Snappy, or Raw for the old instant response. The audio panel has a Feel for the whole show.
- Four new music sources that never jolt: Swell, Surge, Energy and Glide.
- Kick, snare and beat are found in a full song and at low volume, where they often stayed silent before.
- Sensitivity and the gain of each band now also change the settings linked to the music.
- A video export with a soundtrack follows the music the same way.

## Fixed

- Quasicrystal and Infinite Grid show their real picture. They only showed a color gradient. So do your own ISF files that use fwidth, dFdx or dFdy.
- Three.js pages that load three.js as a module play again. They stayed black in the last versions.
- The p5.js pages that come with Studio play without an internet connection.
- Studio tells you about new versions again, and its button opens the download page.
- Settings in the macOS menu (Cmd+,) opens the settings.
- The links in Settings, such as the ones for getting an AI key, open in your browser.
