import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const de: Dict = {
  chrome: {
    "skip": "Zum Inhalt springen",
    "homeLabel": "Offdesk Startseite",
    "navLabel": "Hauptnavigation",
    "nav": {
      "download": "Download",
      "how": "Funktionen",
      "away": "Datenschutz",
      "docs": "Anleitung",
      "cli": "Entwickler"
    },
    "discordLabel": "Offdesk auf Discord",
    "githubLabel": "Offdesk auf GitHub",
    "language": "Sprache",
    "languageLabel": "Sprache: {name}. Andere Sprache wählen",
    "footer": {
      "madeBy": "erstellt von {zalify}",
      "tagline": "der Workspace für dich und dein KI-Team",
      "gettingStarted": "Mac-Anleitung",
      "tunnel": "Fernzugriff-Guide",
      "security": "Sicherheit",
      "releases": "Releases"
    },
    "copy": "Kopieren",
    "copied": "Kopiert",
    "copyFailed": "⌘C drücken"
  },

  home: {
    "title": "Offdesk — Wo du und dein KI-Team zusammenarbeiten",
    "description": "Chatte mit KI-Teammitgliedern, organisiere Projekte in Spaces, erstelle Dokumente, Canvases und Aufgaben und gib Entscheidungen mobil frei – privat auf deinem eigenen Computer.",
    "hero": {
      "badge": "Kostenlos & Open Source · Mac, iPhone, Android & Web",
      "title": "Wo du und dein KI-Team zusammenarbeiten.",
      "lead": "Chatte mit KI-Teammitgliedern, organisiere Projekte in Spaces, prüfe Dokumente und Canvases und triff Entscheidungen vom Smartphone – alles privat auf deinem eigenen Computer.",
      "downloadMac": "Für Mac laden",
      "allDownloads": "Alle Plattformen",
      "copyInstallLabel": "Copy install command",
      "note": "Kostenlos starten · Kein Cloud-Konto nötig · Läuft auf Mac, Windows, Linux, iPhone & Android",
      "figcaption": "Interaktive Vorschau: Wechsle zwischen Team-Chat, Aufgaben, Dokumenten & Canvas und Unterwegs."
    },
    "workbench": {
      "tabs": {
        "chat": "Team-Chat",
        "tasks": "Aufgaben",
        "docs": "Docs & Canvas",
        "machines": "Unterwegs"
      },
      "spaceName": "Produktlaunch",
      "online": "3 KI-Kollegen aktiv",
      "approvePrompt": "Q2-Launch-Plan jetzt mit dem Team teilen?",
      "approveHint": "Maya hat Brief, Zeitplan und Kunden-FAQ aktualisiert · 2 Entwürfe angehängt",
      "approveBtn": "Freigeben & teilen",
      "approvedBtn": "Mit Team geteilt",
      "holdBtn": "Notiz hinterlassen",
      "heldBtn": "Zur Überarbeitung",
      "chatMsg1": "Finished the Q2 launch brief and polished the homepage story.",
      "chatMsg1Tag": "Doc ready",
      "chatMsg2": "Updated the visual concept board with 3 clean layout options.",
      "chatMsg2Tag": "Canvas",
      "sidebarSpaces": "Spaces",
      "sidebarTeammates": "AI Teammates",
      "roleProduct": "Product",
      "roleDesign": "Design",
      "roleEng": "Engineering",
      "tasksHeader": "Q2 Launch · Tasks",
      "task1": "Finalize Q2 launch announcement",
      "task2": "Review homepage visual mockups",
      "task3": "Prepare customer onboarding FAQ",
      "task4": "Open beta invites to waitlist",
      "docTitle": "Q2 Product Launch Brief",
      "docSummary": "A single shared plan covering positioning, launch assets, customer messaging, and rollout milestones—kept up to date by your AI teammates.",
      "canvasTitle": "Visual Concept Board",
      "mobileTitle": "Synced to your phone",
      "mobileCardTitle": "Open beta to 500 waitlist users?",
      "mobileCardHint": "Asked by Maya · 2m ago"
    },
    "proofLabel": "Why teams choose Offdesk",
    "proof": [
      {
        "key": "Spaces",
        "value": "Organize every project cleanly"
      },
      {
        "key": "AI Teammates",
        "value": "Clear roles, rules & memory"
      },
      {
        "key": "Docs & Canvases",
        "value": "Real deliverables, not just chat"
      },
      {
        "key": "Phone Ready",
        "value": "Review and approve anywhere"
      },
      {
        "key": "Private",
        "value": "Runs on your own computer"
      }
    ],
    "beats": {
      "kicker": "Ein ruhiger Workspace für alles",
      "title": "So vertraut wie Slack und Notion – gemacht für die Arbeit mit KI.",
      "items": [
        {
          "label": "Spaces & Team",
          "title": "Gib jedem KI-Kollegen eine klare Rolle",
          "body": "Erstelle KI-Teammitglieder für Produkt, Design, Research oder Engineering mit festen Regeln und Gedächtnis."
        },
        {
          "label": "Docs, Canvas & Aufgaben",
          "title": "Mach aus Chats echte Ergebnisse",
          "body": "Schluss mit Kopieren aus Chatfenstern: Dokumente, visuelle Canvases, Tabellen und Aufgaben entstehen direkt im selben Workspace."
        },
        {
          "label": "Gemacht für unterwegs",
          "title": "Weg vom Schreibtisch, trotzdem im Flow",
          "body": "Starte ein Projekt am Schreibtisch und prüfe Entwürfe oder gib Entscheidungen per Tippen auf iPhone oder Android frei."
        }
      ]
    },
    "start": {
      "title": "In zwei Minuten startklar.",
      "steps": [
        {
          "label": "Step 1",
          "title": "Open Offdesk on your Mac",
          "body": "Download the Mac app and click Get Started. Offdesk sets up your private workspace right on your computer—no server setup, no cloud account needed."
        },
        {
          "label": "Step 2",
          "title": "Connect your phone with one scan",
          "body": "Open the Offdesk iPhone or Android app and scan the QR code on your Mac. Your devices connect directly with automatic end-to-end encryption."
        },
        {
          "label": "Step 3",
          "title": "Create a Space and start collaborating",
          "body": "Bring your existing Claude, OpenAI, or Gemini accounts, add a project folder or goal, and let your AI teammates start drafting, organizing, and shipping."
        }
      ],
      "readGuide": "Mac-Anleitung lesen",
      "iphone": "iPhone-App",
      "android": "Android-App",
      "orBrowser": "oder im Browser öffnen"
    },
    "download": {
      "title": "Ein Workspace auf all deinen Geräten.",
      "lead": "Start on your Mac, then stay in sync from Windows, Linux, iPhone, Android, or any browser.",
      "mac": {
        "body": "The easiest way to start. Runs your private workspace on your Mac and works as your desktop app everywhere else.",
        "button": "Für Mac laden",
        "meta": "macOS 11+ · Apple silicon & Intel"
      },
      "windows": {
        "body": "Native Windows desktop app that connects seamlessly to your workspace.",
        "button": "Für Windows laden"
      },
      "linux": {
        "body": "Desktop app for Linux, or host your workspace on any Linux computer or home server.",
        "button": "Für Linux laden",
        "meta": "AppImage · .deb & .rpm on {release}",
        "release": "Releases"
      },
      "iphone": {
        "body": "Review drafts, chat with teammates, and approve decisions on the go via TestFlight.",
        "button": "iPhone-Beta holen"
      },
      "android": {
        "body": "Native Android app with built-in updates. Download the <a href=\"/apk/universal\">universal APK</a> if unsure.",
        "button": "Für Android laden"
      },
      "cli": {
        "title": "Headless Server & CLI",
        "body": "Prefer running on a Linux server, NAS, or VPS? Install the lightweight open-source server in one line."
      }
    },
    "how": {
      "title": "Privat by Design. Einfach im Alltag.",
      "items": [
        {
          "title": "Your files stay on your computer",
          "body": "Unlike cloud-only tools, your workspace, notes, tasks, and project files live in a private local database on your own machine—you always own your data."
        },
        {
          "title": "Works with the AI you already pay for",
          "body": "Connect Claude, Codex, Gemini, OpenCode, or any CLI assistant using your own subscriptions. Switch models anytime without losing your Spaces, docs, or memory."
        },
        {
          "title": "Encrypted sync to your phone",
          "body": "When you pair your iPhone or Android app via QR code, everything between your phone and computer is end-to-end encrypted."
        }
      ],
      "note": "Want zero network setup when traveling? Optional offdesk.so cloud relay keeps your phone connected anywhere while keeping your files local."
    },
    "away": {
      "title": "Für Entwickler & Self-Hoster.",
      "body": [
        "Under the calm workspace sits a fast, open-source Rust engine (MIT) with local SQLite storage, outbound WebSocket machine nodes, and full CLI + MCP tooling.",
        "Access your home workspace anywhere with Cloudflare Tunnel, <a href=\"https://github.com/zalify/offdesk/blob/main/docs/setup-public.md#tailscale\">Tailscale</a>, or our optional <a href=\"https://github.com/zalify/offdesk/blob/main/docs/managed-connections.md\">encrypted cloud relay</a>.",
        "Paired apps keep traffic <a href=\"https://github.com/zalify/offdesk/blob/main/docs/encrypted-connections.md\">end-to-end encrypted</a> even across third-party tunnels."
      ],
      "tunnelGuide": "Tunnel guide",
      "lanSetup": "LAN setup",
      "pairing": "Encryption model",
      "cloudSetup": "Cloud relay",
      "homeTitle": "Self-host with Docker & Cloudflare Tunnel",
      "homeBody": "Point a tunnel at <span class=\"inline-code\">server:4317</span>, add your token to <span class=\"inline-code\">.env</span>, and run:",
      "copyTunnelLabel": "Copy tunnel commands",
      "homeAfter": "Or run the single-line Rust installer on any macOS or Linux machine.",
      "cloudBadge": "Optional",
      "cloudBody": "Self-hosting never requires an account. Hosted offdesk.so is purely optional if you want zero-config remote relay and team cloud sync."
    },
    "more": {
      "title": "Nimm deinen Workspace einfach mit.",
      "machines": {
        "title": "Connect more computers anytime",
        "body": "Have a Mac at home and a Linux workstation at the office? Add another computer in one step and reach all your folders and AI teammates in one place."
      },
      "agents": {
        "title": "Bring the AI tools you love",
        "body": "Keep using your favorite AI subscriptions and tools—Offdesk brings them together in one calm interface.",
        "anyCli": "And more"
      },
      "phone": {
        "title": "Start at your desk. Finish from your phone.",
        "body": [
          "Read clean summaries, review visual canvases and documents, check task progress, and tap once when a teammate asks for your input.",
          "Whether you are grabbing coffee, commuting, or away from your laptop, your AI team never gets stuck waiting for you.",
          "<strong>iPhone &amp; iPad:</strong> install in seconds via TestFlight. <strong>Android:</strong> direct signed APK with automatic update checks."
        ],
        "android": "Download Android",
        "universal": "Universal APK",
        "iphone": "Get iPhone Beta",
        "heroAlt": "Offdesk running on desktop and phone",
        "iosAlt": "Offdesk iPhone app connected to a workspace",
        "stillAlt": "Offdesk mobile workspace",
        "caption": "Offdesk on iPhone—connected privately to your computer."
      }
    },
    "cli": {
      "title": "Scriptable CLI & MCP for power users.",
      "lead": "AI agents and custom workflows can create tasks, publish docs, ask structured questions, and save team memory directly via the offdesk CLI and MCP.",
      "body": "Scoped per-agent tokens can be revoked anytime. <a href=\"https://github.com/zalify/offdesk/blob/main/SECURITY.md\">Read security model</a>",
      "copyLabel": "Copy CLI example"
    },
    "compare": {
      "title": "How Offdesk compares",
      "note": "Designed as a full collaborative AI workspace—not just a remote shell or single-vendor chat.",
      "project": "Product",
      "columns": [
        "What it gives you",
        "Mobile experience",
        "Your data",
        "Works with",
        "Open & self-hosted"
      ],
      "rows": [
        [
          "Spaces, AI teammates, chat, docs, canvases, tasks & files",
          "Native iPhone & Android apps (E2EE)",
          "Private on your computer (optional cloud)",
          "Claude, Codex, Gemini, OpenCode & more",
          "Yes (MIT Hub + FSL apps)"
        ],
        [
          "Cloud viewer for Claude sessions",
          "Web / Claude app",
          "Vendor cloud",
          "Claude Code only",
          "No"
        ],
        [
          "Remote terminal in a browser",
          "Mobile browser terminal",
          "Self-hosted per machine",
          "Terminal commands",
          "Yes (MIT)"
        ],
        [
          "Mobile chat wrapper for coding CLIs",
          "Mobile app",
          "Vendor cloud by default",
          "Claude & Codex",
          "Optional (MIT)"
        ],
        [
          "Agent status alerts & chat",
          "Mobile & web alerts",
          "Vendor cloud by default",
          "Supported agents",
          "Optional (Apache-2.0)"
        ],
        [
          "Terminal & git worktree manager",
          "Desktop focused",
          "Relay or LAN",
          "CLI agents",
          "Yes (MIT)"
        ]
      ]
    },
    "close": {
      "title": "Entspannter arbeiten mit KI.",
      "lead": "Lade Offdesk kostenlos herunter, richte dein KI-Team in Minuten ein und bleib überall handlungsfähig.",
      "iphone": "iPhone-Beta",
      "android": "Android APK"
    }
  },

  tunnel: {
    title: "Offdesk hinter einem Cloudflare Tunnel",
    description:
      "Erreiche deinen Hub zu Hause von überall, ohne einen Port zu öffnen: die komplette Einrichtung eines Cloudflare Tunnels für das Remote-Terminal Offdesk.",
    heading: "Ein Cloudflare Tunnel",
    lead: "Für einen Hub auf einem NAS oder einem Desktop-Rechner zu Hause. <code>cloudflared</code> läuft neben dem Hub und baut die Verbindung zu Cloudflare <em>nach außen</em> auf; Cloudflare liefert dann deinen Hostnamen über HTTPS aus. Keine Portweiterleitung, kein dynamisches DNS, kein Zertifikat zu erneuern, und es funktioniert hinter CGNAT, wo eine Portweiterleitung gar nicht möglich ist.",
    intro: `Bei normalen Browserverbindungen terminiert Cloudflare HTTPS und kann den Terminal-Traffic lesen. Verschlüsselte App-Kopplung fügt Verschlüsselung zwischen App und Hub hinzu, sodass der Tunnel verschlüsselte Terminalinhalte transportiert. Folge für diesen Modus der <a href="${repo}/blob/main/docs/encrypted-connections.md">Anleitung zu verschlüsselten Verbindungen</a>. Du kannst stattdessen auch ein <a href="${repo}/blob/main/docs/setup-public.md#tailscale">tailnet</a> nutzen: dieselben Binaries, niemand dazwischen.`,
    needDomain: "Du brauchst eine Domain in einem Cloudflare-Konto. Der kostenlose Plan reicht.",
    create: {
      title: "1. Tunnel erstellen",
      body: "Cloudflare Zero Trust Dashboard → Networks → Tunnels → Create a tunnel → <strong>Cloudflared</strong>. Gib ihm einen Namen und kopiere dann das angezeigte Token – die lange Zeichenkette nach <code>--token</code> im Installationsbefehl. Dieses Token ist ein Zugangsschlüssel: Wer es besitzt, kann Traffic als dein Tunnel ausliefern.",
      hostname: "Füge dem Tunnel einen öffentlichen Hostnamen hinzu:",
      field: "Feld",
      value: "Wert",
      subdomain: "Subdomain / domain",
      serviceType: "Service type",
      url: "URL",
      after:
        "<code>server</code> ist der Dienstname des Hubs in <code>docker-compose.yml</code>; darüber erreicht <code>cloudflared</code> ihn im Compose-Netzwerk. Der Weg von Cloudflare zu deinem Rechner liegt im Tunnel; der Weg von <code>cloudflared</code> zum Hub verlässt nie das Docker-Netzwerk, also ist einfaches HTTP dort in Ordnung.",
    },
    hub: {
      title: "2. Hub",
      envIntro: "<code>.env</code> neben <code>docker-compose.yml</code>:",
      secretPlaceholder: "Ausgabe von: openssl rand -hex 32",
      tokenPlaceholder: "das Token aus Schritt 1",
      oauth: `Bei einem Hub im Internet meldest du dich über GitHub oder Google an. Registriere die OAuth-Callback-URLs genau wie in <a href="${repo}/blob/main/docs/setup-public.md#2-oauth-callback-urls">der VPS-Anleitung</a> – der Hub baut sie aus <code>OFFDESK_BASE_URL</code>, und ein Tunnel ändert daran nichts. Dann:`,
      profile:
        "Erst das Profil <code>tunnel</code> startet <code>cloudflared</code>; ohne es läuft nur der Hub, weiterhin an <code>127.0.0.1:4317</code> gebunden. Prüfe, ob beide laufen:",
    },
    machines: {
      title: "3. Rechner",
      body: "Öffne den Hub im Browser und wähle <strong>Add host</strong>: Er zeigt eine Zeile mit bereits eingesetztem Registrierungstoken. Auf dem Rechner, den du erreichen willst:",
      after:
        "Ein Rechner im selben LAN wie der Hub geht trotzdem über Cloudflare hinaus und wieder zurück. Wenn dich das stört, registriere ihn stattdessen mit der LAN-Adresse des Hubs – der Agent auf dem Rechner muss nur den Hub erreichen, und es ist ihm egal, dass dein Handy denselben Hub unter einem anderen Namen erreicht.",
    },
    notes: {
      title: "Hinweise",
      items: [
        "<strong>Die Anmeldung steht jedem offen, der die URL findet</strong>, genau wie beim VPS-Weg: Jedes GitHub- oder Google-Konto kann auf deinem Hub ein Konto anlegen. Es gibt keine Allowlist. Cloudflare Access kann einen zweiten Login vor den ganzen Hostnamen setzen, aber dann braucht alles, was kein Browser ist – <code>offdesk-node</code>, die CLI, die Android-App –, ein eigenes Access-Service-Token, und der Agent auf dem Rechner hat keinen Platz dafür. Beschränke die Access-Richtlinie entweder auf die Browser-Pfade, oder lass sie weg und verlass dich auf die Anmeldung des Hubs.",
        "<strong>Langlebige WebSockets sind kein Problem.</strong> Die Agents auf den Rechnern pingen alle 30 Sekunden und Browser pingen auf Anwendungsebene, sodass Leerlauf-Timeouts unterwegs keine Terminals stillschweigend trennen.",
        "<strong>Nutze keinen Quick Tunnel</strong> (<code>cloudflared tunnel --url</code>, die Hostnamen <code>*.trycloudflare.com</code>) für etwas anderes als eine Demo. Der Hostname ändert sich bei jedem Neustart, was deine OAuth-Callback-URLs, jeden registrierten Rechner und jedes Handy, das den alten gespeichert hat, ungültig macht.",
      ],
    },
    others: `Die beiden anderen Wege – ein VPS hinter Caddy und Tailscale – samt den Abwägungen zwischen allen dreien: <a href="${repo}/blob/main/docs/setup-public.md">docs/setup-public.md</a>.`,
  },

  mac: {
    title: "Dein erstes Terminal auf dem Mac",
    description:
      "Schritt-für-Schritt-Anleitung mit Screenshots: Offdesk auf dem Mac installieren, das erste Terminal öffnen und dein Handy verbinden.",
    eyebrow: "Erste Schritte · macOS",
    lead: "Mach den Mac, der immer an bleibt, zu deinem Hub. Öffne dann sein Terminal vom Handy aus. Starte mit beiden Geräten im selben lokalen Netzwerk.",
    preview: "Zu den Screenshots",
    previewText:
      "Diese Screenshots stammen aus unserem Test von 0.6.4-rc.1 auf einem Mac Mini. Die aktuelle stabile Version bringt eine überarbeitete Handy-Kopplung und Einrichtung des Fernzugriffs. Die Anleitung unten folgt der neuen Version; die älteren Screenshots zeigen noch ihre RC-Bezeichnungen und ihr Layout. Das Kopplungsfenster trennt jetzt Offdesk App von Browser access. Der Download-Button liefert die stabile Version.",
    download: "Für Mac herunterladen",
    phone: "Handy-App holen",
    contents: "Auf dieser Seite",
    stepLabel: "schritt {n}",
    openScreenshot: "Screenshot in voller Größe öffnen",
    before: "Bevor du anfängst",
    needs: [
      "Ein Mac, der eingeschaltet und verbunden bleiben kann, und sein macOS-Benutzerkonto.",
      "Handy und Mac im selben lokalen Netzwerk. Ein per Kabel angeschlossener Mac und ein Handy im WLAN desselben Routers funktionieren auch.",
      "Offdesk auf deinem Handy: TestFlight für iPhone / iPad oder die Android-APK von dieser Website.",
    ],
    terms:
      "Der Hub verwaltet die Verbindungen; der Node stellt die Terminals eines Rechners bereit. Wählst du diesen Mac als Hub, wird beides installiert. Die normale Einrichtung per App braucht keinen separaten install.sh-Befehl und kein Docker.",
    steps: {
      install: {
        title: "1. Mac-App installieren",
        body: "Lade das Disk-Image von der <a href='/mac'>Mac-Downloadseite</a>. Öffne die DMG, zieh Offdesk in den Ordner „Programme“ (Applications) und öffne dann die installierte Kopie. Starte die App nicht dauerhaft aus dem eingebundenen Disk-Image.",
        extra:
          "Mit einem Standard-Benutzerkonto brauchst du eventuell das Passwort eines Administrators, um in den Ordner „Programme“ des Systems zu schreiben. Du kannst auch einen Programme-Ordner in deinem eigenen Benutzerordner verwenden. „RC“ im Screenshot kennzeichnet unseren Test-Build.",
        alt: "Das Fenster des Mac-Disk-Images mit Offdesk RC und einer Verknüpfung zum Ordner Applications.",
        caption: "Zieh die App in „Programme“ und starte dann die installierte Kopie.",
      },
      choose: {
        title: "2. Diesen Mac zum Hub machen",
        body: "Wähle bei <strong>Which machine is this?</strong> die Option <strong>The one that stays on → Set this machine up</strong>. Das ist die richtige Wahl, wenn dein Handy Terminals erreichen soll, die auf diesem Mac laufen.",
        extra:
          "Wähle <strong>Just connecting</strong> nur, wenn du schon einen Hub woanders hast und diesen Mac als Client nutzen willst. Für diese lokale Einrichtung brauchst du kein Konto.",
      },
      ready: {
        title: "3. Den Mac fertig einrichten lassen",
        body: "Die überarbeitete Einrichtung prüft vier Dinge, bevor sie den Bildschirm für die Handy-Verbindung zeigt. Dass eine Adresse auf dem Bildschirm erscheint, heißt allein noch nicht, dass die Einrichtung fertig ist.",
        checks: [
          "Der Hub läuft und antwortet.",
          "Dieser Mac ist beim Hub registriert.",
          "Der lokale Node ist online.",
          "Das Terminal-Tool tmux ist verfügbar.",
        ],
        extra:
          "Sobald alles bereit ist, siehst du <strong>Connect your phone</strong>. Wähle <strong>Pair an encrypted device</strong>, um den Kopplungscode zu erzeugen. Schlägt eine Prüfung fehl, nutze die Wiederholen-Aktion auf dem Einrichtungsbildschirm. Fragt macOS, ob Offdesk eingehende Verbindungen annehmen darf, erlaube es auf dem Mac, den dein Handy erreichen soll.",
      },
      terminal: {
        title: "4. Erstes Terminal öffnen",
        body: "Wähle <strong>Open my terminal</strong>. Siehst du <strong>No terminals yet</strong>, schau auf das Bedienelement oben rechts: Steht dort <strong>Watching / Viewing</strong>, klick darauf, um die Steuerung zu übernehmen, und wähle dann <strong>Start terminal</strong>. Hat bereits ein anderes Gerät die Steuerung, vergewissere dich, dass du wirklich übernehmen willst.",
        extra:
          "Tippe diese Zeile ein und drück Enter. Die Wörter sollten darunter zurückkommen. Befehle laufen auf deinem Mac, auch wenn du sie auf dem Handy tippst.",
        alt: "Offdesk führt echo hello from offdesk in der Mac-Shell des Testkontos aus, darunter erscheint hello from offdesk.",
        caption: "Eine echte Shell mit funktionierender Ein- und Ausgabe. Der Steuerungsstatus bestimmt, ob du ein Terminal erstellen oder tippen kannst.",
      },
      phone: {
        title: "5. Mit der Handy-App scannen",
        body: "Wähle auf dem Mac <strong>Phone</strong> oder <strong>Show me</strong>, um das Verbindungsfenster zu öffnen. Wähle <strong>Offdesk App · Recommended</strong> und dann <strong>Pair an encrypted device</strong>. Wähle im Verbindungsbildschirm der Handy-App <strong>Scan QR Code</strong> und scanne den neu erzeugten verschlüsselten Kopplungscode. Erlaube den Kamerazugriff, wenn du gefragt wirst.",
        extra:
          "<strong>Browser access</strong> liefert einen Anmeldecode, den die System-Kamera deines Handys in einem Browser öffnen kann. <strong>Offdesk App</strong> erzeugt einen verschlüsselten Kopplungscode für den Scanner der App. Wähle einen Modus; du musst nicht beide Codes scannen. Ist der Kopplungscode abgelaufen, erzeuge auf dem Mac einen neuen.",
        alt: "Das Fenster zur Handy-Verbindung auf dem Mac mit lokaler Adresse, Links zur Handy-App und Pair an encrypted device; Anmeldecode und Link sind verdeckt.",
        caption: "Der ältere Screenshot verdeckt Code und Anmeldelink. Wähle in 0.7.1 Offdesk App und erzeuge deinen eigenen Kopplungscode.",
        after:
          "Suche nach dem Koppeln diesen Mac und sein Terminal. Gibt es kein Terminal zur Auswahl, erstelle eins auf dem Mac wie im vorigen Schritt. Probiere einen kurzen Befehl vom Handy aus, beende dann die Handy-App und öffne sie neu, um zu prüfen, ob sie sich wieder verbindet.",
      },
      return: {
        title: "6. App schließen. Zurück zum Terminal.",
        body: "Beendest du die Mac-App, laufen die Dienste von Hub und Node im Hintergrund weiter. Öffnest du die App wieder, kommst du zurück zum Terminal. Die App zu beenden ist etwas anderes, als den Mac in den Ruhezustand zu versetzen, ihn auszuschalten oder dich von macOS abzumelden.",
        extra:
          "Lass den Mac eingeschaltet, angemeldet und verbunden. Eine lokale Adresse funktioniert in diesem Netzwerk; richte den Fernzugriff separat ein, wenn du Offdesk unterwegs nutzen willst. Einen Code zu scannen macht eine lokale Adresse nicht über das Internet erreichbar.",
      },
      cloud: {
        title: "7. Optional: mit deinem Offdesk-Konto von unterwegs verbinden",
        body: "Fernzugriff über Offdesk (offdesk.so) ist derzeit eine Beta nur auf Einladung. Melde dich an und löse deine Einladung auf <a href='https://offdesk.so'>offdesk.so</a> ein. Wähle auf dem Mac <strong>Set up remote access</strong>, folge den Anmeldeschritten und bestätige die Autorisierung des Computers. Sobald die Fernzugriffsadresse bereit ist, koppelst du dein Handy im Modus Offdesk App.",
        extra:
          "Für den kompletten Ablauf als neuer Nutzer installierst du die neuesten stabilen macOS- und Android-Apps von dieser Website. iOS wird über TestFlight verteilt; welche Builds verfügbar sind, hängt von deiner Testgruppe ab. Schalte nach der Einrichtung das WLAN des Handys aus und prüfe das Terminal über mobile Daten, während der Mac online bleibt. Ein gekoppeltes Handy öffnet <strong>Hub &amp; connection</strong> über seinen Titel. Im lokalen Netzwerk kannst du das Offdesk-Konto und Einladungen überspringen.",
      },
    },
    trouble: "Wenn dein Bildschirm anders aussieht",
    faqs: [
      [
        "Connect a machine / Generate a token",
        "Der Hub hat noch keinen nutzbaren Rechner; dein Handy muss kein Host werden. Prüfe zuerst die Einrichtung auf dem Mac. Für das ältere Problem in 0.6.3 gibt es einen manuellen Ausweg: Wähle auf diesem Mac Generate a token und führe den vollständigen erzeugten Befehl im System-Terminal desselben Macs aus. Das ist ein Rettungsweg für die ältere Version, kein Pflichtschritt der normalen Installation.",
      ],
      [
        "Scannen öffnet eine Anmeldeseite, oder die IP-Adresse allein meldet nicht an",
        "Eine Adresse allein enthält keine Anmeldedaten. Nutze für die Anmeldung im Browser den vollständigen Anmeldelink oder seinen normalen QR-Code. Nutze für die verschlüsselte Kopplung den Scanner der App mit dem verschlüsselten Kopplungscode. Teile vollständige Anmeldelinks und QR-Codes nicht in gemeinsamen Chats.",
      ],
      [
        "Das Handy kann sich nicht verbinden, oder der Bildschirm bleibt leer",
        "Prüfe, ob beide Geräte im selben lokalen Netzwerk sind und die gewählte Adresse vom Handy aus erreichbar ist. Gast-WLAN kann Geräte voneinander isolieren. Stell sicher, dass das Terminal auf dem Mac funktioniert, und prüfe die Berechtigung für das lokale Netzwerk auf dem Handy. Bleibt der Bildschirm nach dem Scannen schwarz, beende die App und öffne sie neu; melde dann App-Version, Handymodell und die Schritte. Das Neuöffnen sollte nicht jedes Mal nötig sein.",
      ],
    ] as [string, string][],
    tested: "Was haben wir tatsächlich getestet?",
    testedIntro:
      "Am 7. September 2026 haben wir auf einem Mac Mini mit einem neuen Standardkonto, offdesk-test, getestet – ohne Offdesk-Konfiguration oder -Dienste und ohne vorher ausgeführtes Installationsskript. Das war ein sauberes Benutzerkonto, kein auf Werkseinstellungen zurückgesetzter Mac. Am 10. September haben wir in diesem Testkonto die App-/Hub-Konfiguration gesichert und zurückgesetzt und bei 0.7.1-rc.1 die automatische Einrichtung, die Erzeugung verschlüsselter Codes, die Terminal-Eingabe und das erneute Öffnen geprüft. Bei diesem Folgetest blieben Systemtools, Browserzustand und alte tmux-Sessions erhalten.",
    passed: [
      "DMG herunterladen, in den Programme-Ordner des Benutzers ziehen und aus dem Finder starten.",
      "Automatische Installation von Hub / Node, Registrierung des Rechners, Prüfung der Live-Verbindung und von tmux, danach ein ausgefüllter QR-Code.",
      "Ein- und Ausgabe in einem echten Terminal.",
      "Das Terminal bleibt nach Beenden und erneutem Öffnen der App erhalten, und die Verbindung kommt nach einem Neustart nur des Test-Hubs wieder.",
    ],
    pending:
      "In diesem Durchlauf noch nicht abgeschlossen: Scannen mit einem echten Handy und Kaltstart der App, Ab- und Anmelden des Testbenutzers sowie die Gatekeeper-Freigabe des signierten, notarisierten Produktionspakets. Der Benutzer hat den ersten Start des RC freigegeben; das ist kein Nachweis, dass die Produktionsverteilung akzeptiert wird.",
    known:
      "Außerdem haben wir eine Lücke im Onboarding reproduziert: Watching verbirgt die Aktion Start terminal. Schritt 4 enthält deshalb die Aktion zum Übernehmen der Steuerung, damit du einen klaren nächsten Schritt hast.",
    next: "Weiter geht’s",
    nextText: "Mach dich zuerst im lokalen Netzwerk vertraut, lies dann über verschlüsselte Verbindungen und Fernzugriff.",
    encryption: "Verschlüsselte Verbindungen",
    lan: "Fehlerbehebung im lokalen Netzwerk",
    allDocs: "Alle technischen Docs",
  },
};

export default de;
