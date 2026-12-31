<!-- ghost-arcade-channel: compatibility -->
# Ghost Arcade Studio 2.0.8

This is a security update. Please install it, above all if you open shows, packages, sketches or drawings that came from someone else.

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

- Three.js pages that load three.js as a module play again. They stayed black in the last versions.
- The p5.js pages that come with Studio play without an internet connection.
- Studio tells you about new versions again, and its button opens the download page.
- Settings in the macOS menu (Cmd+,) opens the settings.
- The links in Settings, such as the ones for getting an AI key, open in your browser.
