# Event Check-In (Production-ready)

A browser-based attendee check-in app with QR scanning, manual lookup, bulk import, and attendee status tracking.

This repo has been upgraded to a production-ready static build using Vite.

## Run locally

```bash
cd /home/l2e/Videos/Demo
npm install
npm run dev
```

Then open the local Vite URL shown in the terminal.

## Build for production

```bash
cd /home/l2e/Videos/Demo
npm run build
```

The production build output is written to `dist/`.

## Preview the production build

```bash
cd /home/l2e/Videos/Demo
npm run preview
```

## Pages

- `index.html` — scan QR codes and manually confirm attendees
- `upload.html` — import attendee lists from CSV/XLSX or load demo seed data
- `attendees.html` — attendee roster, check-in stats, QR ticket preview, reset/clear controls

## Notes

- App state is stored in browser `localStorage`.
- Production build bundles dependencies and uses local module imports instead of remote CDN scripts.
- The project now includes `package.json`, Vite build config, and modular source files under `src/`.
