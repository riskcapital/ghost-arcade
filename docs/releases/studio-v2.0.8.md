<!-- ghost-arcade-channel: compatibility -->
# Ghost Arcade Studio 2.0.8

This update closes security holes, adds 23 new visuals and makes everything that follows the music move more smoothly. Please install it, above all if you open shows, packages, sketches or drawings that came from someone else.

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

## Security

- Code inside a show file stays inside its own picture. Three.js pages now play closed off, the way p5.js sketches already did, and Hydra layers run only the sketches that come with Studio. Before this, code in a show made by someone else could reach the rest of the app and, on Windows, start a program.
- Studio no longer contains the old commands for downloading and starting an installer. Updates come from the website, as they have for a while.
- Pages in a show can no longer read your media files.
- Opening a project package unpacks plain files into its own new folder and nothing else.
- Importing an SVG in Stage Edit takes its shapes and leaves everything else in the file behind.
- Studio's own windows can no longer be sent to a web page, and only its own output windows get Studio's commands.
- Newer versions of the parts Studio is built on (Electron 42.11.18 and the phone connection), with their security fixes. Another device on the network can no longer crash a running show through the phone connection.
- Tools that fetch from the web on Studio's behalf reach only the services Studio works with.
- On Windows, a show that uses files on a network computer Studio has not used before asks before it connects. Your own network drives keep working as they did.

## Fixed

- Quasicrystal and Infinite Grid show their real picture. They only showed a colour gradient. So do your own ISF files that use fwidth, dFdx or dFdy.
- Three.js pages that load three.js as a module play again. They stayed black in the last versions.
- The p5.js pages that come with Studio play without an internet connection.
- Studio tells you about new versions again, and its button opens the download page.
- Settings in the macOS menu (Cmd+,) opens the settings.
- The links in Settings, such as the ones for getting an AI key, open in your browser.
