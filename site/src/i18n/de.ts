import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const de: Dict = {
  chrome: {
    skip: "Zum Inhalt springen",
    homeLabel: "Offdesk Startseite",
    navLabel: "Hauptnavigation",
    nav: {
      download: "Download",
      how: "Architektur",
      away: "Fernzugriff",
      docs: "Doku",
      cli: "Agents & CLI",
    },
    discordLabel: "Offdesk auf Discord",
    githubLabel: "Offdesk auf GitHub",
    language: "Sprache",
    languageLabel: "Sprache: {name}. Andere Sprache wählen",
    footer: {
      madeBy: "erstellt von {zalify}",
      tagline: "Self-Hosted AI-Agent-Workspace",
      gettingStarted: "Erste Schritte",
      tunnel: "Tunnel-Anleitung",
      security: "Sicherheit",
      releases: "Release Notes",
    },
    copy: "Kopieren",
    copied: "Kopiert",
    copyFailed: "⌘C drücken",
  },

  home: {
    title: "Offdesk — Dein KI-Team, auch abseits vom Schreibtisch",
    description:
      "Self-Hosted AI-Agent-Workspace und mobile Kommandozentrale. Gib jedem Agent Rolle, Regeln und Gedächtnis – arbeite über Live-Threads, Aufgaben, Dokumente, Canvases und Dateien auf deinen eigenen Rechnern zusammen.",
    hero: {
      badge: "Open Source · Local-First AI Workspace",
      title: "Dein KI-Team, abseits vom Schreibtisch.",
      lead: "Mach deine eigenen Rechner zum gemeinsamen KI-Arbeitsplatz. Gib jedem Agent Rolle, Regeln und Gedächtnis – und steuere Threads, Aufgaben, Dokumente und Canvases vom Desktop oder Smartphone.",
      downloadMac: "Für Mac laden",
      allDownloads: "Alle Downloads",
      copyInstallLabel: "Installationsbefehl kopieren",
      note: "Signierte und notarisierte Universal-Mac-App (Apple Silicon & Intel). Oder installiere den Hub auf macOS/Linux mit einer Zeile.",
      figcaption: "Interaktive Vorschau: Wechsle zwischen Agent-Threads, Aufgabenboards, Dokumenten & Canvases und verbundenen Rechnern.",
    },
    workbench: {
      tabs: {
        chat: "Agents & Chat",
        tasks: "Aufgaben",
        docs: "Doku & Canvas",
        machines: "Rechner & Dateien",
      },
      spaceName: "Offdesk",
      online: "Hub Online · 3 Rechner",
      approvePrompt: "Offdesk v0.51.0 für TestFlight und Desktop freigeben?",
      approveHint: "Alle 16 CI-Checks bestanden · macOS DMG + iOS IPA + Android APK verifiziert",
      approveBtn: "Freigeben",
      approvedBtn: "Freigegeben · Startet",
      holdBtn: "Zurückhalten",
      heldBtn: "Zurückgehalten",
    },
    proofLabel: "Auf einen Blick",
    proof: [
      { key: "Agent-Profile", value: "Rolle, Regeln & Langzeitgedächtnis" },
      { key: "Ergebnisse", value: "Threads, Dokumente, Canvases & Boards" },
      { key: "Alle Geräte", value: "macOS, Windows, Linux, iOS & Android" },
      { key: "Jede KI-CLI", value: "Claude Code, Codex, Gemini & OpenCode" },
      { key: "Self-Hosted", value: "Lokaler SQLite-Hub (MIT), Cloud optional" },
    ],
    beats: {
      kicker: "Workspace",
      title: "Gemacht für KI-Zusammenarbeit unterwegs.",
      items: [
        {
          label: "01 · Agent-Profile",
          title: "Teammitglieder mit Rolle, Regeln und Gedächtnis",
          body: "Organisiere Agents in Spaces. Jeder Agent führt sein eigenes Dossier mit Rolle, festen Teamregeln und Gedächtnis – egal ob mit Claude Code, Codex, Gemini CLI oder OpenCode.",
        },
        {
          label: "02 · Live-Threads & Freigaben",
          title: "Klare Schritte statt endloser Roh-Logs",
          body: "Verfolge strukturierte Arbeitsschritte und Diffs. Wenn ein Agent eine Entscheidung braucht, gib sie mit einem Tippen auf dem Smartphone frei.",
        },
        {
          label: "03 · Dokumente, Canvases & Aufgaben",
          title: "Echte Arbeitsergebnisse an einem Ort",
          body: "Agents schreiben Spezifikationen, rendern interaktive Canvases, pflegen Tabellen und aktualisieren Aufgaben – zentral im SQLite-Hub gespeichert und auf allen Geräten synchron.",
        },
      ],
    },
    start: {
      title: "In drei Schritten startklar.",
      steps: [
        {
          label: "Schritt 01",
          title: "Hub auf macOS oder Linux starten",
          body: "Öffne die Mac-App auf dem Rechner, der durchläuft, und aktiviere den Hub – kein Herstellerkonto nötig. Auf Linux oder NAS genügt eine Zeile:",
        },
        {
          label: "Schritt 02",
          title: "Smartphone koppeln oder Browser öffnen",
          body: 'Scanne den verschlüsselten QR-Code mit der Offdesk-App für Ende-zu-Ende-Verschlüsselung oder erstelle mit <span class="inline-code">offdesk link</span> einen Browser-Link.',
        },
        {
          label: "Schritt 03",
          title: "Space anlegen und Agents starten",
          body: "Verbinde Projektordner, definiere deine Agents und delegiere Aufgaben. Auch unterwegs laufen Threads, Dateien, Dokumente und Sitzungen auf deinen Rechnern weiter.",
        },
      ],
      readGuide: "Mac-Anleitung lesen",
      iphone: "iPhone-App",
      android: "Android-App",
      orBrowser: "oder jeder mobile Browser",
    },
    download: {
      title: "Native Apps für Desktop, Smartphone und Web.",
      lead: "Die Mac-App ist gleichzeitig lokaler Hub und nativer Client. Windows, Linux, iPhone, Android und Browser verbinden sich mit demselben Hub.",
      mac: {
        body: "Universal-DMG für Apple Silicon und Intel, signiert und notarisiert. Läuft auf einem Dauer-Mac als Hub oder überall sonst als Client.",
        button: ".dmg laden",
        meta: "macOS 11+ · Universal · .dmg",
      },
      windows: {
        body: "Nativer Desktop-Client für deinen Mac- oder Linux-Hub über LAN, Tunnel oder offdesk.so.",
        button: ".msi laden",
      },
      linux: {
        body: "Desktop-Client für Linux. Für einen Linux-Hub nutze den Einzeiler rechts als Hintergrunddienst.",
        button: ".AppImage laden",
        meta: "x64 · .AppImage · .deb und .rpm auf {release}",
        release: "der Release-Seite",
      },
      iphone: {
        body: "Native iOS-App über TestFlight. QR-Code scannen für verschlüsseltes Pairing und Steuerung unterwegs.",
        button: "TestFlight beitreten",
      },
      android: {
        body: 'Signierte APK. Wähle <span class="inline-code">arm64-v8a</span> für moderne Smartphones oder <a href="/apk/universal">universal</a>.',
        button: "APK laden",
      },
      cli: {
        title: "Hub, Node & CLI",
        body: "Rust-Binaries für Server, NAS und VPS. Linux und macOS, x64 und arm64.",
      },
    },
    how: {
      title: "Local-First Rust-Hub. Outbound-Nodes. Native Clients.",
      items: [
        {
          title: "Hub (SQLite + Sync)",
          body: "Rust-Server (Axum + SQLite) mit eingebetteter Coss-UI-Weboberfläche. Speichert Spaces, Agent-Profile, Threads, Dokumente, Canvases und Aufgaben lokal.",
        },
        {
          title: "Machine Nodes",
          body: "Auf jedem Mac, Linux-Server, NAS oder VPS. Nodes verbinden sich ausgehend per WebSocket – ohne offene Router-Ports – und halten Dateien sowie Hintergrundsitzungen lokal aktiv.",
        },
        {
          title: "Native & Web-Clients",
          body: "Coss UI und Tauri auf dem Desktop, native Swift/Android-Apps mobil sowie eine skriptfähige Rust-CLI mit Ende-zu-Ende-verschlüsseltem Pairing.",
        },
      ],
      note: "Quellcode, Schlüssel und Verlauf bleiben in deinem eigenen SQLite-Hub. Unter der strukturierten Oberfläche laufen dauerhafte lokale Sitzungen, die Verbindungsabbrüche überstehen.",
    },
    away: {
      title: "Privat im LAN. Sicher erreichbar von überall.",
      body: [
        "Betreibe den Open-Source-Hub auf Mac, Linux, NAS oder VPS. Alle Nodes verbinden sich ausgehend ohne Portweiterleitung.",
        `Unterwegs erreichbar per Cloudflare Tunnel oder <a href="${repo}/blob/main/docs/setup-public.md#tailscale">Tailscale</a> über HTTPS.`,
        `Gekoppelte Offdesk-Apps verschlüsseln Ende-zu-Ende zwischen App und Hub – auch durch Tunnel. Siehe <a href="${repo}/blob/main/docs/encrypted-connections.md">Verschlüsselungs-Guide</a>.`,
      ],
      tunnelGuide: "Tunnel-Anleitung",
      lanSetup: "LAN-Setup",
      pairing: "Verschlüsseltes Pairing",
      cloudSetup: "Cloud-Relay-Doku",
      homeTitle: "Self-Hosting mit Cloudflare Tunnel",
      homeBody:
        'Leite einen Cloudflare Tunnel auf <span class="inline-code">server:4317</span>, trage den Token in <span class="inline-code">.env</span> ein und starte:',
      copyTunnelLabel: "Tunnel-Befehle kopieren",
      homeAfter: "Scanne den QR-Code in der Offdesk-App für E2EE oder richte OAuth für den Browser ein.",
      cloudBadge: "Optionale Cloud",
      cloudBody:
        "Keine eigene Infrastruktur gewünscht? offdesk.so bietet optionales verschlüsseltes Relay und Team-Sync. Selbsthosting braucht kein Konto: Hub, Node und CLI stehen unter MIT, die Apps unter FSL-1.1-MIT.",
    },
    more: {
      title: "Alle Rechner, jede KI, eine mobile Kommandozentrale.",
      machines: {
        title: "Alle Rechner in einem Workspace",
        body: "Mac Studio, Linux-Server, NAS und VPS: Wähle <strong>Add a machine</strong> und füge eine Zeile ein – Dateien, Repos und Agents erscheinen sofort.",
      },
      agents: {
        title: "Eigene KI-Runtimes mitbringen",
        body: "Nutze deine bestehenden Abos, lokalen Dotfiles, MCP-Server und Git-Worktrees ohne Vendor-Lock-in.",
        anyCli: "Jede CLI / MCP",
      },
      phone: {
        title: "Auf iPhone und Android den Überblick behalten",
        body: [
          "Prüfe Entwürfe, Dateien und Diffs, beantworte Rückfragen per Tap und wechsle unterwegs zwischen Spaces.",
          `Für direkten Eingriff wechselst du jederzeit in die laufende Sitzung mit anpassbaren Sondertasten (<a href="${repo}/blob/main/docs/terminal-keys.md">Tastenleiste</a>).`,
          "<strong>iPhone &amp; iPad:</strong> via TestFlight. <strong>Android:</strong> signierte APK mit Update-Prüfung.",
        ],
        android: "Android-APK laden",
        universal: "Universal-APK",
        iphone: "iPhone · TestFlight",
        heroAlt: "Offdesk Workspace auf Desktop und Smartphone",
        iosAlt: "Offdesk iPhone-App verbunden mit dem Mac-Hub",
        stillAlt: "Offdesk mobiler Workspace",
        caption: "Echte Offdesk iOS-App verbunden mit einem Mac-Hub.",
      },
    },
    cli: {
      title: "Native CLI- & MCP-Tools für autonome Agents.",
      lead: "Agents arbeiten über offdesk CLI und MCP direkt im Workspace – Aufgaben pflegen, Entwürfe veröffentlichen, Rückfragen stellen und Wissen speichern – inklusive skriptbarer Sitzungssteuerung.",
      body: `Tokens lassen sich pro Agent gezielt ausstellen und einzeln widerrufen. <a href="${repo}/blob/main/SECURITY.md">Sicherheitsmodell</a>`,
      copyLabel: "CLI-Beispiel kopieren",
    },
    compare: {
      title: "Vergleich",
      note: "Basierend auf den öffentlichen Dokumentationen der jeweiligen Projekte. Quellen im README.",
      project: "Projekt",
      columns: [
        "Workspace & Ergebnisse",
        "Multi-Machine-Hub",
        "Speicherort & Daten",
        "Agent- & CLI-Workflow",
        "Self-Hosted",
      ],
      rows: [
        ["Spaces, Agent-Profile, Threads, Doku, Canvases, Aufgaben, Dateien + Sitzungen", "Beliebig viele Rechner hinter einem Hub", "Eigener SQLite-Hub (optional offdesk.so)", "Workspace-CLI + MCP + Session-Orchestrierung", "Ja, MIT Hub + FSL Apps"],
        ["Cloud-gehostete Claude-Code-Ansicht", "Sitzungen mehrerer Rechner in einer Liste", "Anthropic-Server", "Nicht dokumentiert", "Nein"],
        ["Browser-Remote-Terminal", "Ein Server pro Rechner", "LAN, Tailscale, Cloudflare", "Startet nur Befehle", "Ja, MIT"],
        ["Mobiler Chat-Wrapper für Claude & Codex", "Mehrere Rechner via spawn", "Standardmäßig Hersteller-Cloud, E2EE", "create / send / history / wait", "Optional, MIT"],
        ["Agent-Benachrichtigungen & Chat", "Mehrere Agents", "Standardmäßig Hersteller-Cloud", "CLI und REST", "Optional, Apache-2.0"],
        ["Terminal- & Worktree-Manager für CLI-Agents", "Mehrere via SSH-Worktrees", "Standardmäßig Relay oder LAN", "Terminal create / send / read / wait", "Ja, MIT"],
      ],
    },
    close: {
      title: "Nimm dein KI-Team mit vom Schreibtisch.",
      lead: "Installiere Offdesk auf Mac oder Linux, richte deine KI-Teammitglieder ein und arbeite von überall weiter.",
      iphone: "iPhone-App",
      android: "Android-App",
    },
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
