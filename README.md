# Little Grove

[**Launch Little Grove**](https://kidistzewdu.github.io/little-grove/) · [Watch the demo (MP4)](https://raw.githubusercontent.com/KidistZewdu/project-demos/main/videos/little-grove.mp4) · [Try each role](#try-each-role) · [Run on Windows](#start-on-windows)

[![Illustration of the Little Grove kindergarten with its school clock, trees and front door](docs/preview.png)](https://kidistzewdu.github.io/little-grove/)

Little Grove is a kindergarten management demo for administrators, teachers, and families. Use the top navigation to switch between the school overview and the sections available to your role. The overview brings together attendance, announcements, and a quick look at the school day. On smaller screens, open the navigation with the menu button.

The React and TypeScript frontend builds with Vite. Express serves the site and its API, and SQLite stores records on the machine running the server.

## Try the live demo

Open [Little Grove’s browser demo](https://kidistzewdu.github.io/little-grove/) and select Administrator, Teacher, or Parent. It starts with fictional records and requires no account or password. Try changing attendance, linking a family, or saving and publishing an announcement. Use **Switch role** to see the result from another role in the same tab. Changes stay in that tab, survive a refresh, and are separate from other visitors. Please use fictional information.

The browser demo runs SQLite in your browser and offers local announcement templates. The local setup below runs the Express server and supports separate accounts with passwords and optional AI drafting.

## Start on Windows

Clone the repository or download its source. Install Node.js 24 or newer, then open PowerShell in the project folder.

```powershell
npm.cmd ci
npm.cmd run demo
npm.cmd run build
npm.cmd start
```

Open [Little Grove](http://127.0.0.1:4173) in your browser. Keep the terminal open while reviewing the app. Press `Ctrl+C` to stop the server.

`npm.cmd run demo` displays the three locally generated passwords. Run it again to retrieve the same credentials. Passwords are generated on your machine and stored in the ignored `data/demo-credentials.json` file for this demo. SQLite stores the account password hashes and the demo records in `data/`. Keep this folder private. Changes persist across restarts.

## Try each role

- **Administrator** · `admin@littlegrove.test` can oversee the kindergarten, manage the student roster and class assignments, create parent accounts and link children, record attendance, and publish announcements.
- **Teacher** · `teacher@littlegrove.test` can review assigned classes and students, record and review attendance for those classes, and publish announcements.
- **Parent** · `parent@littlegrove.test` can see the class and attendance records of children linked to their account, plus the kindergarten’s announcements.

Sign out before switching roles, or use separate browser profiles to compare accounts side by side. To try attendance, select a class and date, mark a student present, late, or absent, then save and check the history. The default register date follows Addis Ababa time.

## Set up a family account

Sign in as an administrator and open **Families**. Choose **Add family**, enter the parent or guardian’s name, email and initial password, then select their children. Use **Edit** to update the account or its linked children. Parents sign in with the email and password set for their account. Try this workflow with fictional records in the local demo.

## Draft a school announcement

As an administrator or teacher, open **Announcements** and choose **New announcement**. Write directly in the editor or select an announcement type and topic. Add a date, time, or location if it applies, then choose **Draft with AI**. Review the suggested title and message and fill in any placeholders.

Set **Audience** before publishing. Administrators can choose **All families** or a specific class. Teachers can choose from their assigned classes. Parents see school-wide notices and notices for a class their linked children attend. Notices published before the audience field was added stay school-wide.

Choose **Save draft** at any point, including with an unfinished title, message, or audience. Open **My drafts** to return to your drafts after signing out or restarting the app. A saved audience is restored when you reopen a draft. For an older draft, choose an audience before selecting **Publish announcement**. Publication removes the draft from **My drafts** and creates a single notice for the selected audience, including when the publish request is retried.

The demo works without a key. When the drafting service is unavailable, the form offers **Use sample template**. This inserts a local template with placeholders that staff can edit. You can also write and publish directly in the form.

For live drafting, supply `OPENAI_API_KEY` to the Express server. On Windows you can set it in a private `.env` file in this folder, then start the server with `node --env-file=.env server.mjs`. If the server is already running, stop it first with `Ctrl+C` in its PowerShell window. The file is ignored by Git. `OPENAI_MODEL` is optional and defaults to `gpt-5.4-mini`. The OpenAI API may incur charges. [Model reference](https://developers.openai.com/api/docs/models/gpt-5.4-mini)

The request contains only the selected type, topic, optional date and time, and a generic location. The server validates those fields against fixed choices and formats. Announcement audiences, editor text, names, family information, attendance, and account information stay inside Little Grove. A saved draft lives in the local SQLite database and is visible only to its author. The provider request uses `store: false` to disable storage of the generated response for later API retrieval. [OpenAI Responses API reference](https://developers.openai.com/api/reference/resources/responses/methods/create)

## Back up and recover a workspace

Create a private backup folder, then run these commands from the project folder in PowerShell. Each destination needs a new name. You can back up the SQLite database while Little Grove is running.

```powershell
npm.cmd run db:backup -- "E:\LittleGroveBackups\grove-backup.sqlite"
npm.cmd run db:restore -- "E:\LittleGroveBackups\grove-backup.sqlite" "E:\LittleGroveBackups\restored"
```

To review the recovery without changing your active preview, open a separate PowerShell window in the project folder and run the restored copy on a free port.

```powershell
$env:LITTLE_GROVE_DATA_DIR = 'E:\LittleGroveBackups\restored'
$env:PORT = '4187'
npm.cmd start
```

Open [the recovery preview](http://127.0.0.1:4187). Sign in with an existing account password and check the expected students, family links, attendance, and drafts. Restoring requires signing in again. The backup contains the database and password hashes. Keep it private and store your demo passwords separately.

## Development and checks

Run `npm.cmd run api` and `npm.cmd run dev` in separate PowerShell windows, then open [the Vite development app](http://127.0.0.1:5173). `npm.cmd test` runs integration checks against a temporary SQLite database. `npm.cmd run build` checks TypeScript and builds the production frontend. `npm.cmd run build:demo` builds the browser demo into `dist-demo/` for GitHub Pages.

## Hosting and recovery architecture

Run the demo locally for a zero-cost preview with persistent records. A hosted instance needs a writable persistent disk for SQLite and its companion files. Render’s free web services use ephemeral storage, so a restart or redeploy can erase the workspace. [Render free services](https://render.com/docs/free)

The [deployment guide](deployment/README.md) covers the NGINX HTTPS proxy, SQLite replication and recovery, and when to introduce Redis or a replicated client/server database.

## Demo scope and future work

The children, families, staff, announcements, and initial attendance history are fictional. Sign-in, authorization, record changes, and attendance history use the local database. Announcements appear in the app, and the demo has no email or messaging delivery.

AI assistance drafts announcement text from listed general details. Staff choose the audience when publishing. The system makes no automated judgments or decisions about children. The manual announcement workflow runs without an AI service or API key.

Before using real records, later milestones would need production deployment with HTTPS, account recovery, automated off-device backups, audit history, record archiving, and a reviewed privacy and data retention policy.
