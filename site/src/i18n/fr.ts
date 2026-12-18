import type { Dict } from "./en";

const repo = "https://github.com/zalify/offdesk";

const fr: Dict = {
  chrome: {
    "skip": "Aller au contenu",
    "homeLabel": "Accueil Offdesk",
    "navLabel": "Navigation principale",
    "nav": {
      "download": "Télécharger",
      "how": "Fonctionnalités",
      "away": "Confidentialité",
      "docs": "Guide",
      "cli": "Développeurs"
    },
    "discordLabel": "Offdesk sur Discord",
    "githubLabel": "Offdesk sur GitHub",
    "language": "Langue",
    "languageLabel": "Langue : {name}. Choisir une autre langue",
    "footer": {
      "madeBy": "créé par {zalify}",
      "tagline": "l'espace de travail pour vous et votre équipe IA",
      "gettingStarted": "Guide Mac",
      "tunnel": "Accès distant",
      "security": "Sécurité",
      "releases": "Versions"
    },
    "copy": "Copier",
    "copied": "Copié",
    "copyFailed": "⌘C"
  },

  home: {
    "title": "Offdesk — Là où vous et votre équipe IA travaillez ensemble",
    "description": "Discutez avec vos coéquipiers IA, organisez vos projets par Space, créez documents, canvas et tâches, et validez vos décisions depuis votre téléphone — en toute confidentialité sur votre ordinateur.",
    "hero": {
      "badge": "Gratuit & Open Source · Mac, iPhone, Android & Web",
      "title": "Là où vous et votre équipe IA travaillez ensemble.",
      "lead": "Discutez avec vos coéquipiers IA, organisez vos projets en Spaces, relisez documents et canvas visuels, et validez les décisions clés depuis votre téléphone — tout reste privé sur votre ordinateur.",
      "downloadMac": "Télécharger pour Mac",
      "allDownloads": "Toutes les plateformes",
      "copyInstallLabel": "Copy install command",
      "note": "Gratuit pour démarrer · Aucun compte cloud requis · Mac, Windows, Linux, iPhone & Android",
      "figcaption": "Aperçu interactif : basculez entre Discussion, Tâches, Docs & Canvas et En déplacement."
    },
    "workbench": {
      "tabs": {
        "chat": "Discussion",
        "tasks": "Tâches",
        "docs": "Docs & Canvas",
        "machines": "En déplacement"
      },
      "spaceName": "Lancement Produit",
      "online": "3 coéquipiers IA actifs",
      "approvePrompt": "Prêt à partager le plan de lancement T2 avec l'équipe ?",
      "approveHint": "Maya a mis à jour le brief, le calendrier et la FAQ · 2 visuels joints",
      "approveBtn": "Approuver & partager",
      "approvedBtn": "Partagé avec l'équipe",
      "holdBtn": "Laisser une note",
      "heldBtn": "À modifier",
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
      "kicker": "Tout dans un espace apaisé",
      "title": "Aussi familier que Slack et Notion — pensé pour travailler avec l'IA.",
      "items": [
        {
          "label": "Spaces & Coéquipiers",
          "title": "Donnez un rôle clair à chaque coéquipier IA",
          "body": "Créez des profils produit, design, recherche ou tech avec leurs règles et leur mémoire partagée."
        },
        {
          "label": "Docs, Canvas & Tâches",
          "title": "Transformez vos échanges en vrais livrables",
          "body": "Fini le copier-coller : documents structurés, canvas visuels, tableaux et tâches vivent au même endroit."
        },
        {
          "label": "Loin du bureau",
          "title": "Partez du bureau tout en gardant le cap",
          "body": "Lancez un projet avant le déjeuner, puis relisez les brouillons et validez en un geste sur iPhone ou Android."
        }
      ]
    },
    "start": {
      "title": "Prêt en deux minutes.",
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
      "readGuide": "Lire le guide Mac",
      "iphone": "App iPhone",
      "android": "App Android",
      "orBrowser": "ou dans tout navigateur"
    },
    "download": {
      "title": "Un espace synchronisé sur tous vos appareils.",
      "lead": "Start on your Mac, then stay in sync from Windows, Linux, iPhone, Android, or any browser.",
      "mac": {
        "body": "The easiest way to start. Runs your private workspace on your Mac and works as your desktop app everywhere else.",
        "button": "Télécharger pour Mac",
        "meta": "macOS 11+ · Apple silicon & Intel"
      },
      "windows": {
        "body": "Native Windows desktop app that connects seamlessly to your workspace.",
        "button": "Télécharger pour Windows"
      },
      "linux": {
        "body": "Desktop app for Linux, or host your workspace on any Linux computer or home server.",
        "button": "Télécharger pour Linux",
        "meta": "AppImage · .deb & .rpm on {release}",
        "release": "Releases"
      },
      "iphone": {
        "body": "Review drafts, chat with teammates, and approve decisions on the go via TestFlight.",
        "button": "Essayer sur iPhone"
      },
      "android": {
        "body": "Native Android app with built-in updates. Download the <a href=\"/apk/universal\">universal APK</a> if unsure.",
        "button": "Télécharger pour Android"
      },
      "cli": {
        "title": "Headless Server & CLI",
        "body": "Prefer running on a Linux server, NAS, or VPS? Install the lightweight open-source server in one line."
      }
    },
    "how": {
      "title": "Privé par nature. Simple au quotidien.",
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
      "title": "Pour les développeurs et l'auto-hébergement.",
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
      "title": "Emportez votre espace partout avec vous.",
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
      "title": "Une façon plus sereine de travailler avec l'IA.",
      "lead": "Téléchargez Offdesk gratuitement, réunissez votre équipe IA en quelques minutes et avancez où que vous soyez.",
      "iphone": "Bêta iPhone",
      "android": "APK Android"
    }
  },

  tunnel: {
    title: "Offdesk derrière un Cloudflare Tunnel",
    description:
      "Accédez à votre hub Offdesk à la maison depuis n’importe où, sans ouvrir de port : la configuration complète d’un Cloudflare Tunnel pour ce terminal distant auto-hébergé.",
    heading: "Un Cloudflare Tunnel",
    lead: "Pour un hub sur un NAS ou un ordinateur fixe à la maison. <code>cloudflared</code> tourne à côté du hub et se connecte <em>en sortie</em> à Cloudflare, qui sert ensuite votre nom d’hôte en HTTPS. Pas de redirection de port, pas de DNS dynamique, pas de certificat à renouveler, et ça marche derrière du CGNAT, où rediriger un port n’est même pas possible.",
    intro: `Pour les connexions navigateur ordinaires, Cloudflare termine le HTTPS et peut lire le trafic des terminaux. L’appairage chiffré de l’App ajoute un chiffrement entre l’App et le Hub : le tunnel transporte alors du contenu de terminal chiffré. Suivez le <a href="${repo}/blob/main/docs/encrypted-connections.md">guide des connexions chiffrées</a> pour ce mode. Vous pouvez aussi utiliser un <a href="${repo}/blob/main/docs/setup-public.md#tailscale">tailnet</a> à la place : mêmes binaires, personne au milieu.`,
    needDomain: "Il vous faut un domaine sur un compte Cloudflare. Le plan gratuit suffit.",
    create: {
      title: "1. Créez le tunnel",
      body: "Tableau de bord Cloudflare Zero Trust → Networks → Tunnels → Create a tunnel → <strong>Cloudflared</strong>. Donnez-lui un nom, puis copiez le token affiché — la longue chaîne après <code>--token</code> dans la commande d’installation. Ce token est un identifiant secret : quiconque le détient peut servir du trafic en se faisant passer pour votre tunnel.",
      hostname: "Ajoutez un nom d’hôte public au tunnel :",
      field: "Champ",
      value: "Valeur",
      subdomain: "Subdomain / domain",
      serviceType: "Service type",
      url: "URL",
      after:
        "<code>server</code> est le nom de service du hub dans <code>docker-compose.yml</code> ; c’est ainsi que <code>cloudflared</code> le joint sur le réseau compose. Le trajet de Cloudflare à votre machine passe dans le tunnel ; celui de <code>cloudflared</code> au hub ne quitte jamais le réseau Docker, donc du HTTP simple y suffit.",
    },
    hub: {
      title: "2. Hub",
      envIntro: "<code>.env</code> à côté de <code>docker-compose.yml</code> :",
      secretPlaceholder: "sortie de : openssl rand -hex 32",
      tokenPlaceholder: "le token de l’étape 1",
      oauth: `Sur un hub exposé à Internet, la connexion passe par GitHub ou Google. Enregistrez les URL de callback OAuth exactement comme dans <a href="${repo}/blob/main/docs/setup-public.md#2-oauth-callback-urls">le guide VPS</a> — le hub les construit à partir de <code>OFFDESK_BASE_URL</code>, et un tunnel n’y change rien. Ensuite :`,
      profile:
        "C’est le profil <code>tunnel</code> qui démarre <code>cloudflared</code> ; sans lui, vous n’avez que le hub, toujours lié à <code>127.0.0.1:4317</code>. Vérifiez que les deux tournent :",
    },
    machines: {
      title: "3. Machines",
      body: "Ouvrez le hub dans un navigateur et choisissez <strong>Add host</strong> : il affiche une ligne avec un token d’enregistrement déjà rempli. Sur la machine que vous voulez atteindre :",
      after:
        "Une machine sur le même LAN que le hub passe quand même par Cloudflare, aller et retour. Si ça vous gêne, enregistrez-la plutôt avec l’adresse LAN du hub — l’agent de la machine a seulement besoin de joindre le hub, et peu lui importe que votre téléphone joigne ce même hub sous un autre nom.",
    },
    notes: {
      title: "Remarques",
      items: [
        "<strong>La connexion est ouverte à quiconque trouve l’URL</strong>, comme avec la voie VPS : n’importe quel compte GitHub ou Google peut créer un compte sur votre hub. Il n’y a pas de liste d’autorisation. Cloudflare Access peut placer une seconde connexion devant tout le nom d’hôte, mais tout ce qui n’est pas un navigateur — <code>offdesk-node</code>, la CLI, l’app Android — a alors besoin de son propre token de service Access, et l’agent de la machine n’a nulle part où le mettre. Limitez la politique Access aux chemins du navigateur, ou laissez-la de côté et comptez sur la connexion propre au hub.",
        "<strong>Les WebSockets de longue durée ne posent pas de problème.</strong> Les agents des machines envoient un ping toutes les 30 secondes et les navigateurs pinguent au niveau applicatif : les délais d’inactivité en chemin ne coupent donc pas les terminaux en silence.",
        "<strong>N’utilisez pas de quick tunnel</strong> (<code>cloudflared tunnel --url</code>, les noms d’hôte <code>*.trycloudflare.com</code>) pour autre chose qu’une démo. Le nom d’hôte change à chaque redémarrage, ce qui invalide vos URL de callback OAuth, chaque machine enregistrée et tout téléphone qui a gardé l’ancien.",
      ],
    },
    others: `Les deux autres voies — un VPS derrière Caddy, et Tailscale — avec les compromis entre les trois : <a href="${repo}/blob/main/docs/setup-public.md">docs/setup-public.md</a>.`,
  },

  mac: {
    title: "Votre premier terminal, depuis un Mac",
    description: "Guide illustré de captures d’écran pour installer Offdesk sur un Mac, ouvrir votre premier terminal et connecter votre téléphone.",
    eyebrow: "Premiers pas · macOS",
    lead: "Faites du Mac qui reste allumé votre hub. Ouvrez ensuite son terminal depuis votre téléphone. Commencez avec les deux appareils sur le même réseau local.",
    preview: "À propos des captures d’écran",
    previewText:
      "Ces captures viennent de notre test de la 0.6.4-rc.1 sur un Mac Mini. La version stable actuelle inclut un appairage du téléphone et une configuration de l’accès distant mis à jour. Les instructions ci-dessous suivent la nouvelle version ; les anciennes captures gardent leurs libellés RC et leur mise en page. Le panneau d’appairage sépare désormais Offdesk App et Browser access. Le bouton de téléchargement fournit la version stable.",
    download: "Télécharger pour Mac",
    phone: "Obtenir l’app mobile",
    contents: "Sur cette page",
    stepLabel: "étape {n}",
    openScreenshot: "Ouvrir la capture en entier",
    before: "Avant de commencer",
    needs: [
      "Un Mac qui peut rester allumé et connecté, et son compte de session macOS.",
      "Votre téléphone et votre Mac sur le même réseau local. Un Mac en filaire et un téléphone sur le Wi-Fi du même routeur, ça marche aussi.",
      "Offdesk sur votre téléphone : TestFlight pour iPhone / iPad, ou l’APK Android de ce site.",
    ],
    terms:
      "Le Hub gère les connexions ; le Node rend les terminaux d’une machine accessibles. Choisir ce Mac comme Hub installe les deux. La configuration normale de l’App n’a besoin ni d’une commande install.sh séparée ni de Docker.",
    steps: {
      install: {
        title: "1. Installez l’app Mac",
        body: "Récupérez l’image disque sur la <a href='/mac'>page de téléchargement Mac</a>. Ouvrez le DMG, glissez Offdesk dans Applications, puis ouvrez la copie installée. Ne continuez pas à la lancer depuis l’image disque montée.",
        extra:
          "Un compte macOS standard peut avoir besoin du mot de passe d’un administrateur pour écrire dans le dossier Applications du système. Vous pouvez aussi utiliser un dossier Applications dans votre dossier personnel. La mention RC sur la capture désigne notre build de test.",
        alt: "La fenêtre de l’image disque Mac, avec Offdesk RC et un raccourci vers le dossier Applications.",
        caption: "Glissez l’app dans Applications, puis lancez la copie installée.",
      },
      choose: {
        title: "2. Faites de ce Mac le hub",
        body: "À l’écran <strong>Which machine is this?</strong>, choisissez <strong>The one that stays on → Set this machine up</strong>. C’est le bon choix si vous voulez que votre téléphone atteigne des terminaux qui tournent sur ce Mac.",
        extra:
          "Choisissez <strong>Just connecting</strong> seulement si vous avez déjà un Hub ailleurs et voulez utiliser ce Mac comme client. Vous n’avez pas besoin de créer de compte pour cette configuration locale.",
      },
      ready: {
        title: "3. Laissez le Mac finir sa préparation",
        body: "La configuration mise à jour vérifie quatre choses avant d’afficher l’écran de connexion du téléphone. Une adresse affichée à l’écran ne prouve pas à elle seule que la configuration est terminée.",
        checks: [
          "Le Hub tourne et répond.",
          "Ce Mac est enregistré auprès du Hub.",
          "Le Node local est en ligne.",
          "L’outil de terminal, tmux, est disponible.",
        ],
        extra:
          "Une fois prêt, vous verrez <strong>Connect your phone</strong>. Choisissez <strong>Pair an encrypted device</strong> pour générer le code d’appairage. Si une vérification échoue, utilisez l’action de nouvel essai sur l’écran de configuration. Si macOS demande si Offdesk peut accepter des connexions entrantes, autorisez-le sur le Mac que votre téléphone doit atteindre.",
      },
      terminal: {
        title: "4. Ouvrez votre premier terminal",
        body: "Choisissez <strong>Open my terminal</strong>. Si vous voyez <strong>No terminals yet</strong>, regardez la commande en haut à droite : si elle indique <strong>Watching / Viewing</strong>, cliquez dessus pour prendre la main, puis choisissez <strong>Start terminal</strong>. Si un autre appareil a déjà la main, assurez-vous de vouloir la reprendre.",
        extra:
          "Tapez cette ligne et appuyez sur Entrée. Les mêmes mots devraient s’afficher juste en dessous. Les commandes s’exécutent sur votre Mac, même quand vous les tapez sur votre téléphone.",
        alt: "Offdesk exécutant echo hello from offdesk dans le shell Mac du compte de test, avec hello from offdesk renvoyé en dessous.",
        caption: "Un vrai shell, avec entrée et sortie fonctionnelles. L’état du contrôle détermine si vous pouvez créer un terminal ou taper.",
      },
      phone: {
        title: "5. Scannez depuis l’app mobile",
        body: "Sur le Mac, choisissez <strong>Phone</strong> ou <strong>Show me</strong> pour ouvrir le panneau de connexion. Sélectionnez <strong>Offdesk App · Recommended</strong>, puis <strong>Pair an encrypted device</strong>. Dans l’écran de connexion de l’App sur le téléphone, choisissez <strong>Scan QR Code</strong> et scannez le code d’appairage chiffré qui vient d’être généré. Autorisez l’accès à l’appareil photo quand on vous le demande.",
        extra:
          "<strong>Browser access</strong> fournit un code de connexion que l’appareil photo du téléphone peut ouvrir dans un navigateur. <strong>Offdesk App</strong> génère un code d’appairage chiffré pour le scanner de l’App. Choisissez un seul mode ; inutile de scanner les deux codes. Générez un nouveau code d’appairage sur le Mac s’il expire.",
        alt: "Le panneau de connexion du téléphone sur le Mac, avec une adresse locale, des liens vers l’app mobile et Pair an encrypted device ; le code et le lien de connexion sont masqués.",
        caption: "L’ancienne capture masque son code et son lien de connexion. Dans la 0.7.1, sélectionnez Offdesk App et générez votre propre code d’appairage.",
        after:
          "Après l’appairage, cherchez ce Mac et son terminal. S’il n’y a aucun terminal à sélectionner, créez-en un sur le Mac comme à l’étape précédente. Essayez une commande courte depuis le téléphone, puis quittez et rouvrez l’App mobile pour vérifier qu’elle se reconnecte.",
      },
      return: {
        title: "6. Fermez l’app. Retrouvez votre terminal.",
        body: "Quitter l’App Mac laisse les services Hub et Node tourner en arrière-plan. Rouvrir l’App vous ramène au terminal. Quitter l’App, ce n’est pas la même chose que mettre le Mac en veille, l’éteindre ou fermer la session macOS.",
        extra:
          "Gardez le Mac allumé, avec la session ouverte et connecté au réseau. Une adresse locale fonctionne sur ce réseau ; configurez l’accès distant séparément quand vous serez prêt à utiliser Offdesk hors de chez vous. Scanner un code ne rend pas une adresse locale joignable depuis Internet.",
      },
      cloud: {
        title: "7. Optionnel : hors de chez vous avec votre compte Offdesk",
        body: "L’accès distant via Offdesk (offdesk.so) est actuellement une bêta sur invitation. Connectez-vous et utilisez votre invitation sur <a href='https://offdesk.so'>offdesk.so</a>. Sur le Mac, choisissez <strong>Set up remote access</strong>, suivez les étapes de connexion et vérifiez l’autorisation de l’ordinateur. Une fois l’adresse distante prête, appairez votre téléphone avec le mode Offdesk App.",
        extra:
          "Pour le parcours complet d’un nouvel utilisateur, installez les dernières apps stables macOS et Android depuis ce site. iOS est distribué via TestFlight ; les builds disponibles dépendent de votre groupe de test. Après la configuration, coupez le Wi-Fi du téléphone et vérifiez le terminal en données mobiles pendant que le Mac reste en ligne. Un téléphone appairé ouvre <strong>Hub &amp; connection</strong> depuis son titre. En réseau local, vous pouvez vous passer du compte Offdesk et des invitations.",
      },
    },
    trouble: "Si votre écran est différent",
    faqs: [
      [
        "Connect a machine / Generate a token",
        "Le Hub n’a pas encore de machine utilisable ; votre téléphone n’a pas besoin de devenir un hôte. Vérifiez d’abord la configuration sur le Mac. Pour l’ancien problème de la 0.6.3, une récupération manuelle consiste à choisir Generate a token sur ce Mac et à exécuter la commande générée en entier dans le Terminal système de ce même Mac. C’est une voie de récupération pour l’ancienne version, pas une étape obligatoire de l’installation normale.",
      ],
      [
        "Le scan ouvre une page de connexion, ou l’adresse IP seule ne suffit pas à se connecter",
        "Une adresse seule ne contient aucun identifiant de connexion. Utilisez le lien de connexion complet ou son QR code ordinaire pour vous connecter dans le navigateur. Utilisez le scanner de l’App avec le code d’appairage chiffré pour l’appairage chiffré. Ne publiez pas les liens de connexion complets ni les QR codes dans des discussions partagées.",
      ],
      [
        "Le téléphone ne se connecte pas, ou l’écran reste vide",
        "Vérifiez que les deux appareils sont sur le même réseau local et que l’adresse choisie est joignable depuis le téléphone. Un Wi-Fi invité peut isoler les appareils. Confirmez que le terminal fonctionne sur le Mac et vérifiez l’autorisation réseau local du téléphone. Si l’écran reste noir après le scan, quittez et rouvrez l’App, puis signalez la version de l’App, le modèle du téléphone et les étapes suivies. Il ne devrait pas être nécessaire de rouvrir l’App à chaque fois.",
      ],
    ] as [string, string][],
    tested: "Qu’avons-nous vraiment testé ?",
    testedIntro:
      "Le 7 septembre 2026, nous avons testé sur un Mac Mini avec un nouveau compte standard, offdesk-test, sans configuration ni service Offdesk et sans aucun script d’installation lancé au préalable. C’était un compte utilisateur vierge, pas un Mac réinitialisé aux réglages d’usine. Le 10 septembre, nous avons sauvegardé puis réinitialisé la configuration App/Hub de ce compte de test, et vérifié dans la 0.7.1-rc.1 la configuration automatique, la génération du code chiffré, la saisie dans le terminal et la réouverture. Ce second test a conservé les outils système, l’état du navigateur et les anciennes sessions tmux.",
    passed: [
      "Téléchargement du DMG, glisser-déposer dans le dossier Applications de l’utilisateur, et lancement depuis le Finder.",
      "Installation automatique du Hub / Node, enregistrement de la machine, vérifications de la connexion en direct et de tmux, puis affichage d’un QR code renseigné.",
      "Entrée et sortie dans un vrai terminal.",
      "Persistance du terminal après avoir quitté et rouvert l’App, et reconnexion après le redémarrage du seul Hub de test.",
    ],
    pending:
      "Pas encore fait lors de ce test : le scan avec un vrai téléphone et la réouverture à froid, la déconnexion/reconnexion de l’utilisateur de test, et l’acceptation par Gatekeeper du paquet de production signé et notarisé. L’utilisateur a autorisé le premier lancement de la RC ; cela ne prouve pas l’acceptation de la distribution de production.",
    known:
      "Nous avons aussi reproduit un manque dans la prise en main : Watching masque l’action Start terminal. L’étape 4 inclut l’action de prise de contrôle pour que vous sachiez clairement quoi faire ensuite.",
    next: "Pour aller plus loin",
    nextText: "Familiarisez-vous d’abord avec le réseau local, puis lisez la doc sur les connexions chiffrées et l’accès distant.",
    encryption: "Connexions chiffrées",
    lan: "Dépannage du réseau local",
    allDocs: "Toute la documentation technique",
  },
};

export default fr;
