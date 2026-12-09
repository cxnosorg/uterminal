# UTerminal

<!-- TOC -->

- [1. Quick start](#1-quick-start)
- [2. Build and package](#2-build-and-package)
- [3. GNS3 desktop console](#3-gns3-desktop-console)

<!-- /TOC -->

A cross-platform SSH, Telnet, and serial terminal built with Electron, React function components, and TypeScript. Includes independent session tabs, an SFTP browser for SSH sessions, and independently selectable app and terminal color schemes.

## 1. Quick start

Requires Node.js 22+ and npm. Build on the target operating system because serial ports use native modules.

```bash
npm install
npm run start
```

Search terminal output from the sidebar's search button, with `Ctrl+F` on Windows and Linux, or with `Command+F` on macOS.

## 2. Build and package

| Platform              | Installer            | Unpacked app         |
| --------------------- | -------------------- | -------------------- |
| macOS (Apple Silicon) | `npm run dist:mac`   | `npm run pack`       |
| Windows (x64)         | `npm run dist:win`   | `npm run pack:win`   |
| Linux (x64)           | `npm run dist:linux` | `npm run pack:linux` |

## 3. GNS3 desktop console

In GNS3, go to **Edit → Preferences → General preferences → Console applications** and set a custom **Telnet** console command. On Windows, use the installed executable path.

```text
"C:\Program Files\UTerminal\UTerminal.exe" --telnet "%h" "%p" --title="%d" --project-id="%i" --node-id="%n"
```

On macOS, use the app executable directly, for example `/Applications/UTerminal.app/Contents/MacOS/UTerminal`. On Linux, use the installed executable path or `uterminal` if it is on `PATH`.

Opening a node console creates a temporary Telnet tab named after the node. Opening it again selects the existing tab, reconnecting if the session ended or the endpoint changed. The project and node IDs distinguish nodes with the same name. Without those IDs, UTerminal matches by host, port, and title.
