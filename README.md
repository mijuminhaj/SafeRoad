# SafeRoad

SafeRoad is a React and Vite frontend prototype for a smart road safety and accident alert system planned for AWS.

## What you can try

- Open the landing page and browse the registration, login, password reset, and dashboard screens.
- Fill in the accident and road hazard forms. Submitting shows a demo message.
- Approve or reject sample reports in the admin dashboard. Changes last until you leave or reload the page.
- Explore the map placeholder, sample analytics and notifications, profile settings, and SOS demo. Nearby alerts start off.

The prototype uses sample data and temporary page state. It has no AWS backend, account authentication, persistent storage, live map or weather data, or alert delivery. The SOS demo sends no messages.

## Run locally

Install Node.js and npm. Use a Node.js version supported by Vite 8, such as Node.js 22.12 or later in the 22.x series. Open a terminal in the SafeRoad project folder and run:

```sh
npm ci
npm run dev
```

Open the local URL printed in the terminal.

## Check and build

```sh
npm run lint
npm run build
npm run preview
```

Vite writes the production files to `dist/`. The preview command serves those files locally.

## Planned behavior

The future backend will publish reports and send nearby incident alerts only after an administrator approves the report. Nearby alerts require explicit opt-in, and SOS will message only the user's chosen contacts. Hotspot summaries will describe historical reports in a given area and time range.
