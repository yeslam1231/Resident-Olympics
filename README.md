# Resident Olympics

A live quiz game for cardiac surgery residents: a question with an image and multiple-choice answers on the big screen, a countdown, and an automatic scoreboard.

Residents join by scanning a QR code and answer on their own phones, with no account. The organizer runs the game from `host.html` on the projector laptop.

## Try it without Firebase (demo mode)

If `config.js` is set to `null` the site runs in demo mode, which works between tabs of one browser. Serve the folder (`python3 -m http.server`), open `host.html`, load the sample questions, open the lobby, then open the join link in a few more tabs.

## Go live (about 10 minutes, once)

1. **Create a Firebase project.** Go to https://console.firebase.google.com, add a project (Google Analytics is not needed).
2. **Turn on anonymous sign-in.** Build → Authentication → Get started → Sign-in method → Anonymous → Enable.
3. **Create the database.** Build → Firestore Database → Create database → Production mode. Pick a nearby region (for the Gulf, `me-central1` Doha or `me-central2` Dammam).
4. **Set the rules.** Firestore → Rules. Replace everything with the contents of [`firestore.rules`](firestore.rules) and publish.
5. **Connect the site.** Project settings (gear icon) → Your apps → Web (`</>`) → register an app → copy the `firebaseConfig` values into [`config.js`](config.js) as `window.RO_FIREBASE_CONFIG = { ... };`. These values are public identifiers, safe to commit.
6. **Publish the site.** In this GitHub repository: Settings → Pages → Deploy from a branch → choose the branch and `/ (root)`. The site appears at `https://<your-username>.github.io/Resident-Olympics/`.
7. **If the site reports it could not connect,** add `<your-username>.github.io` under Firebase → Authentication → Settings → Authorized domains, and check that `config.js` was saved and pushed.

The organizer opens `…/Resident-Olympics/host.html`. Players get the address from the QR code in the lobby.

## Running a game

1. **Questions tab.** Add questions, each with an optional image, two to five choices, a time limit and a point value. Questions are stored in the browser on that device; keep a copy with **Online backup** or **Export file**.
2. **Run a game tab.** Choose the scoring and, for a team game, list the team names. Open the lobby.
3. **Lobby.** Put the host screen on the projector. Residents scan the code and enter a name. In a team game each team joins on one device and picks its team name.
4. **Each question.** The clock runs. Phones lock just after zero (0.4 seconds, so no phone cuts a player short because its clock is slightly off). The host waits 1.5 seconds for answers still on their way from slow connections (no wait if everyone has answered), then reveals the answer with the scoreboard beside it. Each device checks its clock against the server several times, so the countdown matches on every screen even if a phone's own clock is wrong. The button under the clock reveals early: it reads **Stop the clock**, and changes to **Reveal the answer** once everyone has answered. Then **Next question**.
5. **Final result.** A podium on the big screen and on every phone, the full ranking, and **Download results** for a spreadsheet file.

**End game now** sits at the top of the screen, beside **Exit to editor**, and asks for a second press.

If the host laptop or a phone reloads mid-game, it picks up where it left off.

## Scoring

- **Correct plus speed:** a correct answer earns 1,000 points at the start of the clock, sliding to 500 at the buzzer, times the question's point value. Each phone times its own answer, from the question appearing on it to the tap, so a slow connection does not cost speed points. The scoring accepts that time only within 2 seconds of what the server saw, so a phone cannot claim to be faster than that.
- **Correct answers only:** a correct answer earns the question's point value. Ties go to whoever spent less time on their correct answers.
- **Double points:** a question with a point value of 2 or more turns the big screen and the phones red and shows a pulsing ×2 badge.
- **Teams:** one device per team and one scoreboard row per team, enforced by the database rules: only the device holding a team's claim can answer for it. If a team's device fails, an organizer types the takeover password on the replacement device; the old device is disconnected and the team keeps its score. This needs the current [`firestore.rules`](firestore.rules) published in Firebase.

## Good to know before the day

- The correct answer is never sent to phones until the host reveals it, and the database rules stop anyone answering twice, late, or for someone else.
- Firebase's free plan is enough for one conference game. Each question image is sent to every phone, so keep images to what the question needs.
- Rehearse once on the venue Wi-Fi with a few phones. Phones on mobile data work too.
- If a phone misses a question over the live connection, it fetches it directly within about a second.
- A phone that loses its connection shows a red **No connection** bar. An answer tapped while offline is sent when the connection returns, and counts if it arrives within the 1.5-second grace after the buzzer.
- Anyone who has the host address could open their own separate game, but cannot touch yours: a game belongs to the browser that opened it.

## Updating the site

Pages left open from before an update keep running the old code. Each page checks `version.json` every minute and shows **Reload** when a newer version is published. When changing the code, set the same new value in `version.json`, `RO.VERSION` in `js/common.js` and the `?v=` on the files in `index.html` and `host.html`.

## Online backup of the questions

The Questions tab has an **Online backup** panel. Type a passphrase (at least 8 characters), then **Save online**. On any other computer, open the host page, type the same passphrase and **Load from online**. The backup holds the questions, answers and any images added in the editor.

The backup is stored in your Firebase database under an address derived from the passphrase. It cannot be listed or searched, so only someone who knows the passphrase can open it, and anyone who knows it can also overwrite it. Use a passphrase residents would not guess, and still keep an exported file as a second copy.

The backup needs the current [`firestore.rules`](firestore.rules) published in Firebase (Firestore → Rules → paste → Publish).

## Question bank images

`media/` holds the images for the conference question bank, under random file names so they do not hint at the answers. The question files themselves (which contain the answers) are deliberately **not** in this repository, because the site is public. Keep them on the organizer's computer and load them on the host page with **Import file** (replace) or **Add from file** (append one or more topic files).

## Quiz file format

```json
{
  "format": "resident-olympics-quiz",
  "version": 1,
  "title": "Resident Olympics",
  "questions": [
    {
      "text": "Which conduit has the best long-term patency when grafted to the LAD?",
      "image": "",
      "options": ["Radial artery", "Left internal thoracic artery", "Great saphenous vein"],
      "correct": 1,
      "seconds": 20,
      "points": 1,
      "explanation": "Shown with the answer."
    }
  ]
}
```

`correct` counts from 0. `image` is a `data:` URL; the editors create it when you choose a picture.

## Files

- `index.html`, `js/player.js` — what residents see
- `host.html`, `js/host.js` — question editor and big-screen stage
- `js/backend.js` — live connection (Firebase) and demo mode
- `js/common.js` — quiz format, image shrinking, scoring
- `firestore.rules` — who may read and write what
- `vendor/` — Firebase SDK 10.14.1 and qrcode-generator 1.4.4, bundled so the site has no other dependencies
- `media/` — question bank images
- `assets/` — logo and backdrop
