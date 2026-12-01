/* Resident Olympics — host: build the quiz, run the game on the big screen. */
(function () {
  "use strict";
  const RO = window.RO;
  const h = RO.h;
  const root = document.getElementById("app");
  const HOST_GAME_KEY = "ro-host-game";
  const SETUP_KEY = "ro-host-setup";

  let be = null;
  let quiz = RO.normalizeQuiz({});
  let view = "questions"; // questions | edit | setup | stage
  let draft = null; // question being edited
  let draftIsNew = false;
  let setup = { scoring: "speed", teams: [] };
  let code = null;
  let G = null; // live game document
  let P = []; // players
  let A = []; // answers
  let unsubs = [];
  let stageKey = "";
  let claims = {}; // team position -> {uid, at}: the device that plays for each team
  let rulesOutdated = false; // the Firebase rules predate team claims
  let gotAnswers = false; // the answers list has arrived at least once since connecting
  let revealing = false;
  let revealedCount = -1; // answers counted in the last reveal of the current question
  let busy = false;
  let armed = ""; // which two-step button is waiting for its second press

  function lsGet(k) {
    try {
      return localStorage.getItem(k);
    } catch (e) {
      return null;
    }
  }
  function lsSet(k, v) {
    try {
      if (v == null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch (e) {}
  }
  function fail(e) {
    console.error(e);
    RO.toast(e && e.message ? e.message : "Something went wrong.", "bad");
  }
  function persistQuiz() {
    RO.saveQuiz(quiz).catch(function () {
      RO.toast("This browser would not save the quiz. Export it to a file before closing.", "bad");
    });
  }
  function joinUrl() {
    return new URL(".", location.href).href + "?code=" + code;
  }
  // A button that asks once more before doing something that cannot be undone.
  function twoStep(id, label, confirmLabel, cls, fn) {
    const on = armed === id;
    return h("button." + cls.split(" ").join("."), {
      type: "button",
      onclick: function () {
        if (on) {
          armed = "";
          fn();
        } else {
          armed = id;
          render(true);
          setTimeout(function () {
            if (armed === id) {
              armed = "";
              render(true);
            }
          }, 4000);
        }
      },
    }, on ? confirmLabel : label);
  }

  /* ================= Shell ================= */
  function shell(content) {
    function tab(id, label) {
      return h("button.tab", {
        type: "button",
        "aria-current": String(view === id || (id === "questions" && view === "edit")),
        onclick: function () {
          view = id;
          render();
        },
      }, label);
    }
    return h("div.shell",
      h("header.topbar",
        h("img.logo", { src: "assets/gscs-logo.png", alt: "Gulf Society for Cardiac Surgery" }),
        h("div.brand", "Resident ", h("b", "Olympics")),
        h("span.label", "Host"),
        h("div.spacer"),
        h("nav.tabs", tab("questions", "Questions"), tab("setup", "Run a game"))
      ),
      h("main.main",
        be.mode === "demo"
          ? h("div.notice", h("strong", "Demo mode. "), "Players can only join from other tabs of this browser. Add your Firebase config to config.js to play across phones (see README).")
          : null,
        content
      )
    );
  }

  /* ================= Questions ================= */
  function viewQuestions() {
    const fileIn = h("input", { type: "file", accept: "application/json,.json", hidden: true, id: "import-file", onchange: function (e) { importQuiz(e, false); } });
    const addIn = h("input", { type: "file", accept: "application/json,.json", hidden: true, id: "add-file", multiple: true, onchange: function (e) { importQuiz(e, true); } });
    const list = quiz.questions.map(function (q, i) {
      const problem = RO.questionProblem(q);
      return h("div.qrow",
        h("div.n", String(i + 1)),
        h("div.thumb", { style: q.image ? "background-image:url('" + q.image.replace(/'/g, "%27") + "')" : "" }),
        h("div.t",
          h("p", q.text || "(image only)"),
          problem
            ? h("small.warn", "This question " + problem)
            : h("small", RO.LETTERS[q.correct] + " correct · " + q.options.length + " choices · " + q.seconds + " s" + (q.points > 1 ? " · ×" + q.points + " points" : ""))
        ),
        h("div.acts",
          h("button.btn.small.quiet", { type: "button", "aria-label": "Move up", disabled: i === 0, onclick: function () { move(i, -1); } }, "↑"),
          h("button.btn.small.quiet", { type: "button", "aria-label": "Move down", disabled: i === quiz.questions.length - 1, onclick: function () { move(i, 1); } }, "↓"),
          h("button.btn.small", { type: "button", onclick: function () { draft = JSON.parse(JSON.stringify(q)); draftIsNew = false; view = "edit"; render(); } }, "Edit")
        )
      );
    });
    return shell([
      h("div.row",
        h("label.field.grow", h("span", "Game title"),
          h("input", { type: "text", id: "quiz-title", value: quiz.title, maxlength: 80, onchange: function (e) { quiz.title = e.target.value.trim() || "Resident Olympics"; persistQuiz(); } })
        )
      ),
      h("div.row",
        h("h2.grow", { style: "font-size:30px" }, quiz.questions.length + (quiz.questions.length === 1 ? " question" : " questions")),
        fileIn,
        addIn,
        h("button.btn.small.quiet", { type: "button", title: "Replace these questions with a quiz file", onclick: function () { fileIn.click(); } }, "Import file"),
        h("button.btn.small.quiet", { type: "button", title: "Add the questions from one or more quiz files to this list", onclick: function () { addIn.click(); } }, "Add from file"),
        h("button.btn.small.quiet", { type: "button", disabled: !quiz.questions.length, onclick: exportQuiz }, "Export file"),
        h("button.btn.primary", { type: "button", onclick: function () { draft = RO.blankQuestion(); draftIsNew = true; view = "edit"; render(); } }, "Add question")
      ),
      quiz.questions.length
        ? h("form.row", { onsubmit: function (e) {
            e.preventDefault();
            const v = Math.min(600, Math.max(5, Math.round(Number(document.getElementById("all-seconds").value) || RO.DEFAULT_SECONDS)));
            quiz.questions.forEach(function (q) { q.seconds = v; });
            persistQuiz();
            render();
            RO.toast("Every question now has " + v + " seconds.");
          } },
            h("label", { for: "all-seconds", class: "muted", style: "font-size:15px" }, "Time to answer for every question (seconds)"),
            h("input", { type: "number", id: "all-seconds", min: 5, max: 600, value: RO.DEFAULT_SECONDS, style: "width:90px" }),
            h("button.btn.small", { type: "submit" }, "Apply to all"))
        : null,
      quiz.questions.length
        ? h("div.qlist", list)
        : h("div.empty",
            h("p", "No questions yet. Add your first one, import a quiz file, or load five sample questions to see how a round plays."),
            h("button.btn", { type: "button", onclick: function () { quiz = RO.sampleQuiz(); persistQuiz(); render(); } }, "Load sample questions")
          ),
      h("p.muted", { style: "font-size:15px" }, "Questions are saved in this browser on this device. Keep a copy in the online backup below, or export a file."),
      backupPanel(),
    ]);
  }
  /* ---------- Online backup ----------
     The quiz is stored in the game's database under an address derived from a passphrase.
     Whoever knows the passphrase can load or overwrite it; nobody can list or guess addresses. */
  const PASS_KEY = "ro-backup-pass";
  let backupBusy = false;
  async function vaultPath() {
    const pass = (document.getElementById("backup-pass").value || "").trim();
    if (pass.length < 8) throw new Error("Use a passphrase of at least 8 characters.");
    if (!window.crypto || !crypto.subtle) throw new Error("Online backup needs a secure (https) page.");
    const bytes = new TextEncoder().encode("resident-olympics-vault:" + pass);
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
    lsSet(PASS_KEY, pass);
    return "vaults/" + hash.map(function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }
  function backupPanel() {
    return h("form.panel", { onsubmit: function (e) { e.preventDefault(); } },
      h("h2", "Online backup"),
      h("p.muted", be.mode === "demo"
        ? "In demo mode the backup stays in this browser. Connect Firebase to keep it online."
        : "Keeps a copy of these questions, answers and images online, protected by a passphrase you choose. Load it on any computer with the same passphrase. Anyone who knows the passphrase can read the answers, so share it only with co-organizers."),
      h("div.row",
        h("label.field.grow", h("span", "Passphrase (at least 8 characters)"),
          h("input", { type: "text", id: "backup-pass", autocomplete: "off", spellcheck: "false", value: lsGet(PASS_KEY) || "", placeholder: "for example: gscs-olympics-2026-heart" })),
        h("button.btn", { type: "button", id: "backup-save", disabled: backupBusy || !quiz.questions.length, onclick: backupSave }, "Save online"),
        h("button.btn", { type: "button", id: "backup-load", disabled: backupBusy, onclick: backupLoad }, "Load from online"))
    );
  }
  async function backupSave() {
    backupBusy = true;
    try {
      const path = await vaultPath();
      const old = await be.getCol(path + "/questions");
      const keep = new Set(quiz.questions.map(function (q) { return q.id; }));
      // One record per question, so a question with a large image still fits.
      for (const q of quiz.questions) await be.setDoc(path + "/questions/" + q.id, q);
      for (const o of old) if (!keep.has(o.id)) await be.deleteDoc(path + "/questions/" + o.id);
      await be.setDoc(path, { title: quiz.title, order: quiz.questions.map(function (q) { return q.id; }), savedAt: be.TS });
      RO.toast("Saved " + quiz.questions.length + " questions online.");
    } catch (e) {
      fail(/permission|insufficient/i.test(String(e && (e.code || e.message))) ? new Error("The database refused the backup. Publish the updated rules in Firebase first (see README).") : e);
    }
    backupBusy = false;
    render();
  }
  async function backupLoad() {
    backupBusy = true;
    try {
      const path = await vaultPath();
      const meta = await be.getDoc(path);
      if (!meta) throw new Error("No backup found for that passphrase. Check the spelling.");
      const byId = {};
      (await be.getCol(path + "/questions")).forEach(function (q) { byId[q.id] = q; });
      const next = RO.normalizeQuiz({ title: meta.title, questions: (meta.order || []).map(function (id) { return byId[id]; }).filter(Boolean) });
      if (!next.questions.length) throw new Error("That backup is empty.");
      quiz = next;
      persistQuiz();
      RO.toast("Loaded " + next.questions.length + " questions" + (meta.savedAt ? ", saved " + new Date(meta.savedAt).toLocaleString() : "") + ".");
    } catch (e) {
      fail(/permission|insufficient/i.test(String(e && (e.code || e.message))) ? new Error("The database refused the request. Publish the updated rules in Firebase first (see README).") : e);
    }
    backupBusy = false;
    render();
  }
  function move(i, d) {
    const qs = quiz.questions;
    const t = qs[i];
    qs[i] = qs[i + d];
    qs[i + d] = t;
    persistQuiz();
    render();
  }
  function exportQuiz() {
    const blob = new Blob([JSON.stringify(quiz, null, 1)], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: (quiz.title || "quiz").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() + ".json" });
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  // append = false replaces the quiz with one file; append = true adds one or more files to it.
  function importQuiz(e, append) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    Promise.all(files.map(function (f) { return f.text(); })).then(function (texts) {
      const sets = texts.map(function (t) { return RO.normalizeQuiz(JSON.parse(t)); });
      const incoming = [].concat.apply([], sets.map(function (x) { return x.questions; }));
      if (!incoming.length) throw new Error("That file has no questions in it.");
      if (append) {
        const have = new Set(quiz.questions.map(function (q) { return q.id; }));
        let skipped = 0;
        incoming.forEach(function (q) {
          if (have.has(q.id)) { skipped += 1; return; }
          have.add(q.id);
          quiz.questions.push(q);
        });
        RO.toast("Added " + (incoming.length - skipped) + " questions." + (skipped ? " " + skipped + " were already in the list." : ""));
      } else {
        quiz = sets[0];
        RO.toast("Imported " + incoming.length + " questions.");
      }
      persistQuiz();
      render();
    }).catch(function (err) {
      fail(err instanceof SyntaxError ? new Error("That file is not a Resident Olympics quiz file.") : err);
    });
  }

  /* ---------- One question ---------- */
  function viewEdit() {
    const q = draft;
    const imgIn = h("input", { type: "file", accept: "image/*", hidden: true, id: "q-image-file", onchange: function (e) {
      const f = e.target.files[0];
      if (!f) return;
      RO.imageFileToDataURL(f, 1600, 700000).then(function (url) { q.image = url; render(); }).catch(fail);
    } });
    const opts = q.options.map(function (o, i) {
      return h("div.optedit", { "data-i": i },
        h("input", { type: "radio", name: "correct", id: "q-correct-" + i, checked: q.correct === i, "aria-label": "Mark " + RO.LETTERS[i] + " as the correct answer", onchange: function () { q.correct = i; } }),
        h("div.row", { style: "flex-wrap:nowrap" },
          h("span.chip", { "data-i": i }, RO.LETTERS[i]),
          h("input.grow", { type: "text", id: "q-opt-" + i, value: o, placeholder: "Answer choice " + RO.LETTERS[i], maxlength: 200, oninput: function (e) { q.options[i] = e.target.value; } })
        ),
        h("button.btn.small.quiet", { type: "button", "aria-label": "Remove choice " + RO.LETTERS[i], disabled: q.options.length <= 2, onclick: function () {
          q.options.splice(i, 1);
          if (q.correct >= q.options.length) q.correct = 0;
          else if (q.correct > i) q.correct -= 1;
          render();
        } }, "✕")
      );
    });
    return shell(
      h("form.panel", { onsubmit: function (e) { e.preventDefault(); saveDraft(); } },
        h("h2", draftIsNew ? "New question" : "Edit question"),
        h("label.field", h("span", "Question"),
          h("textarea", { id: "q-text", placeholder: "A 62-year-old man, day 2 after CABG…", maxlength: 600, oninput: function (e) { q.text = e.target.value; } }, q.text)
        ),
        h("div.field", h("span", "Image (echo still, angiogram, CT, ECG, operative photo)"),
          h("div.imgbox",
            q.image ? h("img", { src: q.image, alt: "Question image" }) : null,
            imgIn,
            h("button.btn.small", { type: "button", onclick: function () { imgIn.click(); } }, q.image ? "Replace image" : "Choose image"),
            q.image ? h("button.btn.small.quiet", { type: "button", onclick: function () { q.image = ""; render(); } }, "Remove image") : null
          )
        ),
        h("div.field", h("span", "Answer choices — select the correct one"),
          opts,
          h("div.row", h("button.btn.small.quiet", { type: "button", disabled: q.options.length >= RO.MAX_OPTIONS, onclick: function () { q.options.push(""); render(); } }, "Add a choice"))
        ),
        h("div.grid-2",
          h("label.field", h("span", "Time to answer (seconds)"),
            h("input", { type: "number", id: "q-seconds", min: 5, max: 600, value: q.seconds, oninput: function (e) { q.seconds = Number(e.target.value); } })),
          h("label.field", h("span", "Point value (1 = normal, 2 = double)"),
            h("input", { type: "number", id: "q-points", min: 1, max: 10, value: q.points, oninput: function (e) { q.points = Number(e.target.value); } }))
        ),
        h("label.field", h("span", "Explanation shown with the answer (optional)"),
          h("textarea", { id: "q-explain", maxlength: 400, style: "min-height:60px", oninput: function (e) { q.explanation = e.target.value; } }, q.explanation)
        ),
        h("div.row",
          draftIsNew ? null : twoStep("del-q", "Delete question", "Press again to delete", "btn danger", function () {
            quiz.questions = quiz.questions.filter(function (x) { return x.id !== q.id; });
            persistQuiz();
            view = "questions";
            render();
          }),
          h("div.grow"),
          h("button.btn.quiet", { type: "button", onclick: function () { view = "questions"; render(); } }, "Cancel"),
          h("button.btn.primary", { type: "submit" }, "Save question")
        )
      )
    );
  }
  function saveDraft() {
    const clean = RO.normalizeQuiz({ questions: [draft] }).questions[0];
    clean.options = clean.options.map(function (o) { return o.trim(); });
    const problem = RO.questionProblem(clean);
    if (problem) return RO.toast("This question " + problem + ".", "bad");
    const at = quiz.questions.findIndex(function (x) { return x.id === clean.id; });
    if (at >= 0) quiz.questions[at] = clean;
    else quiz.questions.push(clean);
    persistQuiz();
    view = "questions";
    render();
  }

  /* ================= Game setup ================= */
  function viewSetup() {
    if (code && G) {
      return shell(h("div.panel",
        h("h2", "A game is open: " + code),
        h("p.muted", "Go back to the big screen to continue it."),
        h("div.row", h("button.btn.primary", { type: "button", onclick: function () { view = "stage"; render(); } }, "Return to the game"))
      ));
    }
    const problems = quiz.questions.map(function (q, i) {
      const p = RO.questionProblem(q);
      return p ? "Question " + (i + 1) + " " + p : "";
    }).filter(Boolean);
    function scoringChoice(id, title, text) {
      return h("label",
        h("input", { type: "radio", name: "scoring", id: "scoring-" + id, checked: setup.scoring === id, onchange: function () { setup.scoring = id; saveSetup(); } }),
        h("span", h("b", title), h("small", text))
      );
    }
    return shell([
      h("div.panel",
        h("h2", "Scoring"),
        h("div.seg",
          scoringChoice("speed", "Correct plus speed", "Up to 1,000 points per question. A correct answer at the buzzer still earns 500."),
          scoringChoice("plain", "Correct answers only", "Each correct answer earns the question's point value. Ties go to the faster player.")
        )
      ),
      h("div.panel",
        h("h2", "Teams"),
        h("p.muted", "Leave this empty for an individual competition. With teams, each team plays on one device: it picks its team name when joining, and the scoreboard shows one row per team."),
        h("label.field", h("span", "Team names, one per line"),
          h("textarea", { id: "teams", placeholder: "Aorta\nMitral\nTricuspid", oninput: function (e) {
            setup.teams = Array.from(new Set(e.target.value.split("\n").map(function (s) { return s.trim().slice(0, 30); }).filter(Boolean))).slice(0, 20);
            saveSetup();
          } }, setup.teams.join("\n"))
        )
      ),
      problems.length ? h("div.notice", h("strong", "Fix before starting: "), problems.join("; ") + ".") : null,
      h("div.row.end",
        h("span.muted.grow", quiz.questions.length ? quiz.questions.length + " questions ready in “" + quiz.title + "”." : "Add questions first."),
        h("button.btn.primary.big", { type: "button", id: "open-lobby", disabled: !quiz.questions.length || problems.length > 0 || busy, onclick: openLobby }, "Open the lobby")
      ),
    ]);
  }
  function saveSetup() {
    lsSet(SETUP_KEY, JSON.stringify(setup));
  }

  async function openLobby() {
    busy = true;
    try {
      let c = "";
      for (let i = 0; i < 6; i++) {
        c = RO.gameCode();
        if (!(await be.getDoc("games/" + c))) break;
      }
      await be.setDoc("games/" + c, {
        hostUid: be.uid,
        title: quiz.title,
        scoring: setup.scoring,
        teams: setup.teams,
        phase: "lobby",
        qIndex: -1,
        qCount: quiz.questions.length,
        starts: {},
        reveal: null,
        createdAt: be.TS,
      }, { calibrate: "createdAt" });
      lsSet(HOST_GAME_KEY, c);
      attach(c);
      view = "stage";
    } catch (e) {
      fail(e);
    }
    busy = false;
    render();
  }

  function attach(c) {
    detach();
    code = c;
    const onErr = function (e) { fail(new Error("Lost the live connection: " + (e.code || e.message))); };
    staged = {};
    // Measure the server's clock a few times, then again every 10 questions (each measurement
    // costs database reads), so the countdown and the automatic reveal follow the server's time.
    be.sync("games/" + c, 5);
    let syncedAt = -1;
    unsubs.push(be.onDoc("games/" + c, function (d) {
      G = d;
      if (d && d.phase === "reveal" && d.qIndex !== syncedAt && d.qIndex % 10 === 9) {
        syncedAt = d.qIndex;
        be.sync("games/" + c, 1);
      }
      if (d && d.phase !== "final") {
        stageQuestion(d.qIndex + 1).catch(function () {});
        stageQuestion(d.qIndex + 2).catch(function () {});
      }
      liveRender();
    }, onErr));
    unsubs.push(be.onCol("games/" + c + "/players", function (list) { P = list; oneDevicePerTeam(); liveRender(); }, onErr));
    unsubs.push(be.onCol("games/" + c + "/teams", function (list) {
      claims = {};
      list.forEach(function (d) { claims[d.id] = d; });
      rulesOutdated = false;
      oneDevicePerTeam();
      liveRender();
    }, function () {
      // Old rules have no team claims: teams cannot join until the new rules are published.
      rulesOutdated = true;
      render(true);
    }));
    unsubs.push(be.onCol("games/" + c + "/answers", function (list) { A = list; gotAnswers = true; liveRender(); }, onErr));
  }
  // Team games allow one device per team. The team claim in the database decides which device
  // that is; any other device for the team that joined before the current claim is disconnected.
  function oneDevicePerTeam() {
    if (!teamMode()) return;
    const by = {};
    P.forEach(function (p) { (by[p.team || p.name] = by[p.team || p.name] || []).push(p); });
    Object.keys(by).forEach(function (t) {
      const list = by[t];
      if (list.length < 2) return;
      const claim = claims[String(G.teams.indexOf(t))];
      let drop;
      if (claim && claim.uid) {
        drop = list.filter(function (p) { return p.id !== claim.uid && (p.joinedAt || 0) <= (claim.at || 0); });
      } else {
        list.sort(function (a, b) { return (a.joinedAt || 0) - (b.joinedAt || 0); });
        const replacements = list.filter(function (p) { return p.takeover; });
        const keep = replacements.length ? replacements[replacements.length - 1] : list[0];
        drop = list.filter(function (p) { return p !== keep; });
      }
      drop.forEach(function (p) { be.deleteDoc("games/" + code + "/players/" + p.id).catch(function () {}); });
    });
  }
  // Live updates must not rebuild the question editor while the host is typing in it.
  function liveRender() {
    if (G && G.phase === "reveal" && gotAnswers && !revealing && quiz.questions[G.qIndex] && answersFor(G.qIndex) !== revealedCount) reveal();
    if (view === "stage" || view === "setup") render();
  }
  function detach() {
    unsubs.forEach(function (u) { u(); });
    unsubs = [];
    code = null;
    G = null;
    P = [];
    A = [];
    gotAnswers = false;
    claims = {};
    rulesOutdated = false;
    stageKey = "";
  }

  /* ================= Running the game ================= */
  function patch(data) {
    return be.setDoc("games/" + code, data, { merge: true }).catch(fail);
  }
  // Sends a question (never its answer) to the phones ahead of time, so that images are
  // already loaded when the clock starts and nobody loses seconds to a slow connection.
  let staged = {};
  function stageQuestion(n) {
    const q = quiz.questions[n];
    if (!q || !code) return Promise.resolve();
    if (!staged[n]) {
      staged[n] = be.setDoc("games/" + code + "/questions/" + n, { n: n, text: q.text, image: q.image, options: q.options, seconds: q.seconds, points: q.points })
        .catch(function (e) { delete staged[n]; throw e; });
    }
    return staged[n];
  }
  async function startQuestion(n) {
    const q = quiz.questions[n];
    if (!q) return;
    revealing = false;
    revealedCount = -1;
    try {
      // The next question is stored too before this one starts, so phones never wait on a
      // question that does not exist yet.
      // (Best effort for the next one: phones also fetch a question themselves if it is late.)
      await Promise.all([stageQuestion(n), stageQuestion(n + 1).catch(function () {}), stageQuestion(n + 2).catch(function () {})]);
      const starts = {};
      starts[n] = be.TS;
      await be.setDoc("games/" + code, { phase: "question", qIndex: n, reveal: null, starts: starts }, { merge: true });
    } catch (e) {
      fail(e);
    }
  }
  function keys() {
    return quiz.questions.map(function (q) { return { correct: q.correct, seconds: q.seconds, points: q.points }; });
  }
  function teamMode() {
    return !!(G && G.teams && G.teams.length);
  }
  function revealedUpto() {
    return G.phase === "reveal" || G.phase === "final" ? G.qIndex : G.qIndex - 1;
  }
  function standings() {
    return RO.computeBoard(P, A, keys(), G.starts || {}, revealedUpto(), G.scoring, teamMode()).rows;
  }
  function answersFor(n) {
    return A.filter(function (a) { return a.q === n; }).length;
  }
  // Shows the answer and publishes the standings. Runs by itself when the clock ends,
  // and again if an answer sent at the buzzer arrives a moment later.
  async function reveal() {
    if (revealing || !G || (G.phase !== "question" && G.phase !== "reveal")) return;
    const n = G.qIndex;
    const q = quiz.questions[n];
    if (!q) return;
    revealing = true;
    const counts = q.options.map(function () { return 0; });
    A.forEach(function (a) {
      if (a.q === n && a.choice >= 0 && a.choice < counts.length) counts[a.choice] += 1;
    });
    revealedCount = answersFor(n);
    const rows = RO.computeBoard(P, A, keys(), G.starts || {}, n, G.scoring, teamMode()).rows;
    try {
      // Both at once: the screen switches as soon as the change is made here, without waiting
      // for the scoreboard to reach the server first.
      await Promise.all([
        be.setDoc("games/" + code + "/meta/board", { qIndex: n, rows: rows, count: revealedCount }),
        be.setDoc("games/" + code, { phase: "reveal", reveal: { correct: q.correct, counts: counts, explanation: q.explanation } }, { merge: true }),
      ]);
    } catch (e) {
      fail(e);
    }
    revealing = false;
    render(true);
  }
  function advance() {
    if (G.qIndex + 1 < Math.min(G.qCount, quiz.questions.length)) startQuestion(G.qIndex + 1);
    else patch({ phase: "final" });
  }
  function closeGame() {
    lsSet(HOST_GAME_KEY, null);
    detach();
    view = "setup";
    render();
  }
  function downloadResults() {
    const esc = function (x) { return '"' + String(x).replace(/"/g, '""') + '"'; };
    const lines = ["Rank," + (teamMode() ? "Team" : "Name") + ",Score,Correct answers"];
    standings().forEach(function (r) { lines.push([r.rank, esc(r.name), r.score, r.right].join(",")); });
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv" });
    const a = h("a", { href: URL.createObjectURL(blob), download: "resident-olympics-results-" + code + ".csv" });
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /* ---------- Stage pieces ---------- */
  // points > 1 adds the pulsing multiplier badge; inPlay adds "End game now" (kept up here,
  // away from the main button, so it is not pressed by accident).
  function stageHead(where, points, inPlay) {
    return h("header.stage-head",
      h("img.logo", { src: "assets/gscs-logo.png", alt: "Gulf Society for Cardiac Surgery" }),
      h("div.where", where),
      points > 1 ? multiBadge(points) : null,
      h("div.spacer", { style: "flex:1" }),
      inPlay ? twoStep("finish", "End game now", "Press again to end", "btn small quiet", function () { patch({ phase: "final" }); }) : null,
      h("button.btn.small.quiet", { type: "button", onclick: function () { view = "questions"; render(); } }, "Exit to editor"),
      h("button.btn.small.quiet", { type: "button", onclick: function () {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(function () {});
      } }, "Full screen")
    );
  }
  function multiBadge(points) {
    return h("span.multi", { role: "img", "aria-label": (points === 2 ? "Double" : points + " times") + " points" }, h("b", "×" + points), h("small", "points"));
  }
  function optionList(q, rev) {
    const total = rev ? Math.max(1, rev.counts.reduce(function (a, b) { return a + b; }, 0)) : 1;
    return h("div.opts", q.options.map(function (o, i) {
      return h("div.opt" + (rev ? (i === rev.correct ? ".right" : ".wrong") : ""), { "data-i": i },
        rev ? h("span.bar", { style: "width:" + Math.round((rev.counts[i] / total) * 100) + "%" }) : null,
        h("span.chip", { "data-i": i, style: "position:relative" }, RO.LETTERS[i]),
        h("span.txt", o),
        rev ? h("span.cnt.num", String(rev.counts[i])) : null
      );
    }));
  }
  // Who is competing: teams (one row each) or individual players.
  function sides() {
    if (!teamMode()) return P.map(function (p) { return [p.id]; });
    const by = {};
    P.forEach(function (p) { (by[p.team || p.name] = by[p.team || p.name] || []).push(p.id); });
    return Object.keys(by).map(function (k) { return by[k]; });
  }
  function answeredCount() {
    const done = new Set(A.filter(function (a) { return a.q === G.qIndex; }).map(function (a) { return a.uid; }));
    return sides().filter(function (ids) { return ids.some(function (id) { return done.has(id); }); }).length;
  }
  function everyoneAnswered() {
    const n = sides().length;
    return n > 0 && answeredCount() >= n;
  }
  function rankRows(list, limit) {
    return h("div.ranks", list.slice(0, limit).map(function (r) {
      return h("div.rank" + (r.rank === 1 && r.score > 0 ? ".p1" : ""),
        h("span.pos", String(r.rank)),
        h("span.who", r.name),
        h("span.delta", r.delta ? "+" + RO.fmtScore(r.delta) : ""),
        h("span.pts", RO.fmtScore(r.score))
      );
    }));
  }
  function rosterNames() {
    const sorted = P.slice().sort(function (a, b) { return (a.joinedAt || 0) - (b.joinedAt || 0); });
    return sorted.map(function (p) {
      return h("span.name", p.name,
        h("button", { type: "button", "aria-label": "Remove " + p.name, title: "Remove", onclick: function () { be.deleteDoc("games/" + code + "/players/" + p.id).catch(fail); } }, "✕"));
    });
  }
  function revealButton() {
    const all = everyoneAnswered();
    return h("button.btn" + (all ? ".primary.big" : ""), { type: "button", id: "reveal-now", onclick: reveal }, all ? "Reveal the answer" : "Stop the clock");
  }

  function viewStage() {
    if (!G) return h("div.stage", h("div.stage-body", h("div.center", h("p.muted", "Connecting to the game…"))));
    const n = G.qIndex;
    const q = quiz.questions[n];
    const missing = (G.phase === "question" || G.phase === "reveal") && !q;
    if (missing) {
      return h("div.stage", stageHead("Game " + code), h("div.stage-body", h("div.center",
        h("p", "This game's questions are not on this device. Import the same quiz file, or close the game."),
        h("div.row", h("button.btn", { type: "button", onclick: function () { view = "questions"; render(); } }, "Go to questions"),
          twoStep("close", "Close game", "Press again to close", "btn danger", closeGame)))));
    }

    if (G.phase === "lobby") {
      const canvas = h("canvas", { "aria-label": "QR code to join" });
      drawQr(canvas, joinUrl());
      return h("div.stage",
        stageHead(G.title),
        h("div.stage-body.ribbon",
          h("div.lobby",
            h("div.joincard",
              h("h1", "Join the game"),
              h("div.code", code),
              canvas
            ),
            h("div.roster",
              h("h2", { id: "roster-title" }, rosterTitle()),
              rulesOutdated && G.teams.length ? h("div.notice", h("strong", "Teams cannot join yet. "), "Publish the latest firestore.rules in the Firebase console (Firestore → Rules), then reload this page.") : null,
              h("p.hint", { id: "roster-hint", hidden: P.length > 0 }, G.teams.length ? "Team names appear here as each team scans the code and joins on one device." : "Names appear here as residents scan the code and join."),
              h("div.names", { id: "roster" }, rosterNames())
            )
          )
        ),
        h("footer.stage-foot",
          h("span.status.grow", G.scoring === "speed" ? "Scoring: correct plus speed" : "Scoring: correct answers only", G.teams.length ? " · " + G.teams.length + " teams, one device each" : ""),
          twoStep("close", "Cancel game", "Press again to cancel", "btn small danger", closeGame),
          h("button.btn.primary.big", { type: "button", id: "start-game", disabled: !P.length, onclick: function () { startQuestion(0); } }, "Start · " + G.qCount + " questions")
        )
      );
    }

    if (G.phase === "question") {
      return h("div.stage",
        stageHead("Question " + (n + 1) + " of " + G.qCount, q.points, true),
        h("div.stage-body",
          q.text ? h("h1.q-text", q.text) : null,
          h("div.q-split" + (q.image ? ".has-img" : ""),
            q.image ? h("div.q-media", h("img", { src: q.image, alt: "Question image" })) : null,
            h("div", { style: "display:flex;flex-direction:column;gap:14px;min-height:0;justify-content:center" }, optionList(q, null))
          )
        ),
        h("footer.stage-foot",
          h("span.status", { id: "answered" }, answeredText()),
          h("div.clock.grow", { id: "clock" }, h("div.trace", h("i", { id: "clock-fill", style: "width:100%" })), h("div.secs", { id: "clock-secs" }, String(q.seconds))),
          revealButton()
        )
      );
    }

    const rows = standings();
    if (G.phase === "reveal" && G.reveal) {
      // The answer and the standings share one screen: question on the left, scoreboard on the right.
      const rev = G.reveal;
      return h("div.stage",
        stageHead("Question " + (n + 1) + " of " + G.qCount, q.points, true),
        h("div.stage-body.revealed",
          h("div.rv-q",
            q.text ? h("h1.q-text", q.text) : null,
            q.image ? h("div.q-media", h("img", { src: q.image, alt: "Question image" })) : null,
            optionList(q, rev),
            rev.explanation ? h("p.explain", rev.explanation) : null
          ),
          h("div.rv-board",
            h("h2", "Scoreboard"),
            rankRows(rows, 8),
            rows.length > 8 ? h("p.muted", "Top 8 of " + rows.length) : null
          )
        ),
        h("footer.stage-foot",
          h("span.status.grow", h("b", RO.LETTERS[rev.correct] + " is correct. "), rightCount(rev)),
          h("button.btn.primary.big", { type: "button", id: "next", onclick: advance }, n + 1 >= G.qCount ? "Final result" : "Next question")
        )
      );
    }

    // final
    const order = [rows[1], rows[0], rows[2]];
    return h("div.stage",
      stageHead("Final result"),
      h("div.stage-body",
        h("div.board",
          h("h1", teamMode() ? "Winning teams" : "Champions"),
          h("div.podium", order.map(function (r, i) {
            const place = [2, 1, 3][i];
            return h("div.step.s" + place, r ? [h("div.who", r.name), h("div.pts", RO.fmtScore(r.score) + " pts")] : null, h("div.block", String(place)));
          })),
          rows.length > 3 ? rankRows(rows.slice(3), 50) : null
        )
      ),
      h("footer.stage-foot",
        h("span.status.grow", rows.length + (teamMode() ? " teams · " : " players · ") + G.qCount + " questions"),
        h("button.btn", { type: "button", onclick: downloadResults }, "Download results"),
        twoStep("close", "Close game", "Press again to close", "btn danger", closeGame)
      )
    );
  }
  function rosterTitle() {
    if (!P.length) return G.teams.length ? "Waiting for teams" : "Waiting for players";
    const n = sides().length;
    return G.teams.length ? n + (n === 1 ? " team in" : " teams in") : n + (n === 1 ? " player in" : " players in");
  }
  function answeredText() {
    return answeredCount() + " of " + sides().length + " answered";
  }
  function rightCount(rev) {
    const total = rev.counts.reduce(function (a, b) { return a + b; }, 0);
    return rev.counts[rev.correct] + " of " + total + " answers were right.";
  }
  function drawQr(canvas, text) {
    try {
      const qr = window.qrcode(0, "M");
      qr.addData(text);
      qr.make();
      const n = qr.getModuleCount();
      const cell = 8;
      canvas.width = canvas.height = n * cell;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#000";
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(c * cell, r * cell, cell, cell);
    } catch (e) {
      canvas.hidden = true;
    }
  }

  /* ================= Render loop ================= */
  function render(force) {
    const live = view === "stage" && G && (G.phase === "question" || G.phase === "reveal") && quiz.questions[G.qIndex];
    // Double-point questions switch the whole screen to the red theme.
    document.body.classList.toggle("double", !!(live && live.points > 1));
    if (view === "stage") {
      // Player and answer updates arrive constantly; only rebuild the stage when the scene changes.
      const key = G ? [G.phase, G.qIndex, armed, code].join("|") : "none";
      if (!force && key === stageKey && G) {
        const a = document.getElementById("answered");
        if (a && G.phase === "question") {
          a.textContent = answeredText();
          const btn = document.getElementById("reveal-now");
          const all = everyoneAnswered();
          const over = (G.starts || {})[G.qIndex] && be.now() >= G.starts[G.qIndex] + quiz.questions[G.qIndex].seconds * 1000;
          btn.textContent = all || over ? "Reveal the answer" : "Stop the clock";
          btn.className = "btn" + (all ? " primary big" : "");
        }
        const r = document.getElementById("roster");
        if (r) {
          r.replaceChildren.apply(r, rosterNames());
          document.getElementById("roster-title").textContent = rosterTitle();
          document.getElementById("roster-hint").hidden = P.length > 0;
          const st = document.getElementById("start-game");
          if (st) st.disabled = !P.length;
        }
        if (G.phase === "final") RO.mount(root, viewStage());
        return;
      }
      stageKey = key;
      RO.mount(root, viewStage());
      tick();
      return;
    }
    stageKey = "";
    RO.mount(root, view === "edit" ? viewEdit() : view === "setup" ? viewSetup() : viewQuestions());
  }

  function tick() {
    if (view !== "stage" || !G || G.phase !== "question") return;
    const q = quiz.questions[G.qIndex];
    const start = (G.starts || {})[G.qIndex];
    if (!q || !start) return;
    const leftMs = start + q.seconds * 1000 - be.now();
    const fill = document.getElementById("clock-fill");
    if (!fill) return;
    fill.style.width = Math.max(0, Math.min(100, (leftMs / (q.seconds * 1000)) * 100)) + "%";
    document.getElementById("clock-secs").textContent = leftMs <= 0 ? "Time's up" : String(Math.ceil(leftMs / 1000));
    document.getElementById("clock").classList.toggle("low", leftMs <= 5000);
    const btn = document.getElementById("reveal-now");
    if (btn && leftMs <= 0 && btn.textContent !== "Reveal the answer") btn.textContent = "Reveal the answer";
    // Time is up: reveal automatically, after a short grace period so answers tapped at the buzzer
    // on a slow connection still arrive. No wait when everyone has already answered.
    // Until the server's clock has been measured, this laptop's own clock is used with 3 s extra
    // margin, so a failed measurement can never stop the automatic reveal.
    const margin = be.clockReady() ? 0 : 3000;
    if (leftMs <= -RO.GRACE_MS - margin || (leftMs <= -margin && everyoneAnswered())) reveal();
  }

  async function boot() {
    RO.mount(root, h("div.center", { style: "min-height:60vh" }, h("p.muted", "Loading…")));
    try {
      be = await RO.createBackend();
    } catch (e) {
      RO.mount(root, h("div.main", h("div.notice", h("strong", "Could not connect. "), (e && e.message) || "", " Check config.js and your Firebase project (see README).")));
      return;
    }
    try {
      setup = Object.assign(setup, JSON.parse(lsGet(SETUP_KEY) || "{}"));
      if (!Array.isArray(setup.teams)) setup.teams = [];
    } catch (e) {}
    quiz = (await RO.loadQuiz()) || quiz;
    const saved = lsGet(HOST_GAME_KEY);
    if (saved) {
      try {
        const g = await be.getDoc("games/" + saved);
        if (g && g.hostUid === be.uid) {
          attach(saved);
          view = "stage";
        } else {
          lsSet(HOST_GAME_KEY, null);
        }
      } catch (e) {
        lsSet(HOST_GAME_KEY, null);
      }
    }
    RO.keepAwake();
    RO.watchVersion();
    setInterval(tick, 200);
    // Browsers slow down timers on pages that are hidden (a background tab, a minimised or covered
    // window): Chrome down to once a minute. A worker's timer is not slowed, so the clock and the
    // automatic reveal keep running whether or not the host page is on screen.
    try {
      const worker = new Worker(URL.createObjectURL(new Blob(["setInterval(function () { postMessage(0); }, 250);"], { type: "text/javascript" })));
      worker.onmessage = tick;
    } catch (e) {}
    render();
  }
  boot();
})();
